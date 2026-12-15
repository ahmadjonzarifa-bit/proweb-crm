/**
 * M6 assistant tools. The model only receives tools allowed for the role, and every await run()
 * re-checks permissions and "own" scope from the authenticated user (BR-060). Never trust IDs from the model.
 */
import { all, get, today, addDays, type DB } from '../db.ts';
import { can, groupScope, studentScope, type AuthUser, type Role } from '../rbac.ts';
import { listDebtors, balanceOf, ledger, paymentsSummary } from '../services/billing.ts';
import { expandSchedule, formatDays } from '../services/schedule.ts';
import { attendanceReport } from '../services/attendance.ts';
import { funnel } from '../services/dashboard.ts';

export interface ToolDef {
  name: string;
  label: string;
  description: string;
  roles: Role[];
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
  run: (db: DB, user: AuthUser, input: any) => Promise<unknown>;
}

export class ToolDenied extends Error {}

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const range = (input: any, defDays: number) => {
  const to = dateRe.test(input?.to) ? input.to : today();
  const from = dateRe.test(input?.from) ? input.from : addDays(to, -defDays + 1);
  return { from, to };
};
const norm = (s: string) => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[\s\-_]+/g, '');

/** Resolve a group by name within the user's scope. */
export async function resolveGroup(db: DB, user: AuthUser, query: string) {
  const scope = await groupScope(db, user);
  let groups = await all<{ id: number; name: string }>(db, 'SELECT id, name FROM groups ORDER BY name');
  if (scope) groups = groups.filter((g) => scope.includes(g.id));
  const q = norm(query);
  if (!q) return { error: 'Не указано название группы', candidates: groups.map((g) => g.name) };
  const exact = groups.filter((g) => norm(g.name) === q);
  const found = exact.length ? exact : groups.filter((g) => norm(g.name).includes(q) || q.includes(norm(g.name)));
  if (found.length === 1) return { group: found[0] };
  if (found.length > 1) return { ambiguous: true, candidates: found.map((g) => g.name) };
  return { error: user.role === 'teacher' ? `Группа «${query}» не найдена среди ваших групп` : `Группа «${query}» не найдена`, available: groups.map((g) => g.name) };
}

export async function resolveStudent(db: DB, user: AuthUser, query: string) {
  const scope = await studentScope(db, user);
  const q = `%${String(query || '').trim().toLowerCase()}%`;
  let rows = await all<{ id: number; full_name: string }>(db, 'SELECT id, full_name FROM students WHERE lower(full_name) LIKE ? ORDER BY full_name LIMIT 20', q);
  if (scope) rows = rows.filter((r) => scope.includes(r.id));
  if (rows.length === 1) return { student: rows[0] };
  if (rows.length > 1) return { ambiguous: true, candidates: rows.map((r) => r.full_name) };
  return { error: `Студент «${query}» не найден` };
}

const fin = (user: AuthUser) => { if (!can(user, 'finance.read')) throw new ToolDenied('Финансовые данные недоступны для вашей роли'); };

