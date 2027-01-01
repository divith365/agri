const WINDOW_SECONDS = 15 * 60; // 15 minutes
const MAX_FAILED_ATTEMPTS_PER_IP = 20;

export interface RateLimitStatus {
  allowed: boolean;
  retryAfterSeconds: number;
}

export async function checkLoginIpRateLimit(
  db: D1Database,
  ip: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<RateLimitStatus> {
  const key = `ip:${ip}`;
  const row = await db
    .prepare('SELECT window_start, attempts FROM login_rate_limits WHERE key = ?')
    .bind(key)
    .first<{ window_start: number; attempts: number }>();

  if (!row) {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  const elapsed = nowSeconds - row.window_start;
  if (elapsed >= WINDOW_SECONDS) {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (row.attempts >= MAX_FAILED_ATTEMPTS_PER_IP) {
    return { allowed: false, retryAfterSeconds: Math.max(1, WINDOW_SECONDS - elapsed) };
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

export async function recordFailedLoginIp(
  db: D1Database,
  ip: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<void> {
  const key = `ip:${ip}`;
  const row = await db
    .prepare('SELECT window_start, attempts FROM login_rate_limits WHERE key = ?')
    .bind(key)
    .first<{ window_start: number; attempts: number }>();

  if (!row || nowSeconds - row.window_start >= WINDOW_SECONDS) {
    await db
      .prepare(
        `INSERT INTO login_rate_limits (key, window_start, attempts)
         VALUES (?, ?, 1)
         ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, attempts = 1`
      )
      .bind(key, nowSeconds)
      .run();
    return;
  }

  await db
    .prepare('UPDATE login_rate_limits SET attempts = attempts + 1 WHERE key = ?')
    .bind(key)
    .run();
}
