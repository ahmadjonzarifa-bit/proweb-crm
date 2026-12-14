import { Link } from 'react-router-dom';
import { useApi } from '../hooks.ts';
import { PageHeader, Card, Skeleton, ErrorState, EmptyState } from '../components/ui.tsx';
import { MonthlyBars, MonthlyLegend, Funnel, RateMeter } from '../components/charts.tsx';
import { money, monthName, plural } from '../format.ts';

export function AnalyticsPage() {
  const { data: a, error, loading, reload } = useApi<any>('/analytics');
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <>
      <PageHeader title="Аналитика" sub="Динамика за 6 месяцев, воронка за 90 дней, посещаемость за 30 дней" />
      {loading && !a ? <Card><Skeleton rows={10} /></Card> : (
        <div className="stack">
          <Card title="Поступления и начисления по месяцам" actions={<MonthlyLegend />}>
            <MonthlyBars data={a.monthly} />
            <div className="table-wrap" style={{ marginTop: 12 }}><table className="table">
              <thead><tr><th>Месяц</th><th className="right">Начислено</th><th className="right">Поступило</th><th className="right">Собираемость</th></tr></thead>
              <tbody>{a.monthly.filter((m: any) => m.charged || m.received).map((m: any) => (
                <tr key={m.period}><td style={{ textTransform: 'capitalize' }}>{monthName(m.period)}</td><td className="right num">{money(m.charged)}</td><td className="right num">{money(m.received)}</td><td className="right num">{m.charged ? Math.round((m.received / m.charged) * 100) + '%' : '—'}</td></tr>
              ))}</tbody>
            </table></div>
          </Card>
          <div className="grid-2">
            <Card title="Воронка лидов · 90 дней" actions={<span className="muted">конверсия {a.funnel_90d.conversion ?? 0}%</span>}>
              {a.funnel_90d.total ? <><Funnel byStage={a.funnel_90d.by_stage} /><p className="muted small" style={{ marginTop: 8 }}>Всего {a.funnel_90d.total} {plural(a.funnel_90d.total, 'лид', 'лида', 'лидов')}; этап — текущий.</p></> : <EmptyState title="Нет лидов" />}
            </Card>
            <Card title="Посещаемость по группам · 30 дней" actions={<span className="muted">в среднем {a.attendance_30d.rate ?? '—'}%</span>} flush>
              {a.attendance_30d.by_group.length ? a.attendance_30d.by_group.map((g: any) => (
                <Link key={g.group_id} to={`/groups/${g.group_id}`} className="list-row"><b style={{ width: 70 }}>{g.name}</b><RateMeter rate={g.rate} /><span className="num" style={{ width: 52, textAlign: 'right' }}>{g.rate}%</span></Link>
              )) : <EmptyState title="Нет отметок" />}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
