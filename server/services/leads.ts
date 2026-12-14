import { randomBytes } from 'node:crypto';
import { all, get, run, tx, audit, nowIso, normPhone, type DB } from '../db.ts';
import { badRequest, conflict, notFound, rule } from '../http.ts';
import { hashPassword } from '../auth.ts';
import { enroll } from './schedule.ts';
import { addPayment, type Method } from './billing.ts';

export const STAGES = ['new', 'contacted', 'trial', 'paid', 'lost'] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABELS: Record<Stage, string> = { new: 'Новый', contacted: 'Связались', trial: 'Пробный урок', paid: 'Оплатил', lost: 'Отказ' };

/** BR-010: allowed manual transitions. 'paid' is reachable only via convertLead. */
export const ALLOWED: Record<Stage, Stage[]> = {
  new: ['contacted', 'trial', 'lost'],
  contacted: ['new', 'trial', 'lost'],
  trial: ['new', 'contacted', 'lost'],
  lost: ['new', 'contacted'],
  paid: [],
};
export const CONVERTIBLE: Stage[] = ['new', 'contacted', 'trial']; // BR-011

export function validatePhone(phone: string | null) {
  const n = normPhone(phone || '');
  if (n.length < 9 || n.length > 15) throw badRequest('Укажите корректный номер телефона', { field: 'phone' }); // BR-001
  return n;
}

export interface LeadInput { full_name: string; phone: string; email?: string | null; course_id?: number | null; source?: string | null; manager_id?: number | null; comment?: string | null }

export async function createLead(db: DB, input: LeadInput, userId: number | null) {
  const pn = validatePhone(input.phone);
  if (input.course_id && !await get(db, 'SELECT id FROM courses WHERE id = ?', input.course_id)) throw badRequest('Курс не найден', { field: 'course_id' });
  if (input.manager_id && !await get(db, "SELECT id FROM users WHERE id = ? AND role IN ('manager','admin')", input.manager_id)) throw badRequest('Менеджер не найден', { field: 'manager_id' });
  return await tx(db, async (db) => {
    const t = nowIso();
    const r = await run(db, `INSERT INTO leads (full_name, phone, phone_norm, email, course_id, source, stage, manager_id, comment, created_at, updated_at)
      VALUES (?,?,?,?,?,?,'new',?,?,?,?)`, input.full_name, input.phone, pn, input.email, input.course_id, input.source || 'manual', input.manager_id, input.comment || '', t, t);
    await run(db, "INSERT INTO lead_events (lead_id, user_id, type, to_stage, text, created_at) VALUES (?,?,'created','new',?,?)", r.id, userId, input.comment || '', t);
    return r.id;
  });
}

export async function changeStage(db: DB, leadId: number, to: Stage, userId: number, text = '', lostReason: string | null = null) {
  return await tx(db, async (db) => {
    const lead = await get(db, 'SELECT * FROM leads WHERE id = ?', leadId);
    if (!lead) throw notFound('Лид не найден');
    if (lead.stage === to) return;
    if (to === 'paid') throw rule('Этап «Оплатил» устанавливается только конвертацией лида в студента');
    if (!ALLOWED[lead.stage as Stage].includes(to)) throw rule(`Переход «${STAGE_LABELS[lead.stage as Stage]}» → «${STAGE_LABELS[to]}» недопустим`);
    if (to === 'lost' && !(lostReason || text)) throw badRequest('Укажите причину отказа', { field: 'lost_reason' });
    await run(db, 'UPDATE leads SET stage = ?, lost_reason = ?, updated_at = ? WHERE id = ?', to, to === 'lost' ? (lostReason || text) : null, nowIso(), leadId);
    await run(db, "INSERT INTO lead_events (lead_id, user_id, type, from_stage, to_stage, text, created_at) VALUES (?,?,'stage',?,?,?,?)",
      leadId, userId, lead.stage, to, text || lostReason || '', nowIso());
  });
}

