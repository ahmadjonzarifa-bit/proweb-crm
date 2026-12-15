import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarPlus } from 'lucide-react';
import { useApi } from '../hooks.ts';
import { post } from '../api.ts';
import { useAuth } from '../auth.tsx';
import { PageHeader, Button, Card, Field, Input, Select, Alert, Skeleton, ErrorState, EmptyState, Money, Badge, Tabs, useToast, usePaged } from '../components/ui.tsx';
import { money, date, METHOD_LABEL, todayIso, addDays, monthName, plural } from '../format.ts';

export function FinancePage() {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as 'payments' | 'debtors' | 'monthly') || 'payments';
  const summary = useApi<any>('/finance/summary?period=month');
  return (
    <>
      <PageHeader title="Финансы" sub={summary.data ? `В этом месяце: поступило ${money(summary.data.received)}, начислено ${money(summary.data.charged)}` : ' '} />
      <Tabs value={tab} onChange={(v) => setSp({ tab: v })} items={[{ value: 'payments', label: 'Платежи' }, { value: 'debtors', label: 'Должники' }, { value: 'monthly', label: 'Начисления за месяц' }]} />
      {tab === 'payments' && <PaymentsTab />}
      {tab === 'debtors' && <DebtorsTab />}
      {tab === 'monthly' && <MonthlyTab onDone={summary.reload} />}
    </>
  );
}

function PaymentsTab() {
  const t = todayIso();
  const [from, setFrom] = useState(t.slice(0, 8) + '01');
  const [to, setTo] = useState(t);
  const { data, error, loading, reload } = useApi<any[]>(`/payments?from=${from}&to=${to}`);
  const { slice, pager } = usePaged(data);
  const total = (data || []).filter((p) => !p.voided_at).reduce((s, p) => s + p.amount, 0);
  return (
    <>
      <div className="toolbar">
        <Field label="С">{(id) => <Input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: 160 }} />}</Field>
        <Field label="По">{(id) => <Input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} style={{ width: 160 }} />}</Field>
        <div className="row" style={{ alignSelf: 'flex-end', gap: 4 }}>
          <Button size="sm" variant="ghost" onClick={() => { setFrom(t.slice(0, 8) + '01'); setTo(t); }}>Этот месяц</Button>
          <Button size="sm" variant="ghost" onClick={() => { setFrom(addDays(t, -6)); setTo(t); }}>7 дней</Button>
        </div>
        <span className="spacer" />
        {data && <div style={{ alignSelf: 'flex-end' }}>Итого: <Money value={total} /> · {data.length} {plural(data.length, 'платёж', 'платежа', 'платежей')}</div>}
      </div>
      <Card flush>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Skeleton rows={8} /> : data!.length ? (
          <>
            <div className="table-wrap"><table className="table responsive">
              <thead><tr><th>Дата</th><th>Студент</th><th className="right">Сумма</th><th>Способ</th><th>Принял</th><th>Комментарий</th></tr></thead>
              <tbody>{slice.map((p) => (
                <tr key={p.id} className={p.voided_at ? 'voided' : ''}>
                  <td data-label="Дата" className="num nowrap">{date(p.paid_at)}</td>
                  <td className="primary-cell"><Link to={`/students/${p.student_id}`}>{p.student_name}</Link></td>
                  <td data-label="Сумма" className="key right num money nowrap" style={{ fontWeight: 600 }}>{money(p.amount)}</td>
                  <td data-label="Способ">{METHOD_LABEL[p.method]}</td><td data-label="Принял">{p.created_by_name || '—'}</td>
                  <td data-label="Комментарий" className="muted">{p.voided_at ? <Badge tone="danger">Аннулирован: {p.void_reason}</Badge> : p.comment}</td>
                </tr>
              ))}</tbody>
            </table></div>
            {pager}
          </>
        ) : <EmptyState title="За период платежей нет" />}
      </Card>
    </>
  );
}

function DebtorsTab() {
  const nav = useNavigate();
  const [group, setGroup] = useState('');
  const groups = useApi<any[]>('/groups');
  const { data, error, loading, reload } = useApi<any[]>(`/finance/debtors${group ? `?group_id=${group}` : ''}`);
  const total = (data || []).reduce((s, d) => s + d.debt, 0);
  return (
    <>
      <div className="toolbar">
        <Select value={group} onChange={(e) => setGroup(e.target.value)} style={{ width: 200 }} aria-label="Группа"><option value="">Все группы</option>{groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select>
        <span className="spacer" />
        {data && <span>Общий долг: <Money value={total} tone="debt" /> · {data.length} {plural(data.length, 'студент', 'студента', 'студентов')}</span>}
      </div>
      <Card flush>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Skeleton rows={8} /> : data!.length ? (
          <div className="table-wrap"><table className="table responsive">
            <thead><tr><th>Студент</th><th>Группы</th><th>Телефон</th><th className="right">Начислено</th><th className="right">Оплачено</th><th className="right">Долг</th></tr></thead>
            <tbody>{data!.map((d) => (
              <tr key={d.student_id} className="link" onClick={() => nav(`/students/${d.student_id}`)}>
                <td className="primary-cell">{d.full_name}</td><td data-label="Группы">{d.groups || '—'}</td><td data-label="Телефон" className="num nowrap">{d.phone}</td>
                <td data-label="Начислено" className="lbl right num nowrap">{money(d.charged)}</td><td data-label="Оплачено" className="lbl right num nowrap">{money(d.paid)}</td>
                <td data-label="Долг" className="key right"><Money value={d.debt} tone="debt" /></td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <EmptyState title="Должников нет" text="Все студенты оплатили начисления." />}
      </Card>
    </>
  );
}

function MonthlyTab({ onDone }: { onDone: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const [period, setPeriod] = useState(todayIso().slice(0, 7));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  async function run(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await post('/charges/monthly', { period }); setResult(r); toast(`Создано начислений: ${r.created}`); onDone(); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <Card title="Начислить за месяц" className="">
      <form className="stack" onSubmit={run} style={{ maxWidth: 520 }}>
        <p className="muted">Создаёт начисление по стоимости курса каждому студенту с активным зачислением в идущей группе. Повторный запуск за тот же месяц не создаёт дублей.</p>
        {err && <Alert tone="danger">{err}</Alert>}
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <Field label="Месяц">{(id) => <Input id={id} type="month" value={period} onChange={(e) => setPeriod(e.target.value)} style={{ width: 200 }} />}</Field>
          <Button variant="primary" type="submit" loading={busy} disabled={!can('finance.write') || !period} icon={<CalendarPlus />}>Начислить</Button>
        </div>
        {result && <Alert tone="success">За {monthName(result.period)}: создано {result.created}, уже было начислено ранее — {result.skipped}.</Alert>}
      </form>
    </Card>
  );
}
