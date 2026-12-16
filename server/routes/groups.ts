import { Router } from 'express';
import { all, get, run, audit, today, addDays, type DB } from '../db.ts';
import { h, str, int, oneOf, dateStr, timeStr, idParam, notFound, badRequest, conflict, MAX_AMOUNT } from '../http.ts';
import { requireAuth, requirePerm } from '../auth.ts';
import { can, groupScope, assertGroupVisible, type AuthUser } from '../rbac.ts';
import { createGroup, updateGroup, enroll, leaveGroup, expandSchedule, parseDays, type GroupInput } from '../services/schedule.ts';
import { getLesson, saveAttendance, attendanceReport, STATUSES } from '../services/attendance.ts';
import { flushNotifications } from '../telegram/bot.ts';

const GROUP_SQL = `SELECT g.*, c.name AS course, c.monthly_price, u.full_name AS teacher, r.name AS classroom,
  (SELECT COUNT(*) FROM enrollments e WHERE e.group_id = g.id AND e.status = 'active') AS students
  FROM groups g JOIN courses c ON c.id = g.course_id JOIN users u ON u.id = g.teacher_id JOIN classrooms r ON r.id = g.classroom_id`;

function groupInput(b: any, prev?: any): GroupInput {
  const daysRaw = b.days ?? prev?.days;
  const days = (Array.isArray(daysRaw) ? daysRaw.map(Number) : parseDays(String(daysRaw || ''))).filter((d: number) => d >= 1 && d <= 7);
  return {
    name: str(b, 'name', { required: !prev, max: 40 }) ?? prev.name,
    course_id: int(b, 'course_id', { required: !prev }) ?? prev.course_id,
    teacher_id: int(b, 'teacher_id', { required: !prev }) ?? prev.teacher_id,
    classroom_id: int(b, 'classroom_id', { required: !prev }) ?? prev.classroom_id,
    days: [...new Set(days)] as number[],
    start_time: timeStr(b, 'start_time', { required: !prev }) ?? prev.start_time,
    end_time: timeStr(b, 'end_time', { required: !prev }) ?? prev.end_time,
    start_date: dateStr(b, 'start_date', { required: !prev }) ?? prev.start_date,
    end_date: b.end_date !== undefined ? dateStr(b, 'end_date') : prev?.end_date ?? null,
    capacity: int(b, 'capacity', { min: 1, max: 100 }) ?? prev?.capacity ?? 15,
    status: oneOf(b, 'status', ['active', 'finished'] as const) ?? prev?.status ?? 'active',
  };
}

