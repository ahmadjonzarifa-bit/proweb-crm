import { Router } from 'express';
import { all, today, currentPeriod, type DB } from '../db.ts';
import { h, str, int, oneOf, dateStr, idParam, MAX_AMOUNT } from '../http.ts';
import { requirePerm } from '../auth.ts';
import { addPayment, addCharge, voidPayment, voidCharge, runMonthlyCharges, listDebtors, paymentsSummary, METHODS } from '../services/billing.ts';
import { dashboard, analytics, periodRange } from '../services/dashboard.ts';
import { can } from '../rbac.ts';

export function financeRoutes(db: DB) {
  const r = Router();

  r.get('/payments', requirePerm('finance.read'), h(async (req) => {
    const from = dateStr(req.query, 'from'), to = dateStr(req.query, 'to'), student = int(req.query, 'student_id');
    const where = ['1=1'], params: unknown[] = [];
    if (from) { where.push('p.paid_at >= ?'); params.push(from); }
    if (to) { where.push('p.paid_at <= ?'); params.push(to); }
    if (student) { where.push('p.student_id = ?'); params.push(student); }
    return await all(db, `SELECT p.*, s.full_name AS student_name, u.full_name AS created_by_name FROM payments p
      JOIN students s ON s.id = p.student_id LEFT JOIN users u ON u.id = p.created_by
      WHERE ${where.join(' AND ')} ORDER BY p.paid_at DESC, p.id DESC LIMIT 500`, ...params);
  }));

  r.post('/payments', requirePerm('finance.write'), h(async (req, res) => {
    const out = await addPayment(db, {
      student_id: int(req.body, 'student_id', { required: true })!, amount: int(req.body, 'amount', { required: true, min: 1, max: MAX_AMOUNT })!,
      method: oneOf(req.body, 'method', METHODS, { required: true })!, paid_at: dateStr(req.body, 'paid_at') || today(),
      comment: str(req.body, 'comment', { max: 500 }), idempotency_key: str(req.body, 'idempotency_key', { max: 80 }),
    }, req.user!.id);
    res.status(out.duplicate ? 200 : 201);
    return out;
  }));
  r.post('/payments/:id/void', requirePerm('finance.void'), h(async (req) => await voidPayment(db, idParam(req.params.id), str(req.body, 'reason', { max: 300 }), req.user!.id)));

  r.post('/charges', requirePerm('finance.write'), h(async (req) => await addCharge(db, {
    student_id: int(req.body, 'student_id', { required: true })!, amount: int(req.body, 'amount', { required: true, min: 1, max: MAX_AMOUNT })!,
    description: str(req.body, 'description', { required: true, max: 300 })!, period: str(req.body, 'period', { max: 7 }),
  }, req.user!.id)));
  r.post('/charges/:id/void', requirePerm('finance.void'), h(async (req) => await voidCharge(db, idParam(req.params.id), str(req.body, 'reason', { max: 300 }), req.user!.id)));
  r.post('/charges/monthly', requirePerm('finance.write'), h(async (req) => await runMonthlyCharges(db, str(req.body, 'period', { max: 7 }) || currentPeriod(), req.user!.id)));

  r.get('/finance/debtors', requirePerm('finance.read'), h(async (req) => await listDebtors(db, { groupId: int(req.query, 'group_id') })));
  r.get('/finance/summary', requirePerm('finance.read'), h(async (req) => {
    const p = periodRange(str(req.query, 'period') || 'month');
    return await paymentsSummary(db, p.from, p.to);
  }));

  r.get('/dashboard', requirePerm('dashboard.sales'), h(async (req) => await dashboard(db, str(req.query, 'period') || 'month', can(req.user, 'dashboard.full'))));
  r.get('/analytics', requirePerm('dashboard.full'), h(async () => await analytics(db)));
  return r;
}
