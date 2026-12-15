import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, get } from '../server/db.ts';
import { seedDemo } from '../server/seed.ts';
import { dashboard, periodRange, compareRange } from '../server/services/dashboard.ts';
import './helpers.ts';

test('TEST-DASH-01 dashboard totals equal direct BR-040 calculation on demo data', async () => {
  const db = await openDb(':memory:');
  await seedDemo(db, { password: 'x-demo-password', quiet: true });
  const d = await dashboard(db, 'month', true);
  const direct = (await get<{ debt: number }>(db, `SELECT COALESCE(SUM(CASE WHEN c - p > 0 THEN c - p ELSE 0 END), 0) AS debt FROM (
    SELECT s.id, (SELECT COALESCE(SUM(amount),0) FROM charges WHERE student_id = s.id AND voided_at IS NULL) AS c,
                 (SELECT COALESCE(SUM(amount),0) FROM payments WHERE student_id = s.id AND voided_at IS NULL) AS p FROM students s)`))!.debt;
  assert.equal(d.finance.debt_total, direct);
  const received = (await get<{ v: number }>(db, 'SELECT COALESCE(SUM(amount),0) AS v FROM payments WHERE voided_at IS NULL AND paid_at BETWEEN ? AND ?', d.period.from, d.period.to))!.v;
  assert.equal(d.finance.received, received);
  assert.ok(d.students.active > 0 && d.education!.rate! > 0);
  assert.equal((await dashboard(db, 'month', false)).education, null, 'manager view has no education block');
});

test('TEST-DASH-02 comparison covers a stretch of the same length before the period', async () => {
  // fixed today = 2026-12-16 (tests/helpers.ts)
  assert.deepEqual(compareRange(periodRange('month')), { from: '2026-11-01', to: '2026-11-16' });
  assert.deepEqual(compareRange(periodRange('prev_month')), { from: '2026-10-01', to: '2026-10-31' });
  assert.deepEqual(compareRange(periodRange('90d')), { from: '2026-06-20', to: '2026-09-17' });
  assert.deepEqual(compareRange({ key: 'month', from: '2026-03-01', to: '2026-03-31' }), { from: '2026-02-01', to: '2026-02-28' }, 'short month is clamped');
  const db = await openDb(':memory:');
  await seedDemo(db, { password: 'x-demo-password', quiet: true });
  const d = await dashboard(db, 'month', true);
  const received = (await get<{ v: number }>(db, 'SELECT COALESCE(SUM(amount),0) AS v FROM payments WHERE voided_at IS NULL AND paid_at BETWEEN ? AND ?', '2026-11-01', '2026-11-16'))!.v;
  assert.equal(d.compare.received, received);
});
