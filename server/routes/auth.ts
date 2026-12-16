import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { all, get, run, tx, audit, nowIso, now, type DB } from '../db.ts';
import { h, str, oneOf, badRequest, conflict, notFound, idParam, HttpError } from '../http.ts';
import { createSession, cookieOptions, COOKIE, verifyLogin, verifyPassword, hashPassword, revokeSession, requireAuth, requirePerm, rateLimiter, sha256, loadUser } from '../auth.ts';
import { permissionsOf, ROLES } from '../rbac.ts';

export function authRoutes(db: DB) {
  const r = Router();
  const loginLimiter = rateLimiter(db, 'login', 10, 15 * 60_000);
  const loginIpLimiter = rateLimiter(db, 'login-ip', 50, 15 * 60_000); // one password against many e-mails
  const passwordLimiter = rateLimiter(db, 'password', 10, 15 * 60_000);
  const TOKEN_DAYS = 90;

  r.post('/auth/login', h(async (req, res) => {
    const email = (str(req.body, 'email', { required: true, max: 200 }) || '').toLowerCase();
    const password = str(req.body, 'password', { required: true, max: 200 })!;
    const key = `${req.ip}|${email}`;
    // attempts are counted up front and given back on success, so only failures use up the limit
    const releaseIp = await loginIpLimiter.take(String(req.ip));
    await loginLimiter.take(key).catch(async (e) => { await releaseIp(); throw e; });
    const u = await get(db, 'SELECT id, password_hash, is_active FROM users WHERE email = ?', email);
    if (!verifyLogin(password, u?.password_hash) || !u?.is_active) {
      // the typed e-mail is logged only for a known account: people sometimes type a password there
      await audit(db, null, 'auth.failed', 'users', u?.id ?? null, u ? { email } : {});
      throw new HttpError(401, 'invalid_credentials', 'Неверный e-mail или пароль');
    }
    await Promise.all([releaseIp(), loginLimiter.reset(key)]);
    const token = await createSession(db, u.id);
    res.cookie(COOKIE, token, cookieOptions());
    const user = (await loadUser(db, u.id))!;
    return { user, permissions: permissionsOf(user.role) };
  }));

  r.post('/auth/logout', h(async (req, res) => {
    if (req.sessionId) await revokeSession(db, req.sessionId);
    res.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  }));

  r.get('/auth/me', requireAuth, h(async (req) => ({ user: req.user, permissions: permissionsOf(req.user!.role) })));

  r.post('/auth/password', requireAuth, h(async (req, res) => {
    const current = str(req.body, 'current', { required: true, max: 200 })!;
    const next = str(req.body, 'next', { required: true, min: 8, max: 200 })!;
    const release = await passwordLimiter.take(String(req.user!.id));
    const u = (await get(db, 'SELECT password_hash FROM users WHERE id = ?', req.user!.id))!;
    if (!verifyPassword(current, u.password_hash)) throw badRequest('Текущий пароль неверен', { field: 'current' });
    await release();
    const hash = hashPassword(next);
    await tx(db, async (db) => {
      await run(db, 'UPDATE users SET password_hash = ?, pw_version = pw_version + 1 WHERE id = ?', hash, req.user!.id);
      const tokens = await run(db, 'UPDATE api_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso(), req.user!.id);
      await audit(db, req.user!.id, 'user.password', 'users', req.user!.id, { tokens_revoked: tokens.changes });
    });
    res.cookie(COOKIE, await createSession(db, req.user!.id), cookieOptions()); // other sessions are invalidated by pw_version + 1
    return { ok: true };
  }));

  // ---- users (admin) ----
  r.get('/users', requirePerm('users.manage'), h(async () =>
    await all(db, 'SELECT u.id, u.email, u.role, u.full_name, u.phone, u.is_active, u.created_at, s.id AS student_id FROM users u LEFT JOIN students s ON s.user_id = u.id ORDER BY u.role, u.full_name')));

  r.get('/staff', requireAuth, h(async () =>
    await all(db, "SELECT id, full_name, role FROM users WHERE role IN ('admin','manager','teacher') AND is_active = 1 ORDER BY full_name")));

  r.post('/users', requirePerm('users.manage'), h(async (req) => {
    const email = str(req.body, 'email', { required: true, max: 200 })!.toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw badRequest('Некорректный e-mail', { field: 'email' });
    const role = oneOf(req.body, 'role', ROLES, { required: true })!;
    const full_name = str(req.body, 'full_name', { required: true, max: 120 })!;
    const password = str(req.body, 'password', { min: 8, max: 200 }) || randomBytes(6).toString('base64url');
    if (await get(db, 'SELECT id FROM users WHERE email = ?', email)) throw conflict('Пользователь с таким e-mail уже есть');
    const id = (await run(db, 'INSERT INTO users (email, password_hash, role, full_name, phone, created_at) VALUES (?,?,?,?,?,?)',
      email, hashPassword(password), role, full_name, str(req.body, 'phone', { max: 30 }), nowIso())).id;
    const studentId = req.body.student_id ? Number(req.body.student_id) : null;
    if (role === 'student' && studentId) {
      const s = await get(db, 'SELECT user_id FROM students WHERE id = ?', studentId);
      if (!s) throw notFound('Студент не найден');
      if (s.user_id) throw conflict('У студента уже есть учётная запись');
      await run(db, 'UPDATE students SET user_id = ? WHERE id = ?', id, studentId);
    }
    await audit(db, req.user!.id, 'user.create', 'users', id, { email, role });
    return { id, password: req.body.password ? undefined : password };
  }));

  r.patch('/users/:id', requirePerm('users.manage'), h(async (req) => {
    const id = idParam(req.params.id);
    const u = await get(db, 'SELECT * FROM users WHERE id = ?', id);
    if (!u) throw notFound();
    const role = oneOf(req.body, 'role', ROLES) ?? u.role;
    const isActive = req.body.is_active === undefined ? u.is_active : req.body.is_active ? 1 : 0;
    if (id === req.user!.id && (role !== u.role || !isActive)) throw badRequest('Нельзя изменить роль или деактивировать себя');
    await run(db, 'UPDATE users SET full_name = ?, phone = ?, role = ?, is_active = ? WHERE id = ?',
      str(req.body, 'full_name', { max: 120 }) ?? u.full_name, str(req.body, 'phone', { max: 30 }) ?? u.phone, role, isActive, id);
    await audit(db, req.user!.id, 'user.update', 'users', id, { role, is_active: isActive });
    return { ok: true };
  }));

  // ---- personal API tokens (MCP) ----
  r.get('/me/tokens', requirePerm('tokens.manage'), h(async (req) =>
    await all(db, 'SELECT id, name, created_at, last_used_at, revoked_at, expires_at FROM api_tokens WHERE user_id = ? ORDER BY id DESC', req.user!.id)));
  r.post('/me/tokens', requirePerm('tokens.manage'), h(async (req) => {
    const name = str(req.body, 'name', { required: true, max: 60 })!;
    const token = 'pwc_' + randomBytes(24).toString('hex');
    const id = (await run(db, 'INSERT INTO api_tokens (user_id, name, token_hash, created_at, expires_at) VALUES (?,?,?,?,?)', req.user!.id, name, sha256(token), nowIso(),
      new Date(now().getTime() + TOKEN_DAYS * 86400_000).toISOString())).id;
    await audit(db, req.user!.id, 'token.create', 'api_tokens', id, { name });
    return { id, token };
  }));
  r.delete('/me/tokens/:id', requirePerm('tokens.manage'), h(async (req) => {
    const id = idParam(req.params.id);
    const res = await run(db, 'UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL', nowIso(), id, req.user!.id);
    if (!res.changes) throw notFound();
    await audit(db, req.user!.id, 'token.revoke', 'api_tokens', id);
    return { ok: true };
  }));

  r.get('/audit', requirePerm('audit.read'), h(async () =>
    await all(db, `SELECT a.*, u.full_name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 200`)));
  return r;
}
