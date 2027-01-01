import fs from 'node:fs';
import path from 'node:path';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp, hashPin, verifyPin, type Bindings } from '@agri/api';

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

async function seedModerator(mobile = '9000000001', pin = '123456', mustChangePin = 0) {
  const id = crypto.randomUUID();
  const pinHash = await hashPin(pin, PIN_SECRET);
  await env.DB.prepare(
    `INSERT INTO users (id, name, mobile, role, pin_hash, failed_attempts, locked, must_change_pin, active)
     VALUES (?, ?, ?, 'moderator', ?, 0, 0, ?, 1)`
  )
    .bind(id, 'Test Moderator', mobile, pinHash, mustChangePin)
    .run();
  return id;
}

async function loginAs(mobile: string, pin: string, ip = '10.0.0.1') {
  const res = await app.request(
    '/api/auth/login',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ mobile, pin })
    },
    env
  );
  const cookie = extractCookie(res.headers.get('set-cookie'));
  return { res, cookie, body: (await res.json()) as Record<string, any> };
}

beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("ok"); } }',
      d1Databases: { DB: 'test-db' },
      r2Buckets: { R2: 'test-bucket' }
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

  // Apply schema migration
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
    env.DB.prepare('DELETE FROM sessions'),
    env.DB.prepare('DELETE FROM login_rate_limits'),
    env.DB.prepare('DELETE FROM users')
  ]);
});

afterAll(async () => {
  if (mf) {
    await mf.dispose();
  }
});

