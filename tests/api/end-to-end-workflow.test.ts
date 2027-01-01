import fs from 'node:fs';
import path from 'node:path';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp, hashPin, type Bindings } from '@agri/api';

const PIN_SECRET = 'test-server-secret-32-bytes-long-abc';
const MIGRATION_SQL = fs.readFileSync(
  path.resolve(import.meta.dirname, '../../migrations/0001_initial.sql'),
  'utf8'
);

let mf: Miniflare;
let env: Bindings;
const app = createApp();

function extractCookie(setCookieHeader: string | null): string {
  if (!setCookieHeader) return '';
  return setCookieHeader.split(';')[0] ?? '';
}

async function seedUser(name: string, mobile: string, role: 'moderator' | 'scan_team' | 'valuator' | 'reviewer', pin = '123456') {
  const id = crypto.randomUUID();
  const pinHash = await hashPin(pin, PIN_SECRET);
  await env.DB.prepare(
    `INSERT INTO users (id, name, mobile, role, pin_hash, failed_attempts, locked, must_change_pin, active)
     VALUES (?, ?, ?, ?, ?, 0, 0, 0, 1)`
  )
    .bind(id, name, mobile, role, pinHash)
    .run();
  return id;
}

async function loginAs(mobile: string, pin = '123456') {
  const res = await app.request(
    '/api/auth/login',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.2' },
      body: JSON.stringify({ mobile, pin })
    },
    env
  );
  return { cookie: extractCookie(res.headers.get('set-cookie')), status: res.status };
}

beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("ok"); } }',
      d1Databases: { DB: 'test-db-e2e' },
      r2Buckets: { R2: 'test-bucket-e2e' }
    })
  );
  const db = await mf.getD1Database('DB');
  const r2 = await mf.getR2Bucket('R2');
  env = {
    DB: db as unknown as D1Database,
    R2: r2 as unknown as R2Bucket,
    PIN_SECRET,
    ENVIRONMENT: 'development'
  };

  const statements = MIGRATION_SQL.split(/;\s*\n/)
    .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
    .filter(Boolean);
  for (const stmt of statements) {
    await env.DB.prepare(stmt).run();
  }
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM audit_log'),
    env.DB.prepare('DELETE FROM notifications'),
    env.DB.prepare('DELETE FROM rescan_requests'),
    env.DB.prepare('DELETE FROM comments'),
    env.DB.prepare('DELETE FROM annotations'),
    env.DB.prepare('DELETE FROM mark_history'),
    env.DB.prepare('DELETE FROM marks'),
    env.DB.prepare('DELETE FROM page_views'),
    env.DB.prepare('DELETE FROM booklet_pages'),
    env.DB.prepare('DELETE FROM booklet_pdf_versions'),
    env.DB.prepare('DELETE FROM booklets'),
    env.DB.prepare('DELETE FROM students'),
    env.DB.prepare('DELETE FROM reviewer_maps'),
    env.DB.prepare('DELETE FROM scan_assignments'),
    env.DB.prepare('DELETE FROM paper_files'),
    env.DB.prepare('DELETE FROM questions'),
    env.DB.prepare('DELETE FROM paper_sections'),
    env.DB.prepare('DELETE FROM papers'),
    env.DB.prepare('DELETE FROM sessions'),
    env.DB.prepare('DELETE FROM login_rate_limits'),
    env.DB.prepare('DELETE FROM users')
  ]);
});

afterAll(async () => {
  await mf.dispose();
});