export async function addNote(db: DB, leadId: number, userId: number, text: string) {
  if (!await get(db, 'SELECT id FROM leads WHERE id = ?', leadId)) throw notFound('Лид не найден');
  await run(db, "INSERT INTO lead_events (lead_id, user_id, type, text, created_at) VALUES (?,?,'note',?,?)", leadId, userId, text, nowIso());
  await run(db, 'UPDATE leads SET updated_at = ? WHERE id = ?', nowIso(), leadId);
}

export const findDuplicateStudents = (db: DB, phoneNorm: string) =>
  all(db, 'SELECT id, full_name, phone FROM students WHERE phone_norm = ?', phoneNorm);

export interface ConvertInput {
  group_id: number; amount: number; method: Method; existing_student_id?: number | null;
  force_new?: boolean; create_account?: boolean; idempotency_key?: string | null;
}

/** BR-011..014: atomic conversion lead → student + enrollment + charge + payment. */
export async function convertLead(db: DB, leadId: number, input: ConvertInput, userId: number) {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw badRequest('Сумма первого платежа должна быть больше нуля', { field: 'amount' });
  return await tx(db, async (db) => {
    const lead = await get(db, 'SELECT * FROM leads WHERE id = ?', leadId);
    if (!lead) throw notFound('Лид не найден');
    if (lead.student_id || lead.stage === 'paid') throw conflict('Лид уже конвертирован в студента', { student_id: lead.student_id });
    if (!CONVERTIBLE.includes(lead.stage)) throw rule('Лид в статусе «Отказ» нельзя конвертировать. Сначала верните его в работу.');

    let studentId: number;
    if (input.existing_student_id) {
      const s = await get(db, 'SELECT id FROM students WHERE id = ?', input.existing_student_id);
      if (!s) throw notFound('Студент не найден');
      if (await get(db, 'SELECT id FROM leads WHERE student_id = ?', s.id)) {
        // a student may already be linked to another lead; allowed — but this lead must not create duplicates
      }
      studentId = s.id;
    } else {
      const dups = await findDuplicateStudents(db, lead.phone_norm);
      if (dups.length && !input.force_new)
        throw conflict('Студент с таким телефоном уже существует. Привяжите лида к нему или подтвердите создание нового.', { duplicates: dups });
      studentId = (await run(db, 'INSERT INTO students (full_name, phone, phone_norm, email, notes, created_at) VALUES (?,?,?,?,?,?)',
        lead.full_name, lead.phone, lead.phone_norm, lead.email, `Из лида #${lead.id}`, nowIso())).id;
    }

    let login: { email: string; password: string } | null = null;
    if (input.create_account) {
      const st = (await get(db, 'SELECT user_id, email FROM students WHERE id = ?', studentId))!;
      if (!st.user_id) {
        const email = (lead.email && !await get(db, 'SELECT id FROM users WHERE email = ?', lead.email)) ? lead.email : `student${studentId}@proweb.demo`;
        const password = randomBytes(6).toString('base64url');
        const uid = (await run(db, "INSERT INTO users (email, password_hash, role, full_name, phone, created_at) VALUES (?,?,'student',?,?,?)",
          email, hashPassword(password), lead.full_name, lead.phone, nowIso())).id;
        await run(db, 'UPDATE students SET user_id = ? WHERE id = ?', uid, studentId);
        login = { email, password };
      }
    }

    await enroll(db, input.group_id, studentId, userId);
    const { payment } = await addPayment(db, { student_id: studentId, amount: input.amount, method: input.method, comment: `Первый платёж (лид #${lead.id})`, idempotency_key: input.idempotency_key }, userId);
    await run(db, "UPDATE leads SET stage = 'paid', student_id = ?, updated_at = ? WHERE id = ?", studentId, nowIso(), leadId);
    await run(db, "INSERT INTO lead_events (lead_id, user_id, type, from_stage, to_stage, text, created_at) VALUES (?,?,'converted',?,'paid',?,?)",
      leadId, userId, lead.stage, `Конвертирован в студента #${studentId}, платёж ${input.amount} сум`, nowIso());
    await audit(db, userId, 'lead.convert', 'leads', leadId, { student_id: studentId, group_id: input.group_id, payment_id: payment.id });
    return { student_id: studentId, payment_id: payment.id, login };
  });
}