export function groupRoutes(db: DB) {
  const r = Router();

  // ---- courses ----
  r.get('/courses', requireAuth, h(async (req) => {
    let rows = await all<any>(db, 'SELECT * FROM courses ORDER BY name');
    if (req.user!.role === 'student') {
      const ids = new Set((await all<any>(db, 'SELECT DISTINCT g.course_id FROM enrollments e JOIN groups g ON g.id = e.group_id WHERE e.student_id = ?', req.user!.student_id)).map((x) => x.course_id));
      rows = rows.filter((c) => ids.has(c.id));
    }
    return rows;
  }));
  r.post('/courses', requirePerm('courses.write'), h(async (req) => {
    const id = (await run(db, 'INSERT INTO courses (name, description, monthly_price, duration_months, is_active) VALUES (?,?,?,?,?)',
      str(req.body, 'name', { required: true, max: 80 }), str(req.body, 'description', { max: 2000 }) || '',
      int(req.body, 'monthly_price', { required: true, min: 0, max: MAX_AMOUNT }), int(req.body, 'duration_months', { min: 1, max: 60 }) ?? 6, req.body.is_active === false ? 0 : 1)).id;
    await audit(db, req.user!.id, 'course.create', 'courses', id);
    return { id };
  }));
  r.patch('/courses/:id', requirePerm('courses.write'), h(async (req) => {
    const id = idParam(req.params.id);
    const c = await get<any>(db, 'SELECT * FROM courses WHERE id = ?', id);
    if (!c) throw notFound();
    await run(db, 'UPDATE courses SET name=?, description=?, monthly_price=?, duration_months=?, is_active=? WHERE id=?',
      str(req.body, 'name', { max: 80 }) ?? c.name, req.body.description !== undefined ? (str(req.body, 'description', { max: 2000 }) ?? '') : c.description,
      int(req.body, 'monthly_price', { min: 0, max: MAX_AMOUNT }) ?? c.monthly_price, int(req.body, 'duration_months', { min: 1 }) ?? c.duration_months,
      req.body.is_active === undefined ? c.is_active : req.body.is_active ? 1 : 0, id);
    await audit(db, req.user!.id, 'course.update', 'courses', id);
    return { ok: true };
  }));
  r.delete('/courses/:id', requirePerm('courses.write'), h(async (req) => {
    const id = idParam(req.params.id);
    if (await get(db, 'SELECT id FROM groups WHERE course_id = ?', id)) throw conflict('У курса есть группы — снимите курс с продажи вместо удаления');
    const c = await get<any>(db, 'SELECT name FROM courses WHERE id = ?', id);
    if (!c) throw notFound();
    await run(db, 'DELETE FROM courses WHERE id = ?', id);
    await audit(db, req.user!.id, 'course.delete', 'courses', id, { name: c.name });
    return { ok: true };
  }));

  // ---- classrooms ----
  r.get('/classrooms', requirePerm('classrooms.read'), h(async () => await all(db, 'SELECT * FROM classrooms ORDER BY name')));
  r.post('/classrooms', requirePerm('groups.write'), h(async (req) => ({
    id: (await run(db, 'INSERT INTO classrooms (name, capacity) VALUES (?,?)', str(req.body, 'name', { required: true, max: 40 }), int(req.body, 'capacity', { min: 1, max: 200 }) ?? 15)).id,
  })));
  r.patch('/classrooms/:id', requirePerm('groups.write'), h(async (req) => {
    const id = idParam(req.params.id);
    const c = await get<any>(db, 'SELECT * FROM classrooms WHERE id = ?', id);
    if (!c) throw notFound();
    await run(db, 'UPDATE classrooms SET name = ?, capacity = ? WHERE id = ?', str(req.body, 'name', { max: 40 }) ?? c.name, int(req.body, 'capacity', { min: 1 }) ?? c.capacity, id);
    return { ok: true };
  }));
  r.delete('/classrooms/:id', requirePerm('groups.write'), h(async (req) => {
    const id = idParam(req.params.id);
    if (await get(db, 'SELECT id FROM groups WHERE classroom_id = ?', id)) throw conflict('Аудитория используется в группах');
    const c = await get<any>(db, 'SELECT name FROM classrooms WHERE id = ?', id);
    if (!c) throw notFound();
    await run(db, 'DELETE FROM classrooms WHERE id = ?', id);
    await audit(db, req.user!.id, 'classroom.delete', 'classrooms', id, { name: c.name });
    return { ok: true };
  }));

  // ---- groups ----
  r.get('/groups', requireAuth, h(async (req) => {
    const scope = await groupScope(db, req.user!);
    let rows = await all<any>(db, `${GROUP_SQL} ORDER BY g.status, g.name`);
    if (scope) rows = rows.filter((g) => scope.includes(g.id));
    return rows;
  }));
  r.post('/groups', requirePerm('groups.write'), h(async (req) => ({ id: await createGroup(db, groupInput(req.body), req.user!.id) })));
  r.get('/groups/:id', requireAuth, h(async (req) => {
    const id = idParam(req.params.id), user = req.user!;
    await assertGroupVisible(db, user, id);
    const g = (await get<any>(db, `${GROUP_SQL} WHERE g.id = ?`, id))!;
    let roster: any[] = [];
    if (user.role !== 'student') {
      roster = await all<any>(db, `SELECT e.id AS enrollment_id, e.joined_at, s.id AS student_id, s.full_name, s.phone FROM enrollments e
        JOIN students s ON s.id = e.student_id WHERE e.group_id = ? AND e.status = 'active' ORDER BY s.full_name`, id);
      if (!can(user, 'students.contacts')) roster = roster.map(({ phone, ...x }) => x);
    }
    const t = today();
    const upcoming = (await expandSchedule(db, addDays(t, -14), addDays(t, 14), { groupId: id })).map((l) => l.date);
    const marked = new Set((await all<any>(db, 'SELECT date FROM lessons WHERE group_id = ?', id)).map((l) => l.date));
    return { ...g, roster, lesson_dates: upcoming.map((d) => ({ date: d, marked: marked.has(d) })), can_mark: can(user, 'attendance.mark') };
  }));
  r.patch('/groups/:id', requirePerm('groups.write'), h(async (req) => {
    const id = idParam(req.params.id);
    const prev = await get<any>(db, 'SELECT * FROM groups WHERE id = ?', id);
    if (!prev) throw notFound('Группа не найдена');
    await updateGroup(db, id, groupInput(req.body, prev), req.user!.id);
    return { ok: true };
  }));
  r.post('/groups/:id/enroll', requirePerm('enroll'), h(async (req) => ({
    id: await enroll(db, idParam(req.params.id), int(req.body, 'student_id', { required: true })!, req.user!.id),
  })));
  r.post('/enrollments/:id/leave', requirePerm('enroll'), h(async (req) => { await leaveGroup(db, idParam(req.params.id), req.user!.id); return { ok: true }; }));

  r.get('/groups/:id/attendance-report', requireAuth, h(async (req) => {
    const id = idParam(req.params.id);
    await assertGroupVisible(db, req.user!, id);
    if (req.user!.role === 'student') throw notFound();
    const to = dateStr(req.query, 'to') || today();
    const from = dateStr(req.query, 'from') || addDays(to, -29);
    return await attendanceReport(db, id, from, to);
  }));
  r.get('/groups/:id/lessons/:date', requireAuth, h(async (req) => await getLesson(db, req.user!, idParam(req.params.id), String(req.params.date))));
  r.put('/groups/:id/lessons/:date/attendance', requirePerm('attendance.mark'), h(async (req) => {
    const marks = Array.isArray(req.body?.marks) ? req.body.marks : null;
    if (!marks) throw badRequest('Передайте marks');
    const out = await saveAttendance(db, req.user!, idParam(req.params.id), String(req.params.date),
      marks.map((m: any) => ({ student_id: Number(m.student_id), status: STATUSES.includes(m.status) ? m.status : '__bad' })));
    await flushNotifications(db).catch((e) => console.error('[telegram] flush', e)); // M8: absence → parent, right away (serverless-safe)
    return out;
  }));

  // ---- schedule ----
  r.get('/schedule', requireAuth, h(async (req) => {
    const q = req.query;
    const from = dateStr(q, 'from') || today();
    const to = dateStr(q, 'to') || addDays(from, 6);
    const user: AuthUser = req.user!;
    return await expandSchedule(db, from, to, {
      groupIds: await groupScope(db, user), groupId: int(q, 'group_id'), teacherId: int(q, 'teacher_id'), classroomId: int(q, 'classroom_id'),
    });
  }));
  return r;
}
