import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers.ts';
import { saveAttendance, getLesson } from '../server/services/attendance.ts';
import { run, get } from '../server/db.ts';

// Fixed today = Wed 2026-12-16. AI-1 meets Mon/Fri. Mon 2026-12-14 (2 days ago), Fri 2026-12-11 (5 days ago).

test('TEST-ATT-01 marking on a non-scheduled day → 422', async () => {
  const f = await fixture();
  await assert.rejects(() => saveAttendance(f.db, f.teacher, f.groupAI, '2026-12-15', [{ student_id: f.studentA, status: 'present' }]), (e: any) => e.status === 422);
  await assert.rejects(() => saveAttendance(f.db, f.teacher, f.groupAI, '2026-12-18', [{ student_id: f.studentA, status: 'present' }]), (e: any) => e.status === 422, 'future');
});

test('TEST-ATT-02 teacher edit window is 3 days; admin may override', async () => {
  const f = await fixture();
  const ok = await saveAttendance(f.db, f.teacher, f.groupAI, '2026-12-14', [{ student_id: f.studentA, status: 'absent' }]);
  assert.equal(ok.changed, 1);
  await assert.rejects(() => saveAttendance(f.db, f.teacher, f.groupAI, '2026-12-11', [{ student_id: f.studentA, status: 'present' }]), (e: any) => e.status === 403);
  const r = await saveAttendance(f.db, f.admin, f.groupAI, '2026-12-11', [{ student_id: f.studentA, status: 'present' }]);
  assert.equal(r.changed, 1);
});

test('teacher cannot mark another teacher\'s group (404) and manager cannot mark at all (403)', async () => {
  const f = await fixture();
  await assert.rejects(() => saveAttendance(f.db, f.teacher, f.groupFE, '2026-12-14', [{ student_id: f.studentB, status: 'present' }]), (e: any) => e.status === 404);
  await assert.rejects(() => saveAttendance(f.db, f.manager, f.groupAI, '2026-12-14', [{ student_id: f.studentA, status: 'present' }]), (e: any) => e.status === 403);
});

test('BR-031 only enrolled students can be marked', async () => {
  const f = await fixture();
  await assert.rejects(() => saveAttendance(f.db, f.teacher, f.groupAI, '2026-12-14', [{ student_id: f.studentB, status: 'present' }]), (e: any) => e.status === 422);
});

test('absence queues a Telegram notification for a linked parent', async () => {
  const f = await fixture();
  await run(f.db, "INSERT INTO parents (student_id, full_name, telegram_chat_id, created_at) VALUES (?, 'Мама', '777', '2026-12-01')", f.studentA);
  await saveAttendance(f.db, f.teacher, f.groupAI, '2026-12-14', [{ student_id: f.studentA, status: 'absent' }]);
  const n = (await get(f.db, 'SELECT text FROM notifications'))!;
  assert.match(n.text, /Алиев Азиз пропустил/);
  const lesson = await getLesson(f.db, f.student, f.groupAI, '2026-12-14');
  assert.equal(lesson.roster.length, 1);
  assert.equal(lesson.roster[0].status, 'absent');
});
