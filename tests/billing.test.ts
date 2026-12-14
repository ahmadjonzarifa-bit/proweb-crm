import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, TODAY } from './helpers.ts';
import { run, get } from '../server/db.ts';
import { balanceOf, addPayment, voidPayment, runMonthlyCharges, listDebtors } from '../server/services/billing.ts';

const charge = (f: ReturnType<typeof fixture>, sid: number, amount: number) =>
  run(f.db, "INSERT INTO charges (student_id, period, amount, created_at) VALUES (?, '2026-12', ?, ?)", sid, amount, TODAY).id;

test('TEST-BILL-01 partial payments: 800 000 − 300 000 − 200 000 = 300 000 debt', () => {
  const f = fixture();
  charge(f, f.studentA, 800_000);
  addPayment(f.db, { student_id: f.studentA, amount: 300_000, method: 'cash' }, f.manager.id);
  addPayment(f.db, { student_id: f.studentA, amount: 200_000, method: 'card' }, f.manager.id);
  const b = balanceOf(f.db, f.studentA);
  assert.deepEqual(b, { charged: 800_000, paid: 500_000, balance: 300_000, debt: 300_000, credit: 0 });
});

test('TEST-BILL-02 overpayment gives zero debt and credit', () => {
  const f = fixture();
  charge(f, f.studentA, 800_000);
  addPayment(f.db, { student_id: f.studentA, amount: 1_000_000, method: 'transfer' }, f.manager.id);
  const b = balanceOf(f.db, f.studentA);
  assert.equal(b.debt, 0);
  assert.equal(b.credit, 200_000);
});

test('TEST-BILL-03 voiding a payment restores the debt; double void rejected', () => {
  const f = fixture();
  charge(f, f.studentA, 800_000);
  const { payment } = addPayment(f.db, { student_id: f.studentA, amount: 300_000, method: 'cash' }, f.manager.id);
  addPayment(f.db, { student_id: f.studentA, amount: 200_000, method: 'cash' }, f.manager.id);
  voidPayment(f.db, payment.id, 'Ошибка ввода', f.admin.id);
  assert.equal(balanceOf(f.db, f.studentA).debt, 600_000);
  assert.throws(() => voidPayment(f.db, payment.id, 'Ещё раз', f.admin.id), /уже аннулирована/);
  assert.throws(() => voidPayment(f.db, payment.id, '', f.admin.id), /причину/);
  assert.ok(get(f.db, 'SELECT id FROM payments WHERE id = ?', payment.id), 'payment row is never deleted');
});

test('TEST-BILL-04 monthly charges are idempotent', () => {
  const f = fixture();
  const first = runMonthlyCharges(f.db, '2026-12', f.manager.id);
  assert.equal(first.created, 2);
  const second = runMonthlyCharges(f.db, '2026-12', f.manager.id);
  assert.equal(second.created, 0);
  assert.equal(second.skipped, 2);
  assert.equal(get(f.db, 'SELECT COUNT(*) AS n FROM charges')!.n, 2);
  assert.equal(balanceOf(f.db, f.studentA).debt, 800_000, 'charge = course monthly price');
});

test('TEST-BILL-05 same idempotency key creates one payment', () => {
  const f = fixture();
  const a = addPayment(f.db, { student_id: f.studentA, amount: 100_000, method: 'cash', idempotency_key: 'k-1' }, f.manager.id);
  const b = addPayment(f.db, { student_id: f.studentA, amount: 100_000, method: 'cash', idempotency_key: 'k-1' }, f.manager.id);
  assert.equal(a.duplicate, false);
  assert.equal(b.duplicate, true);
  assert.equal(get(f.db, 'SELECT COUNT(*) AS n FROM payments')!.n, 1);
});

test('payment validation: amount > 0, not in the future', () => {
  const f = fixture();
  assert.throws(() => addPayment(f.db, { student_id: f.studentA, amount: 0, method: 'cash' }, f.manager.id), /больше нуля/);
  assert.throws(() => addPayment(f.db, { student_id: f.studentA, amount: -5, method: 'cash' }, f.manager.id));
  assert.throws(() => addPayment(f.db, { student_id: f.studentA, amount: 100, method: 'cash', paid_at: '2027-01-01' }, f.manager.id), /будущем/);
});

test('debtors list is filtered by group', () => {
  const f = fixture();
  runMonthlyCharges(f.db, '2026-12', f.manager.id);
  addPayment(f.db, { student_id: f.studentB, amount: 600_000, method: 'cash' }, f.manager.id);
  const all = listDebtors(f.db);
  assert.deepEqual(all.map((d) => d.full_name), ['Алиев Азиз']);
  assert.equal(listDebtors(f.db, { groupId: f.groupFE }).length, 0);
});
