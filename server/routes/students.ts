import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { all, get, run, nowIso, audit, normPhone, now, type DB } from '../db.ts';
import { h, str, int, dateStr, idParam, notFound, badRequest } from '../http.ts';
import { requireAuth, requirePerm } from '../auth.ts';
import { can, studentScope, assertStudentVisible, assertFinanceVisible } from '../rbac.ts';
import { botUsername, parentInvite } from '../telegram/bot.ts';
import { allBalances, balanceOf, ledger } from '../services/billing.ts';

export function studentRoutes(db: DB) {
  const r = Router();

  r.get('/students', requireAuth, h(async (req) => {
    const user = req.user!;
    const q = str(req.query, 'q'), group = int(req.query, 'group_id'), debtOnly = str(req.query, 'debt') === '1';
    const where: string[] = [], params: unknown[] = [];
    if (q) { where.push('(lower(s.full_name) LIKE ? OR s.phone_norm LIKE ?)'); params.push(`%${q.toLowerCase()}%`, `%${q.replace(/\D/g, '') || '~'}%`); }
    if (group) { where.push("s.id IN (SELECT student_id FROM enrollments WHERE group_id = ? AND status = 'active')"); params.push(group); }
    let rows = await all<any>(db, `SELECT s.id, s.full_name, s.phone, s.email, s.created_at,
        (SELECT GROUP_CONCAT(g.name, ', ') FROM enrollments e JOIN groups g ON g.id = e.group_id WHERE e.student_id = s.id AND e.status = 'active') AS groups
      FROM students s ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.full_name`, ...params);
    const scope = await studentScope(db, user);
    if (scope) rows = rows.filter((s) => scope.includes(s.id));
    const contacts = can(user, 'students.contacts');
    const finance = can(user, 'finance.read');
    const bal = finance ? new Map((await allBalances(db)).map((b) => [b.student_id, b])) : null;
    rows = rows.map((s) => {
      const out: any = { id: s.id, full_name: s.full_name, groups: s.groups || '' };
      if (contacts) Object.assign(out, { phone: s.phone, email: s.email, created_at: s.created_at });
      if (bal) { const b = bal.get(s.id)!; Object.assign(out, { balance: b.balance, debt: b.debt }); }
      return out;
    });
    if (debtOnly && finance) rows = rows.filter((s) => s.debt > 0);
    return rows;
  }));

  r.post('/students', requirePerm('students.write'), h(async (req) => {
    const b = req.body;
    const phone = str(b, 'phone', { required: true, max: 30 })!;
    const pn = normPhone(phone);
    if (pn.length < 9) throw badRequest('Укажите корректный номер телефона', { field: 'phone' });
    const id = (await run(db, 'INSERT INTO students (full_name, phone, phone_norm, email, birth_date, parent_name, parent_phone, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      str(b, 'full_name', { required: true, max: 120 }), phone, pn, str(b, 'email', { max: 200 }), dateStr(b, 'birth_date'),
      str(b, 'parent_name', { max: 120 }), str(b, 'parent_phone', { max: 30 }), str(b, 'notes', { max: 2000 }) || '', nowIso())).id;
    await audit(db, req.user!.id, 'student.create', 'students', id);
    return { id };
  }));

  r.get('/students/:id', requireAuth, h(async (req) => {
    const id = idParam(req.params.id), user = req.user!;
    await assertStudentVisible(db, user, id);
    const s = (await get<any>(db, 'SELECT * FROM students WHERE id = ?', id))!;
    const enrollments = await all(db, `SELECT e.id, e.status, e.joined_at, e.left_at, g.id AS group_id, g.name AS group_name, c.name AS course, c.monthly_price,
        u.full_name AS teacher, g.days, g.start_time, g.end_time
      FROM enrollments e JOIN groups g ON g.id = e.group_id JOIN courses c ON c.id = g.course_id JOIN users u ON u.id = g.teacher_id
      WHERE e.student_id = ? ORDER BY e.status, e.joined_at DESC`, id);
    const out: any = { id: s.id, full_name: s.full_name, enrollments };
    if (can(user, 'students.contacts') || user.student_id === id)
      Object.assign(out, { phone: s.phone, email: s.email, birth_date: s.birth_date, parent_name: s.parent_name, parent_phone: s.parent_phone, created_at: s.created_at, has_account: !!s.user_id });
    if (can(user, 'students.contacts')) out.notes = s.notes; // staff notes: never shown to the student
    if (can(user, 'finance.read') || user.student_id === id) out.balance = await balanceOf(db, id);
    const lead = await get(db, 'SELECT id FROM leads WHERE student_id = ?', id);
    if (lead && can(user, 'leads.read')) out.lead_id = lead.id;
    return out;
  }));

  r.patch('/students/:id', requirePerm('students.write'), h(async (req) => {
    const id = idParam(req.params.id), b = req.body;
    const s = await get<any>(db, 'SELECT * FROM students WHERE id = ?', id);
    if (!s) throw notFound('Студент не найден');
    const phone = str(b, 'phone', { max: 30 });
    await run(db, 'UPDATE students SET full_name=?, phone=?, phone_norm=?, email=?, birth_date=?, parent_name=?, parent_phone=?, notes=? WHERE id=?',
      str(b, 'full_name', { max: 120 }) ?? s.full_name, phone ?? s.phone, phone ? normPhone(phone) : s.phone_norm,
      b.email !== undefined ? str(b, 'email', { max: 200 }) : s.email, b.birth_date !== undefined ? dateStr(b, 'birth_date') : s.birth_date,
      b.parent_name !== undefined ? str(b, 'parent_name', { max: 120 }) : s.parent_name, b.parent_phone !== undefined ? str(b, 'parent_phone', { max: 30 }) : s.parent_phone,
      b.notes !== undefined ? (str(b, 'notes', { max: 2000 }) ?? '') : s.notes, id);
    await audit(db, req.user!.id, 'student.update', 'students', id);
    return { ok: true };
  }));

  r.get('/students/:id/ledger', requireAuth, h(async (req) => {
    const id = idParam(req.params.id);
    await assertFinanceVisible(db, req.user!, id);
    return await ledger(db, id);
  }));

  r.get('/students/:id/attendance', requireAuth, h(async (req) => {
    const id = idParam(req.params.id), user = req.user!;
    await assertStudentVisible(db, user, id);
    let rows = await all<any>(db, `SELECT l.date, g.id AS group_id, g.name AS group_name, a.status FROM attendance a JOIN lessons l ON l.id = a.lesson_id
      JOIN groups g ON g.id = l.group_id WHERE a.student_id = ? ORDER BY l.date DESC LIMIT 200`, id);
    if (user.role === 'teacher') { const mine = new Set((await all<any>(db, 'SELECT id FROM groups WHERE teacher_id = ?', user.id)).map((g) => g.id)); rows = rows.filter((r) => mine.has(r.group_id)); }
    const p = rows.filter((r) => r.status === 'present').length, a = rows.filter((r) => r.status === 'absent').length;
    return { rows, present: p, absent: a, excused: rows.length - p - a, rate: p + a ? Math.round((p / (p + a)) * 100) : null };
  }));

  // ---- parents & Telegram link codes (M8) ----
  r.get('/students/:id/parents', requirePerm('parents.manage'), h(async (req) => {
    const rows = await all<any>(db, 'SELECT id, full_name, phone, linked_at, link_code, link_code_expires_at, telegram_chat_id IS NOT NULL AS linked FROM parents WHERE student_id = ?', idParam(req.params.id));
    const active = (p: any) => p.link_code && p.link_code_expires_at > nowIso();
    const bot = rows.some(active) ? await botUsername() : null;
    return rows.map(({ link_code, link_code_expires_at, ...p }) => ({ ...p, invite: active({ link_code, link_code_expires_at }) ? parentInvite(link_code, link_code_expires_at, bot) : null }));
  }));
  r.post('/students/:id/parents', requirePerm('parents.manage'), h(async (req) => {
    const sid = idParam(req.params.id);
    if (!await get(db, 'SELECT id FROM students WHERE id = ?', sid)) throw notFound('Студент не найден');
    const id = (await run(db, 'INSERT INTO parents (student_id, full_name, phone, created_at) VALUES (?,?,?,?)', sid,
      str(req.body, 'full_name', { required: true, max: 120 }), str(req.body, 'phone', { max: 30 }), nowIso())).id;
    return { id };
  }));
  r.post('/parents/:id/link-code', requirePerm('parents.manage'), h(async (req) => {
    const id = idParam(req.params.id);
    if (!await get(db, 'SELECT id FROM parents WHERE id = ?', id)) throw notFound();
    const code = randomBytes(4).toString('hex').toUpperCase();
    const exp = new Date(now().getTime() + 72 * 3600_000).toISOString();
    await run(db, 'UPDATE parents SET link_code = ?, link_code_expires_at = ? WHERE id = ?', code, exp, id);
    await audit(db, req.user!.id, 'parent.link_code', 'parents', id);
    return parentInvite(code, exp, await botUsername());
  }));

  return r;
}
