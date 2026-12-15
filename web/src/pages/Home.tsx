import { useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, CalendarCheck, ClipboardCheck } from 'lucide-react';
import { useAuth } from '../auth.tsx';
import { useApi } from '../hooks.ts';
import { NumberTween, Card, PageHeader, Segmented, Skeleton, ErrorState, EmptyState, Badge, BalanceBadge, Money } from '../components/ui.tsx';
import { MonthlyBars, MonthlyLegend, Funnel, DebtList, AttendanceList, pct } from '../components/charts.tsx';
import { money, num, compactMoney, monthShort, date, todayIso, addDays, plural, DAY_SHORT, weekdayOf, ATT_LABEL } from '../format.ts';

export function HomePage() {
  const { user } = useAuth();
  if (user?.role === 'teacher') return <TeacherHome />;
  if (user?.role === 'student') return <StudentHome />;
  return <Dashboard />;
}

const PERIODS = [{ value: 'month', label: 'Этот месяц' }, { value: 'prev_month', label: 'Прошлый месяц' }, { value: '90d', label: '90 дней' }] as const;
type Period = (typeof PERIODS)[number]['value'];
/** "1–15 ноя" — the dates a figure is compared with. */
const span = (c: { from: string; to: string }) => `${Number(c.from.slice(8))}–${Number(c.to.slice(8))} ${monthShort(c.to)}`;

function Delta({ now, before, than }: { now: number; before: number; than: string }) {
  if (!before) return <>за период</>;
  const d = Math.round(((now - before) / before) * 100);
  return <><span className={`delta ${d > 0 ? 'up' : d < 0 ? 'down' : ''}`}>{d > 0 ? <ArrowUp /> : d < 0 ? <ArrowDown /> : null}{d ? `${Math.abs(d)}%` : 'без изменений'}</span> к {than}</>;
}

function Kpi({ to, area, label, value, unit, danger, children }: { to: string; area: string; label: string; value: number; unit?: boolean; danger?: boolean; children: ReactNode }) {
  return (
    <Link className={`kpi ${danger ? 'danger' : ''}`} style={{ '--area': area } as CSSProperties} to={to}>
      <span className="label">{label}</span>
      <span className="value">
        {unit ? <><span className="full"><NumberTween value={value} format={num} /></span><span className="compact num">{compactMoney(value)}</span><small>сум</small></> : <NumberTween value={value} format={num} />}
      </span>
      <span className="ctx">{children}</span>
    </Link>
  );
}

function Dashboard() {
  const { can } = useAuth();
  const [period, setPeriod] = useState<Period>('month');
  const { data: d, error, loading, reload } = useApi<any>(`/dashboard?period=${period}`);
  const than = d && (d.period.key === '90d' ? 'предыдущим 90 дням' : span(d.compare));
  return (
    <>
      <PageHeader title="Обзор" sub={d ? `${date(d.period.from)} — ${date(d.period.to)}` : 'Загрузка'}
        actions={<Segmented label="Период" value={period} onChange={setPeriod} items={[...PERIODS]} />} />
      {error ? <ErrorState error={error} onRetry={reload} /> : !d ? <DashboardSkeleton /> : (
        <div className={`dash ${loading ? 'refreshing' : ''}`} aria-busy={loading}>
          <div className="kpis">
            <Kpi area="a" to="/finance?tab=payments" label="Поступило" value={d.finance.received} unit><Delta now={d.finance.received} before={d.compare.received} than={than} /></Kpi>
            <Kpi area="b" to="/finance?tab=payments" label="Начислено" value={d.finance.charged} unit>{d.finance.payments_count} {plural(d.finance.payments_count, 'платёж', 'платежа', 'платежей')} получено</Kpi>
            <Kpi area="c" to="/finance?tab=debtors" label="Общий долг" value={d.finance.debt_total} unit danger={d.finance.debt_total > 0}>{d.finance.debtors} {plural(d.finance.debtors, 'должник', 'должника', 'должников')} на сегодня</Kpi>
            <Kpi area="d" to="/students" label="Активные студенты" value={d.students.active}>в {d.students.groups_active} {plural(d.students.groups_active, 'группе', 'группах', 'группах')}</Kpi>
            <Kpi area="e" to="/leads" label="Новые лиды" value={d.sales.new_leads}><Delta now={d.sales.new_leads} before={d.compare.new_leads} than={than} /></Kpi>
          </div>
          <Card className="w8" title="Поступления и начисления" actions={<MonthlyLegend />}><MonthlyBars data={d.monthly} /></Card>
          <Card className="w4 fill" title="Воронка лидов" actions={d.sales.new_leads > 0 && <span className="muted small">конверсия {pct(d.sales.conversion)}</span>}>
            {d.sales.new_leads ? <Funnel byStage={d.sales.funnel} /> : <EmptyState title="За период нет новых лидов" />}
          </Card>
          <Card className={d.education ? 'w6' : 'w12'} title="Крупнейшие долги" actions={can('finance.read') && d.finance.debtors > 0 && <Link to="/finance?tab=debtors" className="small">Все должники: {d.finance.debtors}</Link>} flush>
            {d.top_debtors.length ? <DebtList rows={d.top_debtors} /> : <EmptyState title="Должников нет" />}
          </Card>
          {d.education && (
            <Card className="w6" title="Посещаемость по группам" actions={<span className="muted small">в среднем {pct(d.education.rate)}</span>} flush>
              {d.education.by_group.length ? <AttendanceList rows={d.education.by_group} /> : <EmptyState title="Нет отметок за период" />}
            </Card>
          )}
        </div>
      )}
    </>
  );
}

