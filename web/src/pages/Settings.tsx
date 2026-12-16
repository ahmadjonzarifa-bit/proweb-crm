import { useState, type FormEvent } from 'react';
import { KeyRound, Plus, Trash2, Send } from 'lucide-react';
import { useApi } from '../hooks.ts';
import { post, del } from '../api.ts';
import { useAuth } from '../auth.tsx';
import { PageHeader, Button, Card, Field, Input, Alert, Skeleton, EmptyState, Badge, useToast } from '../components/ui.tsx';
import { ROLE_LABEL, dateTime } from '../format.ts';

export function SettingsPage() {
  const { user, can } = useAuth();
  return (
    <>
      <PageHeader title="Настройки" />
      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="stack">
          <Card title="Профиль"><dl className="dl"><dt>Имя</dt><dd>{user!.full_name}</dd><dt>E-mail</dt><dd>{user!.email}</dd><dt>Роль</dt><dd>{ROLE_LABEL[user!.role]}</dd></dl></Card>
          <PasswordCard />
        </div>
        <div className="stack">
          {can('tokens.manage') && <TokensCard />}
          {can('users.manage') && <TelegramCard />}
        </div>
      </div>
      {can('audit.read') && <div style={{ marginTop: 16 }}><AuditCard /></div>}
    </>
  );
}

function PasswordCard() {
  const toast = useToast();
  const [cur, setCur] = useState(''); const [next, setNext] = useState(''); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await post('/auth/password', { current: cur, next }); setCur(''); setNext(''); toast('Пароль изменён'); } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <Card title="Смена пароля">
      <form className="stack-sm" onSubmit={submit}>
        {err && <Alert tone="danger">{err}</Alert>}
        <Field label="Текущий пароль">{(id) => <Input id={id} type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required />}</Field>
        <Field label="Новый пароль" hint="Не короче 8 символов">{(id) => <Input id={id} type="password" minLength={8} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />}</Field>
        <Button type="submit" loading={busy} disabled={!cur || next.length < 8}>Сменить пароль</Button>
      </form>
    </Card>
  );
}

function TokensCard() {
  const toast = useToast();
  const { data, loading, reload } = useApi<any[]>('/me/tokens');
  const [name, setName] = useState('Claude Desktop');
  const [token, setToken] = useState<string | null>(null);
  async function create(e: FormEvent) { e.preventDefault(); try { const r = await post('/me/tokens', { name }); setToken(r.token); reload(); } catch (x: any) { toast(x.message, 'error'); } }
  async function revoke(id: number) { if (!confirm('Отозвать токен? MCP-клиент с ним перестанет работать.')) return; await del(`/me/tokens/${id}`); reload(); }
  return (
    <Card title="Токены MCP-сервера">
      <div className="stack-sm">
        <p className="muted small">Персональный токен подключает Claude Desktop / Claude Code к CRM через MCP-сервер. Права токена = права вашей роли, доступ только на чтение. Токен действует 90 дней; смена пароля отзывает все токены.</p>
        {token && <Alert tone="warning"><p>Скопируйте токен — он показывается один раз:</p><p className="num" style={{ wordBreak: 'break-all' }}><b>{token}</b></p></Alert>}
        <form className="row" onSubmit={create}><Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Название токена" /><Button type="submit" icon={<Plus />} disabled={!name.trim()}>Создать</Button></form>
        {loading && !data ? <Skeleton rows={2} /> : data!.length ? data!.map((t) => (
          <div key={t.id} className="row" style={{ padding: '6px 0', borderTop: '1px solid var(--border)' }}>
            <KeyRound size={16} className="muted" /><div style={{ flex: 1 }}><b>{t.name}</b><div className="muted small">создан {dateTime(t.created_at)}{t.last_used_at ? ` · использован ${dateTime(t.last_used_at)}` : ''}{!t.revoked_at && t.expires_at ? ` · до ${dateTime(t.expires_at).slice(0, 10)}` : ''}</div></div>
            {t.revoked_at ? <Badge>Отозван</Badge> : t.expires_at && t.expires_at < new Date().toISOString() ? <Badge>Истёк</Badge> : <Button size="sm" variant="ghost" icon={<Trash2 />} aria-label="Отозвать" onClick={() => revoke(t.id)} />}
          </div>
        )) : <p className="muted small">Токенов нет.</p>}
      </div>
    </Card>
  );
}

