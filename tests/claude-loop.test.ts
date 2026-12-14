/** M6 Claude mode, verified without network: a fake Messages API drives the real tool-use loop. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers.ts';
import { ask } from '../server/ai/assistant.ts';
import { consult, reindexDocument } from '../server/ai/rag.ts';
import { setClientForTests } from '../server/ai/claude.ts';
import { runMonthlyCharges } from '../server/services/billing.ts';
import { run } from '../server/db.ts';

function fakeClient(script: ((req: any) => any)[]) {
  const requests: any[] = [];
  return {
    requests,
    beta: { messages: { create: async (req: any) => { requests.push(structuredClone(req)); const step = script.shift(); if (!step) throw new Error('unexpected call'); return step(req); } } },
  };
}
const toolUse = (name: string, input: object) => () => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `tu_${name}`, name, input }] });
const text = (t: string) => () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });

afterEach(() => { setClientForTests(null); delete process.env.ANTHROPIC_API_KEY; });

test('TEST-AI-04 Claude mode: manager → model calls debtors, gets real data, answers', async () => {
  const f = await fixture();
  await runMonthlyCharges(f.db, '2026-12', f.admin.id);
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const c = fakeClient([toolUse('debtors', { group: 'AI-1' }), text('Не заплатил: Алиев Азиз — 800 000 сум.')]);
  setClientForTests(c);
  const r = await ask(f.db, f.manager, [{ role: 'user', content: 'Кто из группы AI-1 не заплатил?' }]);
  assert.equal(r.mode, 'claude');
  assert.deepEqual(r.tools_used.map((t) => t.name), ['debtors']);
  const toolResult = c.requests[1].messages.at(-1).content[0];
  assert.equal(toolResult.type, 'tool_result');
  assert.match(toolResult.content, /Алиев Азиз/);
  assert.match(toolResult.content, /800000/);
  assert.equal(c.requests[0].model, 'claude-opus-5-5');
  assert.deepEqual(c.requests[0].thinking, { type: 'adaptive' });
});

test('TEST-AI-05 Claude mode: teacher gets no finance tools; a forced call is denied by the server', async () => {
  const f = await fixture();
  await runMonthlyCharges(f.db, '2026-12', f.admin.id);
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const c = fakeClient([toolUse('debtors', {}), text('Эти данные недоступны для вашей роли.')]);
  setClientForTests(c);
  const r = await ask(f.db, f.teacher, [{ role: 'user', content: 'Кто не заплатил?' }]);
  const offered = c.requests[0].tools.map((t: any) => t.name);
  assert.ok(!offered.includes('debtors') && !offered.includes('student_balance'), 'finance tools are not offered to a teacher');
  const toolResult = c.requests[1].messages.at(-1).content[0];
  assert.equal(toolResult.is_error, true);
  assert.match(toolResult.content, /denied/);
  assert.doesNotMatch(toolResult.content, /Алиев|800000/);
  assert.equal(r.denied, true);
});

test('TEST-AI-06 API failure falls back to offline mode with the same permission checks', async () => {
  const f = await fixture();
  process.env.ANTHROPIC_API_KEY = 'test-key';
  setClientForTests({ beta: { messages: { create: async () => { throw Object.assign(new Error('overloaded'), { status: 529 }); } } } });
  const r = await ask(f.db, f.teacher, [{ role: 'user', content: 'Кто из группы AI-1 не заплатил?' }]);
  assert.equal(r.mode, 'offline');
  assert.equal(r.denied, true);
});

test('TEST-RAG-04 Claude mode: only cited sources are returned; "нет информации" yields no sources', async () => {
  const f = await fixture();
  const content = '# Курсы\n\n## AI-разработка\n\nДлительность курса — 6 месяцев. Стоимость обучения — 1 200 000 сум в месяц.';
  const id = (await run(f.db, "INSERT INTO kb_documents (title, filename, content, created_at, updated_at) VALUES ('Курсы','k.md',?, 't','t')", content)).id;
  await reindexDocument(f.db, id, content);
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const c = fakeClient([text('Курс длится 6 месяцев [1].'), text('В базе знаний нет информации, чтобы точно ответить на этот вопрос.')]);
  setClientForTests(c);
  const r = await consult(f.db, 'Сколько длится курс AI-разработка?');
  assert.equal(r.mode, 'claude');
  assert.equal(r.found, true);
  assert.deepEqual(r.sources.map((s) => s.n), [1]);
  assert.match(c.requests[0].messages[0].content, /<source id="1"/);
  assert.match(c.requests[0].system, /только на основе фрагментов/i);
  const r2 = await consult(f.db, 'Сколько стоит курс AI-разработка?');
  assert.equal(r2.found, false);
  assert.equal(r2.sources.length, 0);
});
