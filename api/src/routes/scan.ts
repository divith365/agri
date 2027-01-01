import { Hono } from 'hono';
import {
  assertTransitionBooklet,
  type BookletPageDTO,
  type PaperDTO,
  type RescanReason,
  type RescanRequestDTO
} from '@agri/shared';
import type { AppEnv } from '../env';
import { writeAuditLog } from '../lib/audit';
import {
  createNotification,
  generateDummyCode,
  streamR2Object,
  toBookletSummaryDTO,
  toPaperDTO,
  type BookletRow,
  type PaperRow
} from '../lib/booklets';
import { requireAuth } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';

export const scanRoutes = new Hono<AppEnv>();

scanRoutes.use('*', requireAuth(), requireRole('scan_team'));

async function isScanAssignedToPaper(db: D1Database, userId: string, paper: PaperRow): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT id FROM scan_assignments
       WHERE user_id = ? AND year = ? AND programme = ? AND semester = ?`
    )
    .bind(userId, paper.year, paper.programme, paper.semester)
    .first();
  return Boolean(row);
}

scanRoutes.get('/papers', async (c) => {
  const actor = c.get('user');
  const rows = await c.env.DB.prepare(
    `SELECT p.*
     FROM papers p
     JOIN scan_assignments sa
       ON sa.year = p.year AND sa.programme = p.programme AND sa.semester = p.semester
     WHERE sa.user_id = ?
     ORDER BY p.created_at DESC`
  )
    .bind(actor.id)
    .all<PaperRow>();

  const countsRows = await c.env.DB.prepare(
    'SELECT paper_id, state, COUNT(*) AS cnt FROM booklets GROUP BY paper_id, state'
  ).all<{ paper_id: string; state: string; cnt: number }>();

  const filesRows = await c.env.DB.prepare('SELECT paper_id, kind FROM paper_files').all<{
    paper_id: string;
    kind: string;
  }>();

  const countsByPaper = new Map<string, Record<string, number>>();
  const totalByPaper = new Map<string, number>();
  for (const r of countsRows.results) {
    const map = countsByPaper.get(r.paper_id) ?? {};
    map[r.state] = r.cnt;
    countsByPaper.set(r.paper_id, map);
    totalByPaper.set(r.paper_id, (totalByPaper.get(r.paper_id) ?? 0) + r.cnt);
  }

  const filesByPaper = new Map<string, Set<string>>();
  for (const f of filesRows.results) {
    const set = filesByPaper.get(f.paper_id) ?? new Set<string>();
    set.add(f.kind);
    filesByPaper.set(f.paper_id, set);
  }

  const papers: PaperDTO[] = rows.results.map((r) => {
    const dto = toPaperDTO(r);
    dto.bookletCounts = countsByPaper.get(r.id) ?? {};
    dto.totalUploaded = totalByPaper.get(r.id) ?? 0;
    const fset = filesByPaper.get(r.id);
    dto.hasQuestionPaper = fset?.has('question_paper') ?? false;
    dto.hasAnswerKey = fset?.has('answer_key') ?? false;
    return dto;
  });

  return c.json({ papers });
});

scanRoutes.post('/papers/:id/files', async (c) => {
  const actor = c.get('user');
  const paperId = c.req.param('id');
  const paper = await c.env.DB.prepare('SELECT * FROM papers WHERE id = ?').bind(paperId).first<PaperRow>();
  if (!paper) return c.json({ error: 'Paper not found' }, 404);
  if (!(await isScanAssignedToPaper(c.env.DB, actor.id, paper))) {
    return c.json({ error: 'You are not assigned to this paper semester' }, 403);
  }

  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: 'Multipart form data required' }, 400);

  const kind = form.get('kind');
  const file = form.get('file');
  if (kind !== 'question_paper' && kind !== 'answer_key') {
    return c.json({ error: 'kind must be "question_paper" or "answer_key"' }, 400);
  }
  if (!(file instanceof File)) {
    return c.json({ error: 'PDF file is required' }, 400);
  }

  const folder = kind === 'question_paper' ? 'question-paper' : 'answer-key';
  const r2Key = `papers/${paperId}/${folder}/v${Date.now()}.pdf`;
  await c.env.R2.put(r2Key, await file.arrayBuffer(), {
    httpMetadata: { contentType: 'application/pdf' }
  });

  const existing = await c.env.DB.prepare('SELECT id FROM paper_files WHERE paper_id = ? AND kind = ?')
    .bind(paperId, kind)
    .first<{ id: string }>();

  if (existing) {
    await c.env.DB.prepare(
      'UPDATE paper_files SET r2_key = ?, filename = ?, uploaded_by = ? WHERE id = ?'
    )
      .bind(r2Key, file.name, actor.id, existing.id)
      .run();
  } else {
    await c.env.DB.prepare(
      'INSERT INTO paper_files (id, paper_id, kind, r2_key, filename, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(crypto.randomUUID(), paperId, kind, r2Key, file.name, actor.id)
      .run();
  }

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'paper_file_uploaded',
    entity: 'paper',
    entityId: paperId,
    detail: { kind, filename: file.name },
    ipAddress: c.get('clientIp')
  });

  return c.json({ ok: true, kind, filename: file.name }, 201);
});

scanRoutes.get('/papers/:id/files/:kind', async (c) => {
  const actor = c.get('user');
  const paperId = c.req.param('id');
  const kind = c.req.param('kind');
  if (kind !== 'question_paper' && kind !== 'answer_key') {
    return c.json({ error: 'Invalid file kind' }, 400);
  }
  const paper = await c.env.DB.prepare('SELECT * FROM papers WHERE id = ?').bind(paperId).first<PaperRow>();
  if (!paper) return c.json({ error: 'Paper not found' }, 404);
  if (!(await isScanAssignedToPaper(c.env.DB, actor.id, paper))) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const file = await c.env.DB.prepare('SELECT r2_key FROM paper_files WHERE paper_id = ? AND kind = ?')
    .bind(paperId, kind)
    .first<{ r2_key: string }>();
  if (!file) return c.json({ error: 'Reference file not uploaded' }, 404);
  return streamR2Object(c, file.r2_key, 'application/pdf');
});

scanRoutes.get('/papers/:id/booklets', async (c) => {
  const actor = c.get('user');
  const paperId = c.req.param('id');
  const paper = await c.env.DB.prepare('SELECT * FROM papers WHERE id = ?').bind(paperId).first<PaperRow>();
  if (!paper) return c.json({ error: 'Paper not found' }, 404);
  if (!(await isScanAssignedToPaper(c.env.DB, actor.id, paper))) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const rows = await c.env.DB.prepare(
    `SELECT b.*, s.register_no, s.name AS student_name
     FROM booklets b
     JOIN students s ON s.id = b.student_id
     WHERE b.paper_id = ?
     ORDER BY b.created_at DESC`
  )
    .bind(paperId)
    .all<BookletRow>();

  return c.json({
    paper: toPaperDTO(paper),
    booklets: rows.results.map((r) => toBookletSummaryDTO(r, 'scan_team', paper.status))
  });
});

scanRoutes.post('/papers/:id/booklets', async (c) => {
  const actor = c.get('user');
  const paperId = c.req.param('id');
  const paper = await c.env.DB.prepare('SELECT * FROM papers WHERE id = ?').bind(paperId).first<PaperRow>();
  if (!paper) return c.json({ error: 'Paper not found' }, 404);
  if (!(await isScanAssignedToPaper(c.env.DB, actor.id, paper))) {
    return c.json({ error: 'You are not assigned to this paper semester' }, 403);
  }

  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: 'Multipart form data required' }, 400);

  const registerNo = String(form.get('registerNo') ?? '').trim().toUpperCase();
  const coverPageNoRaw = Number(form.get('coverPageNo') ?? 1);
  const coverPageNo = Number.isInteger(coverPageNoRaw) && coverPageNoRaw >= 1 ? coverPageNoRaw : 1;
  const pdfFile = form.get('pdf');

  if (!registerNo) return c.json({ error: 'Student register number is required' }, 400);
  if (!(pdfFile instanceof File)) return c.json({ error: 'Original PDF file is required' }, 400);

  const student = await c.env.DB.prepare('SELECT id, register_no, name FROM students WHERE register_no = ?')
    .bind(registerNo)
    .first<{ id: string; register_no: string; name: string }>();
  if (!student) {
    return c.json({ error: `Register number "${registerNo}" is not in the imported student master list` }, 400);
  }

  const dup = await c.env.DB.prepare('SELECT id, dummy_code FROM booklets WHERE paper_id = ? AND student_id = ?')
    .bind(paperId, student.id)
    .first<{ id: string; dummy_code: string }>();
  if (dup) {
    return c.json({ error: `Booklet already uploaded for ${registerNo} (${dup.dummy_code})` }, 409);
  }

  const pageEntries: Array<{ pageNo: number; file: File }> = [];
  for (const [key, val] of form.entries()) {
    const match = /^page_(\d+)$/.exec(key);
    if (match && val instanceof File) {
      pageEntries.push({ pageNo: Number(match[1]), file: val });
    }
  }
  pageEntries.sort((a, b) => a.pageNo - b.pageNo);

  if (pageEntries.length < 1 || pageEntries.length > 20) {
    return c.json({ error: 'Booklet must have between 1 and 20 rendered pages' }, 400);
  }

  if (coverPageNo > pageEntries.length) {
    return c.json({ error: 'coverPageNo exceeds page count' }, 400);
  }

  const bookletId = crypto.randomUUID();
  const dummyCode = await generateDummyCode(c.env.DB);
  const originalPdfKey = `booklets/${paperId}/${bookletId}/v1/original.pdf`;

  await c.env.R2.put(originalPdfKey, await pdfFile.arrayBuffer(), {
    httpMetadata: { contentType: 'application/pdf' }
  });

  const pageStmts: D1PreparedStatement[] = [];
  for (const entry of pageEntries) {
    const pageKey = `booklets/${paperId}/${bookletId}/v1/pages/${entry.pageNo}.webp`;
    await c.env.R2.put(pageKey, await entry.file.arrayBuffer(), {
      httpMetadata: { contentType: 'image/webp' }
    });
    pageStmts.push(
      c.env.DB.prepare(
        `INSERT INTO booklet_pages (id, booklet_id, page_no, version, r2_key, is_cover, current)
         VALUES (?, ?, ?, 1, ?, ?, 1)`
      ).bind(crypto.randomUUID(), bookletId, entry.pageNo, pageKey, entry.pageNo === coverPageNo ? 1 : 0)
    );
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO booklets (
        id, paper_id, student_id, dummy_code, state, uploaded_by, original_pdf_r2_key, page_count
      ) VALUES (?, ?, ?, ?, 'uploaded', ?, ?, ?)`
    ).bind(bookletId, paperId, student.id, dummyCode, actor.id, originalPdfKey, pageEntries.length),
    c.env.DB.prepare(
      `INSERT INTO booklet_pdf_versions (id, booklet_id, version, r2_key, uploaded_by)
       VALUES (?, ?, 1, ?, ?)`
    ).bind(crypto.randomUUID(), bookletId, originalPdfKey, actor.id),
    ...pageStmts
  ]);

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'booklet_uploaded',
    entity: 'booklet',
    entityId: bookletId,
    detail: { paperId, registerNo, dummyCode, pageCount: pageEntries.length },
    ipAddress: c.get('clientIp')
  });

  return c.json({ id: bookletId, dummyCode, pageCount: pageEntries.length, state: 'uploaded' }, 201);
});

