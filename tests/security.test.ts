import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture, PASSWORD, type Fixture } from './helpers.ts';
import { createApp } from '../server/app.ts';
import { all, get, run, openDb, nowIso, setNow, now } from '../server/db.ts';
import { isDate } from '../server/http.ts';
import { executeTool } from '../server/ai/tools.ts';
import { ask } from '../server/ai/assistant.ts';
import { funnel, periodRange } from '../server/services/dashboard.ts';
import { seedDemo } from '../server/seed.ts';

process.env.AI_DISABLED = '1';

async function api(t: any) {
  const f = await fixture();
  // two apps on one database behave like two serverless instances
  const servers = [createApp(f.db), createApp(f.db)].map((a) => a.listen(0));
  await Promise.all(servers.map((s) => s.listening || new Promise((r) => s.once('listening', r))));
  t.after(() => servers.forEach((s) => s.close()));
  const req = async (method: string, path: string, o: { cookie?: string; body?: unknown; bearer?: string; instance?: number } = {}) => {
    const r = await fetch(`http://127.0.0.1:${(servers[o.instance ?? 0].address() as any).port}/api${path}`, {
      method, body: o.body === undefined ? undefined : JSON.stringify(o.body),
      headers: { 'x-requested-with': 'crm', ...(o.body !== undefined && { 'content-type': 'application/json' }), ...(o.cookie && { cookie: o.cookie }), ...(o.bearer && { authorization: `Bearer ${o.bearer}` }) },
    });
    return { status: r.status, body: await r.json().catch(() => null) as any, cookie: r.headers.get('set-cookie')?.split(';')[0] };
  };
  const login = async (email: string, password = PASSWORD, instance = 0) => req('POST', '/auth/login', { body: { email, password }, instance });
  return { f, req, login, as: async (who: string) => (await login(`${who}@t.uz`)).cookie! };
}

test('TEST-SEC-01 a date that does not exist is rejected and cannot bypass the 62-day limit', async (t) => {
  assert.ok(isDate('2026-02-28') && isDate('1999-12-31'));
  for (const d of ['2026-02-31', '2400-99-99', '2026-13-01', '9999-12-31', '', null]) assert.equal(isDate(d), false, String(d));
  const { f, req, as } = await api(t);
  const c = await as('student');
  for (const q of ['from=2026-01-01&to=2400-99-99', 'from=2026-01-01&to=2028-01-01', 'from=zzz']) assert.equal((await req('GET', `/schedule?${q}`, { cookie: c })).status, 400, q);
  assert.equal((await req('GET', '/schedule?from=2026-12-14&to=2026-12-20', { cookie: c })).status, 200);
  assert.equal((await req('GET', `/groups/${f.groupAI}/attendance-report?to=2026-02-31`, { cookie: await as('admin') })).status, 400);
});

test('TEST-SEC-02 staff notes are visible to staff, not to the student or the teacher', async (t) => {
  const { f, req, as } = await api(t);
  await run(f.db, "UPDATE students SET notes = 'внутренняя заметка' WHERE id = ?", f.studentA);
  for (const who of ['student', 'teacher']) {
    const r = await req('GET', `/students/${f.studentA}`, { cookie: await as(who) });
    assert.equal(r.status, 200); assert.ok(!JSON.stringify(r.body).includes('внутренняя заметка'), who);
  }
  assert.equal((await req('GET', `/students/${f.studentA}`, { cookie: await as('manager') })).body.notes, 'внутренняя заметка');
});

test('TEST-SEC-03 malformed input → 400/401, never 500', async (t) => {
  const { req, as } = await api(t);
  const c = await as('admin');
  for (const p of ['/leads?q=a&q=b', '/students?q=a&q=b', '/payments?from=2026-99-01', '/payments?student_id=abc', '/finance/summary?period=a&period=b', '/groups/%E0%A4%A'])
    assert.equal((await req('GET', p, { cookie: c })).status, 400, p);
  assert.equal((await req('GET', '/auth/me', { cookie: 'sid=%E0%A4%A' })).status, 401);
  assert.equal((await req('POST', '/auth/login')).status, 400);
});

