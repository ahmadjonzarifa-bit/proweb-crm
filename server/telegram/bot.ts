/**
 * M8 Telegram bot for parents (SPEC §11). Long polling via Bot API, no extra deps.
 * Parent links with a one-time code from the student profile: /start CODE.
 * Data scope: only students linked to this chat.
 */
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { all, get, run, nowIso, today, addDays, openDb, type DB } from '../db.ts';
import { balanceOf } from '../services/billing.ts';
import { expandSchedule } from '../services/schedule.ts';

const fmt = (n: number) => n.toLocaleString('ru-RU').replace(/ /g, ' ') + ' сум';
const HELP = 'Команды:\n/schedule — расписание на неделю\n/balance — баланс и долг\n/help — помощь\n\nЧтобы привязать ученика, отправьте /start КОД (код выдаёт менеджер учебного центра).';

export async function linkedStudents(db: DB, chatId: string) {
  return await all<{ parent_id: number; student_id: number; full_name: string }>(db,
    'SELECT p.id AS parent_id, s.id AS student_id, s.full_name FROM parents p JOIN students s ON s.id = p.student_id WHERE p.telegram_chat_id = ?', chatId);
}

/** Pure handler (unit-testable): returns reply text. */
export async function handleMessage(db: DB, chatId: string, text: string): Promise<string> {
  const t = text.trim();
  const start = t.match(/^\/start(?:\s+([A-Za-z0-9]{6,12}))?$/);
  if (start) {
    if (!start[1]) return 'Здравствуйте! Это бот учебного центра PROWEB для родителей.\n\n' + HELP;
    const p = await get<any>(db, 'SELECT p.*, s.full_name FROM parents p JOIN students s ON s.id = p.student_id WHERE p.link_code = ?', start[1].toUpperCase());
    if (!p || !p.link_code_expires_at || p.link_code_expires_at < nowIso()) return 'Код не найден или устарел. Попросите менеджера выдать новый код.';
    await run(db, 'UPDATE parents SET telegram_chat_id = ?, linked_at = ?, link_code = NULL, link_code_expires_at = NULL WHERE id = ?', chatId, nowIso(), p.id);
    return `Готово! Вы подписаны на уведомления об ученике: ${p.full_name}.\n\n${HELP}`;
  }
  const kids = await linkedStudents(db, chatId);
  if (!kids.length) return 'Ученик ещё не привязан. Отправьте /start КОД — код выдаёт менеджер учебного центра.';
  if (/^\/schedule/.test(t)) {
    const parts: string[] = [];
    for (const k of kids) {
      const groups = (await all<{ group_id: number }>(db, "SELECT group_id FROM enrollments WHERE student_id = ? AND status = 'active'", k.student_id)).map((g) => g.group_id);
      const lessons = groups.length ? await expandSchedule(db, today(), addDays(today(), 6), { groupIds: groups }) : [];
      parts.push(`📅 ${k.full_name}\n` + (lessons.length ? lessons.map((l) => `${l.date.split('-').reverse().join('.')} ${l.start_time}–${l.end_time} — ${l.group}, ауд. ${l.classroom}`).join('\n') : 'На ближайшую неделю занятий нет.'));
    }
    return parts.join('\n\n');
  }
  if (/^\/balance/.test(t)) {
    const lines: string[] = [];
    for (const k of kids) {
      const b = await balanceOf(db, k.student_id);
      lines.push(`${k.full_name}: ${b.debt ? `долг ${fmt(b.debt)}` : b.credit ? `переплата ${fmt(b.credit)}` : 'задолженности нет'} (на ${today().split('-').reverse().join('.')}).`);
    }
    return lines.join('\n');
  }
  return HELP;
}

// ---------------- transport (shared by long polling and webhook) ----------------
export const telegramEnabled = () => !!process.env.TELEGRAM_BOT_TOKEN;

export async function tgApi(method: string, body: object) {
  const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const j: any = await r.json();
  if (!j.ok) throw new Error(`Telegram ${method}: ${j.description}`);
  return j.result;
}

/** Secret that Telegram echoes in a header. Derived from SESSION_SECRET unless set explicitly, so the bot token is the only variable to add. */
export function webhookSecret(): string {
  const explicit = process.env.TELEGRAM_WEBHOOK_SECRET || '';
  if (explicit.length >= 16) return explicit;
  const base = process.env.SESSION_SECRET || '';
  return base.length >= 32 ? createHmac('sha256', base).update('telegram-webhook').digest('hex') : '';
}

