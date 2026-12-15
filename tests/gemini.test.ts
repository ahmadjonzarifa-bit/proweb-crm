/** M6/M7 Gemini mode, verified without network: global fetch is replaced by a fake generateContent endpoint. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers.ts';
import { ask } from '../server/ai/assistant.ts';
import { consult, reindexDocument } from '../server/ai/rag.ts';
import { toGeminiSchema, plainText } from '../server/ai/gemini.ts';
import { runMonthlyCharges } from '../server/services/billing.ts';
import { run } from '../server/db.ts';

const realFetch = globalThis.fetch;
function fakeGemini(script: (() => any)[]) {
  const requests: { url: string; headers: any; body: any }[] = [];
  globalThis.fetch = (async (url: any, init?: any) => {
    if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return realFetch(url, init);
    requests.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
    const step = script.shift();
    if (!step) throw new Error('unexpected Gemini call');
    const out = step();
    return new Response(JSON.stringify(out.error ? { error: { message: out.error } } : out), { status: out.status || 200 });
  }) as typeof fetch;
  return requests;
}
const call = (name: string, args: object) => () => ({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name, args, id: `fc_${name}` }, thoughtSignature: 'sig-1' }] } }] });
const say = (text: string) => () => ({ candidates: [{ content: { role: 'model', parts: [{ text: 'internal', thought: true }, { text }] }, finishReason: 'STOP' }] });

afterEach(() => { globalThis.fetch = realFetch; delete process.env.GEMINI_API_KEY; });

test('TEST-AI-07 Gemini: manager → functionCall debtors → real data → answer; key in header, not URL', async () => {
  const f = await fixture();
  await runMonthlyCharges(f.db, '2026-12', f.admin.id);
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  const reqs = fakeGemini([call('debtors', { group: 'AI-1' }), say('Не заплатил: Алиев Азиз — 800 000 сум.')]);
  const r = await ask(f.db, f.manager, [{ role: 'user', content: 'Кто из группы AI-1 не заплатил?' }]);
  assert.equal(r.mode, 'gemini');
  assert.equal(r.reply, 'Не заплатил: Алиев Азиз — 800 000 сум.', 'thought parts are not shown');
  assert.deepEqual(r.tools_used.map((t) => t.name), ['debtors']);
  assert.ok(!reqs[0].url.includes('test-gemini-key'));
  assert.equal(reqs[0].headers['x-goog-api-key'], 'test-gemini-key');
  assert.match(reqs[0].url, /models\/gemini-flash-lite-latest:generateContent$/);
  const second = reqs[1].body.contents;
  assert.equal(second.at(-2).parts[0].thoughtSignature, 'sig-1', 'model turn is sent back unchanged');
  const fr = second.at(-1).parts[0].functionResponse;
  assert.equal(fr.name, 'debtors');
  assert.equal(fr.id, 'fc_debtors');
  assert.match(JSON.stringify(fr.response), /Алиев Азиз/);
});

test('TEST-AI-08 Gemini: teacher is not offered finance functions; a forced call is denied by the server', async () => {
  const f = await fixture();
  await runMonthlyCharges(f.db, '2026-12', f.admin.id);
  process.env.GEMINI_API_KEY = 'k';
  const reqs = fakeGemini([call('debtors', {}), say('Эти данные недоступны для вашей роли.')]);
  const r = await ask(f.db, f.teacher, [{ role: 'user', content: 'Кто не заплатил?' }]);
  const offered = reqs[0].body.tools[0].functionDeclarations.map((d: any) => d.name);
  assert.ok(!offered.includes('debtors') && !offered.includes('student_balance'));
  const fr = reqs[1].body.contents.at(-1).parts[0].functionResponse;
  assert.equal(fr.response.denied, true);
  assert.doesNotMatch(JSON.stringify(fr.response), /Алиев|800000/);
  assert.equal(r.denied, true);
});

test('TEST-AI-09 Gemini error (e.g. 429) falls back to offline mode with the same checks', async () => {
  const f = await fixture();
  process.env.GEMINI_API_KEY = 'k';
  fakeGemini([() => ({ status: 429, error: 'quota exceeded' })]);
  const r = await ask(f.db, f.teacher, [{ role: 'user', content: 'Кто из группы AI-1 не заплатил?' }]);
  assert.equal(r.mode, 'offline');
  assert.equal(r.denied, true);
});

test('TEST-AI-10 overloaded model (503) → the exchange restarts on the next Gemini model', async () => {
  const f = await fixture();
  await runMonthlyCharges(f.db, '2026-12', f.admin.id);
  process.env.GEMINI_API_KEY = 'k';
  const reqs = fakeGemini([
    call('debtors', {}), () => ({ status: 503, error: 'high demand' }),
    call('debtors', { group: 'AI-1' }), say('Не заплатил: Алиев Азиз.'),
  ]);
  const r = await ask(f.db, f.manager, [{ role: 'user', content: 'Кто не заплатил?' }]);
  assert.equal(r.mode, 'gemini');
  assert.deepEqual(reqs.map((x) => x.url.match(/models\/(.+):/)![1]), ['gemini-flash-lite-latest', 'gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-flash-latest']);
  assert.equal(reqs[2].body.contents.length, 1, 'the second model starts from a clean history');
  assert.equal(r.tools_used.length, 1, 'tools of the failed attempt are not shown');
});

test('TEST-RAG-05 Gemini consultant: grounded prompt, only cited sources, "нет информации" → none', async () => {
  const f = await fixture();
  const content = '# Курсы\n\n## AI-разработка\n\nДлительность курса — 6 месяцев. Стоимость обучения — 1 200 000 сум в месяц.';
  const id = (await run(f.db, "INSERT INTO kb_documents (title, filename, content, created_at, updated_at) VALUES ('Курсы','k.md',?, 't','t')", content)).id;
  await reindexDocument(f.db, id, content);
  process.env.GEMINI_API_KEY = 'k';
  const reqs = fakeGemini([say('Курс длится 6 месяцев [1].'), say('В базе знаний нет информации, чтобы точно ответить на этот вопрос.')]);
  const r = await consult(f.db, 'Сколько длится курс AI-разработка?');
  assert.equal(r.mode, 'gemini');
  assert.deepEqual(r.sources.map((s) => s.n), [1]);
  assert.match(reqs[0].body.contents[0].parts[0].text, /<source id="1"/);
  assert.match(reqs[0].body.systemInstruction.parts[0].text, /только на основе фрагментов/i);
  const r2 = await consult(f.db, 'Сколько стоит курс AI-разработка?');
  assert.equal(r2.found, false);
  assert.equal(r2.sources.length, 0);
});

test('markdown is flattened for the plain-text chat', () => {
  assert.equal(plainText('## Итог\n* **FE-13** — 9 мест\n- Анна Ким'), 'Итог\n• FE-13 — 9 мест\n• Анна Ким');
});

test('tool schemas are converted for Gemini (no additionalProperties)', () => {
  const s = toGeminiSchema({ type: 'object', properties: { group: { type: 'string' } }, required: ['group'], additionalProperties: false });
  assert.deepEqual(s, { type: 'object', properties: { group: { type: 'string' } }, required: ['group'] });
});
