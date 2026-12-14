import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, TODAY } from './helpers.ts';
import { run, get } from '../server/db.ts';
import { balanceOf, addPayment, voidPayment, runMonthlyCharges, listDebtors } from '../server/services/billing.ts';

const charge = async (f: Awaited<ReturnType<typeof fixture>>, sid: number, amount: number) =>
  (await run(f.db, "INSERT INTO charges (student_id, period, amount, created_at) VALUES (?, '2026-12', ?, ?)", sid, amount, TODAY)).id;

test('TEST-BILL-01 partial payments: 800 000 − 300 000 − 200 000 = 300 000 debt', async () => {
  const f = await fixture();
  await charge(f, f.studentA, 800_000);
  await addPayment(f.db, { student_id: f.studentA, amount: 300_000, method: 'cash' }, f.manager.id);
  await addPayment(f.db, { student_id: f.studentA, amount: 200_000, method: 'card' }, f.manager.id);
  const b = await balanceOf(f.db, f.studentA);
  assert.deepEqual(b, { charged: 800_000, paid: 500_000, balance: 300_000, debt: 300_000, credit: 0 });
});

test('TEST-BILL-02 overpayment gives zero debt and credit', async () => {
  const f = await fixture();
  await charge(f, f.studentA, 800_000);
  await addPayment(f.db, { student_id: f.studentA, amount: 1_000_000, method: 'transfer' }, f.manager.id);
  const b = await balanceOf(f.db, f.studentA);
  assert.equal(b.debt, 0);
  assert.equal(b.credit, 200_000);
});

test('TEST-BILL-03 voiding a payment restores the debt; double void rejected', async () => {
  const f = await fixture();
  await charge(f, f.studentA, 800_000);
  const { payment } = await addPayment(f.db, { student_id: f.studentA, amount: 300_000, method: 'cash' }, f.manager.id);
  await addPayment(f.db, { student_id: f.studentA, amount: 200_000, method: 'cash' }, f.manager.id);
  await voidPayment(f.db, payment.id, 'Ошибка ввода', f.admin.id);
  assert.equal((await balanceOf(f.db, f.studentA)).debt, 600_000);
  await assert.rejects(() => voidPayment(f.db, payment.id, 'Ещё раз', f.admin.id), /уже аннулирована/);
  await assert.rejects(() => voidPayment(f.db, payment.id, '', f.admin.id), /причину/);
  assert.ok(await get(f.db, 'SELECT id FROM payments WHERE id = ?', payment.id), 'payment row is never deleted');
});

test('TEST-BILL-04 monthly charges are idempotent', async () => {
  const f = await fixture();
  const first = await runMonthlyCharges(f.db, '2026-12', f.manager.id);
  assert.equal(first.created, 2);
  const second = await runMonthlyCharges(f.db, '2026-12', f.manager.id);
  assert.equal(second.created, 0);
  assert.equal(second.skipped, 2);
  assert.equal((await get(f.db, 'SELECT COUNT(*) AS n FROM charges'))!.n, 2);
  assert.equal((await balanceOf(f.db, f.studentA)).debt, 800_000, 'charge = course monthly price');
});

test('TEST-BILL-05 same idempotency key creates one payment', async () => {
  const f = await fixture();
  const a = await addPayment(f.db, { student_id: f.studentA, amount: 100_000, method: 'cash', idempotency_key: 'k-1' }, f.manager.id);
  const b = await addPayment(f.db, { student_id: f.studentA, amount: 100_000, method: 'cash', idempotency_key: 'k-1' }, f.manager.id);
  assert.equal(a.duplicate, false);
  assert.equal(b.duplicate, true);
  assert.equal((await get(f.db, 'SELECT COUNT(*) AS n FROM payments'))!.n, 1);
});

test('payment validation: amount > 0, not in the future', async () => {
  const f = await fixture();
  await assert.rejects(() => addPayment(f.db, { student_id: f.studentA, amount: 0, method: 'cash' }, f.manager.id), /больше нуля/);
  await assert.rejects(() => addPayment(f.db, { student_id: f.studentA, amount: -5, method: 'cash' }, f.manager.id));
  await assert.rejects(() => addPayment(f.db, { student_id: f.studentA, amount: 100, method: 'cash', paid_at: '2027-01-01' }, f.manager.id), /будущем/);
});

test('debtors list is filtered by group', async () => {
  const f = await fixture();
  await runMonthlyCharges(f.db, '2026-12', f.manager.id);
  await addPayment(f.db, { student_id: f.studentB, amount: 600_000, method: 'cash' }, f.manager.id);
  const all = await listDebtors(f.db);
  assert.deepEqual(all.map((d) => d.full_name), ['Алиев Азиз']);
  assert.equal((await listDebtors(f.db, { groupId: f.groupFE })).length, 0);
});