scanRoutes.get('/booklets/:id/pages', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');
  const b = await c.env.DB.prepare(
    `SELECT b.id, b.paper_id, b.dummy_code, b.state, b.page_count, p.*
     FROM booklets b JOIN papers p ON p.id = b.paper_id
     WHERE b.id = ?`
  )
    .bind(bookletId)
    .first<PaperRow & { id: string; paper_id: string; dummy_code: string; state: string; page_count: number }>();

  if (!b) return c.json({ error: 'Booklet not found' }, 404);
  if (!(await isScanAssignedToPaper(c.env.DB, actor.id, b))) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const pageRows = await c.env.DB.prepare(
    'SELECT id, booklet_id, page_no, version, is_cover, current FROM booklet_pages WHERE booklet_id = ? AND current = 1 ORDER BY page_no ASC'
  )
    .bind(bookletId)
    .all<{ id: string; booklet_id: string; page_no: number; version: number; is_cover: number; current: number }>();

  const pages: BookletPageDTO[] = pageRows.results.map((p) => ({
    id: p.id,
    bookletId: p.booklet_id,
    pageNo: p.page_no,
    version: p.version,
    isCover: p.is_cover === 1,
    current: p.current === 1
  }));

  return c.json({ pages });
});

scanRoutes.post('/booklets/:id/ready', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');
  const row = await c.env.DB.prepare(
    `SELECT b.id, b.state, b.dummy_code, p.year, p.programme, p.semester
     FROM booklets b JOIN papers p ON p.id = b.paper_id
     WHERE b.id = ?`
  )
    .bind(bookletId)
    .first<{ id: string; state: 'uploaded'; dummy_code: string; year: string; programme: string; semester: string }>();

  if (!row) return c.json({ error: 'Booklet not found' }, 404);
  if (!(await isScanAssignedToPaper(c.env.DB, actor.id, row as unknown as PaperRow))) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  try {
    assertTransitionBooklet(row.state, 'ready', 'scan_team');
  } catch {
    return c.json({ error: `Booklet ${row.dummy_code} is in state "${row.state}" and cannot be marked ready` }, 409);
  }

  const body = await c.req.json<{ coverPageNo?: number }>().catch(() => ({} as { coverPageNo?: number }));
  const stmts: D1PreparedStatement[] = [];

  if (body?.coverPageNo && Number.isInteger(body.coverPageNo)) {
    stmts.push(
      c.env.DB.prepare('UPDATE booklet_pages SET is_cover = 0 WHERE booklet_id = ? AND current = 1').bind(bookletId),
      c.env.DB.prepare(
        'UPDATE booklet_pages SET is_cover = 1 WHERE booklet_id = ? AND current = 1 AND page_no = ?'
      ).bind(bookletId, body.coverPageNo)
    );
  }

  stmts.push(
    c.env.DB.prepare(
      `UPDATE booklets SET state = 'ready', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
    ).bind(bookletId)
  );

  await c.env.DB.batch(stmts);
  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'booklet_marked_ready',
    entity: 'booklet',
    entityId: bookletId,
    detail: { coverPageNo: body?.coverPageNo ?? null },
    ipAddress: c.get('clientIp')
  });

  return c.json({ ok: true, state: 'ready' });
});

scanRoutes.get('/booklets/:id/pages/:pageId', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');
  const pageId = c.req.param('pageId');

  const row = await c.env.DB.prepare(
    `SELECT bp.r2_key, p.year, p.programme, p.semester
     FROM booklet_pages bp
     JOIN booklets b ON b.id = bp.booklet_id
     JOIN papers p ON p.id = b.paper_id
     WHERE bp.id = ? AND bp.booklet_id = ?`
  )
    .bind(pageId, bookletId)
    .first<{ r2_key: string; year: string; programme: string; semester: string }>();

  if (!row) return c.json({ error: 'Page not found' }, 404);
  if (!(await isScanAssignedToPaper(c.env.DB, actor.id, row as unknown as PaperRow))) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  return streamR2Object(c, row.r2_key, 'image/webp');
});

scanRoutes.get('/booklets/:id/pdf', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');
  const row = await c.env.DB.prepare(
    `SELECT b.original_pdf_r2_key, p.year, p.programme, p.semester
     FROM booklets b
     JOIN papers p ON p.id = b.paper_id
     WHERE b.id = ?`
  )
    .bind(bookletId)
    .first<{ original_pdf_r2_key: string; year: string; programme: string; semester: string }>();

  if (!row) return c.json({ error: 'Booklet not found' }, 404);
  if (!(await isScanAssignedToPaper(c.env.DB, actor.id, row as unknown as PaperRow))) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  return streamR2Object(c, row.original_pdf_r2_key, 'application/pdf');
});

scanRoutes.get('/rescan-queue', async (c) => {
  const actor = c.get('user');
  const rows = await c.env.DB.prepare(
    `SELECT rr.*, b.dummy_code, b.paper_id, p.subject_code, p.subject_name, u.name AS raised_by_name
     FROM rescan_requests rr
     JOIN booklets b ON b.id = rr.booklet_id
     JOIN papers p ON p.id = b.paper_id
     JOIN scan_assignments sa
       ON sa.year = p.year AND sa.programme = p.programme AND sa.semester = p.semester
     JOIN users u ON u.id = rr.raised_by
     WHERE sa.user_id = ? AND rr.status = 'open'
     ORDER BY rr.created_at ASC`
  )
    .bind(actor.id)
    .all<{
      id: string;
      booklet_id: string;
      dummy_code: string;
      paper_id: string;
      subject_code: string;
      subject_name: string;
      pages_json: string;
      reason: RescanReason;
      detail: string;
      status: 'open' | 'resolved';
      raised_by_name: string;
      created_at: string;
      resolved_at: string | null;
    }>();

  const requests: RescanRequestDTO[] = rows.results.map((r) => {
    let pageNos: number[] = [];
    try {
      pageNos = JSON.parse(r.pages_json) as number[];
    } catch {
      pageNos = [];
    }
    return {
      id: r.id,
      bookletId: r.booklet_id,
      dummyCode: r.dummy_code,
      paperId: r.paper_id,
      subjectCode: r.subject_code,
      subjectName: r.subject_name,
      pageNos,
      reason: r.reason,
      detail: r.detail,
      status: r.status,
      raisedByName: r.raised_by_name,
      createdAt: r.created_at,
      resolvedAt: r.resolved_at
    };
  });

  return c.json({ requests });
});

scanRoutes.post('/booklets/:id/rescan', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');
  const booklet = await c.env.DB.prepare(
    `SELECT b.*, p.year, p.programme, p.semester
     FROM booklets b JOIN papers p ON p.id = b.paper_id
     WHERE b.id = ?`
  )
    .bind(bookletId)
    .first<BookletRow & { year: string; programme: string; semester: string }>();

  if (!booklet) return c.json({ error: 'Booklet not found' }, 404);
  if (!(await isScanAssignedToPaper(c.env.DB, actor.id, booklet as unknown as PaperRow))) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  try {
    assertTransitionBooklet(booklet.state, 'assigned', 'scan_team');
  } catch {
    return c.json({ error: `Booklet is in state "${booklet.state}" and does not have an active rescan` }, 409);
  }

  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: 'Multipart form data required' }, 400);

  const replaceAll = String(form.get('replaceAll') ?? 'false') === 'true';
  const coverPageNoRaw = Number(form.get('coverPageNo') ?? 1);
  const coverPageNo = Number.isInteger(coverPageNoRaw) && coverPageNoRaw >= 1 ? coverPageNoRaw : 1;
  const pdfFile = form.get('pdf');

  const pageEntries: Array<{ pageNo: number; file: File }> = [];
  for (const [key, val] of form.entries()) {
    const match = /^page_(\d+)$/.exec(key);
    if (match && val instanceof File) {
      pageEntries.push({ pageNo: Number(match[1]), file: val });
    }
  }
  pageEntries.sort((a, b) => a.pageNo - b.pageNo);

  if (pageEntries.length === 0) {
    return c.json({ error: 'At least one replacement page WebP is required' }, 400);
  }

  const maxVerRow = await c.env.DB.prepare(
    'SELECT COALESCE(MAX(version), 1) AS max_ver FROM booklet_pdf_versions WHERE booklet_id = ?'
  )
    .bind(bookletId)
    .first<{ max_ver: number }>();
  const nextPdfVersion = (maxVerRow?.max_ver ?? 1) + 1;

  const stmts: D1PreparedStatement[] = [];
  let newPdfKey = booklet.original_pdf_r2_key;

  if (pdfFile instanceof File) {
    newPdfKey = `booklets/${booklet.paper_id}/${bookletId}/v${nextPdfVersion}/original.pdf`;
    await c.env.R2.put(newPdfKey, await pdfFile.arrayBuffer(), {
      httpMetadata: { contentType: 'application/pdf' }
    });
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO booklet_pdf_versions (id, booklet_id, version, r2_key, uploaded_by)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(crypto.randomUUID(), bookletId, nextPdfVersion, newPdfKey, actor.id)
    );
  }

  if (replaceAll) {
    stmts.push(c.env.DB.prepare('UPDATE booklet_pages SET current = 0 WHERE booklet_id = ?').bind(bookletId));
  }

  const existingPages = await c.env.DB.prepare(
    'SELECT page_no, MAX(version) AS max_ver, MAX(is_cover) AS was_cover FROM booklet_pages WHERE booklet_id = ? GROUP BY page_no'
  )
    .bind(bookletId)
    .all<{ page_no: number; max_ver: number; was_cover: number }>();
  const pageMeta = new Map(existingPages.results.map((p) => [p.page_no, p]));

  for (const entry of pageEntries) {
    const prev = pageMeta.get(entry.pageNo);
    const nextPageVer = (prev?.max_ver ?? 0) + 1;
    const isCover = replaceAll ? (entry.pageNo === coverPageNo ? 1 : 0) : (prev?.was_cover ?? 0);
    const r2Key = `booklets/${booklet.paper_id}/${bookletId}/v${nextPageVer}/pages/${entry.pageNo}.webp`;

    await c.env.R2.put(r2Key, await entry.file.arrayBuffer(), {
      httpMetadata: { contentType: 'image/webp' }
    });

    if (!replaceAll) {
      stmts.push(
        c.env.DB.prepare(
          'UPDATE booklet_pages SET current = 0 WHERE booklet_id = ? AND page_no = ? AND current = 1'
        ).bind(bookletId, entry.pageNo)
      );
    }

    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO booklet_pages (id, booklet_id, page_no, version, r2_key, is_cover, current)
         VALUES (?, ?, ?, ?, ?, ?, 1)`
      ).bind(crypto.randomUUID(), bookletId, entry.pageNo, nextPageVer, r2Key, isCover)
    );
  }

  const newPageCount = replaceAll ? pageEntries.length : booklet.page_count;

  stmts.push(
    c.env.DB.prepare(
      `UPDATE rescan_requests
       SET status = 'resolved', resolved_by = ?, resolved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE booklet_id = ? AND status = 'open'`
    ).bind(actor.id, bookletId),
    c.env.DB.prepare(
      `UPDATE booklets
       SET state = 'assigned', original_pdf_r2_key = ?, page_count = ?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`
    ).bind(newPdfKey, newPageCount, bookletId)
  );

  await c.env.DB.batch(stmts);

  if (booklet.valuator_id) {
    await createNotification(
      c.env.DB,
      booklet.valuator_id,
      'rescan_resolved',
      bookletId,
      `Rescan completed for booklet ${booklet.dummy_code}. You can resume valuation.`
    );
  }

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'rescan_fulfilled',
    entity: 'booklet',
    entityId: bookletId,
    detail: { replaceAll, replacedPages: pageEntries.map((p) => p.pageNo) },
    ipAddress: c.get('clientIp')
  });

  return c.json({ ok: true, state: 'assigned' });
});

