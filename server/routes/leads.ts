import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { all, get, run, nowIso, audit, type DB } from '../db.ts';
import { h, str, int, oneOf, idParam, notFound, MAX_AMOUNT } from '../http.ts';
import { requirePerm } from '../auth.ts';
import { createLead, changeStage, addNote, convertLead, findDuplicateStudents, STAGES, ALLOWED, CONVERTIBLE, validatePhone, type Stage } from '../services/leads.ts';
import { METHODS } from '../services/billing.ts';

const LEAD_SQL = `SELECT l.*, c.name AS course, u.full_name AS manager, s.full_name AS student_name
  FROM leads l LEFT JOIN courses c ON c.id = l.course_id LEFT JOIN users u ON u.id = l.manager_id LEFT JOIN students s ON s.id = l.student_id`;

export function leadRoutes(db: DB) {
  const r = Router();
  r.use('/leads', requirePerm('leads.read'));

  r.get('/leads', h(async (req) => {
    const where: string[] = [], params: unknown[] = [];
    const stage = str(req.query, 'stage'), course = int(req.query, 'course_id'), manager = int(req.query, 'manager_id'), source = str(req.query, 'source'), q = str(req.query, 'q');
    if (stage) { where.push('l.stage = ?'); params.push(stage); }
    if (course) { where.push('l.course_id = ?'); params.push(course); }
    if (manager) { where.push('l.manager_id = ?'); params.push(manager); }
    if (source) { where.push('l.source = ?'); params.push(source); }
    if (q) { where.push('(lower(l.full_name) LIKE ? OR l.phone_norm LIKE ?)'); params.push(`%${q.toLowerCase()}%`, `%${q.replace(/\D/g, '') || '~'}%`); }
    return await all(db, `${LEAD_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.updated_at DESC LIMIT 500`, ...params);
  }));

  r.post('/leads', requirePerm('leads.write'), h(async (req) => {
    const id = await createLead(db, {
      full_name: str(req.body, 'full_name', { required: true, max: 120 })!, phone: str(req.body, 'phone', { required: true, max: 30 })!,
      email: str(req.body, 'email', { max: 200 }), course_id: int(req.body, 'course_id'), source: str(req.body, 'source', { max: 40 }) || 'manual',
      manager_id: int(req.body, 'manager_id') ?? req.user!.id, comment: str(req.body, 'comment', { max: 2000 }),
    }, req.user!.id);
    return await get(db, `${LEAD_SQL} WHERE l.id = ?`, id);
  }));

  r.get('/leads/:id', h(async (req) => {
    const lead = await get(db, `${LEAD_SQL} WHERE l.id = ?`, idParam(req.params.id));
    if (!lead) throw notFound('Лид не найден');
    const events = await all(db, 'SELECT e.*, u.full_name AS user_name FROM lead_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.lead_id = ? ORDER BY e.id DESC', lead.id);
    return { ...lead, events, allowed_stages: ALLOWED[lead.stage as Stage], convertible: CONVERTIBLE.includes(lead.stage) && !lead.student_id,
      duplicates: lead.student_id ? [] : await findDuplicateStudents(db, lead.phone_norm) };
  }));

  r.patch('/leads/:id', requirePerm('leads.write'), h(async (req) => {
    const id = idParam(req.params.id);
    const lead = await get(db, 'SELECT * FROM leads WHERE id = ?', id);
    if (!lead) throw notFound('Лид не найден');
    const b = req.body;
    const phone = str(b, 'phone', { max: 30 });
    await run(db, 'UPDATE leads SET full_name = ?, phone = ?, phone_norm = ?, email = ?, course_id = ?, source = ?, manager_id = ?, comment = ?, updated_at = ? WHERE id = ?',
      str(b, 'full_name', { max: 120 }) ?? lead.full_name, phone ?? lead.phone, phone ? validatePhone(phone) : lead.phone_norm,
      b.email !== undefined ? str(b, 'email', { max: 200 }) : lead.email, b.course_id !== undefined ? int(b, 'course_id') : lead.course_id,
      str(b, 'source', { max: 40 }) ?? lead.source, b.manager_id !== undefined ? int(b, 'manager_id') : lead.manager_id,
      b.comment !== undefined ? (str(b, 'comment', { max: 2000 }) ?? '') : lead.comment, nowIso(), id);
    const stage = oneOf(b, 'stage', STAGES);
    if (stage) await changeStage(db, id, stage, req.user!.id, str(b, 'stage_comment', { max: 1000 }) || '', str(b, 'lost_reason', { max: 300 }));
    return await get(db, `${LEAD_SQL} WHERE l.id = ?`, id);
  }));

  r.delete('/leads/:id', requirePerm('leads.delete'), h(async (req) => {
    const id = idParam(req.params.id);
    const lead = await get(db, 'SELECT student_id FROM leads WHERE id = ?', id);
    if (!lead) throw notFound();
    if (lead.student_id) throw notFound('Конвертированного лида удалить нельзя');
    await run(db, 'DELETE FROM leads WHERE id = ?', id);
    await audit(db, req.user!.id, 'lead.delete', 'leads', id);
    return { ok: true };
  }));

  r.post('/leads/:id/notes', requirePerm('leads.write'), h(async (req) => {
    await addNote(db, idParam(req.params.id), req.user!.id, str(req.body, 'text', { required: true, max: 2000 })!);
    return { ok: true };
  }));

  r.post('/leads/:id/convert', requirePerm('leads.write'), requirePerm('enroll'), requirePerm('finance.write'), h(async (req) => {
    return await convertLead(db, idParam(req.params.id), {
      group_id: int(req.body, 'group_id', { required: true })!, amount: int(req.body, 'amount', { required: true, min: 1, max: MAX_AMOUNT })!,
      method: oneOf(req.body, 'method', METHODS) || 'cash', existing_student_id: int(req.body, 'existing_student_id'),
      force_new: !!req.body.force_new, create_account: !!req.body.create_account,
      idempotency_key: str(req.body, 'idempotency_key', { max: 80 }) || randomUUID(),
    }, req.user!.id);
  }));
  return r;
}
