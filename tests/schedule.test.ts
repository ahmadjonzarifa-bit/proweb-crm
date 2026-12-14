import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers.ts';
import { createGroup, enroll, type GroupInput } from '../server/services/schedule.ts';
import { run, get } from '../server/db.ts';

const base = (f: Awaited<ReturnType<typeof fixture>>, over: Partial<GroupInput>): GroupInput => ({
  name: 'NEW-1', course_id: f.courseAI, teacher_id: f.teacher2.id, classroom_id: f.room1, days: [1, 3],
  start_time: '18:00', end_time: '19:30', start_date: '2026-12-01', end_date: null, capacity: 10, ...over,
});

test('TEST-SCHED-01 same room, overlapping day & time → 409 with group name', async () => {
  const f = await fixture(); // AI-1: room1, Mon/Fri 19:00–20:30
  await assert.rejects(() => createGroup(f.db, base(f, {}), f.admin.id), (e: any) => e.status === 409 && /AI-1/.test(e.message) && e.details.conflicts[0].reason === 'classroom');
});

test('TEST-SCHED-02 touching edges is not a conflict; other days are fine', async () => {
  const f = await fixture();
  assert.ok(await createGroup(f.db, base(f, { name: 'EDGE', start_time: '18:00', end_time: '19:00' }), f.admin.id));
  assert.ok(await createGroup(f.db, base(f, { name: 'TUE', days: [2, 4], start_time: '19:00', end_time: '20:30' }), f.admin.id));
});

test('BR-024 teacher cannot teach two overlapping groups', async () => {
  const f = await fixture(); // teacher teaches AI-1 Mon 19:00–20:30
  await assert.rejects(() => createGroup(f.db, base(f, { classroom_id: f.room2, teacher_id: f.teacher.id, days: [1], start_time: '20:00', end_time: '21:00' }), f.admin.id),
    (e: any) => e.status === 409 && e.details.conflicts.some((c: any) => c.reason === 'teacher'));
});

test('date ranges that do not overlap do not conflict; finished groups ignored', async () => {
  const f = await fixture();
  await run(f.db, "UPDATE groups SET end_date = '2026-11-30' WHERE id = ?", f.groupAI);
  assert.ok(await createGroup(f.db, base(f, { start_date: '2026-12-01' }), f.admin.id));
});

test('validation: end after start, at least one day', async () => {
  const f = await fixture();
  await assert.rejects(() => createGroup(f.db, base(f, { name: 'BAD', start_time: '20:00', end_time: '19:00' }), f.admin.id), /позже/);
  await assert.rejects(() => createGroup(f.db, base(f, { name: 'BAD2', days: [] }), f.admin.id), /день недели/);
});

test('TEST-ENR-01 enrolling into a full group → 409; duplicate enrollment → 409', async () => {
  const f = await fixture();
  await run(f.db, 'UPDATE groups SET capacity = 1 WHERE id = ?', f.groupAI);
  await assert.rejects(() => enroll(f.db, f.groupAI, f.studentB, f.manager.id), (e: any) => e.status === 409 && /заполнена/.test(e.message));
  await assert.rejects(() => enroll(f.db, f.groupFE, f.studentB, f.manager.id), (e: any) => e.status === 409 && /уже зачислен/.test(e.message));
  await enroll(f.db, f.groupFE, f.studentA, f.manager.id);
  assert.equal((await get(f.db, "SELECT COUNT(*) AS n FROM charges WHERE student_id = ? AND period = '2026-12'", f.studentA))!.n, 1, 'BR-041 charge on enrollment');
});