test('TEST-SEC-04 login limits are shared by instances and cover one password tried on many e-mails', async (t) => {
  const { req, login } = await api(t);
  for (let i = 0; i < 10; i++) assert.equal((await login('admin@t.uz', 'wrong', i % 2)).status, 401);
  for (const n of [0, 1]) assert.equal((await login('admin@t.uz', PASSWORD, n)).status, 429, `instance ${n}`);
  for (let i = 0; i < 5; i++) assert.equal((await login('manager@t.uz')).status, 200, 'successful logins do not use up the limit');
  for (let i = 0; i < 40; i++) assert.equal((await login(`nobody${i}@t.uz`, 'Spring2026')).status, 401);
  assert.equal((await login('nobody99@t.uz', 'Spring2026')).status, 429);
  setNow(new Date(now().getTime() + 16 * 60_000));
  t.after(() => setNow(new Date('2026-12-16T07:00:00.000Z')));
  assert.equal((await login('admin@t.uz')).status, 200, 'the window has passed');
  void req;
});

test('TEST-SEC-04b parallel guesses cannot slip past the limit', async (t) => {
  const { login } = await api(t);
  const r = await Promise.all(Array.from({ length: 25 }, (_, i) => login('admin@t.uz', `guess${i}`, i % 2)));
  assert.equal(r.filter((x) => x.status === 401).length, 10);
  assert.equal(r.filter((x) => x.status === 429).length, 15);
});

test('TEST-SEC-05 logout ends this session only, including its refreshed cookies', async (t) => {
  const { req, as } = await api(t);
  const start = now().getTime();
  t.after(() => setNow(new Date('2026-12-16T07:00:00.000Z')));
  const first = await as('manager'), other = await as('manager');
  setNow(new Date(start + 2 * 3600_000));
  const refreshed = (await req('GET', '/auth/me', { cookie: first })).cookie!;
  assert.ok(refreshed && refreshed !== first);
  assert.equal((await req('POST', '/auth/logout', { cookie: refreshed })).status, 200);
  for (const c of [first, refreshed]) assert.equal((await req('GET', '/auth/me', { cookie: c, instance: 1 })).status, 401);
  assert.equal((await req('GET', '/auth/me', { cookie: other })).status, 200);
});

test('TEST-SEC-06 API tokens expire in 90 days and are revoked when the password changes', async (t) => {
  const { req, as } = await api(t);
  const start = now().getTime();
  t.after(() => setNow(new Date('2026-12-16T07:00:00.000Z')));
  let c = await as('teacher');
  const token = async () => (await req('POST', '/me/tokens', { cookie: c, body: { name: 'mcp' } })).body.token as string;
  const a = await token();
  assert.equal((await req('GET', '/tools', { bearer: a })).status, 200);
  setNow(new Date(start + 91 * 86400_000));
  assert.equal((await req('GET', '/tools', { bearer: a })).status, 401, 'expired');
  setNow(new Date(start));
  const r = await req('POST', '/auth/password', { cookie: c, body: { current: PASSWORD, next: 'new-password-1' } });
  assert.equal(r.status, 200); c = r.cookie!;
  assert.equal((await req('GET', '/tools', { bearer: a })).status, 401, 'revoked by the password change');
  assert.equal((await req('GET', '/tools', { bearer: await token() })).status, 200);
});