/** Public address for the webhook — from configuration only, never from request headers. */
export function publicUrl(): string | null {
  const u = process.env.PUBLIC_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '');
  return u.startsWith('https://') ? u.replace(/\/$/, '') : null;
}

let cachedName: string | null = null;
export async function botUsername(): Promise<string | null> {
  if (process.env.TELEGRAM_BOT_USERNAME) return process.env.TELEGRAM_BOT_USERNAME.replace(/^@/, '');
  if (!telegramEnabled()) return null;
  cachedName ??= await tgApi('getMe', {}).then((m) => m.username as string).catch(() => null);
  return cachedName;
}

/** What staff sends to a parent: a deep link (Telegram fills in the code itself) and the equivalent message for the bot. */
export function parentInvite(code: string, expiresAt: string, bot: string | null) {
  return { code, expires_at: expiresAt, bot, link: bot ? `https://t.me/${bot}?start=${code}` : null, message: `/start ${code}` };
}

export async function botStatus() {
  if (!telegramEnabled()) return { configured: false as const };
  const url = publicUrl();
  const info = await tgApi('getWebhookInfo', {});
  return {
    configured: true as const, username: await botUsername(),
    connected: !!url && info.url === `${url}/api/telegram/webhook`,
    pending: info.pending_update_count ?? 0, last_error: info.last_error_message ?? null,
  };
}

export async function connectWebhook() {
  const url = publicUrl(), secret = webhookSecret();
  if (!url || !secret) throw new Error('PUBLIC_URL / SESSION_SECRET is not configured');
  await tgApi('setWebhook', { url: `${url}/api/telegram/webhook`, secret_token: secret, allowed_updates: ['message'] });
  await tgApi('setMyCommands', { commands: [
    { command: 'schedule', description: 'Расписание на неделю' }, { command: 'balance', description: 'Баланс и долг' }, { command: 'help', description: 'Помощь' },
  ] }).catch(() => {});
}

/** Handles one Telegram update (webhook or polling): replies only in private chats. */
export async function processUpdate(db: DB, update: any) {
  const m = update?.message;
  if (!m?.text || m.chat?.type !== 'private') return;
  let reply: string;
  try { reply = await handleMessage(db, String(m.chat.id), String(m.text).slice(0, 200)); }
  catch (e) { console.error('[telegram] handler', e); reply = 'Произошла ошибка, попробуйте позже.'; }
  await tgApi('sendMessage', { chat_id: m.chat.id, text: reply }).catch((e: any) => console.error('[telegram] send', e.message));
}

/** Sends queued absence notifications (filled by the attendance service). Failed ones stay pending. */
export async function flushNotifications(db: DB) {
  if (!telegramEnabled()) return 0;
  const pending = await all<any>(db, `SELECT n.id, n.text, p.telegram_chat_id FROM notifications n JOIN parents p ON p.id = n.parent_id
    WHERE n.status = 'pending' AND p.telegram_chat_id IS NOT NULL ORDER BY n.id LIMIT 20`);
  let sent = 0;
  for (const n of pending) {
    try {
      await tgApi('sendMessage', { chat_id: n.telegram_chat_id, text: `⚠️ ${n.text}` });
      await run(db, "UPDATE notifications SET status = 'sent', sent_at = ? WHERE id = ?", nowIso(), n.id);
      sent++;
    } catch (e: any) { console.error('[telegram] notify', e.message); }
  }
  return sent;
}

/** Long polling mode for a persistent process (local, Docker). On Vercel the webhook route is used instead. */
export function startTelegramBot(db: DB) {
  if (!telegramEnabled()) return;
  let offset = 0, stopped = false;
  (async () => {
    await tgApi('deleteWebhook', {}).catch(() => {});
    while (!stopped) {
      try {
        const updates: any[] = await tgApi('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] });
        for (const u of updates) { offset = u.update_id + 1; await processUpdate(db, u); }
      } catch (e: any) {
        console.error('[telegram] poll error:', e.message);
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  })();
  const timer = setInterval(() => flushNotifications(db).catch(() => {}), 60_000);
  console.log('[telegram] Bot started (long polling)');
  return () => { stopped = true; clearInterval(timer); };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (!process.env.TELEGRAM_BOT_TOKEN) { console.error('Set TELEGRAM_BOT_TOKEN'); process.exit(1); }
  startTelegramBot(await openDb());
}
