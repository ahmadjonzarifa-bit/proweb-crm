import { all, get, today, addDays, type DB } from '../db.ts';
import { badRequest } from '../http.ts';
import { totalDebt, listDebtors, paymentsSummary } from './billing.ts';

export type PeriodKey = 'month' | 'prev_month' | '90d';
export function periodRange(key: string): { key: PeriodKey; from: string; to: string } {
  const t = today();
  if (key === '90d') return { key, from: addDays(t, -89), to: t };
  if (key === 'prev_month') {
    const first = t.slice(0, 7) + '-01';
    const prevLast = addDays(first, -1);
    return { key, from: prevLast.slice(0, 7) + '-01', to: prevLast };
  }
  if (key && key !== 'month') throw badRequest('Неизвестный период');
  return { key: 'month', from: t.slice(0, 7) + '-01', to: t };
}

export function funnel(db: DB, from: string, to: string) {
  const rows = all<{ stage: string; n: number }>(db,
    'SELECT stage, COUNT(*) AS n FROM leads WHERE substr(created_at,1,10) BETWEEN ? AND ? GROUP BY stage', from, to);
  const by: Record<string, number> = { new: 0, contacted: 0, trial: 0, paid: 0, lost: 0 };
  for (const r of rows) by[r.stage] = r.n;
  const total = Object.values(by).reduce((a, b) => a + b, 0);
  return { total, by_stage: by, conversion: total ? Math.round((by.paid / total) * 1000) / 10 : null };
}

export function attendanceRate(db: DB, from: string, to: string, groupIds: number[] | null = null) {
  const rows = all<{ group_id: number; name: string; present: number; absent: number }>(db,
    `SELECT g.id AS group_id, g.name, SUM(a.status='present') AS present, SUM(a.status='absent') AS absent
     FROM attendance a JOIN lessons l ON l.id = a.lesson_id JOIN groups g ON g.id = l.group_id
     WHERE l.date BETWEEN ? AND ? GROUP BY g.id ORDER BY g.name`, from, to)
    .filter((r) => !groupIds || groupIds.includes(r.group_id));
  const p = rows.reduce((s, r) => s + r.present, 0), a = rows.reduce((s, r) => s + r.absent, 0);
  return {
    rate: p + a ? Math.round((p / (p + a)) * 1000) / 10 : null,
    by_group: rows.map((r) => ({ ...r, rate: r.present + r.absent ? Math.round((r.present / (r.present + r.absent)) * 1000) / 10 : null })),
  };
}

/** PRD §5.1 metrics. `full` adds education block (admin only). */
export function dashboard(db: DB, periodKey: string, full: boolean) {
  const p = periodRange(periodKey);
  const activeStudents = get<{ n: number }>(db, "SELECT COUNT(DISTINCT student_id) AS n FROM enrollments e JOIN groups g ON g.id = e.group_id WHERE e.status='active' AND g.status='active'")!.n;
  const activeGroups = get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM groups WHERE status='active'")!.n;
  const money = paymentsSummary(db, p.from, p.to);
  const debt = totalDebt(db);
  const f = funnel(db, p.from, p.to);
  return {
    period: p,
    students: { active: activeStudents, groups_active: activeGroups },
    finance: { received: money.received, payments_count: money.payments_count, charged: money.charged, debt_total: debt.total, debtors: debt.debtors },
    sales: { new_leads: f.total, funnel: f.by_stage, conversion: f.conversion },
    top_debtors: listDebtors(db).slice(0, 5).map(({ student_id, full_name, debt, groups }) => ({ student_id, full_name, debt, groups })),
    monthly: monthly(db, 6),
    education: full ? attendanceRate(db, p.from, p.to) : null,
  };
}

export function monthly(db: DB, n: number) {
  const out: { period: string; received: number; charged: number }[] = [];
  let first = today().slice(0, 7) + '-01';
  const periods: string[] = [];
  for (let i = 0; i < n; i++) { periods.unshift(first.slice(0, 7)); first = addDays(first, -1).slice(0, 7) + '-01'; }
  for (const per of periods) {
    const r = get<{ v: number }>(db, "SELECT COALESCE(SUM(amount),0) AS v FROM payments WHERE voided_at IS NULL AND substr(paid_at,1,7) = ?", per)!.v;
    const c = get<{ v: number }>(db, 'SELECT COALESCE(SUM(amount),0) AS v FROM charges WHERE voided_at IS NULL AND period = ?', per)!.v;
    out.push({ period: per, received: r, charged: c });
  }
  return out;
}

export function analytics(db: DB) {
  const t = today();
  return { monthly: monthly(db, 6), funnel_90d: funnel(db, addDays(t, -89), t), attendance_30d: attendanceRate(db, addDays(t, -29), t) };
}
