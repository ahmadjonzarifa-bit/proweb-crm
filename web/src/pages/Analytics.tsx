import { useApi } from '../hooks.ts';
import { PageHeader, Card, Skeleton, ErrorState, EmptyState } from '../components/ui.tsx';
import { MonthlyBars, MonthlyLegend, Funnel, AttendanceList, pct } from '../components/charts.tsx';
import { num, monthName, monthShort, plural } from '../format.ts';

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
            <div className="table-wrap" style={{ marginTop: 12 }}><table className="table tight">
              <thead><tr><th>Месяц</th><th className="right">Начислено, сум</th><th className="right">Поступило</th><th className="right">Сбор</th></tr></thead>
              <tbody>{a.monthly.filter((m: any) => m.charged || m.received).map((m: any) => (
                <tr key={m.period}><td style={{ textTransform: 'capitalize' }}><span className="wide-only">{monthName(m.period)}</span><span className="narrow-only">{monthShort(m.period)} {m.period.slice(0, 4)}</span></td><td className="right nowrap">{num(m.charged)}</td><td className="right nowrap">{num(m.received)}</td><td className="right num">{m.charged ? Math.round((m.received / m.charged) * 100) + '%' : '—'}</td></tr>
              ))}</tbody>
            </table></div>
          </Card>
          <div className="grid-2">
            <Card title="Воронка лидов · 90 дней" actions={<span className="muted">конверсия {pct(a.funnel_90d.conversion)}</span>}>
              {a.funnel_90d.total ? <><Funnel byStage={a.funnel_90d.by_stage} /><p className="muted small" style={{ marginTop: 8 }}>Всего {a.funnel_90d.total} {plural(a.funnel_90d.total, 'лид', 'лида', 'лидов')}; этап — текущий.</p></> : <EmptyState title="Нет лидов" />}
            </Card>
            <Card title="Посещаемость по группам · 30 дней" actions={<span className="muted">в среднем {pct(a.attendance_30d.rate)}</span>} flush>
              {a.attendance_30d.by_group.length ? <AttendanceList rows={a.attendance_30d.by_group} /> : <EmptyState title="Нет отметок" />}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