scanRoutes.get('/booklets/:id/decode', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');
  const row = await c.env.DB.prepare(
    `SELECT b.*, s.register_no, s.name AS student_name,
            p.year, p.programme, p.semester, p.status AS paper_status, p.max_half_marks
     FROM booklets b
     JOIN students s ON s.id = b.student_id
     JOIN papers p ON p.id = b.paper_id
     WHERE b.id = ?`
  )
    .bind(bookletId)
    .first<
      BookletRow & {
        year: string;
        programme: string;
        semester: string;
        paper_status: 'draft' | 'locked' | 'released' | 'published';
        max_half_marks: number;
      }
    >();

  if (!row) return c.json({ error: 'Booklet not found' }, 404);
  if (!(await isScanAssignedToPaper(c.env.DB, actor.id, row as unknown as PaperRow))) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const showMarks = row.paper_status === 'released' || row.paper_status === 'published';
  return c.json({
    bookletId: row.id,
    dummyCode: row.dummy_code,
    registerNo: row.register_no,
    studentName: row.student_name,
    state: row.state,
    totalHalfMarks: showMarks ? row.total_half_marks : null,
    maxHalfMarks: row.max_half_marks
  });
});

scanRoutes.post('/papers/:id/publish', async (c) => {
  const actor = c.get('user');
  const paperId = c.req.param('id');
  const paper = await c.env.DB.prepare('SELECT * FROM papers WHERE id = ?').bind(paperId).first<PaperRow>();
  if (!paper) return c.json({ error: 'Paper not found' }, 404);
  if (!(await isScanAssignedToPaper(c.env.DB, actor.id, paper))) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  if (paper.status !== 'released') {
    return c.json({ error: 'Paper must be released by Moderator before publishing' }, 409);
  }

  const booklets = await c.env.DB.prepare('SELECT id, state FROM booklets WHERE paper_id = ?')
    .bind(paperId)
    .all<{ id: string; state: 'approved' }>();

  if (booklets.results.length === 0) {
    return c.json({ error: 'No booklets to publish' }, 409);
  }

  for (const b of booklets.results) {
    try {
      assertTransitionBooklet(b.state, 'published', 'scan_team');
    } catch {
      return c.json({ error: `Booklet ${b.id} is in state "${b.state}" and cannot be published` }, 409);
    }
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE booklets
       SET state = 'published', published_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE paper_id = ? AND state = 'approved'`
    ).bind(paperId),
    c.env.DB.prepare(
      `UPDATE papers SET status = 'published', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
    ).bind(paperId)
  ]);

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'paper_published',
    entity: 'paper',
    entityId: paperId,
    detail: { publishedCount: booklets.results.length },
    ipAddress: c.get('clientIp')
  });

  return c.json({ ok: true, status: 'published', publishedCount: booklets.results.length });
});
