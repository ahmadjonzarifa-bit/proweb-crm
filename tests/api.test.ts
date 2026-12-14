import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { fixture, PASSWORD } from './helpers.ts';
import { createApp } from '../server/app.ts';

const f = await fixture();
const server = createApp(f.db).listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
after(() => server.close());

async function req(method: string, path: string, opts: { body?: unknown; cookie?: string; csrf?: boolean; bearer?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.csrf !== false) headers['x-requested-with'] = 'crm';
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  const r = await fetch(base + path, { method, headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null), cookie: r.headers.get('set-cookie')?.split(';')[0] };
}
const cookies: Record<string, string> = {};
async function login(email: string) {
  if (cookies[email]) return cookies[email];
  const r = await req('POST', '/auth/login', { body: { email, password: PASSWORD } });
  assert.equal(r.status, 200, `login ${email}`);
  return (cookies[email] = r.cookie!);
}

test('TEST-AUTH-01 unauthenticated request → 401', async () => {
  assert.equal((await req('GET', '/students')).status, 401);
  assert.equal((await req('GET', '/dashboard')).status, 401);
});

test('TEST-AUTH-02 teacher → payments 403, leads 403, dashboard 403', async () => {
  const c = await login('teacher@t.uz');
  assert.equal((await req('GET', '/payments', { cookie: c })).status, 403);
  assert.equal((await req('GET', '/leads', { cookie: c })).status, 403);
  assert.equal((await req('GET', '/dashboard', { cookie: c })).status, 403);
  assert.equal((await req('GET', `/students/${f.studentA}/ledger`, { cookie: c })).status, 403);
  assert.equal((await req('POST', '/payments', { cookie: c, body: { student_id: f.studentA, amount: 1, method: 'cash' } })).status, 403);
});

test('TEST-AUTH-03 student cannot open another student (404) but sees own data', async () => {
  const c = await login('student@t.uz');
  assert.equal((await req('GET', `/students/${f.studentB}`, { cookie: c })).status, 404);
  assert.equal((await req('GET', `/students/${f.studentB}/ledger`, { cookie: c })).status, 404);
  assert.equal((await req('GET', `/students/${f.studentB}/attendance`, { cookie: c })).status, 404);
  const own = await req('GET', `/students/${f.studentA}`, { cookie: c });
  assert.equal(own.status, 200);
  assert.equal(own.body.full_name, 'Алиев Азиз');
  assert.equal((await req('GET', `/students/${f.studentA}/ledger`, { cookie: c })).status, 200);
  const list = await req('GET', '/students', { cookie: c });
  assert.deepEqual(list.body.map((s: any) => s.id), [f.studentA]);
  assert.equal((await req('GET', `/groups/${f.groupFE}`, { cookie: c })).status, 404);
});

test('TEST-AUTH-04 teacher sees only own groups; no phones or balances', async () => {
  const c = await login('teacher@t.uz');
  const groups = await req('GET', '/groups', { cookie: c });
  assert.deepEqual(groups.body.map((g: any) => g.name), ['AI-1']);
  assert.equal((await req('GET', `/groups/${f.groupFE}`, { cookie: c })).status, 404);
  const students = await req('GET', '/students', { cookie: c });
  assert.deepEqual(students.body, [{ id: f.studentA, full_name: 'Алиев Азиз', groups: 'AI-1' }]);
  const one = await req('GET', `/students/${f.studentA}`, { cookie: c });
  assert.equal(one.body.phone, undefined);
  assert.equal(one.body.balance, undefined);
});

test('CSRF header is required for mutating requests', async () => {
  const c = await login('manager@t.uz');
  const r = await req('POST', '/leads', { cookie: c, csrf: false, body: { full_name: 'X', phone: '+998901234567' } });
  assert.equal(r.status, 403);
  assert.equal(r.body.error.code, 'csrf');
});