describe('PBKDF2 crypto, auth, lockout, PIN reset, RBAC, and user Excel import', () => {
  it('hashes PINs with per-user salt + server secret and verifies accurately', async () => {
    const h1 = await hashPin('482910', PIN_SECRET);
    const h2 = await hashPin('482910', PIN_SECRET);
    expect(h1).not.toBe(h2); // unique salt per call
    expect(h1.startsWith('pbkdf2_sha256$100000$')).toBe(true);
    expect(await verifyPin('482910', h1, PIN_SECRET)).toBe(true);
    expect(await verifyPin('482911', h1, PIN_SECRET)).toBe(false);
    expect(await verifyPin('482910', h1, 'wrong-secret')).toBe(false);
  });

  it('enforces forced PIN change on initial login and allows access after changing PIN', async () => {
    await seedModerator('9000000001', '112233', 1);

    const { res, cookie, body } = await loginAs('9000000001', '112233');
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('HttpOnly');
    expect(res.headers.get('set-cookie')).toContain('SameSite=Lax');
    expect(body.user.mustChangePin).toBe(true);

    // Blocked from admin endpoint until PIN changed
    const blockedRes = await app.request(
      '/api/admin/users',
      { headers: { cookie } },
      env
    );
    expect(blockedRes.status).toBe(403);
    const blockedBody = (await blockedRes.json()) as { code?: string };
    expect(blockedBody.code).toBe('MUST_CHANGE_PIN');

    // Change PIN
    const changeRes = await app.request(
      '/api/auth/change-pin',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ currentPin: '112233', newPin: '654321' })
      },
      env
    );
    expect(changeRes.status).toBe(200);

    // Now admin endpoint works
    const allowedRes = await app.request(
      '/api/admin/users',
      { headers: { cookie } },
      env
    );
    expect(allowedRes.status).toBe(200);
  });

  it('locks account after 5 failed attempts and requires moderator unlock + PIN reset', async () => {
    const modId = await seedModerator('9000000001', '123456', 0);
    const modLogin = await loginAs('9000000001', '123456', '10.0.0.2');
    expect(modLogin.res.status).toBe(200);

    // Create a valuator
    const createRes = await app.request(
      '/api/admin/users',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: modLogin.cookie },
        body: JSON.stringify({ name: 'Dr. Rao', mobile: '9880000011', role: 'valuator' })
      },
      env
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { user: { id: string }; initialPin: string };
    expect(created.initialPin).toMatch(/^\d{6}$/);

    // First 4 wrong attempts -> 401; 5th -> 423 Locked
    for (let i = 1; i <= 4; i++) {
      const attempt = await loginAs('9880000011', '000000', '10.0.0.3');
      expect(attempt.res.status).toBe(401);
    }
    const fifth = await loginAs('9880000011', '000000', '10.0.0.3');
    expect(fifth.res.status).toBe(423);

    // Correct PIN still blocked while locked
    const whileLocked = await loginAs('9880000011', created.initialPin, '10.0.0.3');
    expect(whileLocked.res.status).toBe(423);

    // Moderator unlocks
    const unlockRes = await app.request(
      `/api/admin/users/${created.user.id}/unlock`,
      {
        method: 'POST',
        headers: { cookie: modLogin.cookie }
      },
      env
    );
    expect(unlockRes.status).toBe(200);

    // Can now log in with initialPin and change it
    const valLogin = await loginAs('9880000011', created.initialPin, '10.0.0.3');
    expect(valLogin.res.status).toBe(200);
    await app.request(
      '/api/auth/change-pin',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: valLogin.cookie },
        body: JSON.stringify({ currentPin: created.initialPin, newPin: '778899' })
      },
      env
    );

    // Verify valuator session works for /api/auth/me
    const meBeforeReset = await app.request('/api/auth/me', { headers: { cookie: valLogin.cookie } }, env);
    expect(meBeforeReset.status).toBe(200);

    // Valuator is blocked from moderator endpoints (RBAC)
    const rbacRes = await app.request('/api/admin/users', { headers: { cookie: valLogin.cookie } }, env);
    expect(rbacRes.status).toBe(403);

    // Moderator resets valuator PIN -> must revoke existing session immediately
    const resetRes = await app.request(
      `/api/admin/users/${created.user.id}/reset-pin`,
      {
        method: 'POST',
        headers: { cookie: modLogin.cookie }
      },
      env
    );
    expect(resetRes.status).toBe(200);
    const resetBody = (await resetRes.json()) as { initialPin: string };
    expect(resetBody.initialPin).toMatch(/^\d{6}$/);

    const meAfterReset = await app.request('/api/auth/me', { headers: { cookie: valLogin.cookie } }, env);
    expect(meAfterReset.status).toBe(401);

    // Audit log recorded events
    const logs = await env.DB.prepare('SELECT action FROM audit_log ORDER BY created_at ASC').all<{ action: string }>();
    const actions = logs.results.map((r) => r.action);
    expect(actions).toContain('account_locked');
    expect(actions).toContain('user_unlocked');
    expect(actions).toContain('pin_reset');
    expect(modId).toBeTruthy();
  }, 15_000);

  it('rate-limits login attempts by IP address after 20 failed tries', async () => {
    for (let i = 0; i < 20; i++) {
      const attempt = await loginAs(`91111111${String(i).padStart(2, '0')}`, '123456', '203.0.113.99');
      expect(attempt.res.status).toBe(401);
    }

    const blocked = await loginAs('9111111199', '123456', '203.0.113.99');
    expect(blocked.res.status).toBe(429);
    expect(blocked.res.headers.get('retry-after')).toBeTruthy();

    // Different IP is unaffected
    const otherIp = await loginAs('9111111199', '123456', '203.0.113.100');
    expect(otherIp.res.status).toBe(401);
  }, 15_000);

  it('blocks scan_team and reviewer from admin routes and revokes sessions on deactivation', async () => {
    await seedModerator('9000000001', '123456', 0);
    const modLogin = await loginAs('9000000001', '123456', '10.0.0.10');

    for (const role of ['scan_team', 'reviewer'] as const) {
      const mobile = role === 'scan_team' ? '9770000001' : '9770000002';
      const created = await app.request(
        '/api/admin/users',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: modLogin.cookie },
          body: JSON.stringify({ name: `User ${role}`, mobile, role })
        },
        env
      );
      const { user, initialPin } = (await created.json()) as { user: { id: string }; initialPin: string };
      const uLogin = await loginAs(mobile, initialPin, '10.0.0.11');
      await app.request(
        '/api/auth/change-pin',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: uLogin.cookie },
          body: JSON.stringify({ currentPin: initialPin, newPin: '445566' })
        },
        env
      );

      const adminCheck = await app.request('/api/admin/users', { headers: { cookie: uLogin.cookie } }, env);
      expect(adminCheck.status).toBe(403);

      // Deactivate user -> session immediately rejected
      const deactivateRes = await app.request(
        `/api/admin/users/${user.id}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: modLogin.cookie },
          body: JSON.stringify({ active: false })
        },
        env
      );
      expect(deactivateRes.status).toBe(200);

      const meAfterDeactivate = await app.request('/api/auth/me', { headers: { cookie: uLogin.cookie } }, env);
      expect(meAfterDeactivate.status).toBe(401);
    }
  }, 15_000);

  it('previews Excel user imports and blocks entire batch if any row has an error', async () => {
    await seedModerator('9000000001', '123456', 0);
    const { cookie } = await loginAs('9000000001', '123456');

    const badRows = [
      { rowNumber: 2, name: 'Dr. Anita', mobile: '9845000001' },
      { rowNumber: 3, name: 'X', mobile: '12345' }, // invalid name & mobile
      { rowNumber: 4, name: 'Dr. Duplicate', mobile: '9845000001' } // duplicate in file
    ];

    const previewRes = await app.request(
      '/api/admin/users/import/preview',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ role: 'valuator', rows: badRows })
      },
      env
    );
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as {
      valid: boolean;
      errorCount: number;
      rows: Array<{ errors: string[] }>;
    };
    expect(previewBody.valid).toBe(false);
    expect(previewBody.errorCount).toBe(3);

    // Commit with errors must reject and insert zero users
    const badCommitRes = await app.request(
      '/api/admin/users/import/commit',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ role: 'valuator', rows: badRows })
      },
      env
    );
    expect(badCommitRes.status).toBe(400);

    const countBefore = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM users').first<{ cnt: number }>();
    expect(countBefore?.cnt).toBe(1); // Only moderator

    // Now commit clean batch
    const goodRows = [
      { rowNumber: 2, name: 'Dr. Anita Patil', mobile: '9845000001' },
      { rowNumber: 3, name: 'Dr. Kiran Gowda', mobile: '9845000002' }
    ];
    const goodCommitRes = await app.request(
      '/api/admin/users/import/commit',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ role: 'valuator', rows: goodRows })
      },
      env
    );
    expect(goodCommitRes.status).toBe(201);
    const commitBody = (await goodCommitRes.json()) as {
      created: Array<{ user: { mobile: string; role: string }; initialPin: string }>;
    };
    expect(commitBody.created).toHaveLength(2);
    expect(commitBody.created[0]?.user.role).toBe('valuator');
    expect(commitBody.created[0]?.initialPin).toMatch(/^\d{6}$/);

    // Newly imported valuator can log in with returned initialPin
    const importedLogin = await loginAs('9845000001', commitBody.created[0]!.initialPin, '10.0.0.5');
    expect(importedLogin.res.status).toBe(200);
  });
});
