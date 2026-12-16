import { Router } from 'express';
import { all, get, run, nowIso, audit, type DB } from '../db.ts';
import { h, str, int, idParam, badRequest, notFound, HttpError } from '../http.ts';
import { requirePerm, rateLimiter } from '../auth.ts';
import { ask } from '../ai/assistant.ts';
import { toolsFor, executeTool } from '../ai/tools.ts';
import { consult, reindexDocument, invalidateKb, search } from '../ai/rag.ts';
import { aiEnabled } from '../ai/claude.ts';
import { geminiEnabled } from '../ai/gemini.ts';
import { createLead } from '../services/leads.ts';
import { processUpdate, telegramEnabled, webhookSecret, botStatus, connectWebhook } from '../telegram/bot.ts';
import { timingSafeEqual } from 'node:crypto';

const MAX_DOC = 1024 * 1024;
function validateDoc(b: any, partial = false) {
  const title = str(b, 'title', { required: !partial, max: 200 });
  const filename = str(b, 'filename', { required: !partial, max: 200 });
  if (filename && !/\.(md|txt)$/i.test(filename)) throw badRequest('Допустимы только файлы .md и .txt', { field: 'file' });
  const content = b.content;
  if (content !== undefined || !partial) {
    if (typeof content !== 'string' || !content.trim()) throw badRequest('Файл пустой', { field: 'file' });
    if (Buffer.byteLength(content, 'utf8') > MAX_DOC) throw badRequest('Файл больше 1 МБ', { field: 'file' });
    if (content.includes('\u0000')) throw badRequest('Файл не похож на текстовый', { field: 'file' });
  }
  return { title, filename, content: content as string | undefined };
}

