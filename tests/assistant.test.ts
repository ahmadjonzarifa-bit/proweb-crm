import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers.ts';
import { askOffline, ask } from '../server/ai/assistant.ts';
import { toolsFor, executeTool } from '../server/ai/tools.ts';
import { runMonthlyCharges, addPayment, listDebtors } from '../server/services/billing.ts';

delete process.env.ANTHROPIC_API_KEY; // deterministic offline mode

test('TEST-AI-01 teacher asking about payments is refused, no finance tool called or offered', async () => {
  const f = await fixture();
  await runMonthlyCharges(f.db, '2026-12', f.admin.id);
  const r = await ask(f.db, f.teacher, [{ role: 'user', content: 'Кто из группы AI-1 не заплатил?' }]);
  assert.equal(r.denied, true);
  assert.match(r.reply, /недоступны/);
  assert.doesNotMatch(r.reply, /800 000|Алиев/);
  assert.ok(!r.tools_used.some((t) => t.name === 'debtors'));
  assert.ok(!toolsFor(f.teacher).some((t) => ['debtors', 'student_balance', 'payments_summary', 'lead_funnel'].includes(t.name)));
  assert.equal((await executeTool(f.db, f.teacher, 'debtors', {})).denied, true, 'executor re-checks role');
});

test('TEST-AI-02 manager gets debtors that match the billing calculation', async () => {
  const f = await fixture();
  await runMonthlyCharges(f.db, '2026-12', f.admin.id);
  await addPayment(f.db, { student_id: f.studentB, amount: 600_000, method: 'cash' }, f.manager.id);
  const r = await askOffline(f.db, f.manager, 'Кто из группы AI-1 не заплатил?');
  const expected = await listDebtors(f.db, { groupId: f.groupAI });
  assert.equal(expected.length, 1);
  assert.match(r.reply, /Алиев Азиз — 800 000 сум/);
  assert.doesNotMatch(r.reply, /Ким Мадина/);
  assert.deepEqual(r.tools_used.map((t) => t.name), ['debtors']);
});

test('TEST-AI-03 teacher asking about a foreign group gets "not among yours"', async () => {
  const f = await fixture();
  const r = await askOffline(f.db, f.teacher, 'Кто пропускал занятия в группе FE-1?');
  assert.match(r.reply, /не найдена среди ваших/);
  assert.doesNotMatch(r.reply, /Ким Мадина/);
  const roster = await askOffline(f.db, f.teacher, 'Состав группы AI-1');
  assert.match(roster.reply, /Алиев Азиз/);
  assert.doesNotMatch(roster.reply, /\+998/, 'no phones for teacher');
});

test('tools return ready-made numbers so the model never has to calculate', async () => {
  const f = await fixture();
  const groups: any = (await executeTool(f.db, f.manager, 'find_groups', { query: 'AI-1' })).result;
  assert.equal(groups.groups[0].free_seats, groups.groups[0].capacity - groups.groups[0].students);
  const att: any = (await executeTool(f.db, f.teacher, 'attendance_report', { group: 'AI-1' })).result;
  assert.match(att.note, /Не складывай/);
});

test('ambiguous group name asks for clarification', async () => {
  const f = await fixture();
  await f.db.exec("INSERT INTO groups (name, course_id, teacher_id, classroom_id, days, start_time, end_time, start_date, created_at) SELECT 'AI-10', course_id, teacher_id, classroom_id, '2', '08:00', '09:00', start_date, created_at FROM groups WHERE name = 'AI-1'");
  const r = await executeTool(f.db, f.manager, 'group_roster', { group: 'AI' });
  assert.equal((r.result as any).ambiguous, true);
});
