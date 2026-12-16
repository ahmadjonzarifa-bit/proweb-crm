import { randomBytes, scryptSync, timingSafeEqual, createHash, createHmac } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { get, run, nowIso, now, type DB } from './db.ts';
import { HttpError, forbidden } from './http.ts';
import { can, type AuthUser, type Permission, type Role } from './rbac.ts';

export const SESSION_HOURS = 12;
export const COOKIE = 'sid';

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}
export function verifyPassword(password: string, stored: string): boolean {
  const [alg, saltHex, keyHex] = stored.split('$');
  if (alg !== 'scrypt' || !saltHex || !keyHex) return false;
  const key = scryptSync(password, Buffer.from(saltHex, 'hex'), 32, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(keyHex, 'hex');
  return expected.length === key.length && timingSafeEqual(expected, key);
}
/** Checked for unknown e-mails so that the answer takes the same time as for a real account. */
let dummyHash: string | null = null;
export const verifyLogin = (password: string, stored: string | undefined) =>
  verifyPassword(password, stored ?? (dummyHash ??= hashPassword(randomBytes(12).toString('hex')))) && !!stored;
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Stateless signed session cookie (works on serverless/multi-instance hosting such as Vercel).
 * Format: v1.<userId>.<expiresMs>.<nonce>.<hmac>. The HMAC also covers users.pw_version (incremented on
 * password change), so a new password invalidates every existing session; deactivated users are rejected on load.
 * pw_version (not the salted hash) keeps tokens valid across serverless instances that seed the DB independently.
 */
let devSecret: string | null = null;
function secret() {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (process.env.NODE_ENV === 'production') throw new Error('SESSION_SECRET (>= 32 chars) is required in production');
  if (!devSecret) { devSecret = randomBytes(32).toString('hex'); console.warn('[auth] SESSION_SECRET not set — using a random per-process secret (dev only)'); }
  return devSecret;
}
const sign = (payload: string, pwVersion: number) => createHmac('sha256', secret()).update(`${payload}|${pwVersion}`).digest('base64url');

/** `sid` is kept when a cookie is refreshed, so that logging out ends the whole session, not only its latest cookie. */
export async function createSession(db: DB, userId: number, sid = randomBytes(9).toString('base64url')): Promise<string> {
  const u = (await get<{ pw_version: number }>(db, 'SELECT pw_version FROM users WHERE id = ?', userId))!;
  const payload = `v1.${userId}.${now().getTime() + SESSION_HOURS * 3600_000}.${sid}`;
  return `${payload}.${sign(payload, u.pw_version)}`;
}

/** Logout: no cookie lives longer than SESSION_HOURS, so the record is needed only that long. */
export async function revokeSession(db: DB, sid: string) {
  const t = now().getTime();
  await run(db, 'DELETE FROM revoked_sessions WHERE expires_at < ?', t);
  await run(db, 'INSERT INTO revoked_sessions (sid, expires_at) VALUES (?,?) ON CONFLICT DO NOTHING', sid, t + SESSION_HOURS * 3600_000);
}

/** Returns user id, session id (and whether the cookie should be refreshed) or null. */
export async function verifySession(db: DB, token: string): Promise<{ userId: number; sid: string; refresh: boolean } | null> {
  const parts = token.split('.');
  if (parts.length !== 5 || parts[0] !== 'v1') return null;
  const [, uid, exp, sid] = parts;
  const userId = Number(uid), expMs = Number(exp);
  if (!Number.isInteger(userId) || !Number.isFinite(expMs) || expMs < now().getTime()) return null;
  const u = await get<{ pw_version: number; revoked: number }>(db, 'SELECT pw_version, EXISTS (SELECT 1 FROM revoked_sessions WHERE sid = ?) AS revoked FROM users WHERE id = ? AND is_active = 1', sid, userId);
  if (!u || u.revoked) return null;
  const expected = Buffer.from(sign(parts.slice(0, 4).join('.'), u.pw_version));
  const got = Buffer.from(parts[4]);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  return { userId, sid, refresh: expMs - now().getTime() < (SESSION_HOURS - 1) * 3600_000 };
}

export function cookieOptions() {
  return { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', maxAge: SESSION_HOURS * 3600_000, path: '/' };
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* malformed cookie = no cookie */ }
  }
  return out;
}

