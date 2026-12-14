import { all, get, run, tx, audit, nowIso, today, currentPeriod, type DB } from '../db.ts';
import { badRequest, notFound, rule, conflict } from '../http.ts';

export const METHODS = ['cash', 'card', 'transfer'] as const;
export type Method = (typeof METHODS)[number];

/** BR-040: balance = Σ active charges − Σ active payments. The only place this formula lives. */
export const BALANCES_SQL = `
  SELECT s.id AS student_id, s.full_name,
    COALESCE((SELECT SUM(amount) FROM charges c WHERE c.student_id = s.id AND c.voided_at IS NULL), 0) AS charged,
    COALESCE((SELECT SUM(amount) FROM payments p WHERE p.student_id = s.id AND p.voided_at IS NULL), 0) AS paid
  FROM students s`;

export interface Balance { charged: number; paid: number; balance: number; debt: number; credit: number }
export const toBalance = (charged: number, paid: number): Balance => {
  const balance = charged - paid;
  return { charged, paid, balance, debt: Math.max(0, balance), credit: Math.max(0, -balance) };
};

export async function balanceOf(db: DB, studentId: number): Promise<Balance> {
  const r = await get<{ charged: number; paid: number }>(db, `${BALANCES_SQL} WHERE s.id = ?`, studentId);
  if (!r) throw notFound('Студент не найден');
  return toBalance(r.charged, r.paid);
}

export async function allBalances(db: DB) {
  return (await all<{ student_id: number; full_name: string; charged: number; paid: number }>(db, BALANCES_SQL))
    .map((r) => ({ student_id: r.student_id, full_name: r.full_name, ...toBalance(r.charged, r.paid) }));
}

export async function totalDebt(db: DB) {
  const rows = await allBalances(db);
  return { total: rows.reduce((s, r) => s + r.debt, 0), debtors: rows.filter((r) => r.debt > 0).length };
}

export async function listDebtors(db: DB, opts: { groupId?: number | null } = {}) {
  let rows = (await allBalances(db)).filter((r) => r.debt > 0);
  if (opts.groupId) {
    const ids = new Set((await all<{ student_id: number }>(db, "SELECT student_id FROM enrollments WHERE group_id = ? AND status = 'active'", opts.groupId)).map((r) => r.student_id));
    rows = rows.filter((r) => ids.has(r.student_id));
  }
  const groups = await all<{ student_id: number; names: string }>(db,
    `SELECT e.student_id, GROUP_CONCAT(g.name, ', ') AS names FROM enrollments e JOIN groups g ON g.id = e.group_id
     WHERE e.status = 'active' GROUP BY e.student_id`);
  const gm = new Map(groups.map((g) => [g.student_id, g.names]));
  const phones = new Map((await all<{ id: number; phone: string }>(db, 'SELECT id, phone FROM students')).map((s) => [s.id, s.phone]));
  return rows
    .map((r) => ({ ...r, groups: gm.get(r.student_id) || '', phone: phones.get(r.student_id) || '' }))
    .sort((a, b) => b.debt - a.debt);
}

