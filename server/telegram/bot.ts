/**
 * M8 Telegram bot for parents (SPEC §11). Long polling via Bot API, no extra deps.
 * Parent links with a one-time code from the student profile: /start CODE.
 * Data scope: only students linked to this chat.
 */
import { fileURLToPath } from 'node:url';
import { all, get, run, nowIso, today, addDays, openDb, type DB } from '../db.ts';
import { balanceOf } from '../services/billing.ts';
import { expandSchedule } from '../services/schedule.ts';

const fmt = (n: number) => n.toLocaleString('ru-RU').replace(/ /g, ' ') + ' сум';
const HELP = 'Команды:\n/schedule — расписание на неделю\n/balance — баланс и долг\n/help — помощь\n\nЧтобы привязать ученика, отправьте /start КОД (код выдаёт менеджер учебного центра).';

export function linkedStudents(db: DB, chatId: string) {
  return all<{ parent_id: number; student_id: number; full_name: string }>(db,
    'SELECT p.id AS parent_id, s.id AS student_id, s.full_name FROM parents p JOIN students s ON s.id = p.student_id WHERE p.telegram_chat_id = ?', chatId);
}

/** Pure handler (unit-testable): returns reply text. */
export function handleMessage(db: DB, chatId: string, text: string): string {
  const t = text.trim();
  const start = t.match(/^\/start(?:\s+([A-Za-z0-9]{6,12}))?$/);
  if (start) {
    if (!start[1]) return 'Здравствуйте! Это бот учебного центра PROWEB для родителей.\n\n' + HELP;
    const p = get<any>(db, 'SELECT p.*, s.full_name FROM parents p JOIN students s ON s.id = p.student_id WHERE p.link_code = ?', start[1].toUpperCase());
    if (!p || !p.link_code_expires_at || p.link_code_expires_at < nowIso()) return 'Код не найден или устарел. Попросите менеджера выдать новый код.';
    run(db, 'UPDATE parents SET telegram_chat_id = ?, linked_at = ?, link_code = NULL, link_code_expires_at = NULL WHERE id = ?', chatId, nowIso(), p.id);
    return `Готово! Вы подписаны на уведомления об ученике: ${p.full_name}.\n\n${HELP}`;
  }
  const kids = linkedStudents(db, chatId);
  if (!kids.length) return 'Ученик ещё не привязан. Отправьте /start КОД — код выдаёт менеджер учебного центра.';
  if (/^\/schedule/.test(t)) {
    return kids.map((k) => {
      const groups = all<{ group_id: number }>(db, "SELECT group_id FROM enrollments WHERE student_id = ? AND status = 'active'", k.student_id).map((g) => g.group_id);
      const lessons = groups.length ? expandSchedule(db, today(), addDays(today(), 6), { groupIds: groups }) : [];
      return `📅 ${k.full_name}\n` + (lessons.length ? lessons.map((l) => `${l.date.split('-').reverse().join('.')} ${l.start_time}–${l.end_time} — ${l.group}, ауд. ${l.classroom}`).join('\n') : 'На ближайшую неделю занятий нет.');
    }).join('\n\n');
  }
  if (/^\/balance/.test(t)) {
    return kids.map((k) => {
      const b = balanceOf(db, k.student_id);
      return `${k.full_name}: ${b.debt ? `долг ${fmt(b.debt)}` : b.credit ? `переплата ${fmt(b.credit)}` : 'задолженности нет'} (на ${today().split('-').reverse().join('.')}).`;
    }).join('\n');
  }
  return HELP;
}

export function startTelegramBot(db: DB) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return;
  const api = async (method: string, body: object) => {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j: any = await r.json();
    if (!j.ok) throw new Error(`Telegram ${method}: ${j.description}`);
    return j.result;
  };
  let offset = 0, stopped = false;
  const poll = async () => {
    while (!stopped) {
      try {
        const updates: any[] = await api('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] });
        for (const u of updates) {
          offset = u.update_id + 1;
          const m = u.message;
          if (!m?.text || m.chat?.type !== 'private') continue;
          let reply: string;
          try { reply = handleMessage(db, String(m.chat.id), m.text); } catch (e) { console.error('[telegram] handler', e); reply = 'Произошла ошибка, попробуйте позже.'; }
          await api('sendMessage', { chat_id: m.chat.id, text: reply }).catch((e) => console.error('[telegram] send', e.message));
        }
      } catch (e: any) {
        console.error('[telegram] poll error:', e.message);
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  };
  // Absence notifications queue (filled by attendance service)
  const flush = async () => {
    const pending = all<any>(db, `SELECT n.id, n.text, p.telegram_chat_id FROM notifications n JOIN parents p ON p.id = n.parent_id
      WHERE n.status = 'pending' AND p.telegram_chat_id IS NOT NULL ORDER BY n.id LIMIT 20`);
    for (const n of pending) {
      try { await api('sendMessage', { chat_id: n.telegram_chat_id, text: `⚠️ ${n.text}` }); run(db, "UPDATE notifications SET status = 'sent', sent_at = ? WHERE id = ?", nowIso(), n.id); }
      catch (e: any) { console.error('[telegram] notify', e.message); /* stays pending, retried next tick */ }
    }
  };
  const timer = setInterval(() => flush().catch(() => {}), 60_000);
  setTimeout(() => flush().catch(() => {}), 3000);
  poll();
  console.log('[telegram] Bot started (long polling)');
  return () => { stopped = true; clearInterval(timer); };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (!process.env.TELEGRAM_BOT_TOKEN) { console.error('Set TELEGRAM_BOT_TOKEN'); process.exit(1); }
  startTelegramBot(openDb());
}