test('manager full flow over HTTP: lead → convert → balance', async () => {
  const c = await login('manager@t.uz');
  const lead = await req('POST', '/leads', { cookie: c, body: { full_name: 'HTTP Тест', phone: '+998 99 765 43 21', course_id: f.courseAI } });
  assert.equal(lead.status, 200);
  const bad = await req('PATCH', `/leads/${lead.body.id}`, { cookie: c, body: { stage: 'paid' } });
  assert.equal(bad.status, 422);
  const conv = await req('POST', `/leads/${lead.body.id}/convert`, { cookie: c, body: { group_id: f.groupAI, amount: 300000, method: 'card' } });
  assert.equal(conv.status, 200);
  const again = await req('POST', `/leads/${lead.body.id}/convert`, { cookie: c, body: { group_id: f.groupAI, amount: 300000, method: 'card' } });
  assert.equal(again.status, 409);
  const st = await req('GET', `/students/${conv.body.student_id}`, { cookie: c });
  assert.equal(st.body.balance.debt, 500000);
});

test('errors do not leak internals; unknown API route → 404 JSON', async () => {
  const r = await req('GET', '/nope');
  assert.equal(r.status, 404);
  assert.equal(r.body.error.code, 'not_found');
});

test('API token (MCP) works only for /api/tools and respects role', async () => {
  const c = await login('teacher@t.uz');
  const t = await req('POST', '/me/tokens', { cookie: c, body: { name: 'claude' } });
  assert.equal(t.status, 200);
  const tools = await req('GET', '/tools', { bearer: t.body.token });
  assert.equal(tools.status, 200);
  assert.ok(!tools.body.some((x: any) => x.name === 'debtors'), 'teacher token has no finance tools');
  const denied = await req('POST', '/tools/debtors', { bearer: t.body.token, body: {} });
  assert.equal(denied.body.denied, true);
  assert.equal((await req('GET', '/students', { bearer: t.body.token })).status, 401, 'token is not a session');
});

test('session cookie: tampering rejected; password change invalidates old sessions', async () => {
  const c = await login('admin@t.uz');
  const [name, value] = c.split('=');
  const parts = decodeURIComponent(value).split('.');
  const forged = [parts[0], String(f.student.id), ...parts.slice(2)].join('.');
  assert.equal((await req('GET', '/auth/me', { cookie: `${name}=${encodeURIComponent(forged)}` })).status, 401, 'user id swap breaks signature');
  const r1 = await req('POST', '/auth/login', { body: { email: 'manager@t.uz', password: PASSWORD } });
  const r2 = await req('POST', '/auth/login', { body: { email: 'manager@t.uz', password: PASSWORD } });
  const ch = await req('POST', '/auth/password', { cookie: r1.cookie, body: { current: PASSWORD, next: 'new-password-2' } });
  assert.equal(ch.status, 200);
  assert.equal((await req('GET', '/auth/me', { cookie: r2.cookie })).status, 401, 'other session invalidated');
  assert.equal((await req('GET', '/auth/me', { cookie: ch.cookie })).status, 200, 'current session re-issued');
  delete cookies['manager@t.uz'];
});

test('session cookie is valid on another instance with independently seeded DB (serverless)', async () => {
  const { fixture: mk } = await import('./helpers.ts');
  const other = await mk(); // same deterministic users…
  const { hashPassword } = await import('../server/auth.ts');
  await other.db.run('UPDATE users SET password_hash = ?', [hashPassword(PASSWORD)]); // …but different salts, like a second Vercel instance
  const srv2 = createApp(other.db).listen(0);
  try {
    const c = await login('admin@t.uz');
    const r = await fetch(`http://127.0.0.1:${(srv2.address() as AddressInfo).port}/api/auth/me`, { headers: { cookie: c } });
    assert.equal(r.status, 200);
  } finally { srv2.close(); }
});

test('TEST-AUTH-05 brute force → 429 after 10 failures', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await req('POST', '/auth/login', { body: { email: 'admin@t.uz', password: 'wrong' } })).status, 401);
  assert.equal((await req('POST', '/auth/login', { body: { email: 'admin@t.uz', password: PASSWORD } })).status, 429);
});