export const isPeriod = (p: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
const lastDay = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** BR-041/042: one charge per enrollment per month, price = course monthly price. Returns true if created. */
export async function chargeEnrollment(db: DB, enrollmentId: number, period: string, userId: number | null): Promise<boolean> {
  const e = await get<{ student_id: number; price: number; course: string; group_name: string }>(db,
    `SELECT e.student_id, c.monthly_price AS price, c.name AS course, g.name AS group_name
     FROM enrollments e JOIN groups g ON g.id = e.group_id JOIN courses c ON c.id = g.course_id WHERE e.id = ?`, enrollmentId);
  if (!e) throw notFound('Зачисление не найдено');
  if (e.price <= 0) return false;
  const r = await run(db,
    `INSERT INTO charges (student_id, enrollment_id, period, amount, description, created_by, created_at)
     VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
    e.student_id, enrollmentId, period, e.price, `Обучение: ${e.group_name} (${e.course}), ${period}`, userId, nowIso());
  return r.changes > 0;
}

export async function runMonthlyCharges(db: DB, period: string, userId: number | null) {
  if (!isPeriod(period)) throw badRequest('Период в формате ГГГГ-ММ');
  return await tx(db, async (db) => {
    const first = `${period}-01`, last = lastDay(period);
    const enrollments = await all<{ id: number }>(db,
      `SELECT e.id FROM enrollments e JOIN groups g ON g.id = e.group_id
       WHERE e.status = 'active' AND g.status = 'active' AND e.joined_at <= ?
         AND g.start_date <= ? AND (g.end_date IS NULL OR g.end_date >= ?)`, last, last, first);
    let created = 0;
    for (const e of enrollments) if (await chargeEnrollment(db, e.id, period, userId)) created++;
    await audit(db, userId, 'charges.monthly', 'charges', null, { period, created, skipped: enrollments.length - created });
    return { period, created, skipped: enrollments.length - created };
  });
}

export async function addCharge(db: DB, input: { student_id: number; amount: number; description: string; period?: string | null }, userId: number) {
  if (!await get(db, 'SELECT id FROM students WHERE id = ?', input.student_id)) throw notFound('Студент не найден');
  if (!(input.amount > 0)) throw badRequest('Сумма должна быть больше нуля');
  const period = input.period || currentPeriod();
  if (!isPeriod(period)) throw badRequest('Период в формате ГГГГ-ММ');
  return await tx(db, async (db) => {
    const r = await run(db, 'INSERT INTO charges (student_id, period, amount, description, created_by, created_at) VALUES (?,?,?,?,?,?)',
      input.student_id, period, input.amount, input.description, userId, nowIso());
    await audit(db, userId, 'charge.create', 'charges', r.id, { student_id: input.student_id, amount: input.amount });
    return await get(db, 'SELECT * FROM charges WHERE id = ?', r.id);
  });
}

export interface PaymentInput { student_id: number; amount: number; method: Method; paid_at?: string | null; comment?: string | null; idempotency_key?: string | null }

/** BR-043/045 */
export async function addPayment(db: DB, input: PaymentInput, userId: number | null) {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw badRequest('Сумма платежа должна быть целым числом больше нуля', { field: 'amount' });
  if (!METHODS.includes(input.method)) throw badRequest('Неизвестный способ оплаты', { field: 'method' });
  const paidAt = input.paid_at || today();
  if (paidAt > today()) throw rule('Дата платежа не может быть в будущем', { field: 'paid_at' });
  return await tx(db, async (db) => {
    if (input.idempotency_key) {
      const existing = await get(db, 'SELECT * FROM payments WHERE idempotency_key = ?', input.idempotency_key);
      if (existing) {
        if (existing.student_id !== input.student_id || existing.amount !== input.amount) throw conflict('Ключ идемпотентности уже использован для другого платежа');
        return { payment: existing, duplicate: true };
      }
    }
    if (!await get(db, 'SELECT id FROM students WHERE id = ?', input.student_id)) throw notFound('Студент не найден');
    const r = await run(db,
      'INSERT INTO payments (student_id, amount, method, paid_at, comment, idempotency_key, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
      input.student_id, input.amount, input.method, paidAt, input.comment || '', input.idempotency_key || null, userId, nowIso());
    await audit(db, userId, 'payment.create', 'payments', r.id, { student_id: input.student_id, amount: input.amount, method: input.method });
    return { payment: (await get(db, 'SELECT * FROM payments WHERE id = ?', r.id))!, duplicate: false };
  });
}

async function voidRow(db: DB, table: 'payments' | 'charges', id: number, reason: string | null, userId: number) {
  if (!reason || reason.trim().length < 3) throw badRequest('Укажите причину аннулирования', { field: 'reason' });
  return await tx(db, async (db) => {
    const row = await get(db, `SELECT * FROM ${table} WHERE id = ?`, id);
    if (!row) throw notFound();
    if (row.voided_at) throw conflict('Операция уже аннулирована');
    await run(db, `UPDATE ${table} SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?`, nowIso(), userId, reason.trim(), id);
    await audit(db, userId, `${table === 'payments' ? 'payment' : 'charge'}.void`, table, id, { amount: row.amount, reason });
    return await get(db, `SELECT * FROM ${table} WHERE id = ?`, id);
  });
}
export const voidPayment = (db: DB, id: number, reason: string | null, userId: number) => voidRow(db, 'payments', id, reason, userId);
export const voidCharge = (db: DB, id: number, reason: string | null, userId: number) => voidRow(db, 'charges', id, reason, userId);

/** M4-FR-04: chronological ledger with running balance. */
export async function ledger(db: DB, studentId: number) {
  const charges = await all(db, `SELECT id, 'charge' AS kind, period, amount, description, created_at, created_at AS date, voided_at, void_reason FROM charges WHERE student_id = ?`, studentId);
  const payments = await all(db, `SELECT p.id, 'payment' AS kind, p.amount, p.method, p.comment AS description, p.paid_at AS date, p.created_at, p.voided_at, p.void_reason, u.full_name AS created_by_name
    FROM payments p LEFT JOIN users u ON u.id = p.created_by WHERE p.student_id = ?`, studentId);
  const entries = [...charges, ...payments].sort((a, b) =>
    (a.date.slice(0, 10)).localeCompare(b.date.slice(0, 10)) || a.created_at.localeCompare(b.created_at));
  let running = 0;
  const rows = entries.map((e) => {
    if (!e.voided_at) running += e.kind === 'charge' ? e.amount : -e.amount;
    return { ...e, date: e.date.slice(0, 10), balance_after: running };
  });
  return { entries: rows.reverse(), ...(await balanceOf(db, studentId)) };
}

export async function paymentsSummary(db: DB, from: string, to: string) {
  const p = (await get<{ total: number; count: number }>(db,
    'SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS count FROM payments WHERE voided_at IS NULL AND paid_at BETWEEN ? AND ?', from, to))!;
  const c = (await get<{ total: number }>(db,
    'SELECT COALESCE(SUM(amount),0) AS total FROM charges WHERE voided_at IS NULL AND period BETWEEN ? AND ?', from.slice(0, 7), to.slice(0, 7)))!;
  const byMethod = await all(db, 'SELECT method, SUM(amount) AS total FROM payments WHERE voided_at IS NULL AND paid_at BETWEEN ? AND ? GROUP BY method', from, to);
  return { from, to, received: p.total, payments_count: p.count, charged: c.total, by_method: byMethod };
}
