import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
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
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function createSession(db: DB, userId: number): string {
  const token = randomBytes(32).toString('hex');
  const expires = new Date(now().getTime() + SESSION_HOURS * 3600_000).toISOString();
  run(db, 'INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?,?,?,?)', sha256(token), userId, expires, nowIso());
  return token;
}
export const destroySession = (db: DB, token: string) => run(db, 'DELETE FROM sessions WHERE id = ?', sha256(token));

export function cookieOptions() {
  return { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', maxAge: SESSION_HOURS * 3600_000, path: '/' };
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const USER_SQL = `SELECT u.id, u.email, u.role, u.full_name, s.id AS student_id
  FROM users u LEFT JOIN students s ON s.user_id = u.id WHERE u.id = ? AND u.is_active = 1`;

export function loadUser(db: DB, id: number): AuthUser | undefined {
  return get<AuthUser>(db, USER_SQL, id);
}

/** Resolves req.user from session cookie or (for /api/tools) Bearer API token. Never throws. */
export function authenticate(db: DB) {
  return (req: Request, res: Response, next: NextFunction) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) {
      const s = get<{ user_id: number; expires_at: string }>(db, 'SELECT user_id, expires_at FROM sessions WHERE id = ?', sha256(token));
      if (s && s.expires_at > nowIso()) {
        const user = loadUser(db, s.user_id);
        if (user) {
          req.user = user; req.authVia = 'session';
          // sliding expiration
          const expires = new Date(now().getTime() + SESSION_HOURS * 3600_000).toISOString();
          run(db, 'UPDATE sessions SET expires_at = ? WHERE id = ?', expires, sha256(token));
          res.cookie(COOKIE, token, cookieOptions());
        }
      } else if (s) {
        destroySession(db, token);
      }
    }
    const authz = req.headers.authorization;
    if (!req.user && authz?.startsWith('Bearer ') && req.originalUrl.startsWith('/api/tools')) {
      const row = get<{ id: number; user_id: number }>(db, 'SELECT id, user_id FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL', sha256(authz.slice(7).trim()));
      if (row) {
        const user = loadUser(db, row.user_id);
        if (user && user.role !== 'student') {
          req.user = user; req.authVia = 'token';
          run(db, 'UPDATE api_tokens SET last_used_at = ? WHERE id = ?', nowIso(), row.id);
        }
      }
    }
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
  if (safe || req.headers['x-requested-with'] === 'crm' || req.headers.authorization?.startsWith('Bearer ')) return next();
  next(new HttpError(403, 'csrf', 'Запрос отклонён (CSRF)'));
};

// ---- In-memory rate limiter ----
export function rateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return {
    check(key: string) {
      const t = Date.now();
      const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
      hits.set(key, arr);
      if (arr.length >= limit) throw new HttpError(429, 'rate_limited', 'Слишком много запросов. Попробуйте позже.');
    },
    hit(key: string) { const arr = hits.get(key) || []; arr.push(Date.now()); hits.set(key, arr); },
    reset(key: string) { hits.delete(key); },
  };
}
