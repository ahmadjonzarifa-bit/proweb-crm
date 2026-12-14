import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers.ts';
import { saveAttendance, getLesson } from '../server/services/attendance.ts';
import { run, get } from '../server/db.ts';

// Fixed today = Wed 2026-12-16. AI-1 meets Mon/Fri. Mon 2026-12-14 (2 days ago), Fri 2026-12-11 (5 days ago).

test('TEST-ATT-01 marking on a non-scheduled day → 422', () => {
  const f = fixture();
  assert.throws(() => saveAttendance(f.db, f.teacher, f.groupAI, '2026-12-15', [{ student_id: f.studentA, status: 'present' }]), (e: any) => e.status === 422);
  assert.throws(() => saveAttendance(f.db, f.teacher, f.groupAI, '2026-12-18', [{ student_id: f.studentA, status: 'present' }]), (e: any) => e.status === 422, 'future');
});

test('TEST-ATT-02 teacher edit window is 3 days; admin may override', () => {
  const f = fixture();
  const ok = saveAttendance(f.db, f.teacher, f.groupAI, '2026-12-14', [{ student_id: f.studentA, status: 'absent' }]);
  assert.equal(ok.changed, 1);
  assert.throws(() => saveAttendance(f.db, f.teacher, f.groupAI, '2026-12-11', [{ student_id: f.studentA, status: 'present' }]), (e: any) => e.status === 403);
  const r = saveAttendance(f.db, f.admin, f.groupAI, '2026-12-11', [{ student_id: f.studentA, status: 'present' }]);
  assert.equal(r.changed, 1);
});

test('teacher cannot mark another teacher\'s group (404) and manager cannot mark at all (403)', () => {
  const f = fixture();
  assert.throws(() => saveAttendance(f.db, f.teacher, f.groupFE, '2026-12-14', [{ student_id: f.studentB, status: 'present' }]), (e: any) => e.status === 404);
  assert.throws(() => saveAttendance(f.db, f.manager, f.groupAI, '2026-12-14', [{ student_id: f.studentA, status: 'present' }]), (e: any) => e.status === 403);
});

test('BR-031 only enrolled students can be marked', () => {
  const f = fixture();
  assert.throws(() => saveAttendance(f.db, f.teacher, f.groupAI, '2026-12-14', [{ student_id: f.studentB, status: 'present' }]), (e: any) => e.status === 422);
});

test('absence queues a Telegram notification for a linked parent', () => {
  const f = fixture();
  run(f.db, "INSERT INTO parents (student_id, full_name, telegram_chat_id, created_at) VALUES (?, 'Мама', '777', '2026-12-01')", f.studentA);
  saveAttendance(f.db, f.teacher, f.groupAI, '2026-12-14', [{ student_id: f.studentA, status: 'absent' }]);
  const n = get(f.db, 'SELECT text FROM notifications')!;
  assert.match(n.text, /Алиев Азиз пропустил/);
  const lesson = getLesson(f.db, f.student, f.groupAI, '2026-12-14');
  assert.equal(lesson.roster.length, 1);
  assert.equal(lesson.roster[0].status, 'absent');
});
