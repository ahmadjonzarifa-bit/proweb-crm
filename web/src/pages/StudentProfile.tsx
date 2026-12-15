import { useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Wallet, UserPlus, Ban, LogOut as LeaveIcon, Send, Plus, Copy, Check } from 'lucide-react';
import { useApi } from '../hooks.ts';
import { post } from '../api.ts';
import { useAuth } from '../auth.tsx';
import { PageHeader, Button, Card, Field, Input, Select, Textarea, Modal, Alert, Skeleton, ErrorState, EmptyState, Money, Badge, BalanceBadge, Tabs, useToast } from '../components/ui.tsx';
import { money, date, dateTime, daysLabel, initials, METHOD_LABEL, ATT_LABEL, todayIso, monthName } from '../format.ts';

export function StudentProfilePage() {
  const { id } = useParams();
  const { can, user } = useAuth();
  const { data: s, error, loading, reload } = useApi<any>(`/students/${id}`);
  const finance = can('finance.read') || user?.student_id === Number(id);
  const [tab, setTab] = useState<'groups' | 'finance' | 'attendance' | 'parents'>(user?.role === 'teacher' ? 'attendance' : 'groups');
  const [paying, setPaying] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [ledgerKey, setLedgerKey] = useState(0);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !s) return <Card><Skeleton rows={8} /></Card>;
  const b = s.balance;
  const refresh = () => { reload(); setLedgerKey((k) => k + 1); };
  const isSelf = user?.student_id === s.id;
  return (
    <>
      <PageHeader title={s.full_name} back={user?.role === 'student' ? undefined : { to: '/students', label: 'Студенты' }}
        actions={<>
          {can('enroll') && <Button icon={<UserPlus />} onClick={() => setEnrolling(true)}>Зачислить в группу</Button>}
          {can('finance.write') && <Button variant="primary" icon={<Wallet />} onClick={() => setPaying(true)}>Принять оплату</Button>}
        </>} />
      <Card className="" >
        <div className="profile-head">
          <div className="avatar-lg" aria-hidden>{initials(s.full_name)}</div>
          <dl className="dl" style={{ gridTemplateColumns: 'auto 1fr', columnGap: 16 }}>
            {s.phone !== undefined && <><dt>Телефон</dt><dd className="num">{s.phone}</dd></>}
            {s.email && <><dt>E-mail</dt><dd>{s.email}</dd></>}
            {s.parent_name && <><dt>Родитель</dt><dd>{s.parent_name.replace(/^Родитель:\s*/, '')}{s.parent_phone ? `, ${s.parent_phone}` : ''}</dd></>}
            {s.lead_id && <><dt>Источник</dt><dd>Из лида #{s.lead_id}</dd></>}
            {s.phone === undefined && <><dt>Группы</dt><dd>{s.enrollments.filter((e: any) => e.status === 'active').map((e: any) => e.group_name).join(', ') || '—'}</dd></>}
          </dl>
          {b && (
            <div className={`balance-box ${b.debt ? 'debt' : 'ok'}`}>
              <div className="muted small">{b.debt ? 'Долг' : b.credit ? 'Переплата' : 'Баланс'}</div>
              <div className="value">{b.debt ? money(b.debt) : b.credit ? money(b.credit) : 'Оплачено'}</div>
              <div className="muted small">начислено {money(b.charged)} · оплачено {money(b.paid)}</div>
            </div>
          )}
        </div>
      </Card>
      <div style={{ height: 16 }} />
      <Tabs value={tab} onChange={setTab} items={[
        { value: 'groups', label: 'Группы' },
        ...(finance ? [{ value: 'finance' as const, label: 'Финансы' }] : []),
        { value: 'attendance', label: 'Посещаемость' },
        ...(can('parents.manage') ? [{ value: 'parents' as const, label: 'Родители и Telegram' }] : []),
      ]} />
      {tab === 'groups' && <GroupsTab s={s} onChanged={refresh} />}
      {tab === 'finance' && finance && <LedgerTab key={ledgerKey} id={s.id} onChanged={refresh} />}
      {tab === 'attendance' && <AttendanceTab id={s.id} />}
      {tab === 'parents' && <ParentsTab id={s.id} />}
      {paying && <PaymentModal student={s} onClose={() => setPaying(false)} onDone={() => { setPaying(false); refresh(); setTab('finance'); }} />}
      {enrolling && <EnrollModal student={s} onClose={() => setEnrolling(false)} onDone={() => { setEnrolling(false); refresh(); }} />}
      {isSelf && null}
    </>
  );
}