/** Same shape as the loaded dashboard, so nothing jumps when data arrives. */
function DashboardSkeleton() {
  return (
    <div className="dash" aria-busy="true" aria-label="Загрузка">
      <div className="kpis">{['a', 'b', 'c', 'd', 'e'].map((a) => <div key={a} className="kpi" style={{ '--area': a } as CSSProperties}><div className="skeleton" style={{ width: '50%' }} /><div className="skeleton" style={{ width: '75%', height: 26, margin: '10px 0' }} /><div className="skeleton" style={{ width: '40%' }} /></div>)}</div>
      <Card className="w8"><div className="skeleton" style={{ height: 320 }} /></Card>
      <Card className="w4"><div className="skeleton" style={{ height: 320 }} /></Card>
    </div>
  );
}

const LessonWhen = ({ l }: { l: any }) => <span className="when"><b>{DAY_SHORT[weekdayOf(l.date)]}, {date(l.date).slice(0, 5)}</b><span className="muted small">{l.start_time}–{l.end_time}</span></span>;

function TeacherHome() {
  const t = todayIso();
  const today = useApi<any[]>(`/schedule?from=${t}&to=${t}`);
  const week = useApi<any[]>(`/schedule?from=${addDays(t, 1)}&to=${addDays(t, 7)}`);
  const groups = useApi<any[]>('/groups');
  return (
    <>
      <PageHeader title="Мой день" sub={`${DAY_SHORT[weekdayOf(t)]}, ${date(t)}`} />
      <div className="grid-main">
        <div className="stack">
          <Card title="Сегодняшние занятия" flush>
            {today.loading ? <Skeleton rows={3} /> : today.error ? <ErrorState error={today.error} onRetry={today.reload} /> : today.data!.length ? today.data!.map((l) => (
              <div key={l.group_id} className="list-row lesson">
                <span className="when"><b>{l.start_time}</b><span className="muted small">до {l.end_time}</span></span>
                <span className="what"><b>{l.group}</b><span className="muted small ellipsis">{l.course}, ауд. {l.classroom}</span></span>
                <Link className="btn btn-primary" to={`/groups/${l.group_id}?date=${l.date}`}><ClipboardCheck size={16} /> Отметить посещаемость</Link>
              </div>
            )) : <EmptyState icon={<CalendarCheck />} title="Сегодня занятий нет" text={week.data?.[0] ? `Ближайшее: ${date(week.data[0].date)}, ${week.data[0].start_time} — ${week.data[0].group}` : undefined} />}
          </Card>
          <Card title="Ближайшая неделя" flush>
            {week.loading ? <Skeleton rows={4} /> : week.data?.length ? week.data.map((l, i) => (
              <Link key={i} to={`/groups/${l.group_id}`} className="list-row lesson"><LessonWhen l={l} /><span className="what"><b>{l.group}</b><span className="muted small ellipsis">{l.course}, ауд. {l.classroom}</span></span></Link>
            )) : <EmptyState title="Занятий нет" />}
          </Card>
        </div>
        <Card title="Мои группы" flush>
          {groups.loading ? <Skeleton rows={3} /> : groups.data?.length ? groups.data.map((g) => (
            <Link key={g.id} to={`/groups/${g.id}`} className="list-row"><div style={{ flex: 1 }}><b>{g.name}</b><div className="muted small">{g.course}</div></div><span className="muted num">{g.students}/{g.capacity}</span></Link>
          )) : <EmptyState title="Групп пока нет" />}
        </Card>
      </div>
    </>
  );
}

