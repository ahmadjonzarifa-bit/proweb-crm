import { all, get, type DB } from './db.ts';
import { forbidden, notFound } from './http.ts';

export type Role = 'admin' | 'manager' | 'teacher' | 'student';
export const ROLES: readonly Role[] = ['admin', 'manager', 'teacher', 'student'];
export interface AuthUser { id: number; email: string; role: Role; full_name: string; student_id: number | null }

/** Permission matrix — mirrors PRD §3.3. */
export const PERMISSIONS = {
  'leads.read': ['admin', 'manager'],
  'leads.write': ['admin', 'manager'],
  'leads.delete': ['admin'],
  'students.read': ['admin', 'manager', 'teacher', 'student'],
  'students.write': ['admin', 'manager'],
  'students.contacts': ['admin', 'manager'],
  'courses.write': ['admin'],
  'classrooms.read': ['admin', 'manager', 'teacher'],
  'groups.write': ['admin'],
  'enroll': ['admin', 'manager'],
  'attendance.read': ['admin', 'manager', 'teacher', 'student'],
  'attendance.mark': ['admin', 'teacher'],
  'attendance.override': ['admin'],
  'finance.read': ['admin', 'manager'],
  'finance.write': ['admin', 'manager'],
  'finance.void': ['admin'],
  'dashboard.full': ['admin'],
  'dashboard.sales': ['admin', 'manager'],
  'assistant.use': ['admin', 'manager', 'teacher'],
  'kb.manage': ['admin'],
  'users.manage': ['admin'],
  'audit.read': ['admin'],
  'parents.manage': ['admin', 'manager'],
  'tokens.manage': ['admin', 'manager', 'teacher'],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export const can = (user: AuthUser | undefined, p: Permission) =>
  !!user && (PERMISSIONS[p] as readonly Role[]).includes(user.role);
export const assertCan = (user: AuthUser | undefined, p: Permission) => { if (!can(user, p)) throw forbidden(); };
export const permissionsOf = (role: Role) =>
  (Object.keys(PERMISSIONS) as Permission[]).filter((p) => (PERMISSIONS[p] as readonly Role[]).includes(role));

// ---- Scope: what is "own" (PRD §3.2) ----
export const teacherGroupIds = async (db: DB, user: AuthUser): Promise<number[]> =>
  (await all<{ id: number }>(db, 'SELECT id FROM groups WHERE teacher_id = ?', user.id)).map((r) => r.id);

/** null = no restriction (admin/manager). */
export async function groupScope(db: DB, user: AuthUser): Promise<number[] | null> {
  if (user.role === 'admin' || user.role === 'manager') return null;
  if (user.role === 'teacher') return await teacherGroupIds(db, user);
  if (!user.student_id) return [];
  return (await all<{ group_id: number }>(db, 'SELECT DISTINCT group_id FROM enrollments WHERE student_id = ?', user.student_id)).map((r) => r.group_id);
}

export async function assertGroupVisible(db: DB, user: AuthUser, groupId: number) {
  const exists = await get(db, 'SELECT id FROM groups WHERE id = ?', groupId);
  if (!exists) throw notFound('Группа не найдена');
  const scope = await groupScope(db, user);
  if (scope && !scope.includes(groupId)) throw notFound('Группа не найдена');
}

/** Student ids visible to user; null = all. Teachers: students actively enrolled in their groups. */
export async function studentScope(db: DB, user: AuthUser): Promise<number[] | null> {
  if (user.role === 'admin' || user.role === 'manager') return null;
  if (user.role === 'student') return user.student_id ? [user.student_id] : [];
  return (await all<{ student_id: number }>(db,
    `SELECT DISTINCT e.student_id FROM enrollments e JOIN groups g ON g.id = e.group_id
     WHERE g.teacher_id = ? AND e.status = 'active'`, user.id)).map((r) => r.student_id);
}

export async function assertStudentVisible(db: DB, user: AuthUser, studentId: number) {
  const scope = await studentScope(db, user);
  const exists = await get(db, 'SELECT id FROM students WHERE id = ?', studentId);
  if (!exists || (scope && !scope.includes(studentId))) throw notFound('Студент не найден');
}

/** Finance of a student: admin/manager or the student themself (BR-050). */
export async function assertFinanceVisible(db: DB, user: AuthUser, studentId: number) {
  if (can(user, 'finance.read')) { await assertStudentVisible(db, user, studentId); return; }
  if (user.role === 'student' && user.student_id === studentId) return;
  if (user.role === 'student') throw notFound('Студент не найден');
  throw forbidden('Финансовые данные недоступны для вашей роли');
}
