import { openDb, setNow, run, nowIso, type DB } from '../server/db.ts';
import { hashPassword } from '../server/auth.ts';
import { loadUser } from '../server/auth.ts';
import type { AuthUser } from '../server/rbac.ts';

export const PASSWORD = 'test-password-1';
/** Fixed clock: Wednesday 2026-12-16, 12:00 Tashkent. */
export const TODAY = '2026-12-16';
setNow(new Date('2026-12-16T07:00:00.000Z'));

export interface Fixture {
  db: DB; admin: AuthUser; manager: AuthUser; teacher: AuthUser; teacher2: AuthUser; student: AuthUser;
  courseAI: number; courseFE: number; room1: number; room2: number; groupAI: number; groupFE: number;
  studentA: number; studentB: number;
}

const hash = hashPassword(PASSWORD); // compute once (scrypt is slow)

export function fixture(): Fixture {
  const db = openDb(':memory:');
  const u = (email: string, role: string, name: string) =>
    run(db, 'INSERT INTO users (email, password_hash, role, full_name, created_at) VALUES (?,?,?,?,?)', email, hash, role, name, nowIso()).id;
  const admin = u('admin@t.uz', 'admin', 'Админ'), manager = u('manager@t.uz', 'manager', 'Менеджер');
  const teacher = u('teacher@t.uz', 'teacher', 'Учитель Один'), teacher2 = u('teacher2@t.uz', 'teacher', 'Учитель Два');
  const studentUser = u('student@t.uz', 'student', 'Студент А');
  const courseAI = run(db, "INSERT INTO courses (name, monthly_price) VALUES ('AI', 800000)").id;
  const courseFE = run(db, "INSERT INTO courses (name, monthly_price) VALUES ('FE', 600000)").id;
  const room1 = run(db, "INSERT INTO classrooms (name, capacity) VALUES ('101', 15)").id;
  const room2 = run(db, "INSERT INTO classrooms (name, capacity) VALUES ('102', 15)").id;
  // AI-1: Mon/Fri 19:00–20:30 in room1 by teacher; FE-1: Mon/Wed 10:00–12:00 room2 by teacher2
  const g = (name: string, c: number, t: number, r: number, days: string, s: string, e: string, cap = 15) =>
    run(db, "INSERT INTO groups (name, course_id, teacher_id, classroom_id, days, start_time, end_time, start_date, capacity, status, created_at) VALUES (?,?,?,?,?,?,?,'2026-10-01',?,'active',?)",
      name, c, t, r, days, s, e, cap, nowIso()).id;
  const groupAI = g('AI-1', courseAI, teacher, room1, '1,5', '19:00', '20:30');
  const groupFE = g('FE-1', courseFE, teacher2, room2, '1,3', '10:00', '12:00');
  const st = (name: string, phone: string, userId: number | null) =>
    run(db, 'INSERT INTO students (full_name, phone, phone_norm, user_id, created_at) VALUES (?,?,?,?,?)', name, phone, phone.replace(/\D/g, ''), userId, nowIso()).id;
  const studentA = st('Алиев Азиз', '+998901112233', studentUser);
  const studentB = st('Ким Мадина', '+998904445566', null);
  run(db, "INSERT INTO enrollments (group_id, student_id, status, joined_at) VALUES (?,?,'active','2026-10-01')", groupAI, studentA);
  run(db, "INSERT INTO enrollments (group_id, student_id, status, joined_at) VALUES (?,?,'active','2026-10-01')", groupFE, studentB);
  const L = (id: number) => loadUser(db, id)!;
  return { db, admin: L(admin), manager: L(manager), teacher: L(teacher), teacher2: L(teacher2), student: L(studentUser),
    courseAI, courseFE, room1, room2, groupAI, groupFE, studentA, studentB };
}
