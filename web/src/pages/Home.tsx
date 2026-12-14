import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarCheck, ClipboardCheck, Clock } from 'lucide-react';
import { useAuth } from '../auth.tsx';
import { useApi } from '../hooks.ts';
import { Card, PageHeader, Segmented, Skeleton, ErrorState, EmptyState, Badge, BalanceBadge, Money } from '../components/ui.tsx';
import { MonthlyBars, MonthlyLegend, Funnel, RateMeter } from '../components/charts.tsx';
import { money, num, date, todayIso, addDays, plural, DAY_SHORT, weekdayOf, ATT_LABEL } from '../format.ts';

export function HomePage() {
  const { user } = useAuth();
  if (user?.role === 'teacher') return <TeacherHome />;
  if (user?.role === 'student') return <StudentHome />;
  return <Dashboard />;
}

const PERIODS = [{ value: 'month', label: 'Этот месяц' }, { value: 'prev_month', label: 'Прошлый месяц' }, { value: '90d', label: '90 дней' }] as const;

function Dashboard() {
  const { can } = useAuth();
  const [period, setPeriod] = useState<'month' | 'prev_month' | '90d'>('month');
  const { data: d, error, loading, reload } = useApi<any>(`/dashboard?period=${period}`);
  return (
    <>
      <PageHeader title="Обзор" sub={d ? `${date(d.period.from)} — ${date(d.period.to)}` : ' '}
        actions={<Segmented label="Период" value={period} onChange={setPeriod} items={[...PERIODS]} />} />
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !d ? <Card><Skeleton rows={8} /></Card> : d && (
        <>
          <div className="kpis">
            <Link className="kpi" to="/students"><div className="label">Активные студенты</div><div className="value">{num(d.students.active)}</div><div className="ctx">{d.students.groups_active} {plural(d.students.groups_active, 'группа', 'группы', 'групп')}</div></Link>
            <Link className="kpi" to="/finance?tab=payments"><div className="label">Поступило</div><div className="value">{num(d.finance.received)}<small>сум</small></div><div className="ctx">{d.finance.payments_count} {plural(d.finance.payments_count, 'платёж', 'платежа', 'платежей')}</div></Link>
            <Link className="kpi" to="/finance?tab=payments"><div className="label">Начислено</div><div className="value">{num(d.finance.charged)}<small>сум</small></div><div className="ctx">за месяцы периода</div></Link>
            <Link className={`kpi ${d.finance.debt_total ? 'danger' : ''}`} to="/finance?tab=debtors"><div className="label">Общий долг</div><div className="value">{num(d.finance.debt_total)}<small>сум</small></div><div className="ctx">{d.finance.debtors} {plural(d.finance.debtors, 'должник', 'должника', 'должников')} на сегодня</div></Link>
            <Link className="kpi" to="/leads"><div className="label">Новые лиды</div><div className="value">{num(d.sales.new_leads)}</div><div className="ctx">конверсия {d.sales.conversion ?? 0}%</div></Link>
          </div>
          <div className="grid-main">
            <div className="stack">
              <Card title="Поступления и начисления" actions={<MonthlyLegend />}>
                <MonthlyBars data={d.monthly} />
              </Card>
              {d.education && (
                <Card title="Посещаемость по группам" actions={<span className="muted">в среднем {d.education.rate ?? '—'}%</span>} flush>
                  {d.education.by_group.length ? d.education.by_group.map((g: any) => (
                    <Link key={g.group_id} to={`/groups/${g.group_id}`} className="list-row">
                      <b style={{ width: 70 }}>{g.name}</b>
                      <RateMeter rate={g.rate} />
                      <span className="num nowrap" style={{ width: 52, textAlign: 'right' }}>{g.rate ?? '—'}%</span>
                      <span className="muted small nowrap" style={{ width: 90, textAlign: 'right' }}>{g.absent} {plural(g.absent, 'пропуск', 'пропуска', 'пропусков')}</span>
                    </Link>
                  )) : <EmptyState title="Нет отметок за период" />}
                </Card>
              )}
            </div>
            <div className="stack">
              <Card title="Воронка лидов" actions={<span className="muted small">созданы за период</span>}>
                {d.sales.new_leads ? <Funnel byStage={d.sales.funnel} /> : <EmptyState title="За период нет новых лидов" />}
              </Card>
              <Card title="Крупнейшие долги" actions={can('finance.read') && <Link to="/finance?tab=debtors" className="small">Все должники</Link>} flush>
                {d.top_debtors.length ? d.top_debtors.map((s: any) => (
                  <Link key={s.student_id} to={`/students/${s.student_id}`} className="list-row">
                    <div style={{ minWidth: 0, flex: 1 }}><div className="ellipsis">{s.full_name}</div><div className="muted small">{s.groups || 'без группы'}</div></div>
                    <Money value={s.debt} tone="debt" />
                  </Link>
                )) : <EmptyState title="Должников нет" />}
              </Card>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function TeacherHome() {
  const { user } = useAuth();
  const t = todayIso();
  const today = useApi<any[]>(`/schedule?from=${t}&to=${t}`);
  const week = useApi<any[]>(`/schedule?from=${addDays(t, 1)}&to=${addDays(t, 7)}`);
  const groups = useApi<any[]>('/groups');
  return (
    <>
      <PageHeader title={`Здравствуйте, ${user!.full_name.split(' ')[0]}`} sub={`Сегодня ${DAY_SHORT[weekdayOf(t)].toLowerCase()}, ${date(t)}`} />
      <div className="grid-main">
        <div className="stack">
          <Card title="Сегодняшние занятия" flush>
            {today.loading ? <Skeleton rows={3} /> : today.error ? <ErrorState error={today.error} onRetry={today.reload} /> : today.data!.length ? today.data!.map((l) => (
              <div key={l.group_id} className="list-row">
                <Clock size={16} className="muted" />
                <div style={{ flex: 1 }}><b>{l.start_time}–{l.end_time} · {l.group}</b><div className="muted small">{l.course}, ауд. {l.classroom}</div></div>
                <Link className="btn btn-primary btn-sm" to={`/groups/${l.group_id}?date=${l.date}`}><ClipboardCheck size={16} /> Отметить посещаемость</Link>
              </div>
            )) : <EmptyState icon={<CalendarCheck />} title="Сегодня занятий нет" text={week.data?.[0] ? `Ближайшее: ${date(week.data[0].date)}, ${week.data[0].start_time} — ${week.data[0].group}` : undefined} />}
          </Card>
          <Card title="Ближайшая неделя" flush>
            {week.loading ? <Skeleton rows={4} /> : week.data?.length ? week.data.map((l, i) => (
              <Link key={i} to={`/groups/${l.group_id}`} className="list-row"><span className="num nowrap" style={{ width: 110 }}>{DAY_SHORT[weekdayOf(l.date)]}, {date(l.date).slice(0, 5)}</span><span className="num">{l.start_time}–{l.end_time}</span><b>{l.group}</b><span className="muted">ауд. {l.classroom}</span></Link>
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
      <PageHeader title={`Здравствуйте, ${user!.full_name.split(' ').slice(-1)[0]}`} sub="Ваше расписание, посещаемость и оплаты" />
      <div className="grid-main">
        <div className="stack">
          <Card title="Ближайшие занятия" flush>
            {sched.loading ? <Skeleton rows={4} /> : sched.data?.length ? sched.data.slice(0, 8).map((l, i) => (
              <div key={i} className="list-row"><span className="num nowrap" style={{ width: 110 }}>{DAY_SHORT[weekdayOf(l.date)]}, {date(l.date).slice(0, 5)}</span><span className="num">{l.start_time}–{l.end_time}</span><b>{l.group}</b><span className="muted">ауд. {l.classroom} · {l.teacher}</span></div>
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
