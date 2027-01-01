import { Hono } from 'hono';
import { isValidMobile, isValidPin, normalizeMobile, type Role } from '@agri/shared';
import type { AppEnv } from '../env';
import { writeAuditLog } from '../lib/audit';
import { clearSessionCookie, SESSION_TTL_SECONDS, setSessionCookie } from '../lib/cookies';
import { generateSessionToken, hashPin, hashSessionToken, verifyPin } from '../lib/crypto';
import { checkLoginIpRateLimit, recordFailedLoginIp } from '../lib/rateLimit';
import { getClientIp, requireAuth } from '../middleware/auth';

const MAX_FAILED_ATTEMPTS = 5;

interface UserAuthRow {
  id: string;
  name: string;
  mobile: string;
  role: Role;
  pin_hash: string;
  failed_attempts: number;
  locked: number;
  must_change_pin: number;
  active: number;
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/login', async (c) => {
  if (!c.env.PIN_SECRET) {
    return c.json({ error: 'Server PIN_SECRET is not configured' }, 500);
  }

  const clientIp = getClientIp(c);
  const rateStatus = await checkLoginIpRateLimit(c.env.DB, clientIp);
  if (!rateStatus.allowed) {
    c.header('Retry-After', String(rateStatus.retryAfterSeconds));
    return c.json(
      { error: 'Too many failed login attempts from this IP. Please try again later.' },
      429
    );
  }

  let body: { mobile?: unknown; pin?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const rawMobile = typeof body.mobile === 'string' ? body.mobile : '';
  const pin = typeof body.pin === 'string' ? body.pin.trim() : '';

  if (!isValidMobile(rawMobile) || !isValidPin(pin)) {
    return c.json({ error: 'Enter a valid 10-digit mobile number and 6-digit PIN' }, 400);
  }

  const mobile = normalizeMobile(rawMobile);
  const user = await c.env.DB.prepare(
    `SELECT id, name, mobile, role, pin_hash, failed_attempts, locked, must_change_pin, active
     FROM users
     WHERE mobile = ?`
  )
    .bind(mobile)
    .first<UserAuthRow>();

  if (!user) {
    await recordFailedLoginIp(c.env.DB, clientIp);
    await writeAuditLog(c.env.DB, {
      userId: null,
      action: 'login_failed',
      entity: 'user',
      entityId: mobile,
      detail: { reason: 'unknown_mobile' },
      ipAddress: clientIp
    });
    return c.json({ error: 'Invalid mobile number or PIN' }, 401);
  }

  if (user.active !== 1) {
    await writeAuditLog(c.env.DB, {
      userId: user.id,
      action: 'login_blocked_inactive',
      entity: 'user',
      entityId: user.id,
      ipAddress: clientIp
    });
    return c.json({ error: 'Account is deactivated. Contact the moderator.' }, 403);
  }

  if (user.locked === 1) {
    await writeAuditLog(c.env.DB, {
      userId: user.id,
      action: 'login_blocked_locked',
      entity: 'user',
      entityId: user.id,
      ipAddress: clientIp
    });
    return c.json(
      { error: 'Account is locked. Contact the moderator to unlock and reset your PIN.' },
      423
    );
  }

  const valid = await verifyPin(pin, user.pin_hash, c.env.PIN_SECRET);
  if (!valid) {
    const nextFailed = user.failed_attempts + 1;
    const shouldLock = nextFailed >= MAX_FAILED_ATTEMPTS ? 1 : 0;

    await c.env.DB.prepare(
      `UPDATE users
       SET failed_attempts = ?, locked = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`
    )
      .bind(nextFailed, shouldLock, user.id)
      .run();

    await recordFailedLoginIp(c.env.DB, clientIp);
    await writeAuditLog(c.env.DB, {
      userId: user.id,
      action: shouldLock ? 'account_locked' : 'login_failed',
      entity: 'user',
      entityId: user.id,
      detail: { failedAttempts: nextFailed },
      ipAddress: clientIp
    });

    if (shouldLock) {
      return c.json(
        { error: 'Account locked after 5 failed attempts. Contact the moderator.' },
        423
      );
    }
    return c.json({ error: 'Invalid mobile number or PIN' }, 401);
  }

  const sessionToken = generateSessionToken();
  const tokenHash = await hashSessionToken(sessionToken);
  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();

  const batchStmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at, ip_address)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(sessionId, user.id, tokenHash, expiresAt, clientIp),
    c.env.DB.prepare(
      `INSERT INTO audit_log (id, user_id, action, entity, entity_id, detail, ip_address)
       VALUES (?, ?, 'login_success', 'session', ?, '{}', ?)`
    ).bind(crypto.randomUUID(), user.id, sessionId, clientIp)
  ];

  if (user.failed_attempts > 0) {
    batchStmts.unshift(
      c.env.DB.prepare(
        `UPDATE users
         SET failed_attempts = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`
      ).bind(user.id)
    );
  }

  await c.env.DB.batch(batchStmts);

  setSessionCookie(c, sessionToken);
  return c.json({
    user: {
      id: user.id,
      name: user.name,
      mobile: user.mobile,
      role: user.role,
      mustChangePin: user.must_change_pin === 1
    }
  });
});

authRoutes.get('/me', requireAuth({ allowMustChangePin: true }), (c) => {
  return c.json({ user: c.get('user') });
});

authRoutes.post('/logout', requireAuth({ allowMustChangePin: true }), async (c) => {
  const user = c.get('user');
  const sessionId = c.get('sessionId');
  const clientIp = c.get('clientIp');

  await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
  await writeAuditLog(c.env.DB, {
    userId: user.id,
    action: 'logout',
    entity: 'session',
    entityId: sessionId,
    ipAddress: clientIp
  });

  clearSessionCookie(c);
  return c.json({ ok: true });
});

authRoutes.post('/change-pin', requireAuth({ allowMustChangePin: true }), async (c) => {
  if (!c.env.PIN_SECRET) {
    return c.json({ error: 'Server PIN_SECRET is not configured' }, 500);
  }

  const user = c.get('user');
  const sessionId = c.get('sessionId');
  const clientIp = c.get('clientIp');

  let body: { currentPin?: unknown; newPin?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const currentPin = typeof body.currentPin === 'string' ? body.currentPin.trim() : '';
  const newPin = typeof body.newPin === 'string' ? body.newPin.trim() : '';

  if (!isValidPin(currentPin) || !isValidPin(newPin)) {
    return c.json({ error: 'Current and new PINs must both be 6 digits' }, 400);
  }

  if (currentPin === newPin) {
    return c.json({ error: 'New PIN must differ from your current PIN' }, 400);
  }

  const row = await c.env.DB.prepare('SELECT pin_hash FROM users WHERE id = ?')
    .bind(user.id)
    .first<{ pin_hash: string }>();

  if (!row) {
    return c.json({ error: 'User not found' }, 404);
  }

  const currentValid = await verifyPin(currentPin, row.pin_hash, c.env.PIN_SECRET);
  if (!currentValid) {
    return c.json({ error: 'Current PIN is incorrect' }, 401);
  }

  const newPinHash = await hashPin(newPin, c.env.PIN_SECRET);

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE users
       SET pin_hash = ?, must_change_pin = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`
    ).bind(newPinHash, user.id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').bind(user.id, sessionId)
  ]);

  await writeAuditLog(c.env.DB, {
    userId: user.id,
    action: 'pin_changed',
    entity: 'user',
    entityId: user.id,
    ipAddress: clientIp
  });

  return c.json({
    ok: true,
    user: {
      ...user,
      mustChangePin: false
    }
  });
});