function StudentHome() {
  const { user } = useAuth();
  const sid = user!.student_id;
  const t = todayIso();
  const profile = useApi<any>(sid ? `/students/${sid}` : null);
  const ledger = useApi<any>(sid ? `/students/${sid}/ledger` : null);
  const att = useApi<any>(sid ? `/students/${sid}/attendance` : null);
  const sched = useApi<any[]>(`/schedule?from=${t}&to=${addDays(t, 13)}`);
  if (!sid) return <EmptyState title="Профиль студента не привязан" text="Обратитесь к администратору." />;
  const b = profile.data?.balance;
  return (
    <>
      <PageHeader title="Моя учёба" sub="Расписание, посещаемость и оплаты" />
      <div className="grid-main">
        <div className="stack">
          <Card title="Ближайшие занятия" flush>
            {sched.loading ? <Skeleton rows={4} /> : sched.data?.length ? sched.data.slice(0, 8).map((l, i) => (
              <div key={i} className="list-row lesson"><LessonWhen l={l} /><span className="what"><b>{l.group}</b><span className="muted small ellipsis">ауд. {l.classroom}, {l.teacher}</span></span></div>
            )) : <EmptyState title="В ближайшие две недели занятий нет" />}
          </Card>
          <Card title="Посещаемость" actions={att.data?.rate != null && <span className="muted">{att.data.rate}% за всё время</span>} flush>
            {att.loading ? <Skeleton rows={3} /> : att.data?.rows.length ? (
              <div className="table-wrap"><table className="table"><tbody>
                {att.data.rows.slice(0, 10).map((r: any, i: number) => <tr key={i}><td className="num">{date(r.date)}</td><td>{r.group_name}</td><td className="right"><Badge tone={r.status === 'present' ? 'success' : r.status === 'absent' ? 'danger' : 'warning'}>{ATT_LABEL[r.status]}</Badge></td></tr>)}
              </tbody></table></div>
            ) : <EmptyState title="Отметок пока нет" />}
          </Card>
        </div>
        <div className="stack">
          <Card title="Баланс">
            {!b ? <Skeleton rows={2} /> : (
              <div className="stack-sm">
                <div className="num" style={{ fontSize: 28, fontWeight: 650, color: b.debt ? 'var(--danger)' : 'var(--success)' }}>{b.debt ? money(b.debt) : b.credit ? money(b.credit) : '0 сум'}</div>
                <BalanceBadge debt={b.debt} credit={b.credit} />
                <p className="muted small">Начислено {money(b.charged)} · оплачено {money(b.paid)}</p>
              </div>
            )}
          </Card>
          <Card title="Последние оплаты" flush>
            {ledger.data?.entries.filter((e: any) => e.kind === 'payment' && !e.voided_at).slice(0, 5).map((e: any) => (
              <div key={e.id} className="list-row"><span className="num">{date(e.date)}</span><span className="spacer" /><Money value={e.amount} /></div>
            )) || <Skeleton rows={3} />}
          </Card>
          <Link to={`/students/${sid}`} className="btn btn-secondary">Подробнее в профиле</Link>
        </div>
      </div>
    </>
  );
}
