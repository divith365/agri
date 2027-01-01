import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv } from '../env';

export const SESSION_COOKIE_NAME = 'agri_session';
export const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 hours

function shouldUseSecureCookie(c: Context<AppEnv>): boolean {
  try {
    const url = new URL(c.req.url);
    if (url.protocol === 'https:') return true;
  } catch {
    // Ignore parse error and fall back to ENVIRONMENT check
  }
  return c.env.ENVIRONMENT === 'production' || c.env.ENVIRONMENT === 'preview';
}

export function getSessionCookie(c: Context<AppEnv>): string | undefined {
  return getCookie(c, SESSION_COOKIE_NAME);
}

export function setSessionCookie(c: Context<AppEnv>, token: string): void {
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: shouldUseSecureCookie(c),
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS
  });
}

export function clearSessionCookie(c: Context<AppEnv>): void {
  deleteCookie(c, SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: shouldUseSecureCookie(c),
    sameSite: 'Lax',
    path: '/'
  });
}
