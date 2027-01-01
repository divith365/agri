import { Hono } from 'hono';
import type { AppEnv } from './env';
import { adminRoutes } from './routes/admin';
import { authRoutes } from './routes/auth';
import { notificationRoutes } from './routes/notifications';
import { reportRoutes } from './routes/reports';
import { reviewRoutes } from './routes/review';
import { scanRoutes } from './routes/scan';
import { valuationRoutes } from './routes/valuation';

export function createApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('/api/*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'same-origin');
    c.header('Cache-Control', 'no-store');
  });

  app.get('/api/health', async (c) => {
    await c.env.DB.prepare('SELECT 1').first();
    return c.json({ ok: true, environment: c.env.ENVIRONMENT ?? 'development' });
  });

  app.route('/api/auth', authRoutes);
  app.route('/api/admin', adminRoutes);
  app.route('/api/scan', scanRoutes);
  app.route('/api/valuation', valuationRoutes);
  app.route('/api/review', reviewRoutes);
  app.route('/api/notifications', notificationRoutes);
  app.route('/api/reports', reportRoutes);

  app.all('/api/*', (c) => {
    return c.json({ error: 'API route not found' }, 404);
  });

  return app;
}

export const app = createApp();
