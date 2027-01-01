import type { Context, MiddlewareHandler } from 'hono';
import type { Role } from '@agri/shared';
import type { AppEnv } from '../env';
import { clearSessionCookie, getSessionCookie } from '../lib/cookies';
import { hashSessionToken } from '../lib/crypto';

export function getClientIp(c: Context<AppEnv>): string {
  const cfIp = c.req.header('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const xff = c.req.header('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  return '127.0.0.1';
}

interface SessionUserRow {
  session_id: string;
  expires_at: string;
  user_id: string;
  name: string;
  mobile: string;
  role: Role;
  must_change_pin: number;
  active: number;
  locked: number;
}

export function requireAuth(options?: { allowMustChangePin?: boolean }): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('clientIp', getClientIp(c));
    const token = getSessionCookie(c);
    if (!token) {
      return c.json({ error: 'Authentication required' }, 401);
    }

    const tokenHash = await hashSessionToken(token);
    const row = await c.env.DB.prepare(
      `SELECT s.id AS session_id, s.expires_at, u.id AS user_id, u.name, u.mobile, u.role,
              u.must_change_pin, u.active, u.locked
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
      .bind(tokenHash)
      .first<SessionUserRow>();

    if (!row) {
      clearSessionCookie(c);
      return c.json({ error: 'Invalid or expired session' }, 401);
    }

    if (Date.parse(row.expires_at) <= Date.now()) {
      await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(row.session_id).run();
      clearSessionCookie(c);
      return c.json({ error: 'Session expired' }, 401);
    }

    if (row.active !== 1) {
      await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.user_id).run();
      clearSessionCookie(c);
      return c.json({ error: 'Account is deactivated' }, 403);
    }

    if (row.locked === 1) {
      clearSessionCookie(c);
      return c.json({ error: 'Account is locked' }, 423);
    }

    if (row.must_change_pin === 1 && !options?.allowMustChangePin) {
      return c.json(
        { error: 'Initial PIN must be changed before accessing this resource', code: 'MUST_CHANGE_PIN' },
        403
      );
    }

    c.set('sessionId', row.session_id);
    c.set('user', {
      id: row.user_id,
      name: row.name,
      mobile: row.mobile,
      role: row.role,
      mustChangePin: row.must_change_pin === 1
    });

    await next();
  };
}
