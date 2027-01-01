import { Hono } from 'hono';
import type { NotificationDTO } from '@agri/shared';
import type { AppEnv } from '../env';
import { requireAuth } from '../middleware/auth';

export const notificationRoutes = new Hono<AppEnv>();

notificationRoutes.use('*', requireAuth());

notificationRoutes.get('/', async (c) => {
  const actor = c.get('user');
  const rows = await c.env.DB.prepare(
    `SELECT id, user_id, type, booklet_id, message, read_at, created_at
     FROM notifications
     WHERE user_id = ?
     ORDER BY created_at DESC
     LIMIT 50`
  )
    .bind(actor.id)
    .all<{
      id: string;
      user_id: string;
      type: string;
      booklet_id: string | null;
      message: string;
      read_at: string | null;
      created_at: string;
    }>();

  const notifications: NotificationDTO[] = rows.results.map((r) => ({
    id: r.id,
    userId: r.user_id,
    type: r.type,
    bookletId: r.booklet_id,
    message: r.message,
    readAt: r.read_at,
    createdAt: r.created_at
  }));

  const unreadCount = notifications.filter((n) => n.readAt === null).length;
  return c.json({ notifications, unreadCount });
});

notificationRoutes.post('/:id/read', async (c) => {
  const actor = c.get('user');
  await c.env.DB.prepare(
    `UPDATE notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ? AND user_id = ? AND read_at IS NULL`
  )
    .bind(c.req.param('id'), actor.id)
    .run();
  return c.json({ ok: true });
});

notificationRoutes.post('/read-all', async (c) => {
  const actor = c.get('user');
  await c.env.DB.prepare(
    `UPDATE notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE user_id = ? AND read_at IS NULL`
  )
    .bind(actor.id)
    .run();
  return c.json({ ok: true });
});
