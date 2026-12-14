import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers.ts';
import { run, get } from '../server/db.ts';
import { handleMessage } from '../server/telegram/bot.ts';
import { runMonthlyCharges } from '../server/services/billing.ts';

test('TEST-TG-01 parent links with one-time code and sees only own child', () => {
  const f = fixture();
  runMonthlyCharges(f.db, '2026-12', f.admin.id);
  const pid = run(f.db, "INSERT INTO parents (student_id, full_name, link_code, link_code_expires_at, created_at) VALUES (?, 'Мама', 'ABCD1234', '2026-12-20T00:00:00.000Z', 't')", f.studentA).id;
  assert.match(handleMessage(f.db, '555', '/balance'), /не привязан/);
  assert.match(handleMessage(f.db, '555', '/start WRONG123'), /не найден/);
  assert.match(handleMessage(f.db, '555', '/start ABCD1234'), /Алиев Азиз/);
  assert.equal(get(f.db, 'SELECT link_code FROM parents WHERE id = ?', pid)!.link_code, null, 'code is single-use');
  assert.match(handleMessage(f.db, '666', '/start ABCD1234'), /не найден/);
  const bal = handleMessage(f.db, '555', '/balance');
  assert.match(bal, /Алиев Азиз: долг 800 000 сум/);
  assert.doesNotMatch(bal, /Ким Мадина/);
  assert.match(handleMessage(f.db, '555', '/schedule'), /AI-1/);
});

test('expired link code is rejected', () => {
  const f = fixture();
  run(f.db, "INSERT INTO parents (student_id, full_name, link_code, link_code_expires_at, created_at) VALUES (?, 'Папа', 'OLD12345', '2026-12-01T00:00:00.000Z', 't')", f.studentA);
  assert.match(handleMessage(f.db, '1', '/start OLD12345'), /устарел/);
});
