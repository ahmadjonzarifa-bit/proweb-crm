import { all, get, run, tx, audit, nowIso, today, currentPeriod, addDays, weekday, type DB } from '../db.ts';
import { badRequest, conflict, notFound, rule, isDate } from '../http.ts';
import { chargeEnrollment } from './billing.ts';

export interface GroupInput {
  name: string; course_id: number; teacher_id: number; classroom_id: number;
  days: number[]; start_time: string; end_time: string; start_date: string; end_date: string | null;
  capacity: number; status?: 'active' | 'finished';
}

export const parseDays = (s: string) => s.split(',').map(Number).filter((n) => n >= 1 && n <= 7);
export const DAY_NAMES = ['', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const formatDays = (s: string) => parseDays(s).map((d) => DAY_NAMES[d]).join(', ');

/** BR-023 / BR-024: overlapping days ∧ times (touching edges allowed) ∧ date ranges ∧ same room or teacher. */
export async function findConflicts(db: DB, g: GroupInput, excludeId: number | null = null) {
  if (g.status === 'finished') return [];
  const others = await all<any>(db,
    `SELECT g.id, g.name, g.days, g.start_time, g.end_time, g.start_date, g.end_date, g.classroom_id, g.teacher_id,
            c.name AS classroom, u.full_name AS teacher
     FROM groups g JOIN classrooms c ON c.id = g.classroom_id JOIN users u ON u.id = g.teacher_id
     WHERE g.status = 'active' AND g.id != ? AND (g.classroom_id = ? OR g.teacher_id = ?)`,
    excludeId ?? -1, g.classroom_id, g.teacher_id);
  const out: { group_id: number; group: string; reason: 'classroom' | 'teacher'; days: string; time: string }[] = [];
  for (const o of others) {
    const shared = parseDays(o.days).filter((d) => g.days.includes(d));
    if (!shared.length) continue;
    if (!(g.start_time < o.end_time && o.start_time < g.end_time)) continue;
    const aEnd = g.end_date ?? '9999-12-31', bEnd = o.end_date ?? '9999-12-31';
    if (!(g.start_date <= bEnd && o.start_date <= aEnd)) continue;
    const time = `${o.start_time}–${o.end_time}`;
    const days = shared.map((d) => DAY_NAMES[d]).join(', ');
    if (o.classroom_id === g.classroom_id) out.push({ group_id: o.id, group: o.name, reason: 'classroom', days, time });
    if (o.teacher_id === g.teacher_id) out.push({ group_id: o.id, group: o.name, reason: 'teacher', days, time });
  }
  return out;
}

export async function validateGroup(db: DB, g: GroupInput) {
  if (!g.days.length) throw badRequest('Выберите хотя бы один день недели', { field: 'days' });
  if (!(g.end_time > g.start_time)) throw badRequest('Время окончания должно быть позже начала', { field: 'end_time' });
  if (g.end_date && g.end_date < g.start_date) throw badRequest('Дата окончания раньше даты начала', { field: 'end_date' });
  if (!await get(db, 'SELECT id FROM courses WHERE id = ?', g.course_id)) throw badRequest('Курс не найден', { field: 'course_id' });
  if (!await get(db, "SELECT id FROM users WHERE id = ? AND role = 'teacher' AND is_active = 1", g.teacher_id)) throw badRequest('Преподаватель не найден', { field: 'teacher_id' });
  if (!await get(db, 'SELECT id FROM classrooms WHERE id = ?', g.classroom_id)) throw badRequest('Аудитория не найдена', { field: 'classroom_id' });
}

const conflictMessage = (c: Awaited<ReturnType<typeof findConflicts>>) =>
  'Пересечение расписания: ' + c.map((x) => `${x.reason === 'classroom' ? 'аудитория занята' : 'преподаватель занят'} группой «${x.group}» (${x.days}, ${x.time})`).join('; ');

export async function createGroup(db: DB, g: GroupInput, userId: number | null) {
  await validateGroup(db, g);
  return await tx(db, async (db) => {
    const c = await findConflicts(db, g);
    if (c.length) throw conflict(conflictMessage(c), { conflicts: c });
    const r = await run(db,
      `INSERT INTO groups (name, course_id, teacher_id, classroom_id, days, start_time, end_time, start_date, end_date, capacity, status, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      g.name, g.course_id, g.teacher_id, g.classroom_id, [...g.days].sort().join(','), g.start_time, g.end_time, g.start_date, g.end_date, g.capacity, g.status || 'active', nowIso());
    await audit(db, userId, 'group.create', 'groups', r.id, { name: g.name });
    return r.id;
  });
}

export async function updateGroup(db: DB, id: number, g: GroupInput, userId: number | null) {
  if (!await get(db, 'SELECT id FROM groups WHERE id = ?', id)) throw notFound('Группа не найдена');
  await validateGroup(db, g);
  return await tx(db, async (db) => {
    const c = await findConflicts(db, g, id);
    if (c.length) throw conflict(conflictMessage(c), { conflicts: c });
    const active = (await get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM enrollments WHERE group_id = ? AND status = 'active'", id))!.n;
    if (g.capacity < active) throw rule(`Вместимость меньше числа студентов в группе (${active})`, { field: 'capacity' });
    await run(db, `UPDATE groups SET name=?, course_id=?, teacher_id=?, classroom_id=?, days=?, start_time=?, end_time=?, start_date=?, end_date=?, capacity=?, status=? WHERE id=?`,
      g.name, g.course_id, g.teacher_id, g.classroom_id, [...g.days].sort().join(','), g.start_time, g.end_time, g.start_date, g.end_date, g.capacity, g.status || 'active', id);
    await audit(db, userId, 'group.update', 'groups', id, { name: g.name });
  });
}

/** BR-020, BR-021, BR-041 */
export async function enroll(db: DB, groupId: number, studentId: number, userId: number | null, joinedAt = today()) {
  return await tx(db, async (db) => {
    const g = await get<{ capacity: number; status: string; name: string }>(db, 'SELECT capacity, status, name FROM groups WHERE id = ?', groupId);
    if (!g) throw notFound('Группа не найдена');
    if (g.status !== 'active') throw rule('Группа завершена — зачисление невозможно');
    if (!await get(db, 'SELECT id FROM students WHERE id = ?', studentId)) throw notFound('Студент не найден');
    if (await get(db, "SELECT id FROM enrollments WHERE group_id = ? AND student_id = ? AND status = 'active'", groupId, studentId))
      throw conflict('Студент уже зачислен в эту группу');
    const n = (await get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM enrollments WHERE group_id = ? AND status = 'active'", groupId))!.n;
    if (n >= g.capacity) throw conflict(`Группа «${g.name}» заполнена (${n}/${g.capacity})`);
    const r = await run(db, 'INSERT INTO enrollments (group_id, student_id, status, joined_at) VALUES (?,?,?,?)', groupId, studentId, 'active', joinedAt);
    await chargeEnrollment(db, r.id, joinedAt.slice(0, 7) > currentPeriod() ? joinedAt.slice(0, 7) : currentPeriod(), userId);
    await audit(db, userId, 'enrollment.create', 'enrollments', r.id, { group_id: groupId, student_id: studentId });
    return r.id;
  });
}

/** BR-022 */
export async function leaveGroup(db: DB, enrollmentId: number, userId: number | null) {
  return await tx(db, async (db) => {
    const e = await get(db, 'SELECT * FROM enrollments WHERE id = ?', enrollmentId);
    if (!e) throw notFound('Зачисление не найдено');
    if (e.status !== 'active') throw conflict('Студент уже исключён из группы');
    await run(db, "UPDATE enrollments SET status = 'left', left_at = ? WHERE id = ?", today(), enrollmentId);
    await audit(db, userId, 'enrollment.leave', 'enrollments', enrollmentId, { group_id: e.group_id, student_id: e.student_id });
  });
}

/** Expanded calendar: each scheduled class between from..to for given groups. */
export async function expandSchedule(db: DB, from: string, to: string, filter: { groupIds?: number[] | null; teacherId?: number | null; classroomId?: number | null; groupId?: number | null }) {
  if (!isDate(from) || !isDate(to) || to < from) throw badRequest('Неверный диапазон дат');
  if ((Date.parse(to) - Date.parse(from)) / 86400000 > 62) throw badRequest('Диапазон не более 62 дней');
  let groups = await all<any>(db,
    `SELECT g.*, c.name AS course, u.full_name AS teacher, r.name AS classroom
     FROM groups g JOIN courses c ON c.id = g.course_id JOIN users u ON u.id = g.teacher_id JOIN classrooms r ON r.id = g.classroom_id
     WHERE g.status = 'active'`);
  if (filter.groupIds) groups = groups.filter((g) => filter.groupIds!.includes(g.id));
  if (filter.groupId) groups = groups.filter((g) => g.id === filter.groupId);
  if (filter.teacherId) groups = groups.filter((g) => g.teacher_id === filter.teacherId);
  if (filter.classroomId) groups = groups.filter((g) => g.classroom_id === filter.classroomId);
  const out: any[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const wd = weekday(d);
    for (const g of groups) {
      if (!parseDays(g.days).includes(wd)) continue;
      if (d < g.start_date || (g.end_date && d > g.end_date)) continue;
      out.push({ date: d, group_id: g.id, group: g.name, course: g.course, teacher: g.teacher, teacher_id: g.teacher_id,
        classroom: g.classroom, classroom_id: g.classroom_id, start_time: g.start_time, end_time: g.end_time });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));
}
