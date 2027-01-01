import type { MiddlewareHandler } from 'hono';
import type { Role } from '@agri/shared';
import type { AppEnv } from '../env';

export function requireRole(...allowedRoles: Role[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'Authentication required' }, 401);
    }
    if (!allowedRoles.includes(user.role)) {
      return c.json({ error: 'Forbidden: insufficient permissions' }, 403);
    }
    await next();
  };
}
