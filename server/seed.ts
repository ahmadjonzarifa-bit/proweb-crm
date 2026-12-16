/**
 * Demo data (PRD §9: all names, phones and prices are fictional). Dates are relative to "today".
 * The data set is built synchronously in an in-memory SQLite database and then copied in batches
 * into the target DB — a handful of round trips even for a remote Turso database.
 */
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openDb, defaultDbPath, schemaSql, nowIso, today, addDays, weekday, normPhone, type DB } from './db.ts';
import { hashPassword } from './auth.ts';
import { parseDays } from './services/schedule.ts';
import { chunkDocument, invalidateKb } from './ai/rag.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const DEMO_EMAILS = { admin: 'admin@proweb.demo', manager: 'manager@proweb.demo', teacher: 'teacher@proweb.demo', student: 'student@proweb.demo' };

function prng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const FIRST_M = ['Азиз', 'Бобур', 'Жасур', 'Шерзод', 'Тимур', 'Отабек', 'Сардор', 'Дониёр', 'Артём', 'Руслан', 'Улугбек', 'Ислом', 'Даниил', 'Фаррух', 'Санжар', 'Акмаль'];
const FIRST_F = ['Мадина', 'Дилноза', 'Севара', 'Камила', 'Нигора', 'Алина', 'Зарина', 'Малика', 'Анастасия', 'Шахноза', 'Гулнора', 'Лола', 'Эльвира', 'Сабина'];
const LAST = ['Каримов', 'Юсупов', 'Рахимов', 'Алиев', 'Ташкентов', 'Насыров', 'Иванов', 'Хасанов', 'Абдуллаев', 'Мирзаев', 'Султанов', 'Ким', 'Пак', 'Исмаилов', 'Турсунов', 'Холматов', 'Петров', 'Эргашев'];
const fem = (last: string) => (/(ов|ев|ин)$/.test(last) ? last + 'а' : last);