export const TOOLS: ToolDef[] = [
  {
    name: 'find_groups', label: 'Группы', roles: ['admin', 'manager', 'teacher'],
    description: 'Список учебных групп (в пределах прав пользователя): курс, преподаватель, дни и время, аудитория, число студентов. Используй для обзора групп или когда нужно узнать точное название группы.',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'Часть названия группы или курса (необязательно)' } }, additionalProperties: false },
    async run(db, user, input) {
      const scope = await groupScope(db, user);
      let rows = await all<any>(db, `SELECT g.id, g.name, c.name AS course, u.full_name AS teacher, g.days, g.start_time, g.end_time, r.name AS classroom, g.status, g.capacity,
          (SELECT COUNT(*) FROM enrollments e WHERE e.group_id = g.id AND e.status = 'active') AS students
        FROM groups g JOIN courses c ON c.id = g.course_id JOIN users u ON u.id = g.teacher_id JOIN classrooms r ON r.id = g.classroom_id ORDER BY g.name`);
      if (scope) rows = rows.filter((g) => scope.includes(g.id));
      const q = norm(input?.query || '');
      if (q) rows = rows.filter((g) => norm(g.name).includes(q) || norm(g.course).includes(q));
      return { groups: rows.map(({ id, days, ...g }) => ({ ...g, free_seats: g.capacity - g.students, days: formatDays(days) })) };
    },
  },
  {
    name: 'group_roster', label: 'Состав группы', roles: ['admin', 'manager', 'teacher'],
    description: 'Студенты, активно зачисленные в группу. Телефоны возвращаются только администратору и менеджеру.',
    input_schema: { type: 'object', properties: { group: { type: 'string', description: 'Название группы, например AI-1' } }, required: ['group'], additionalProperties: false },
    async run(db, user, input) {
      const r = await resolveGroup(db, user, input?.group);
      if (!('group' in r) || !r.group) return r;
      const rows = await all<any>(db, `SELECT s.full_name, s.phone, e.joined_at FROM enrollments e JOIN students s ON s.id = e.student_id
        WHERE e.group_id = ? AND e.status = 'active' ORDER BY s.full_name`, r.group.id);
      const contacts = can(user, 'students.contacts');
      return { group: r.group.name, count: rows.length, students: rows.map((s) => (contacts ? s : { full_name: s.full_name, joined_at: s.joined_at })) };
    },
  },
  {
    name: 'schedule', label: 'Расписание', roles: ['admin', 'manager', 'teacher'],
    description: 'Занятия по датам в диапазоне (по умолчанию — сегодня и 6 дней вперёд). Можно ограничить одной группой.',
    input_schema: { type: 'object', properties: { from: { type: 'string', description: 'ГГГГ-ММ-ДД' }, to: { type: 'string', description: 'ГГГГ-ММ-ДД' }, group: { type: 'string' } }, additionalProperties: false },
    async run(db, user, input) {
      const from = dateRe.test(input?.from) ? input.from : today();
      const to = dateRe.test(input?.to) ? input.to : addDays(from, 6);
      let groupId: number | null = null;
      if (input?.group) { const r = await resolveGroup(db, user, input.group); if (!('group' in r) || !r.group) return r; groupId = r.group.id; }
      const lessons = await expandSchedule(db, from, addDays(from, 31) < to ? addDays(from, 31) : to, { groupIds: await groupScope(db, user), groupId });
      return { from, to, lessons: lessons.map(({ date, group, course, teacher, classroom, start_time, end_time }) => ({ date, group, course, teacher, classroom, time: `${start_time}–${end_time}` })) };
    },
  },
  {
    name: 'attendance_report', label: 'Посещаемость', roles: ['admin', 'manager', 'teacher'],
    description: 'Посещаемость студентов группы за период (по умолчанию последние 30 дней): присутствия, пропуски, уважительные, процент.',
    input_schema: { type: 'object', properties: { group: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } }, required: ['group'], additionalProperties: false },
    async run(db, user, input) {
      const r = await resolveGroup(db, user, input?.group);
      if (!('group' in r) || !r.group) return r;
      const { from, to } = range(input, 30);
      return {
        group: r.group.name, from, to,
        note: 'absent — пропуски без уважительной причины (именно они считаются пропусками), excused — по уважительной, rate — посещаемость в %. Список уже отсортирован по absent. Не складывай absent и excused.',
        students: await attendanceReport(db, r.group.id, from, to),
      };
    },
  },
  {
    name: 'debtors', label: 'Должники', roles: ['admin', 'manager'],
    description: 'Студенты с задолженностью (баланс = начисления − платежи > 0), с суммой долга. Можно ограничить группой. Используй для вопросов «кто не заплатил», «кто должен».',
    input_schema: { type: 'object', properties: { group: { type: 'string', description: 'Название группы (необязательно)' } }, additionalProperties: false },
    async run(db, user, input) {
      fin(user);
      let groupId: number | null = null, groupName: string | null = null;
      if (input?.group) { const r = await resolveGroup(db, user, input.group); if (!('group' in r) || !r.group) return r; groupId = r.group.id; groupName = r.group.name; }
      const rows = await listDebtors(db, { groupId });
      return { as_of: today(), group: groupName, count: rows.length, total_debt: rows.reduce((s, r) => s + r.debt, 0),
        debtors: rows.map(({ full_name, debt, groups, phone }) => ({ full_name, debt, groups, phone })) };
    },
  },
  {
    name: 'student_balance', label: 'Баланс студента', roles: ['admin', 'manager'],
    description: 'Баланс студента: начислено, оплачено, долг или переплата, последние 5 операций.',
    input_schema: { type: 'object', properties: { student: { type: 'string', description: 'ФИО или его часть' } }, required: ['student'], additionalProperties: false },
    async run(db, user, input) {
      fin(user);
      const r = await resolveStudent(db, user, input?.student);
      if (!('student' in r) || !r.student) return r;
      const l = await ledger(db, r.student.id);
      return { as_of: today(), student: r.student.full_name, ...(await balanceOf(db, r.student.id)),
        last_operations: l.entries.slice(0, 5).map((e: any) => ({ date: e.date, kind: e.kind === 'charge' ? 'начисление' : 'платёж', amount: e.amount, voided: !!e.voided_at, description: e.description })) };
    },
  },
  {
    name: 'payments_summary', label: 'Поступления', roles: ['admin', 'manager'],
    description: 'Сумма поступлений и начислений за период (по умолчанию — текущий месяц), разбивка по способам оплаты.',
    input_schema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, additionalProperties: false },
    async run(db, user, input) {
      fin(user);
      const to = dateRe.test(input?.to) ? input.to : today();
      const from = dateRe.test(input?.from) ? input.from : today().slice(0, 7) + '-01';
      return await paymentsSummary(db, from, to);
    },
  },
  {
    name: 'lead_funnel', label: 'Воронка лидов', roles: ['admin', 'manager'],
    description: 'Лиды, созданные за период (по умолчанию 30 дней), по этапам: new, contacted, trial, paid, lost; конверсия в оплату.',
    input_schema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, additionalProperties: false },
    async run(db, user, input) {
      if (!can(user, 'leads.read')) throw new ToolDenied('Лиды недоступны для вашей роли');
      const { from, to } = range(input, 30);
      return { from, to, ...funnel(db, from, to) };
    },
  },
  {
    name: 'search_students', label: 'Поиск студентов', roles: ['admin', 'manager', 'teacher'],
    description: 'Поиск студентов по ФИО в пределах прав. Преподаватель видит только студентов своих групп и только ФИО.',
    input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    async run(db, user, input) {
      const scope = await studentScope(db, user);
      let rows = await all<any>(db, `SELECT s.id, s.full_name, s.phone, (SELECT GROUP_CONCAT(g.name, ', ') FROM enrollments e JOIN groups g ON g.id = e.group_id WHERE e.student_id = s.id AND e.status='active') AS groups
        FROM students s WHERE lower(s.full_name) LIKE ? ORDER BY s.full_name LIMIT 20`, `%${String(input?.query || '').toLowerCase()}%`);
      if (scope) rows = rows.filter((r) => scope.includes(r.id));
      const contacts = can(user, 'students.contacts');
      return { students: rows.map(({ id, phone, ...r }) => (contacts ? { ...r, phone } : r)) };
    },
  },
];

export const toolsFor = (user: AuthUser) => TOOLS.filter((t) => t.roles.includes(user.role));

/** Execute with role re-check. Returns JSON-serialisable result or { denied }. */
export async function executeTool(db: DB, user: AuthUser, name: string, input: unknown): Promise<{ ok: boolean; denied?: boolean; result: unknown }> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { ok: false, result: { error: `Неизвестный инструмент ${name}` } };
  if (!tool.roles.includes(user.role)) return { ok: false, denied: true, result: { error: 'Инструмент недоступен для вашей роли' } };
  try {
    return { ok: true, result: await tool.run(db, user, input ?? {}) };
  } catch (e) {
    if (e instanceof ToolDenied) return { ok: false, denied: true, result: { error: e.message } };
    throw e;
  }
}
