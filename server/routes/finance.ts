import { Router } from 'express';
import { all, today, currentPeriod, type DB } from '../db.ts';
import { h, str, int, oneOf, dateStr, idParam } from '../http.ts';
import { requirePerm } from '../auth.ts';
import { addPayment, addCharge, voidPayment, voidCharge, runMonthlyCharges, listDebtors, paymentsSummary, METHODS } from '../services/billing.ts';
import { dashboard, analytics, periodRange } from '../services/dashboard.ts';
import { can } from '../rbac.ts';

export function financeRoutes(db: DB) {
  const r = Router();

  r.get('/payments', requirePerm('finance.read'), h((req) => {
    const q = req.query as Record<string, string>;
    const where = ['1=1'], params: unknown[] = [];
    if (q.from) { where.push('p.paid_at >= ?'); params.push(q.from); }
    if (q.to) { where.push('p.paid_at <= ?'); params.push(q.to); }
    if (q.student_id) { where.push('p.student_id = ?'); params.push(Number(q.student_id)); }
    return all(db, `SELECT p.*, s.full_name AS student_name, u.full_name AS created_by_name FROM payments p
      JOIN students s ON s.id = p.student_id LEFT JOIN users u ON u.id = p.created_by
      WHERE ${where.join(' AND ')} ORDER BY p.paid_at DESC, p.id DESC LIMIT 500`, ...params);
  }));

  r.post('/payments', requirePerm('finance.write'), h((req, res) => {
    const out = addPayment(db, {
      student_id: int(req.body, 'student_id', { required: true })!, amount: int(req.body, 'amount', { required: true, min: 1, max: 1_000_000_000 })!,
      method: oneOf(req.body, 'method', METHODS, { required: true })!, paid_at: dateStr(req.body, 'paid_at') || today(),
      comment: str(req.body, 'comment', { max: 500 }), idempotency_key: str(req.body, 'idempotency_key', { max: 80 }),
    }, req.user!.id);
    res.status(out.duplicate ? 200 : 201);
    return out;
  }));
  r.post('/payments/:id/void', requirePerm('finance.void'), h((req) => voidPayment(db, idParam(req.params.id), str(req.body, 'reason', { max: 300 }), req.user!.id)));

  r.post('/charges', requirePerm('finance.write'), h((req) => addCharge(db, {
    student_id: int(req.body, 'student_id', { required: true })!, amount: int(req.body, 'amount', { required: true, min: 1 })!,
    description: str(req.body, 'description', { required: true, max: 300 })!, period: str(req.body, 'period', { max: 7 }),
  }, req.user!.id)));
  r.post('/charges/:id/void', requirePerm('finance.void'), h((req) => voidCharge(db, idParam(req.params.id), str(req.body, 'reason', { max: 300 }), req.user!.id)));
  r.post('/charges/monthly', requirePerm('finance.write'), h((req) => runMonthlyCharges(db, str(req.body, 'period', { max: 7 }) || currentPeriod(), req.user!.id)));

  r.get('/finance/debtors', requirePerm('finance.read'), h((req) => listDebtors(db, { groupId: req.query.group_id ? Number(req.query.group_id) : null })));
  r.get('/finance/summary', requirePerm('finance.read'), h((req) => {
    const p = periodRange(String(req.query.period || 'month'));
    return paymentsSummary(db, p.from, p.to);
  }));

  r.get('/dashboard', requirePerm('dashboard.sales'), h((req) => dashboard(db, String(req.query.period || 'month'), can(req.user, 'dashboard.full'))));
  r.get('/analytics', requirePerm('dashboard.full'), h(() => analytics(db)));
  return r;
}