type P = string | number | null;
const srun = (m: DatabaseSync, sql: string, ...p: unknown[]) => ({ id: Number(m.prepare(sql).run(...(p as P[])).lastInsertRowid) });
const sget = <T = any>(m: DatabaseSync, sql: string, ...p: unknown[]) => m.prepare(sql).get(...(p as P[])) as T | undefined;
const sall = <T = any>(m: DatabaseSync, sql: string, ...p: unknown[]) => m.prepare(sql).all(...(p as P[])) as T[];
/** BR-041 charge for one enrollment and month (same rule as services/billing.chargeEnrollment). */
function syncCharge(m: DatabaseSync, enrollmentId: number, period: string, userId: number) {
  const e = sget(m, `SELECT e.student_id, c.monthly_price AS price, c.name AS course, g.name AS group_name
     FROM enrollments e JOIN groups g ON g.id = e.group_id JOIN courses c ON c.id = g.course_id WHERE e.id = ?`, enrollmentId);
  srun(m, `INSERT INTO charges (student_id, enrollment_id, period, amount, description, created_by, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
    e.student_id, enrollmentId, period, e.price, `Обучение: ${e.group_name} (${e.course}), ${period}`, userId, nowIso());
}

/** Tables in foreign-key order (copy) — reverse for wipe. */
const TABLES = ['users', 'api_tokens', 'courses', 'classrooms', 'groups', 'students', 'leads', 'lead_events', 'enrollments', 'lessons', 'attendance',
  'charges', 'payments', 'kb_documents', 'kb_chunks', 'parents', 'notifications', 'ai_logs', 'audit_logs'];

export async function seedDemo(db: DB, opts: { password?: string; quiet?: boolean } = {}) {
  const m = new DatabaseSync(':memory:');
  m.exec(schemaSql());
  const rnd = prng(20261214);
  const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const t = today();
  let password = opts.password || process.env.DEMO_PASSWORD;
  if (!password) {
    // in production the log is read by others: do not create accounts (an administrator among them) with a printed password
    if (process.env.NODE_ENV === 'production') throw new Error('DEMO_PASSWORD is not set: demo accounts were not created');
    password = randomBytes(9).toString('base64url');
    console.log(`[seed] DEMO_PASSWORD not set. Generated demo password for all demo accounts: ${password}`);
  }
  const ph = hashPassword(password);
  const ts = nowIso();
  {
    const user = (email: string, role: string, name: string, phone: string) =>
      srun(m, 'INSERT INTO users (email, password_hash, role, full_name, phone, created_at) VALUES (?,?,?,?,?,?)', email, ph, role, name, phone, ts).id;
    const admin = user(DEMO_EMAILS.admin, 'admin', 'Камола Ахмедова', '+998 90 100 00 01');
    const manager = user(DEMO_EMAILS.manager, 'manager', 'Дилноза Юсупова', '+998 90 100 00 02');
    const manager2 = user('manager2@proweb.demo', 'manager', 'Тимур Насыров', '+998 90 100 00 03');
    const teacher = user(DEMO_EMAILS.teacher, 'teacher', 'Руслан Хамидов', '+998 90 100 00 04');
    const teacher2 = user('teacher2@proweb.demo', 'teacher', 'Анна Ким', '+998 90 100 00 05');
    const teacher3 = user('teacher3@proweb.demo', 'teacher', 'Шерзод Алиев', '+998 90 100 00 06');

    const course = (name: string, desc: string, price: number, months: number) =>
      srun(m, 'INSERT INTO courses (name, description, monthly_price, duration_months) VALUES (?,?,?,?)', name, desc, price, months).id;
    const cAI = course('AI-разработка', 'Python, API языковых моделей, RAG, агенты, MCP', 1_200_000, 6);
    const cFE = course('Frontend-разработка', 'HTML, CSS, JavaScript, TypeScript, React', 900_000, 8);
    const cPY = course('Python Backend', 'Django, FastAPI, PostgreSQL, Docker', 900_000, 7);
    const cUX = course('UI/UX дизайн', 'Figma, исследования, прототипы, дизайн-системы', 800_000, 5);
    const cSMM = course('SMM и digital-маркетинг', 'Соцсети, таргет, аналитика', 700_000, 4);

    const room = (name: string, cap: number) => srun(m, 'INSERT INTO classrooms (name, capacity) VALUES (?,?)', name, cap).id;
    const r101 = room('101', 15), r102 = room('102', 12), r201 = room('201', 20), rLab = room('AI-лаборатория', 12);

    const start = addDays(t.slice(0, 7) + '-01', -75); // ~2.5 months ago
    const group = (name: string, c: number, tch: number, rm: number, days: string, st: string, en: string, cap: number, sd = start) =>
      srun(m, `INSERT INTO groups (name, course_id, teacher_id, classroom_id, days, start_time, end_time, start_date, end_date, capacity, status, created_at)
        VALUES (?,?,?,?,?,?,?,?,NULL,?, 'active', ?)`, name, c, tch, rm, days, st, en, sd, cap, ts).id;
    const gAI = group('AI-1', cAI, teacher, rLab, '1,3,5', '18:30', '20:30', 12);
    const gPY = group('PY-7', cPY, teacher, r102, '2,4', '18:30', '20:30', 12);
    const gFE = group('FE-12', cFE, teacher2, r101, '2,4,6', '10:00', '12:00', 15);
    const gFE2 = group('FE-13', cFE, teacher2, r101, '1,3,5', '15:00', '17:00', 15, addDays(start, 35));
    const gUX = group('UX-3', cUX, teacher3, r201, '1,3', '14:00', '16:00', 14);
    const gSMM = group('SMM-5', cSMM, teacher3, r102, '6', '14:00', '17:00', 12);
    const groups = [
      { id: gAI, n: 9 }, { id: gPY, n: 8 }, { id: gFE, n: 11 }, { id: gFE2, n: 6 }, { id: gUX, n: 7 }, { id: gSMM, n: 6 },
    ];

    // Students
    const used = new Set<string>();
    const mkName = () => {
      for (;;) {
        const f = rnd() < 0.5;
        const last = pick(LAST);
        const name = `${f ? fem(last) : last} ${f ? pick(FIRST_F) : pick(FIRST_M)}`;
        if (!used.has(name)) { used.add(name); return name; }
      }
    };
    const mkPhone = () => `+998 9${Math.floor(rnd() * 10)} ${String(100 + Math.floor(rnd() * 900))} ${String(10 + Math.floor(rnd() * 90))} ${String(10 + Math.floor(rnd() * 90))}`;
    const studentIds: number[] = [];
    let demoStudentId = 0;
    for (const g of groups) {
      const grp = sget<any>(m, 'SELECT * FROM groups WHERE id = ?', g.id)!;
      for (let i = 0; i < g.n; i++) {
        const name = mkName(), phone = mkPhone();
        const joined = i < g.n - 2 ? grp.start_date : addDays(grp.start_date, 30 + Math.floor(rnd() * 20));
        const sid = srun(m, 'INSERT INTO students (full_name, phone, phone_norm, parent_name, parent_phone, notes, created_at) VALUES (?,?,?,?,?,?,?)',
          name, phone, normPhone(phone), rnd() < 0.6 ? `${pick(FIRST_F)} ${fem(name.split(' ')[0].replace(/а$/, ''))}` : null, rnd() < 0.6 ? mkPhone() : null, '', joined + 'T09:00:00.000Z').id;
        studentIds.push(sid);
        const eid = srun(m, "INSERT INTO enrollments (group_id, student_id, status, joined_at) VALUES (?,?, 'active', ?)", g.id, sid, joined).id;
        // monthly charges from join month to current month
        const periods: string[] = [];
        for (let p = joined.slice(0, 7); p <= t.slice(0, 7); p = addDays(p + '-28', 5).slice(0, 7)) periods.push(p);
        const price = sget<any>(m, 'SELECT c.monthly_price AS p FROM groups g JOIN courses c ON c.id = g.course_id WHERE g.id = ?', g.id)!.p;
        const payer = rnd(); // behaviour profile
        periods.forEach((p, idx) => {
          syncCharge(m, eid, p, manager);
          const isCurrent = idx === periods.length - 1;
          const day = Math.min(isCurrent ? Number(t.slice(8)) : 28, 1 + Math.floor(rnd() * 10));
          let paidAt = `${p}-${String(day).padStart(2, '0')}`;
          if (paidAt < joined) paidAt = joined;
          let amount = price;
          if (payer < 0.12) amount = isCurrent ? 0 : price;                 // hasn't paid this month
          else if (payer < 0.25) amount = isCurrent ? Math.round(price / 2 / 50000) * 50000 : price; // partial
          else if (payer < 0.3 && idx === periods.length - 2) amount = 0;   // missed last month
          if (amount > 0 && paidAt <= t)
            srun(m, 'INSERT INTO payments (student_id, amount, method, paid_at, comment, created_by, created_at) VALUES (?,?,?,?,?,?,?)',
              sid, amount, pick(['cash', 'card', 'card', 'transfer']), paidAt, '', pick([manager, manager2]), paidAt + 'T10:00:00.000Z');
        });
        if (g.id === gAI && i === 1) demoStudentId = sid;
      }
    }
    // Demo student account: make sure they have a small debt for the demo
    const su = user(DEMO_EMAILS.student, 'student', sget<any>(m, 'SELECT full_name FROM students WHERE id = ?', demoStudentId)!.full_name, '+998 90 100 00 07');
    srun(m, 'UPDATE students SET user_id = ?, email = ? WHERE id = ?', su, DEMO_EMAILS.student, demoStudentId);
    const lastPay = sget<any>(m, 'SELECT id FROM payments WHERE student_id = ? ORDER BY paid_at DESC LIMIT 1', demoStudentId);
    if (lastPay) srun(m, 'UPDATE payments SET amount = 700000 WHERE id = ?', lastPay.id);

    // Attendance: last 21 days
    for (const g of groups) {
      const grp = sget<any>(m, 'SELECT * FROM groups WHERE id = ?', g.id)!;
      for (let d = addDays(t, -21); d < t; d = addDays(d, 1)) {
        if (!parseDays(grp.days).includes(weekday(d)) || d < grp.start_date) continue;
        const lid = srun(m, 'INSERT INTO lessons (group_id, date, created_by, created_at) VALUES (?,?,?,?)', g.id, d, grp.teacher_id, d + 'T20:00:00.000Z').id;
        const roster = sall<any>(m, 'SELECT student_id FROM enrollments WHERE group_id = ? AND joined_at <= ?', g.id, d);
        for (const r of roster) {
          const x = rnd();
          srun(m, 'INSERT INTO attendance (lesson_id, student_id, status, marked_by, marked_at) VALUES (?,?,?,?,?)',
            lid, r.student_id, x < 0.82 ? 'present' : x < 0.95 ? 'absent' : 'excused', grp.teacher_id, d + 'T20:00:00.000Z');
        }
      }
    }

    // Leads across the funnel (last 90 days)
    const courses = [cAI, cFE, cPY, cUX, cSMM];
    const sources = ['instagram', 'telegram', 'website', 'referral', 'consultant'];
    const stagePlan: string[] = [...Array(9).fill('new'), ...Array(7).fill('contacted'), ...Array(6).fill('trial'), ...Array(5).fill('lost'), ...Array(6).fill('paid')];
    stagePlan.forEach((plannedStage, i) => {
      let stage = plannedStage;
      const created = addDays(t, -Math.floor(rnd() * (stage === 'new' ? 10 : stage === 'paid' ? 45 : 85)) - (stage === 'paid' ? 3 : 0));
      const createdTs = created + `T${String(9 + Math.floor(rnd() * 9)).padStart(2, '0')}:15:00.000Z`;
      const mgr = i % 3 === 0 ? manager2 : manager;
      let studentId: number | null = null, name = mkName(), phone = mkPhone();
      if (stage === 'paid') {
        studentId = studentIds[(i * 7) % studentIds.length];
        const s = sget<any>(m, 'SELECT full_name, phone FROM students WHERE id = ?', studentId)!;
        if (sget(m, 'SELECT id FROM leads WHERE student_id = ?', studentId)) { studentId = null; stage = 'trial'; } else { name = s.full_name; phone = s.phone; }
      }
      const lid = srun(m, `INSERT INTO leads (full_name, phone, phone_norm, course_id, source, stage, manager_id, student_id, lost_reason, comment, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, name, phone, normPhone(phone), pick(courses), pick(sources), stage, mgr, studentId,
        stage === 'lost' ? pick(['Дорого', 'Выбрал другой центр', 'Не подходит время', 'Не отвечает на звонки']) : null,
        pick(['Интересуется вечерней группой', 'Спрашивал про рассрочку', 'Хочет пробный урок в субботу', '', 'Пришёл по рекомендации друга']), createdTs, createdTs).id;
      srun(m, "INSERT INTO lead_events (lead_id, user_id, type, to_stage, created_at) VALUES (?,?, 'created', 'new', ?)", lid, mgr, createdTs);
      const paths: Record<string, string[]> = { new: [], contacted: ['contacted'], trial: ['contacted', 'trial'], lost: ['contacted', 'lost'], paid: ['contacted', 'trial'] };
      const path = paths[stage];
      let prev = 'new', when = created;
      for (const s of path) {
        when = addDays(when, 1 + Math.floor(rnd() * 3)); if (when > t) when = t;
        srun(m, "INSERT INTO lead_events (lead_id, user_id, type, from_stage, to_stage, text, created_at) VALUES (?,?, 'stage', ?,?,?,?)",
          lid, mgr, prev, s, s === 'trial' ? 'Записан на пробный урок' : s === 'lost' ? 'Отказ' : 'Позвонили, рассказали о курсе', when + 'T12:00:00.000Z');
        prev = s;
      }
      if (stage === 'paid') srun(m, "INSERT INTO lead_events (lead_id, user_id, type, from_stage, to_stage, text, created_at) VALUES (?,?, 'converted', 'trial', 'paid', ?, ?)",
        lid, mgr, `Конвертирован в студента #${studentId}`, addDays(when, 1) > t ? t + 'T13:00:00.000Z' : addDays(when, 1) + 'T13:00:00.000Z');
    });

    // Parent for the demo student (Telegram demo)
    srun(m, 'INSERT INTO parents (student_id, full_name, phone, created_at) VALUES (?,?,?,?)', demoStudentId, 'Родитель демо-студента', '+998 90 555 00 00', ts);

    // Knowledge base
    const kdir = [join(here, '..', 'knowledge'), join(here, 'knowledge')].find((d) => existsSync(d)) || '';
    if (kdir) {
      for (const f of readdirSync(kdir).filter((x) => /\.(md|txt)$/.test(x)).sort()) {
        const content = readFileSync(join(kdir, f), 'utf8');
        const title = (content.match(/^#\s+(.+)/m)?.[1] || f).replace(/\s*\(демонстрационный документ\)/i, '');
        const id = srun(m, 'INSERT INTO kb_documents (title, filename, content, uploaded_by, created_at, updated_at) VALUES (?,?,?,?,?,?)', title, f, content, admin, ts, ts).id;
        chunkDocument(content).forEach((c, i) => srun(m, 'INSERT INTO kb_chunks (document_id, idx, heading, text) VALUES (?,?,?,?)', id, i, c.heading, c.text));
      }
    }
    void teacher3; void gFE2;
  }
  await copyInto(m, db);
  m.close();
  invalidateKb(db);
  if (!opts.quiet) console.log(`[seed] Demo data loaded. Accounts: ${Object.values(DEMO_EMAILS).join(', ')}`);
}

