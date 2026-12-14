import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers.ts';
import { run, get } from '../server/db.ts';
import { handleMessage } from '../server/telegram/bot.ts';
import { runMonthlyCharges } from '../server/services/billing.ts';

test('TEST-TG-01 parent links with one-time code and sees only own child', async () => {
  const f = await fixture();
  await runMonthlyCharges(f.db, '2026-12', f.admin.id);
  const pid = (await run(f.db, "INSERT INTO parents (student_id, full_name, link_code, link_code_expires_at, created_at) VALUES (?, 'Мама', 'ABCD1234', '2026-12-20T00:00:00.000Z', 't')", f.studentA)).id;
  assert.match(await handleMessage(f.db, '555', '/balance'), /не привязан/);
  assert.match(await handleMessage(f.db, '555', '/start WRONG123'), /не найден/);
  assert.match(await handleMessage(f.db, '555', '/start ABCD1234'), /Алиев Азиз/);
  assert.equal((await get(f.db, 'SELECT link_code FROM parents WHERE id = ?', pid))!.link_code, null, 'code is single-use');
  assert.match(await handleMessage(f.db, '666', '/start ABCD1234'), /не найден/);
  const bal = await handleMessage(f.db, '555', '/balance');
  assert.match(bal, /Алиев Азиз: долг 800 000 сум/);
  assert.doesNotMatch(bal, /Ким Мадина/);
  assert.match(await handleMessage(f.db, '555', '/schedule'), /AI-1/);
});

test('expired link code is rejected', async () => {
  const f = await fixture();
  await run(f.db, "INSERT INTO parents (student_id, full_name, link_code, link_code_expires_at, created_at) VALUES (?, 'Папа', 'OLD12345', '2026-12-01T00:00:00.000Z', 't')", f.studentA);
  assert.match(await handleMessage(f.db, '1', '/start OLD12345'), /устарел/);
});

test('TEST-TG-02 webhook: rejects a wrong secret, replies via Bot API with the right one; absence is pushed', async () => {
  const { createApp } = await import('../server/app.ts');
  const f = await fixture();
  await runMonthlyCharges(f.db, '2026-12', f.admin.id);
  await run(f.db, "INSERT INTO parents (student_id, full_name, telegram_chat_id, created_at) VALUES (?, 'Мама', '555', 't')", f.studentA);
  process.env.TELEGRAM_BOT_TOKEN = '123:test';
  process.env.TELEGRAM_WEBHOOK_SECRET = 'secret-secret-123';
  const realFetch = globalThis.fetch;
  const sent: any[] = [];
  globalThis.fetch = (async (url: any, init?: any) => {
    if (String(url).startsWith('https://api.telegram.org/')) { sent.push(JSON.parse(init.body)); return new Response(JSON.stringify({ ok: true, result: {} })); }
    return realFetch(url, init);
  }) as typeof fetch;
  const srv = createApp(f.db).listen(0);
  const base = `http://127.0.0.1:${(srv.address() as any).port}/api`;
  try {
    const update = { update_id: 1, message: { text: '/balance', chat: { id: 555, type: 'private' } } };
    const bad = await realFetch(`${base}/telegram/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'wrong-secret-123!!' }, body: JSON.stringify(update) });
    assert.equal(bad.status, 401);
    assert.equal(sent.length, 0);
    const good = await realFetch(`${base}/telegram/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'secret-secret-123' }, body: JSON.stringify(update) });
    assert.equal(good.status, 200);
    assert.equal(sent[0].chat_id, 555);
    assert.match(sent[0].text, /Алиев Азиз: долг 800 000 сум/);
    // teacher marks the child absent → parent notified immediately (no background worker on serverless)
    const login = await realFetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'crm' }, body: JSON.stringify({ email: 'teacher@t.uz', password: 'test-password-1' }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const att = await realFetch(`${base}/groups/${f.groupAI}/lessons/2026-12-14/attendance`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-requested-with': 'crm', cookie }, body: JSON.stringify({ marks: [{ student_id: f.studentA, status: 'absent' }] }) });
    assert.equal(att.status, 200);
    assert.ok(sent.some((m) => m.chat_id === '555' && /пропустил/.test(m.text)));
  } finally {
    srv.close(); globalThis.fetch = realFetch;
    delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_WEBHOOK_SECRET;
  }
});