function TelegramCard() {
  const toast = useToast();
  const { data: s, error, loading, reload, setData } = useApi<any>('/telegram/status');
  const [busy, setBusy] = useState(false);
  async function connect() {
    setBusy(true);
    try { setData(await post('/telegram/connect')); toast('Бот подключён'); } catch (x: any) { toast(x.message, 'error'); } finally { setBusy(false); }
  }
  return (
    <Card title="Telegram-бот для родителей" actions={s?.configured && <Badge tone={s.connected ? 'success' : 'warning'}>{s.connected ? 'Подключён' : 'Не подключён'}</Badge>}>
      {loading && !s ? <Skeleton rows={2} /> : error ? <div className="stack-sm"><Alert tone="danger">{error.message}</Alert><div><Button onClick={reload}>Повторить</Button></div></div>
        : !s?.configured ? <Alert tone="warning">Токен бота не задан. Добавьте переменную TELEGRAM_BOT_TOKEN в настройках хостинга и выложите сайт заново.</Alert> : (
          <div className="stack-sm">
            <p>Бот <a href={`https://t.me/${s.username}`} target="_blank" rel="noreferrer">@{s.username}</a> присылает родителям расписание, баланс и сообщения о пропусках. Код привязки выдаётся в профиле студента, вкладка «Родители и Telegram».</p>
            {s.last_error && <Alert tone="warning">Последняя ошибка доставки: {s.last_error}</Alert>}
            <div><Button variant={s.connected ? 'secondary' : 'primary'} icon={<Send />} loading={busy} onClick={connect}>{s.connected ? 'Подключить заново' : 'Подключить бота'}</Button></div>
          </div>
        )}
    </Card>
  );
}

const ACTION: Record<string, string> = {
  'telegram.connect': 'Подключение Telegram-бота',
  'lead.convert': 'Конвертация лида', 'payment.create': 'Платёж', 'payment.void': 'Аннулирование платежа', 'charge.void': 'Аннулирование начисления', 'charge.create': 'Начисление',
  'charges.monthly': 'Начисления за месяц', 'attendance.save': 'Посещаемость', 'enrollment.create': 'Зачисление', 'enrollment.leave': 'Исключение из группы',
  'user.create': 'Новый пользователь', 'user.update': 'Изменение пользователя', 'user.password': 'Смена пароля', 'kb.create': 'Документ БЗ загружен', 'kb.update': 'Документ БЗ обновлён',
  'kb.delete': 'Документ БЗ удалён', 'kb.publish': 'Документ БЗ опубликован', 'kb.unpublish': 'Документ БЗ скрыт', 'group.create': 'Новая группа', 'group.update': 'Изменение группы', 'token.create': 'Токен MCP', 'token.revoke': 'Отзыв токена MCP',
  'auth.failed': 'Неудачный вход', 'course.create': 'Новый курс', 'course.update': 'Изменение курса', 'course.delete': 'Удаление курса', 'classroom.delete': 'Удаление аудитории',
};
function AuditCard() {
  const { data, loading } = useApi<any[]>('/audit');
  return (
    <Card title="Журнал аудита" actions={<span className="muted small">последние 200 действий</span>} flush>
      {loading && !data ? <Skeleton rows={5} /> : data!.length ? (
        <div className="table-wrap" style={{ maxHeight: 420 }}><table className="table">
          <thead><tr><th>Время</th><th>Пользователь</th><th>Действие</th><th>Детали</th></tr></thead>
          <tbody>{data!.map((a) => <tr key={a.id}><td className="num nowrap">{dateTime(a.created_at)}</td><td>{a.user_name || 'система'}</td><td>{ACTION[a.action] || a.action}</td><td className="muted small" style={{ maxWidth: 380 }}><span className="ellipsis" style={{ display: 'block' }}>{a.entity} #{a.entity_id ?? '—'} {a.details !== '{}' ? a.details : ''}</span></td></tr>)}</tbody>
        </table></div>
      ) : <EmptyState title="Записей нет" />}
    </Card>
  );
}