/** Copies every row of the in-memory data set into the target DB in batched transactions. */
async function copyInto(m: DatabaseSync, db: DB) {
  const stmts: { sql: string; args: P[] }[] = [];
  for (const t of TABLES) {
    for (const row of sall<Record<string, P>>(m, `SELECT * FROM ${t}`)) {
      const cols = Object.keys(row);
      stmts.push({ sql: `INSERT INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, args: cols.map((c) => row[c]) });
    }
  }
  await db.batch(stmts);
}

/** Deletes all data (used by `npm run seed -- --reset`). */
export async function wipe(db: DB) {
  await db.batch([...TABLES].reverse().map((t) => ({ sql: `DELETE FROM ${t}`, args: [] })));
}

// CLI: node server/seed.ts [--reset]   (uses TURSO_DATABASE_URL if set, else the local SQLite file)
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--reset') && !process.env.TURSO_DATABASE_URL) {
    const path = defaultDbPath();
    for (const suf of ['', '-wal', '-shm']) if (existsSync(path + suf)) rmSync(path + suf);
  }
  const db = await openDb();
  if (process.argv.includes('--reset') && process.env.TURSO_DATABASE_URL) await wipe(db);
  if (await db.all('SELECT id FROM users LIMIT 1', []).then((r) => r.length)) console.log('[seed] Database is not empty — use --reset');
  else await seedDemo(db);
  db.close();
}
