import { useState } from 'react';
import { monthShort, monthName, money, compactMoney } from '../format.ts';

/** Grouped bars: received vs charged per month (DESIGN §7). Hover tooltip + legend + table for screen readers. */
export function MonthlyBars({ data }: { data: { period: string; received: number; charged: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = 220, padL = 52, padB = 26, padT = 12;
  const max = Math.max(1, ...data.flatMap((d) => [d.received, d.charged]));
  const step = (() => { const raw = max / 4; const p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= raw)!; })();
  const top = step * 4;
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / top);
  const gw = (W - padL) / data.length, bw = Math.min(26, gw / 3);
  const bar = (x: number, v: number, color: string) => {
    const h = Math.max(0, y(0) - y(v)); if (h <= 0) return null;
    const r = Math.min(4, h);
    return <path d={`M${x},${y(0)} V${y(v) + r} Q${x},${y(v)} ${x + r},${y(v)} H${x + bw - r} Q${x + bw},${y(v)} ${x + bw},${y(v) + r} V${y(0)} Z`} fill={color} />;
  };
  return (
    <div className="chart" style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Поступления и начисления по месяцам">
        {[0, 1, 2, 3, 4].map((i) => (
          <g key={i}>
            <line x1={padL} x2={W} y1={y(step * i)} y2={y(step * i)} stroke="#EEF1F6" />
            <text x={padL - 8} y={y(step * i) + 4} textAnchor="end">{compactMoney(step * i)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = padL + gw * i + gw / 2;
          return (
            <g key={d.period} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={padL + gw * i} y={padT} width={gw} height={H - padT - padB} fill={hover === i ? '#F3F6FB' : 'transparent'} />
              {bar(cx - bw - 1, d.received, 'var(--chart-1)')}
              {bar(cx + 1, d.charged, 'var(--chart-2)')}
              <text x={cx} y={H - 8} textAnchor="middle">{monthShort(d.period)}</text>
            </g>
          );
        })}
        <line x1={padL} x2={W} y1={y(0)} y2={y(0)} stroke="#C9D0DD" />
      </svg>
      {hover != null && (
        <div className="card" style={{ position: 'absolute', top: 0, left: `${Math.min(70, ((hover + 0.5) / data.length) * 100)}%`, padding: '8px 12px', pointerEvents: 'none', fontSize: 13 }}>
          <b style={{ textTransform: 'capitalize' }}>{monthName(data[hover].period)}</b>
          <div className="row"><i style={{ width: 8, height: 8, background: 'var(--chart-1)', borderRadius: 2 }} />Поступило: <span className="num">{money(data[hover].received)}</span></div>
          <div className="row"><i style={{ width: 8, height: 8, background: 'var(--chart-2)', borderRadius: 2 }} />Начислено: <span className="num">{money(data[hover].charged)}</span></div>
        </div>
      )}
      <table className="sr-only">
        <caption>Поступления и начисления по месяцам</caption>
        <thead><tr><th>Месяц</th><th>Поступило</th><th>Начислено</th></tr></thead>
        <tbody>{data.map((d) => <tr key={d.period}><td>{monthName(d.period)}</td><td>{money(d.received)}</td><td>{money(d.charged)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
export const MonthlyLegend = () => (
  <div className="legend"><span><i style={{ background: 'var(--chart-1)' }} />Поступило</span><span><i style={{ background: 'var(--chart-2)' }} />Начислено</span></div>
);

const STAGES = [['new', 'Новые'], ['contacted', 'Связались'], ['trial', 'Пробный урок'], ['paid', 'Оплатили'], ['lost', 'Отказ']] as const;
export function Funnel({ byStage }: { byStage: Record<string, number> }) {
  const max = Math.max(1, ...Object.values(byStage));
  return (
    <div>
      {STAGES.map(([k, label]) => (
        <div key={k} className={`funnel-row ${k === 'lost' ? 'lost' : ''}`} title={`${label}: ${byStage[k] ?? 0}`}>
          <span className="muted">{label}</span>
          <div className="funnel-bar"><span style={{ width: `${((byStage[k] ?? 0) / max) * 100}%` }} /></div>
          <b className="num" style={{ textAlign: 'right' }}>{byStage[k] ?? 0}</b>
        </div>
      ))}
    </div>
  );
}

export function RateMeter({ rate }: { rate: number | null }) {
  const cls = rate == null ? '' : rate < 75 ? 'bad' : rate < 85 ? 'warn' : '';
  return <div className={`meter ${cls}`} aria-hidden><span style={{ width: `${rate ?? 0}%` }} /></div>;
}