const USER_SQL = `SELECT u.id, u.email, u.role, u.full_name, s.id AS student_id
  FROM users u LEFT JOIN students s ON s.user_id = u.id WHERE u.id = ? AND u.is_active = 1`;

export async function loadUser(db: DB, id: number): Promise<AuthUser | undefined> {
  return await get<AuthUser>(db, USER_SQL, id);
}

/** Resolves req.user from session cookie or (for /api/tools) Bearer API token. Never throws. */
export function authenticate(db: DB) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) {
      const v = await verifySession(db, token);
      const user = v && await loadUser(db, v.userId);
      if (v && user) {
        req.user = user; req.authVia = 'session'; req.sessionId = v.sid;
        if (v.refresh) res.cookie(COOKIE, await createSession(db, user.id, v.sid), cookieOptions()); // sliding expiration
      }
    }
    const authz = req.headers.authorization;
    if (!req.user && authz?.startsWith('Bearer ') && req.originalUrl.startsWith('/api/tools')) {
      const row = await get<{ id: number; user_id: number }>(db, 'SELECT id, user_id FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?', sha256(authz.slice(7).trim()), nowIso());
      if (row) {
        const user = await loadUser(db, row.user_id);
        if (user && user.role !== 'student') {
          req.user = user; req.authVia = 'token';
          await run(db, 'UPDATE api_tokens SET last_used_at = ? WHERE id = ?', nowIso(), row.id);
        }
      }
    }
    } catch (e) { return next(e); }
    next();
  };
}

export const requireAuth = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new HttpError(401, 'unauthorized', 'Требуется вход в систему'));
  next();
};
export const requirePerm = (p: Permission) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new HttpError(401, 'unauthorized', 'Требуется вход в систему'));
  if (!can(req.user, p)) return next(forbidden());
  next();
};
export const requireRole = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new HttpError(401, 'unauthorized', 'Требуется вход в систему'));
  if (!roles.includes(req.user.role)) return next(forbidden());
  next();
};

/** CSRF: mutating API requests must carry X-Requested-With: crm (SPEC §5). Bearer-token calls are exempt. */
export const csrfGuard = (req: Request, _res: Response, next: NextFunction) => {
  const safe = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';
  // Telegram webhook is authenticated by its own secret header (routes/ai.ts)
  if (safe || req.headers['x-requested-with'] === 'crm' || req.headers.authorization?.startsWith('Bearer ') || req.path === '/telegram/webhook') return next();
  next(new HttpError(403, 'csrf', 'Запрос отклонён (CSRF)'));
};

// ---- Rate limiter ----
const RATE_KEEP_MS = 60 * 60_000; // the longest window in use
/**
 * Counters live in the database, so the limit is shared by every serverless instance (SPEC §5).
 * take() records the attempt first and counts afterwards: parallel requests cannot slip past the check.
 */
export function rateLimiter(db: DB, name: string, limit: number, windowMs: number) {
  const hash = (key: string) => sha256(`${name}|${key}`);
  return {
    /** Counts one attempt or throws 429. Call the returned function to give the attempt back. */
    async take(key: string): Promise<() => Promise<void>> {
      const k = hash(key), t = now().getTime();
      const { id } = await run(db, 'INSERT INTO rate_hits (key, at) VALUES (?,?)', k, t);
      const release = async () => { await run(db, 'DELETE FROM rate_hits WHERE id = ?', id); };
      const { n } = (await get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM rate_hits WHERE key = ? AND at > ? AND id <= ?', k, t - windowMs, id))!;
      if (n > limit) { await release(); throw new HttpError(429, 'rate_limited', 'Слишком много запросов. Попробуйте позже.'); }
      if (id % 50 === 0) await run(db, 'DELETE FROM rate_hits WHERE at < ?', t - RATE_KEEP_MS);
      return release;
    },
    async reset(key: string) { await run(db, 'DELETE FROM rate_hits WHERE key = ?', hash(key)); },
  };
}
