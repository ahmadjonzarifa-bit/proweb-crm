import { all, get, run, tx, audit, nowIso, today, daysBetween, weekday, type DB } from '../db.ts';
import { badRequest, forbidden, rule } from '../http.ts';
import { assertGroupVisible, can, type AuthUser } from '../rbac.ts';
import { parseDays } from './schedule.ts';

export const TEACHER_EDIT_WINDOW_DAYS = 3; // BR-030 (OQ-06)
export const STATUSES = ['present', 'absent', 'excused'] as const;
export type AttStatus = (typeof STATUSES)[number];

export function assertScheduledDate(db: DB, groupId: number, date: string) {
  const g = get<{ days: string; start_date: string; end_date: string | null }>(db, 'SELECT days, start_date, end_date FROM groups WHERE id = ?', groupId)!;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw badRequest('Дата в формате ГГГГ-ММ-ДД');
  if (!parseDays(g.days).includes(weekday(date)) || date < g.start_date || (g.end_date && date > g.end_date))
    throw rule('В этот день у группы нет занятия по расписанию');
}

/** Returns { editable, reason } for current user on that lesson date (BR-030). */
export function editability(user: AuthUser, date: string) {
  if (date > today()) return { editable: false, reason: 'Нельзя отмечать будущие занятия' };
  if (can(user, 'attendance.override')) return { editable: true, reason: null };
  if (!can(user, 'attendance.mark')) return { editable: false, reason: 'Только просмотр' };
  if (daysBetween(date, today()) > TEACHER_EDIT_WINDOW_DAYS)
    return { editable: false, reason: `Преподаватель может отмечать посещаемость в течение ${TEACHER_EDIT_WINDOW_DAYS} дней после урока. Для исправления обратитесь к администратору.` };
  return { editable: true, reason: null };
}

/** BR-031: students actively enrolled on that date. */
export function rosterOn(db: DB, groupId: number, date: string) {
  return all<{ student_id: number; full_name: string }>(db,
    `SELECT s.id AS student_id, s.full_name FROM enrollments e JOIN students s ON s.id = e.student_id
     WHERE e.group_id = ? AND e.joined_at <= ? AND (e.left_at IS NULL OR e.left_at > ?)
     ORDER BY s.full_name`, groupId, date, date);
}

export function getLesson(db: DB, user: AuthUser, groupId: number, date: string) {
  assertGroupVisible(db, user, groupId);
  assertScheduledDate(db, groupId, date);
  const lesson = get<{ id: number }>(db, 'SELECT id FROM lessons WHERE group_id = ? AND date = ?', groupId, date);
  const marks = lesson ? all<{ student_id: number; status: AttStatus }>(db, 'SELECT student_id, status FROM attendance WHERE lesson_id = ?', lesson.id) : [];
  const mm = new Map(marks.map((m) => [m.student_id, m.status]));
  let roster = rosterOn(db, groupId, date).map((r) => ({ ...r, status: mm.get(r.student_id) ?? null }));
  if (user.role === 'student') roster = roster.filter((r) => r.student_id === user.student_id);
  return { group_id: groupId, date, marked: !!lesson, roster, ...editability(user, date) };
}

export function saveAttendance(db: DB, user: AuthUser, groupId: number, date: string, marks: { student_id: number; status: AttStatus }[]) {
  if (!can(user, 'attendance.mark')) throw forbidden();
  assertGroupVisible(db, user, groupId);
  assertScheduledDate(db, groupId, date);
  const ed = editability(user, date);
  if (!ed.editable) throw (date > today() ? rule(ed.reason!) : forbidden(ed.reason!));
  if (!Array.isArray(marks) || !marks.length) throw badRequest('Нет отметок');
  const roster = new Set(rosterOn(db, groupId, date).map((r) => r.student_id));
  for (const m of marks) {
    if (!STATUSES.includes(m.status)) throw badRequest('Недопустимый статус посещаемости');
    if (!roster.has(m.student_id)) throw rule('Студент не зачислен в группу на эту дату', { student_id: m.student_id });
  }
  return tx(db, () => {
    let lesson = get<{ id: number }>(db, 'SELECT id FROM lessons WHERE group_id = ? AND date = ?', groupId, date);
    if (!lesson) lesson = { id: run(db, 'INSERT INTO lessons (group_id, date, created_by, created_at) VALUES (?,?,?,?)', groupId, date, user.id, nowIso()).id };
    const newlyAbsent: number[] = [];
    let changed = 0;
    for (const m of marks) {
      const prev = get<{ status: string }>(db, 'SELECT status FROM attendance WHERE lesson_id = ? AND student_id = ?', lesson.id, m.student_id);
      if (prev?.status === m.status) continue;
      run(db, `INSERT INTO attendance (lesson_id, student_id, status, marked_by, marked_at) VALUES (?,?,?,?,?)
               ON CONFLICT(lesson_id, student_id) DO UPDATE SET status = excluded.status, marked_by = excluded.marked_by, marked_at = excluded.marked_at`,
        lesson.id, m.student_id, m.status, user.id, nowIso());
      changed++;
      if (m.status === 'absent') newlyAbsent.push(m.student_id);
    }
    if (changed) audit(db, user.id, 'attendance.save', 'lessons', lesson.id, { group_id: groupId, date, changed });
    // M8: queue absence notifications for linked parents
    const g = get<{ name: string; start_time: string }>(db, 'SELECT name, start_time FROM groups WHERE id = ?', groupId)!;
    for (const sid of newlyAbsent) {
      const parents = all<{ id: number }>(db, 'SELECT id FROM parents WHERE student_id = ? AND telegram_chat_id IS NOT NULL', sid);
      const st = get<{ full_name: string }>(db, 'SELECT full_name FROM students WHERE id = ?', sid)!;
      for (const p of parents)
        run(db, 'INSERT INTO notifications (parent_id, text, created_at) VALUES (?,?,?)', p.id,
          `${st.full_name} пропустил(а) занятие группы «${g.name}» ${date.split('-').reverse().join('.')} в ${g.start_time}.`, nowIso());
    }
    return { lesson_id: lesson.id, changed };
  });
}

/** Attendance stats per student for a group & range (used by UI and AI). */
export function attendanceReport(db: DB, groupId: number, from: string, to: string) {
  return all<{ student_id: number; full_name: string; present: number; absent: number; excused: number }>(db,
    `SELECT s.id AS student_id, s.full_name,
       SUM(a.status = 'present') AS present, SUM(a.status = 'absent') AS absent, SUM(a.status = 'excused') AS excused
     FROM attendance a JOIN lessons l ON l.id = a.lesson_id JOIN students s ON s.id = a.student_id
     WHERE l.group_id = ? AND l.date BETWEEN ? AND ?
     GROUP BY s.id ORDER BY absent DESC, s.full_name`, groupId, from, to)
    .map((r) => ({ ...r, rate: r.present + r.absent ? Math.round((r.present / (r.present + r.absent)) * 100) : null }));
}