export function aiRoutes(db: DB) {
  const r = Router();

  // ---- M6 assistant ----
  const assistantLimiter = rateLimiter(db, 'assistant', 40, 5 * 60_000);
  r.get('/assistant/info', requirePerm('assistant.use'), h(async (req) => ({ mode: geminiEnabled() ? 'gemini' : aiEnabled() ? 'claude' : 'offline', tools: toolsFor(req.user!).map((t) => ({ name: t.name, label: t.label })) })));
  r.post('/assistant', requirePerm('assistant.use'), h(async (req) => {
    const messages = Array.isArray(req.body?.messages) ? req.body.messages : null;
    if (!messages?.length) throw badRequest('Передайте messages');
    await assistantLimiter.take(String(req.user!.id));
    return ask(db, req.user!, messages);
  }));

  // ---- M8 MCP bridge: same tools, same checks (session or Bearer token) ----
  r.get('/tools', requirePerm('assistant.use'), h(async (req) => toolsFor(req.user!).map(({ name, label, description, input_schema }) => ({ name, label, description, input_schema }))));
  r.post('/tools/:name', requirePerm('assistant.use'), h(async (req) => {
    const out = await executeTool(db, req.user!, String(req.params.name), req.body || {});
    await run(db, 'INSERT INTO ai_logs (user_id, channel, question, tools, denied, mode, created_at) VALUES (?,?,?,?,?,?,?)',
      req.user!.id, 'assistant', `[mcp] ${req.params.name}`, String(req.params.name), out.denied ? 1 : 0, req.authVia === 'token' ? 'mcp' : 'api', nowIso());
    return out;
  }));

  // ---- M7 knowledge base management ----
  r.get('/kb/documents', requirePerm('kb.manage'), h(async () => await all(db, `SELECT d.id, d.title, d.filename, d.is_published, d.version, d.created_at, d.updated_at,
      length(d.content) AS size, (SELECT COUNT(*) FROM kb_chunks c WHERE c.document_id = d.id) AS chunks, u.full_name AS uploaded_by_name
    FROM kb_documents d LEFT JOIN users u ON u.id = d.uploaded_by ORDER BY d.updated_at DESC`)));
  r.get('/kb/documents/:id', requirePerm('kb.manage'), h(async (req) => {
    const d = await get(db, 'SELECT * FROM kb_documents WHERE id = ?', idParam(req.params.id));
    if (!d) throw notFound();
    return { ...d, chunks: await all(db, 'SELECT idx, heading, text FROM kb_chunks WHERE document_id = ? ORDER BY idx', d.id) };
  }));
  r.post('/kb/documents', requirePerm('kb.manage'), h(async (req) => {
    const d = validateDoc(req.body);
    const t = nowIso();
    const id = (await run(db, 'INSERT INTO kb_documents (title, filename, content, is_published, uploaded_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
      d.title, d.filename, d.content, req.body.is_published === false ? 0 : 1, req.user!.id, t, t)).id;
    await reindexDocument(db, id, d.content!);
    await audit(db, req.user!.id, 'kb.create', 'kb_documents', id, { title: d.title });
    return { id };
  }));
  r.put('/kb/documents/:id', requirePerm('kb.manage'), h(async (req) => {
    const id = idParam(req.params.id);
    const prev = await get(db, 'SELECT * FROM kb_documents WHERE id = ?', id);
    if (!prev) throw notFound();
    const d = validateDoc(req.body, true);
    const content = d.content ?? prev.content;
    await run(db, 'UPDATE kb_documents SET title = ?, filename = ?, content = ?, version = version + ?, updated_at = ? WHERE id = ?',
      d.title ?? prev.title, d.filename ?? prev.filename, content, d.content !== undefined ? 1 : 0, nowIso(), id);
    if (d.content !== undefined) await reindexDocument(db, id, content);
    await audit(db, req.user!.id, 'kb.update', 'kb_documents', id);
    return { ok: true };
  }));
  r.patch('/kb/documents/:id', requirePerm('kb.manage'), h(async (req) => {
    const id = idParam(req.params.id);
    if (!(await run(db, 'UPDATE kb_documents SET is_published = ?, updated_at = ? WHERE id = ?', req.body.is_published ? 1 : 0, nowIso(), id)).changes) throw notFound();
    invalidateKb(db);
    await audit(db, req.user!.id, req.body.is_published ? 'kb.publish' : 'kb.unpublish', 'kb_documents', id);
    return { ok: true };
  }));
  r.delete('/kb/documents/:id', requirePerm('kb.manage'), h(async (req) => {
    const id = idParam(req.params.id);
    if (!(await run(db, 'DELETE FROM kb_documents WHERE id = ?', id)).changes) throw notFound();
    invalidateKb(db);
    await audit(db, req.user!.id, 'kb.delete', 'kb_documents', id);
    return { ok: true };
  }));
  r.post('/kb/search', requirePerm('kb.manage'), h(async (req) => await search(db, str(req.body, 'question', { required: true, max: 1000 })!)));

  // ---- M8 Telegram webhook (Vercel / serverless). Authenticated by Telegram's secret_token header. ----
  r.post('/telegram/webhook', h(async (req, res) => {
    const secret = webhookSecret();
    const got = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    const ok = telegramEnabled() && secret.length >= 16 && Buffer.byteLength(got) === Buffer.byteLength(secret) && timingSafeEqual(Buffer.from(got), Buffer.from(secret));
    if (!ok) { res.status(401); return { error: { code: 'unauthorized', message: 'Invalid webhook secret' } }; }
    await processUpdate(db, req.body);
    return { ok: true };
  }));

  r.get('/telegram/status', requirePerm('users.manage'), h(async () => {
    try { return await botStatus(); }
    catch (e: any) { throw new HttpError(502, 'telegram', `Telegram не принял запрос: ${e.message}`); }
  }));
  r.post('/telegram/connect', requirePerm('users.manage'), h(async (req) => {
    if (!telegramEnabled()) throw badRequest('Не задан TELEGRAM_BOT_TOKEN');
    try { await connectWebhook(); } catch (e: any) { throw new HttpError(502, 'telegram', `Не удалось подключить бота: ${e.message}`); }
    await audit(db, req.user!.id, 'telegram.connect', 'telegram', null);
    return await botStatus();
  }));

  // ---- Public (no auth) ----
  const consultLimiter = rateLimiter(db, 'consult', 20, 5 * 60_000);
  const leadLimiter = rateLimiter(db, 'lead', 5, 60 * 60_000);
  r.get('/public/courses', h(async () => await all(db, 'SELECT id, name FROM courses WHERE is_active = 1 ORDER BY name')));
  r.post('/public/consult', h(async (req) => {
    const question = str(req.body, 'question', { required: true, max: 1000 })!;
    await consultLimiter.take(String(req.ip));
    return await consult(db, question, req.ip);
  }));
  r.post('/public/leads', h(async (req) => {
    await leadLimiter.take(String(req.ip));
    if (req.body?.website) return { ok: true }; // honeypot
    await createLead(db, {
      full_name: str(req.body, 'full_name', { required: true, max: 120 })!, phone: str(req.body, 'phone', { required: true, max: 30 })!,
      course_id: int(req.body, 'course_id'), source: str(req.body, 'source', { max: 40 }) === 'consultant' ? 'consultant' : 'website',
      comment: str(req.body, 'comment', { max: 1000 }),
    }, null);
    return { ok: true };
  }));
  return r;
}