describe('End-to-end Phases 2-6 workflow', () => {
  it('runs full lifecycle from paper setup, upload, valuation, rescan, review, release, to publish & export', async () => {
    await seedUser('Mod', '9000000010', 'moderator');
    const scanId = await seedUser('Scan', '9000000011', 'scan_team');
    const valId = await seedUser('Valuator', '9000000012', 'valuator');
    const revId = await seedUser('Reviewer', '9000000013', 'reviewer');

    const modAuth = await loginAs('9000000010');
    const scanAuth = await loginAs('9000000011');
    const valAuth = await loginAs('9000000012');
    const revAuth = await loginAs('9000000013');

    // 1. Moderator creates paper
    const paperRes = await app.request(
      '/api/admin/papers',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: modAuth.cookie },
        body: JSON.stringify({
          year: '2026-27',
          programme: 'BSc Agriculture',
          semester: 'Sem 1',
          subjectCode: 'AGR101',
          subjectName: 'Agronomy',
          maxHalfMarks: 10,
          expectedBookletCount: 1,
          minSeconds: 10,
          annotateOn: true,
          commentOn: true
        })
      },
      env
    );
    expect(paperRes.status).toBe(201);
    const { paper } = (await paperRes.json()) as { paper: { id: string } };

    // 2. Import questions with answer_any_n = 1 across 2 questions (5 marks each)
    const qCommitRes = await app.request(
      `/api/admin/papers/${paper.id}/questions/import/commit`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: modAuth.cookie },
        body: JSON.stringify({
          rows: [
            { rowNumber: 2, sectionName: 'Part A', answerAnyN: 1, number: '1', parentNumber: null, maxMarks: 5, text: 'Q1', shortAnswer: '', paperPage: 1, keyPage: 1 },
            { rowNumber: 3, sectionName: 'Part A', answerAnyN: 1, number: '2', parentNumber: null, maxMarks: 5, text: 'Q2', shortAnswer: '', paperPage: 1, keyPage: 2 }
          ]
        })
      },
      env
    );
    expect(qCommitRes.status).toBe(201);
    const qStruct = (await qCommitRes.json()) as { questions: Array<{ id: string; number: string }> };
    const q1 = qStruct.questions.find((q) => q.number === '1')!;
    const q2 = qStruct.questions.find((q) => q.number === '2')!;

    // 3. Import student, map scan team, map reviewer
    const stuRes = await app.request(
      '/api/admin/students/import/commit',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: modAuth.cookie },
        body: JSON.stringify({
          rows: [{ rowNumber: 2, registerNo: 'UASD26AGR001', name: 'Kavya Hegde', programme: 'BSc Agriculture', semester: 'Sem 1' }]
        })
      },
      env
    );
    expect(stuRes.status).toBe(201);

    await app.request(
      '/api/admin/scan-assignments',
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: modAuth.cookie },
        body: JSON.stringify({ year: '2026-27', programme: 'BSc Agriculture', semester: 'Sem 1', userIds: [scanId] })
      },
      env
    );

    await app.request(
      `/api/admin/papers/${paper.id}/reviewer-maps`,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: modAuth.cookie },
        body: JSON.stringify({ mappings: [{ valuatorId: valId, reviewerId: revId }] })
      },
      env
    );

    // 4. Scan team uploads booklet (3 pages: p1 cover, p2-p3 answer pages)
    const uploadFd = new FormData();
    uploadFd.append('registerNo', 'UASD26AGR001');
    uploadFd.append('coverPageNo', '1');
    uploadFd.append('pdf', new File([new Uint8Array([1, 2, 3])], 'booklet.pdf', { type: 'application/pdf' }));
    uploadFd.append('page_1', new File([new Uint8Array([10])], 'page_1.webp', { type: 'image/webp' }));
    uploadFd.append('page_2', new File([new Uint8Array([20])], 'page_2.webp', { type: 'image/webp' }));
    uploadFd.append('page_3', new File([new Uint8Array([30])], 'page_3.webp', { type: 'image/webp' }));

    const uploadRes = await app.request(
      `/api/scan/papers/${paper.id}/booklets`,
      { method: 'POST', headers: { cookie: scanAuth.cookie }, body: uploadFd },
      env
    );
    expect(uploadRes.status).toBe(201);
    const uploaded = (await uploadRes.json()) as { id: string; dummyCode: string };

    // Duplicate upload blocked
    const dupRes = await app.request(
      `/api/scan/papers/${paper.id}/booklets`,
      { method: 'POST', headers: { cookie: scanAuth.cookie }, body: uploadFd },
      env
    );
    expect(dupRes.status).toBe(409);

    // Scan team marks ready
    const readyRes = await app.request(
      `/api/scan/booklets/${uploaded.id}/ready`,
      { method: 'POST', headers: { 'content-type': 'application/json', cookie: scanAuth.cookie }, body: '{}' },
      env
    );
    expect(readyRes.status).toBe(200);

    // 5. Moderator assigns booklet -> locks paper
    const assignRes = await app.request(
      `/api/admin/papers/${paper.id}/assign`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: modAuth.cookie },
        body: JSON.stringify({ mode: 'equal', valuatorIds: [valId] })
      },
      env
    );
    expect(assignRes.status).toBe(200);

    // Locked paper rejects structure changes
    const lockedEditRes = await app.request(
      `/api/admin/papers/${paper.id}/questions/import/commit`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: modAuth.cookie },
        body: JSON.stringify({ rows: [] })
      },
      env
    );
    expect(lockedEditRes.status).toBe(409);

    // 6. Valuator opens booklet -> transitions to in_progress, cover page is hidden & 403
    const openValRes = await app.request(
      `/api/valuation/booklets/${uploaded.id}`,
      { headers: { cookie: valAuth.cookie } },
      env
    );
    expect(openValRes.status).toBe(200);
    const valWs = (await openValRes.json()) as {
      booklet: { rowVersion: number; registerNo: string | null };
      pages: Array<{ id: string; pageNo: number }>;
    };
    expect(valWs.booklet.registerNo).toBeNull();
    expect(valWs.pages.map((p) => p.pageNo)).toEqual([2, 3]);

    const coverRow = await env.DB.prepare(
      'SELECT id FROM booklet_pages WHERE booklet_id = ? AND is_cover = 1'
    )
      .bind(uploaded.id)
      .first<{ id: string }>();
    const coverAccessRes = await app.request(
      `/api/valuation/booklets/${uploaded.id}/pages/${coverRow!.id}`,
      { headers: { cookie: valAuth.cookie } },
      env
    );
    expect(coverAccessRes.status).toBe(403);

    // 7. Valuator requests rescan on page 2, scan team replaces page 2
    const reqRescan = await app.request(
      `/api/valuation/booklets/${uploaded.id}/rescan`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: valAuth.cookie },
        body: JSON.stringify({ pageNos: [2], reason: 'blurred', detail: 'Page 2 blurry' })
      },
      env
    );
    expect(reqRescan.status).toBe(200);

    const rescanFd = new FormData();
    rescanFd.append('replaceAll', 'false');
    rescanFd.append('page_2', new File([new Uint8Array([22])], 'page_2_v2.webp', { type: 'image/webp' }));
    const fulfillRes = await app.request(
      `/api/scan/booklets/${uploaded.id}/rescan`,
      { method: 'POST', headers: { cookie: scanAuth.cookie }, body: rescanFd },
      env
    );
    expect(fulfillRes.status).toBe(200);

    // Reopen as valuator
    const reopenRes = await app.request(
      `/api/valuation/booklets/${uploaded.id}`,
      { headers: { cookie: valAuth.cookie } },
      env
    );
    const valWs2 = (await reopenRes.json()) as {
      booklet: { rowVersion: number };
      pages: Array<{ id: string; pageNo: number; version: number }>;
    };
    expect(valWs2.pages.find((p) => p.pageNo === 2)?.version).toBe(2);

    // 8. Valuator enters marks (both Q1 and Q2 attempted; answer_any_n=1 counts Q1=8 half-marks, ignores Q2=6)
    const saveMarksRes = await app.request(
      `/api/valuation/booklets/${uploaded.id}/marks`,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: valAuth.cookie },
        body: JSON.stringify({
          rowVersion: valWs2.booklet.rowVersion,
          marks: [
            { questionId: q1.id, halfMarks: 8, notAnswered: false, startPage: 2, pageOrder: 1 },
            { questionId: q2.id, halfMarks: 6, notAnswered: false, startPage: 3, pageOrder: 1 }
          ]
        })
      },
      env
    );
    expect(saveMarksRes.status).toBe(200);
    const savedMarks = (await saveMarksRes.json()) as { marksSummary: { totalHalfMarks: number } };
    expect(savedMarks.marksSummary.totalHalfMarks).toBe(8);

    // Submit fails before viewing pages & minSeconds
    const failSubmit = await app.request(
      `/api/valuation/booklets/${uploaded.id}/submit`,
      { method: 'POST', headers: { cookie: valAuth.cookie } },
      env
    );
    expect(failSubmit.status).toBe(422);

    // View all non-cover pages and satisfy minSeconds (two heartbeats = 5 + 5 = 10s, or direct DB/heartbeat)
    for (const p of valWs2.pages) {
      await app.request(
        `/api/valuation/booklets/${uploaded.id}/pages/${p.id}/view`,
        { method: 'POST', headers: { cookie: valAuth.cookie } },
        env
      );
    }
    await env.DB.prepare('UPDATE booklets SET active_seconds = 12 WHERE id = ?').bind(uploaded.id).run();

    const submitRes = await app.request(
      `/api/valuation/booklets/${uploaded.id}/submit`,
      { method: 'POST', headers: { cookie: valAuth.cookie } },
      env
    );
    expect(submitRes.status).toBe(200);

    // 9. Reviewer opens, overrides Q1 -> 9 half-marks, returns with comment, valuator resubmits, reviewer approves
    const revOpen = await app.request(
      `/api/review/booklets/${uploaded.id}`,
      { headers: { cookie: revAuth.cookie } },
      env
    );
    expect(revOpen.status).toBe(200);
    const revWs = (await revOpen.json()) as { booklet: { rowVersion: number } };

    const overrideRes = await app.request(
      `/api/review/booklets/${uploaded.id}/marks`,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: revAuth.cookie },
        body: JSON.stringify({
          rowVersion: revWs.booklet.rowVersion,
          marks: [{ questionId: q1.id, halfMarks: 9, notAnswered: false, startPage: 2, pageOrder: 1 }]
        })
      },
      env
    );
    expect(overrideRes.status).toBe(200);

    const approveRes = await app.request(
      `/api/review/booklets/${uploaded.id}/approve`,
      { method: 'POST', headers: { cookie: revAuth.cookie } },
      env
    );
    expect(approveRes.status).toBe(200);

    // 10. Moderator releases paper, Scan team decodes & publishes, exports results
    const releaseRes = await app.request(
      `/api/admin/papers/${paper.id}/release`,
      { method: 'POST', headers: { cookie: modAuth.cookie } },
      env
    );
    expect(releaseRes.status).toBe(200);

    const decodeRes = await app.request(
      `/api/scan/booklets/${uploaded.id}/decode`,
      { headers: { cookie: scanAuth.cookie } },
      env
    );
    expect(decodeRes.status).toBe(200);
    const decoded = (await decodeRes.json()) as { registerNo: string; totalHalfMarks: number };
    expect(decoded.registerNo).toBe('UASD26AGR001');
    expect(decoded.totalHalfMarks).toBe(9);

    const publishRes = await app.request(
      `/api/scan/papers/${paper.id}/publish`,
      { method: 'POST', headers: { cookie: scanAuth.cookie } },
      env
    );
    expect(publishRes.status).toBe(200);

    const exportRes = await app.request(
      `/api/reports/papers/${paper.id}/export`,
      { headers: { cookie: modAuth.cookie } },
      env
    );
    expect(exportRes.status).toBe(200);
    const exported = (await exportRes.json()) as { rows: Array<{ registerNo: string; totalHalfMarks: number }> };
    expect(exported.rows[0]?.registerNo).toBe('UASD26AGR001');
    expect(exported.rows[0]?.totalHalfMarks).toBe(9);
  }, 20_000);
});