function GroupsTab({ s, onChanged }: { s: any; onChanged: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  async function leave(e: any) {
    if (!confirm(`Исключить из группы ${e.group_name}? Начисления и история сохранятся, новые начисления создаваться не будут.`)) return;
    try { await post(`/enrollments/${e.id}/leave`); toast('Студент исключён из группы'); onChanged(); } catch (x: any) { toast(x.message, 'error'); }
  }
  return (
    <Card flush>
      {s.enrollments.length ? (
        <div className="table-wrap"><table className="table responsive">
          <thead><tr><th>Группа</th><th>Курс</th><th>Расписание</th><th>Преподаватель</th><th>Статус</th><th /></tr></thead>
          <tbody>{s.enrollments.map((e: any) => (
            <tr key={e.id}>
              <td className="primary-cell"><Link to={`/groups/${e.group_id}`}>{e.group_name}</Link></td>
              <td data-label="Курс">{e.course}{e.monthly_price != null && <div className="muted small num nowrap">{money(e.monthly_price)}/мес</div>}</td>
              <td data-label="Расписание" className="nowrap">{daysLabel(e.days)} {e.start_time}–{e.end_time}</td>
              <td data-label="Преподаватель">{e.teacher}</td>
              <td data-label="Статус" className="key">{e.status === 'active' ? <Badge tone="success">Учится с {date(e.joined_at)}</Badge> : <Badge>Выбыл {date(e.left_at)}</Badge>}</td>
              <td className="act low right">{e.status === 'active' && can('enroll') && <Button size="sm" variant="ghost" icon={<LeaveIcon />} onClick={() => leave(e)}>Исключить</Button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <EmptyState title="Студент не зачислен ни в одну группу" />}
    </Card>
  );
}

function LedgerTab({ id, onChanged }: { id: number; onChanged: () => void }) {
  const { can } = useAuth();
  const { data, error, loading, reload } = useApi<any>(`/students/${id}/ledger`);
  const [voiding, setVoiding] = useState<any>(null);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Card><Skeleton rows={6} /></Card>;
  return (
    <Card title="История операций" actions={<BalanceBadge debt={data.debt} credit={data.credit} />} flush>
      {data.entries.length ? (
        <div className="table-wrap"><table className="table responsive">
          <thead><tr><th>Дата</th><th>Операция</th><th className="right">Сумма</th><th className="right">Остаток долга</th>{can('finance.void') && <th />}</tr></thead>
          <tbody>{data.entries.map((e: any) => (
            <tr key={`${e.kind}${e.id}`} className={e.voided_at ? 'voided' : ''}>
              <td className="num nowrap" data-label="Дата">{date(e.date)}</td>
              <td className="primary-cell">
                {e.kind === 'charge' ? <>Начисление{e.period ? ` за ${monthName(e.period)}` : ''}</> : <>Оплата · {METHOD_LABEL[e.method]}</>}
                <div className="muted small">{e.voided_at ? `Аннулировано: ${e.void_reason}` : e.description || e.created_by_name || ''}</div>
              </td>
              <td className="key right num money nowrap" data-label="Сумма" style={{ color: e.voided_at ? undefined : e.kind === 'payment' ? 'var(--success)' : undefined, fontWeight: 600 }}>{e.kind === 'payment' ? '−' : '+'}{money(e.amount)}</td>
              <td className="lbl right num nowrap" data-label="Остаток">{e.balance_after > 0 ? money(e.balance_after) : e.balance_after < 0 ? `переплата ${money(-e.balance_after)}` : '0'}</td>
              {can('finance.void') && <td className="act right">{!e.voided_at && <Button size="sm" variant="ghost" icon={<Ban />} aria-label="Аннулировать" title="Аннулировать" onClick={() => setVoiding(e)} />}</td>}
            </tr>
          ))}</tbody>
        </table></div>
      ) : <EmptyState title="Операций пока нет" />}
      {voiding && <VoidModal entry={voiding} onClose={() => setVoiding(null)} onDone={() => { setVoiding(null); reload(); onChanged(); }} />}
    </Card>
  );
}

function VoidModal({ entry, onClose, onDone }: { entry: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const what = entry.kind === 'payment' ? 'платёж' : 'начисление';
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await post(`/${entry.kind === 'payment' ? 'payments' : 'charges'}/${entry.id}/void`, { reason }); toast(`${what[0].toUpperCase() + what.slice(1)} аннулирован${entry.kind === 'payment' ? '' : 'о'}`); onDone(); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <Modal title={`Аннулировать ${what}`} onClose={onClose} footer={<><Button onClick={onClose}>Отмена</Button><Button variant="danger" type="submit" form="void-form" loading={busy} disabled={reason.trim().length < 3}>Аннулировать</Button></>}>
      <form id="void-form" className="stack" onSubmit={submit}>
        <Alert tone="warning">Операция на {money(entry.amount)} от {date(entry.date)} останется в истории зачёркнутой и перестанет учитываться в балансе. Действие попадёт в журнал аудита.</Alert>
        {err && <Alert tone="danger">{err}</Alert>}
        <Field label="Причина">{(id) => <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Например: ошибка при вводе суммы" />}</Field>
      </form>
    </Modal>
  );
}

function PaymentModal({ student, onClose, onDone }: { student: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [amount, setAmount] = useState(student.balance?.debt ? String(student.balance.debt) : '');
  const [method, setMethod] = useState('cash');
  const [paidAt, setPaidAt] = useState(todayIso());
  const [comment, setComment] = useState('');
  const [err, setErr] = useState<{ field?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => crypto.randomUUID()); // BR-045: double click → one payment
  const amt = Number(amount.replace(/\s/g, ''));
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await post('/payments', { student_id: student.id, amount: amt, method, paid_at: paidAt, comment, idempotency_key: key }); toast(`Оплата ${money(amt)} принята`); onDone(); }
    catch (x: any) { setErr({ field: x.details?.field, message: x.message }); } finally { setBusy(false); }
  }
  const debt = student.balance?.debt ?? 0;
  return (
    <Modal title="Принять оплату" onClose={onClose} footer={<><Button onClick={onClose}>Отмена</Button><Button variant="primary" type="submit" form="pay-form" loading={busy} disabled={!(amt > 0)}>Принять {amt > 0 ? money(amt) : ''}</Button></>}>
      <form id="pay-form" className="stack" onSubmit={submit}>
        <p className="muted">{student.full_name} · текущий долг: <b className="nowrap" style={{ color: debt ? 'var(--danger)' : undefined }}>{money(debt)}</b></p>
        {err && !err.field && <Alert tone="danger">{err.message}</Alert>}
        <div className="form-grid">
          <Field label="Сумма, сум" error={err?.field === 'amount' ? err.message : null}>{(id) => <Input id={id} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d\s]/g, ''))} autoFocus required />}</Field>
          <Field label="Способ">{(id) => <Select id={id} value={method} onChange={(e) => setMethod(e.target.value)}>{Object.entries(METHOD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
          <Field label="Дата платежа" error={err?.field === 'paid_at' ? err.message : null}>{(id) => <Input id={id} type="date" max={todayIso()} value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />}</Field>
          <Field label="Комментарий">{(id) => <Input id={id} value={comment} onChange={(e) => setComment(e.target.value)} />}</Field>
        </div>
        {amt > 0 && <p className="small muted">После оплаты: {amt >= debt ? (amt > debt ? `переплата ${money(amt - debt)}` : 'долга нет') : <>долг {money(debt - amt)}</>}</p>}
      </form>
    </Modal>
  );
}

function EnrollModal({ student, onClose, onDone }: { student: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const groups = useApi<any[]>('/groups');
  const enrolled = new Set(student.enrollments.filter((e: any) => e.status === 'active').map((e: any) => e.group_id));
  const options = (groups.data || []).filter((g) => g.status === 'active' && !enrolled.has(g.id));
  const [groupId, setGroupId] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const g = options.find((x) => String(x.id) === groupId);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await post(`/groups/${groupId}/enroll`, { student_id: student.id }); toast(`Зачислен в ${g?.name}`); onDone(); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <Modal title="Зачислить в группу" onClose={onClose} footer={<><Button onClick={onClose}>Отмена</Button><Button variant="primary" type="submit" form="enr-form" loading={busy} disabled={!groupId}>Зачислить</Button></>}>
      <form id="enr-form" className="stack" onSubmit={submit}>
        {err && <Alert tone="danger">{err}</Alert>}
        <Field label="Группа">{(id) => (
          <Select id={id} value={groupId} onChange={(e) => setGroupId(e.target.value)}>
            <option value="">Выберите группу</option>
            {options.map((x) => <option key={x.id} value={x.id} disabled={x.students >= x.capacity}>{x.name} — {x.course}, {daysLabel(x.days)} {x.start_time} ({x.students}/{x.capacity})</option>)}
          </Select>)}</Field>
        {g && <Alert>Будет создано начисление за текущий месяц: {money(g.monthly_price)}.</Alert>}
      </form>
    </Modal>
  );
}

function AttendanceTab({ id }: { id: number }) {
  const { data, error, loading, reload } = useApi<any>(`/students/${id}/attendance`);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Card><Skeleton rows={5} /></Card>;
  return (
    <Card title="Посещаемость" actions={data.rate != null && <span className="muted">{data.rate}% · {data.absent} пропусков</span>} flush>
      {data.rows.length ? (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Дата</th><th>Группа</th><th className="right">Отметка</th></tr></thead>
          <tbody>{data.rows.map((r: any, i: number) => <tr key={i}><td className="num">{date(r.date)}</td><td>{r.group_name}</td><td className="right"><Badge tone={r.status === 'present' ? 'success' : r.status === 'absent' ? 'danger' : 'warning'}>{ATT_LABEL[r.status]}</Badge></td></tr>)}</tbody>
        </table></div>
      ) : <EmptyState title="Отметок пока нет" />}
    </Card>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function copy() {
    let ok = await navigator.clipboard?.writeText(value).then(() => true, () => false);
    if (!ok) { input.current?.select(); ok = document.execCommand('copy'); } // in-app browsers often block the Clipboard API
    if (!ok) { toast('Не удалось скопировать. Выделите текст и скопируйте вручную.', 'error'); return; }
    setCopied(true); setTimeout(() => setCopied(false), 2000);
  }
  return (
    <Field label={label}>{(fid) => (
      <div className="copy-row">
        <input ref={input} className="input" id={fid} readOnly value={value} onFocus={(e) => e.target.select()} />
        <Button type="button" icon={copied ? <Check /> : <Copy />} onClick={copy} aria-live="polite">{copied ? 'Скопировано' : 'Скопировать'}</Button>
      </div>
    )}</Field>
  );
}

/** Deep link + equivalent bot message for one parent (M8-FR-02). */
function Invite({ invite }: { invite: { link: string | null; message: string; bot: string | null; expires_at: string } }) {
  return (
    <div className="stack-sm">
      {invite.link ? <CopyRow label="Ссылка для родителя" value={invite.link} /> : <Alert tone="warning">Telegram-бот ещё не подключён, поэтому ссылки нет.</Alert>}
      <CopyRow label={invite.bot ? `Или сообщение боту @${invite.bot}` : 'Сообщение для бота'} value={invite.message} />
      <p className="muted small">Код сработает один раз, до {dateTime(invite.expires_at)}.</p>
    </div>
  );
}

function ParentsTab({ id }: { id: number }) {
  const toast = useToast();
  const { data, error, loading, reload } = useApi<any[]>(`/students/${id}/parents`);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  async function add(e: FormEvent) {
    e.preventDefault();
    try { await post(`/students/${id}/parents`, { full_name: name, phone }); setName(''); setPhone(''); reload(); } catch (x: any) { toast(x.message, 'error'); }
  }
  async function gen(pid: number) {
    try { await post(`/parents/${pid}/link-code`); reload(); } catch (x: any) { toast(x.message, 'error'); }
  }
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <div className="grid-main">
      <Card title="Родители" flush>
        {loading && !data ? <Skeleton rows={2} /> : data!.length ? data!.map((p) => (
          <div key={p.id} className="parent">
            <div className="parent-head">
              <div style={{ flex: 1 }}><b>{p.full_name}</b><div className="muted small">{p.phone || 'телефон не указан'}</div></div>
              {p.linked ? <Badge tone="success">Telegram подключён {date(p.linked_at)}</Badge> : null}
              {(!p.linked || p.invite) && <Button size="sm" variant={p.invite ? 'ghost' : 'secondary'} icon={<Send />} onClick={() => gen(p.id)}>{p.invite ? 'Выдать новую ссылку' : 'Пригласить в Telegram'}</Button>}
            </div>
            {p.invite && <Invite invite={p.invite} />}
          </div>
        )) : <EmptyState title="Родители не добавлены" />}
      </Card>
      <Card title="Добавить родителя">
        <form className="stack-sm" onSubmit={add}>
          <Field label="ФИО">{(fid) => <Input id={fid} value={name} onChange={(e) => setName(e.target.value)} required />}</Field>
          <Field label="Телефон">{(fid) => <Input id={fid} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />}</Field>
          <Button type="submit" icon={<Plus />} disabled={!name.trim()}>Добавить</Button>
          <p className="muted small">Бот присылает родителю расписание, баланс и сообщение о пропуске урока.</p>
        </form>
      </Card>
    </div>
  );
}
