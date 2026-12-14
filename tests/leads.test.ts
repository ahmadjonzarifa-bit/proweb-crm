import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers.ts';
import { get, all } from '../server/db.ts';
import { createLead, changeStage, convertLead } from '../server/services/leads.ts';
import { balanceOf } from '../server/services/billing.ts';

test('TEST-LEAD-01 manual transition to "paid" is rejected; allowed path works', async () => {
  const f = await fixture();
  const id = await createLead(f.db, { full_name: 'Новый Лид', phone: '+998 90 000 00 01' }, f.manager.id);
  await assert.rejects(() => changeStage(f.db, id, 'paid', f.manager.id), /только конвертацией/);
  assert.equal((await get(f.db, 'SELECT stage FROM leads WHERE id = ?', id))!.stage, 'new');
  await changeStage(f.db, id, 'contacted', f.manager.id);
  await changeStage(f.db, id, 'trial', f.manager.id);
  await assert.rejects(() => changeStage(f.db, id, 'lost', f.manager.id), /причину/);
  await changeStage(f.db, id, 'lost', f.manager.id, '', 'Дорого');
  await assert.rejects(() => changeStage(f.db, id, 'trial', f.manager.id), /недопустим/);
  const events = await all(f.db, "SELECT from_stage, to_stage FROM lead_events WHERE lead_id = ? AND type = 'stage' ORDER BY id", id);
  assert.deepEqual(events.map((e) => `${e.from_stage}>${e.to_stage}`), ['new>contacted', 'contacted>trial', 'trial>lost']);
});

test('TEST-LEAD-02 conversion creates student, enrollment, charge, payment atomically', async () => {
  const f = await fixture();
  const id = await createLead(f.db, { full_name: 'Рахимов Тимур', phone: '+998 97 123 45 67', course_id: f.courseAI }, f.manager.id);
  await changeStage(f.db, id, 'trial', f.manager.id);
  const before = (await get(f.db, 'SELECT COUNT(*) AS n FROM students'))!.n;
  const r = await convertLead(f.db, id, { group_id: f.groupAI, amount: 500_000, method: 'cash' }, f.manager.id);
  assert.equal((await get(f.db, 'SELECT COUNT(*) AS n FROM students'))!.n, before + 1);
  assert.ok(await get(f.db, "SELECT id FROM enrollments WHERE student_id = ? AND group_id = ? AND status = 'active'", r.student_id, f.groupAI));
  assert.deepEqual(await balanceOf(f.db, r.student_id), { charged: 800_000, paid: 500_000, balance: 300_000, debt: 300_000, credit: 0 });
  const lead = (await get(f.db, 'SELECT stage, student_id FROM leads WHERE id = ?', id))!;
  assert.equal(lead.stage, 'paid');
  assert.equal(lead.student_id, r.student_id);
});

test('TEST-LEAD-03 second conversion is rejected, no duplicate student', async () => {
  const f = await fixture();
  const id = await createLead(f.db, { full_name: 'Дубль Тест', phone: '+998 97 000 11 22' }, f.manager.id);
  await convertLead(f.db, id, { group_id: f.groupAI, amount: 100_000, method: 'cash' }, f.manager.id);
  const n = (await get(f.db, 'SELECT COUNT(*) AS n FROM students'))!.n;
  await assert.rejects(() => convertLead(f.db, id, { group_id: f.groupFE, amount: 100_000, method: 'cash' }, f.manager.id), /уже конвертирован/);
  assert.equal((await get(f.db, 'SELECT COUNT(*) AS n FROM students'))!.n, n);
});

test('TEST-LEAD-04 duplicate phone: conflict unless existing student chosen', async () => {
  const f = await fixture();
  const id = await createLead(f.db, { full_name: 'Алиев Азиз', phone: '90 111 22 33' }, f.manager.id); // same phone as studentA
  await assert.rejects(() => convertLead(f.db, id, { group_id: f.groupFE, amount: 100_000, method: 'cash' }, f.manager.id), /уже существует/);
  const n = (await get(f.db, 'SELECT COUNT(*) AS n FROM students'))!.n;
  const r = await convertLead(f.db, id, { group_id: f.groupFE, amount: 100_000, method: 'cash', existing_student_id: f.studentA }, f.manager.id);
  assert.equal(r.student_id, f.studentA);
  assert.equal((await get(f.db, 'SELECT COUNT(*) AS n FROM students'))!.n, n);
});

test('conversion is rolled back entirely when the group is full', async () => {
  const f = await fixture();
  await f.db.exec(`UPDATE groups SET capacity = 1 WHERE id = ${f.groupAI}`);
  const id = await createLead(f.db, { full_name: 'Откат Тест', phone: '+998 93 333 44 55' }, f.manager.id);
  const counts = () => Promise.all(['students', 'payments', 'charges', 'enrollments'].map(async (t) => (await get(f.db, `SELECT COUNT(*) AS n FROM ${t}`))!.n));
  const before = await counts();
  await assert.rejects(() => convertLead(f.db, id, { group_id: f.groupAI, amount: 100_000, method: 'cash' }, f.manager.id), /заполнена/);
  assert.deepEqual(await counts(), before);
  assert.equal((await get(f.db, 'SELECT stage FROM leads WHERE id = ?', id))!.stage, 'new');
});

test('BR-001 invalid phone rejected', async () => {
  const f = await fixture();
  await assert.rejects(() => createLead(f.db, { full_name: 'X', phone: '12' }, f.manager.id), /телефон/);
});