test('TEST-SEC-06b a database created before tokens expired is migrated', async (t) => {
  const path = join(tmpdir(), `crm-migrate-${process.pid}.db`);
  t.after(() => { for (const s of ['', '-wal', '-shm']) rmSync(path + s, { force: true }); });
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);
    CREATE TABLE api_tokens (id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT, token_hash TEXT, last_used_at TEXT, revoked_at TEXT, created_at TEXT);
    INSERT INTO api_tokens (user_id, created_at) VALUES (1, '2026-12-01T10:00:00.000Z');`);
  old.close();
  const db = await openDb(path);
  assert.equal((await get(db, 'SELECT expires_at FROM api_tokens'))!.expires_at, '2027-03-01T10:00:00.000Z');
  db.close();
});

test('TEST-SEC-07 password change and assistant questions are limited per user', async (t) => {
  const { req, as } = await api(t);
  const c = await as('manager');
  for (let i = 0; i < 10; i++) assert.equal((await req('POST', '/auth/password', { cookie: c, body: { current: `no${i}`, next: 'long-enough-1' } })).status, 400);
  assert.equal((await req('POST', '/auth/password', { cookie: c, body: { current: PASSWORD, next: 'long-enough-1' } })).status, 429);
  const q = { messages: [{ role: 'user', content: 'Какие есть группы?' }] };
  for (let i = 0; i < 40; i++) assert.equal((await req('POST', '/assistant', { cookie: c, body: q })).status, 200);
  assert.equal((await req('POST', '/assistant', { cookie: c, body: q })).status, 429);
  assert.equal((await req('POST', '/assistant', { cookie: await as('teacher'), body: q })).status, 200, 'other users are not affected');
});

test('TEST-SEC-08 audit: failed logins, token revocation, deleted courses and rooms', async (t) => {
  const { f, req, login, as } = await api(t);
  await login('admin@t.uz', 'wrong'); await login('my-secret-password', 'wrong');
  const c = await as('admin');
  const id = (await req('POST', '/me/tokens', { cookie: c, body: { name: 'x' } })).body.id;
  await req('DELETE', `/me/tokens/${id}`, { cookie: c });
  const course = (await req('POST', '/courses', { cookie: c, body: { name: 'Лишний', monthly_price: 1 } })).body.id;
  assert.equal((await req('DELETE', `/courses/${course}`, { cookie: c })).status, 200);
  const room = (await req('POST', '/classrooms', { cookie: c, body: { name: 'Z' } })).body.id;
  assert.equal((await req('DELETE', `/classrooms/${room}`, { cookie: c })).status, 200);
  const log = await all(f.db, 'SELECT action, details FROM audit_logs');
  for (const a of ['auth.failed', 'token.revoke', 'course.delete', 'classroom.delete']) assert.ok(log.some((x) => x.action === a), a);
  const text = JSON.stringify(log);
  assert.ok(text.includes('admin@t.uz') && !text.includes('my-secret-password'), 'unknown e-mails are not stored');
});

test('TEST-SEC-09 AI tools return no phone numbers to anyone', async () => {
  const f = await fixture();
  await run(f.db, "INSERT INTO charges (student_id, period, amount, description, created_at) VALUES (?, '2026-12', 500000, 'x', ?)", f.studentA, nowIso());
  for (const [name, input] of [['debtors', {}], ['group_roster', { group: 'AI-1' }], ['search_students', { query: '' }]] as const) {
    const r = await executeTool(f.db, f.admin, name, input);
    assert.ok(r.ok && JSON.stringify(r.result).includes('Алиев'), name);
    assert.doesNotMatch(JSON.stringify(r.result), /phone|\+?998/, name);
  }
});

test('TEST-SEC-10 amounts have an upper limit; production seed refuses to run without a password', async (t) => {
  const { f, req, as } = await api(t);
  const r = await req('POST', '/charges', { cookie: await as('admin'), body: { student_id: f.studentA, amount: 1e15, description: 'x' } });
  assert.equal(r.status, 400);
  const env = { NODE_ENV: process.env.NODE_ENV, DEMO_PASSWORD: process.env.DEMO_PASSWORD };
  t.after(() => { for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  process.env.NODE_ENV = 'production'; delete process.env.DEMO_PASSWORD;
  const db = await openDb(':memory:');
  await assert.rejects(() => seedDemo(db, { quiet: true }), /DEMO_PASSWORD/);
  assert.equal((await all(db, 'SELECT id FROM users')).length, 0);
});

test('TEST-AI-11 the funnel tool returns the numbers of the dashboard', async () => {
  const f = await fixture();
  for (const stage of ['new', 'new', 'trial'])
    await run(f.db, "INSERT INTO leads (full_name, phone, phone_norm, source, stage, created_at, updated_at) VALUES ('Л', '1', '1', 'manual', ?, ?, ?)", stage, nowIso(), nowIso());
  const p = periodRange('month');
  const r: any = (await executeTool(f.db, f.manager, 'lead_funnel', { from: p.from, to: p.to })).result;
  assert.deepEqual({ total: r.total, by_stage: r.by_stage, conversion: r.conversion }, await funnel(f.db, p.from, p.to));
  assert.equal(r.total, 3); assert.equal(r.by_stage.new, 2);
  assert.match((await ask(f.db, f.manager, [{ role: 'user', content: 'Как идёт воронка лидов?' }])).reply, /всего 3\. Новые — 2/);
});
