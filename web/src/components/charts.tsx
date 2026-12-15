import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { monthShort, monthName, money, compactMoney, plural } from '../format.ts';

function useWidth<T extends HTMLElement>(initial: number) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(initial);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Round axis: at most 5 steps, ending just above the maximum. */
export function niceAxis(max: number) {
  const raw = Math.max(1, max) / 5, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= raw)!;
  return { step, count: Math.max(1, Math.ceil(max / step)) };
}

/** Grouped bars: received vs charged per month (DESIGN §7). Drawn in real pixels, so text stays the same size on any screen. */
export function MonthlyBars({ data: raw, height = 280 }: { data: { period: string; received: number; charged: number }[]; height?: number }) {
  const [ref, W] = useWidth<HTMLDivElement>(640);
  const [active, setActive] = useState<number | null>(null);
  const first = raw.findIndex((d) => d.received || d.charged);
  const data = first > 0 ? raw.slice(Math.min(first, raw.length - 2)) : raw; // months before the centre opened carry no information
  const H = height, padL = 52, padB = 28, padT = 8;
  const { step, count } = niceAxis(Math.max(...data.flatMap((d) => [d.received, d.charged])));
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / (step * count));
  const gw = (W - padL) / data.length, bw = Math.max(8, Math.min(44, gw * 0.3));
  const bar = (x: number, v: number, color: string, i: number) => {
    const h = y(0) - y(v); if (h <= 0) return null;
    const r = Math.min(5, h);
    return <path className="bar" style={{ '--i': i } as CSSProperties} d={`M${x},${y(0)} V${y(v) + r} Q${x},${y(v)} ${x + r},${y(v)} H${x + bw - r} Q${x + bw},${y(v)} ${x + bw},${y(v) + r} V${y(0)} Z`} fill={color} />;
  };
  const tipW = 208;
  // beside the month, on the side with more room, so it does not cover the bars it describes
  const beside = active == null ? 0 : active >= data.length / 2 ? padL + gw * (active + 0.5) - bw - 12 - tipW : padL + gw * (active + 0.5) + bw + 12;
  const tipX = Math.max(0, Math.min(W - tipW, beside));
  return (
    <div className={`chart ${active != null ? 'focus' : ''}`} ref={ref} style={{ height: H }} onPointerLeave={() => setActive(null)}>
      <svg width={W} height={H} role="img" aria-label="Поступления и начисления по месяцам">
        {Array.from({ length: count + 1 }, (_, i) => (
          <g key={i}>
            <line x1={padL} x2={W} y1={y(step * i)} y2={y(step * i)} stroke={i ? 'var(--grid)' : 'var(--border-strong)'} />
            <text x={padL - 10} y={y(step * i) + 4} textAnchor="end">{i ? compactMoney(step * i) : '0'}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = padL + gw * (i + 0.5);
          return (
            <g key={d.period} className={`month ${active === i ? 'on' : ''}`} onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)}>
              <rect x={padL + gw * i} y={0} width={gw} height={H} fill="transparent" />
              {bar(cx - bw - 1, d.received, 'var(--chart-1)', i)}
              {bar(cx + 1, d.charged, 'var(--chart-2)', i)}
              <text x={cx} y={H - 8} textAnchor="middle">{monthShort(d.period)}</text>
            </g>
          );
        })}
      </svg>
      <div className={`tip ${active != null ? 'on' : ''}`} style={{ width: tipW, transform: `translateX(${tipX}px)` }} aria-hidden>
        {active != null && <>
          <b>{monthName(data[active].period)}</b>
          <div><i style={{ background: 'var(--chart-1)' }} />Поступило<span className="num">{money(data[active].received)}</span></div>
          <div><i style={{ background: 'var(--chart-2)' }} />Начислено<span className="num">{money(data[active].charged)}</span></div>
        </>}
      </div>
      <div className="sr-only"><table>
        <caption>Поступления и начисления по месяцам</caption>
        <thead><tr><th>Месяц</th><th>Поступило</th><th>Начислено</th></tr></thead>
        <tbody>{data.map((d) => <tr key={d.period}><td>{monthName(d.period)}</td><td>{money(d.received)}</td><td>{money(d.charged)}</td></tr>)}</tbody>
      </table></div>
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
    <div className="funnel">
      {STAGES.map(([k, label], i) => (
        <div key={k} className={`funnel-row ${k}`} style={{ '--i': i } as CSSProperties}>
          <span>{label}</span>
          <div className="track"><span style={{ transform: `scaleX(${(byStage[k] ?? 0) / max})` }} /></div>
          <b className="num">{byStage[k] ?? 0}</b>
        </div>
      ))}
    </div>
  );
}

/** Debts ranked by size: the bar lets you compare them without reading every figure. */
export function DebtList({ rows }: { rows: { student_id: number; full_name: string; groups: string; debt: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.debt));
  return (
    <div className="rank">
      {rows.map((s, i) => (
        <Link key={s.student_id} to={`/students/${s.student_id}`} className="rank-row" style={{ '--i': i } as CSSProperties}>
          <span className="who"><span className="ellipsis">{s.full_name}</span><span className="muted small ellipsis">{s.groups || 'без группы'}</span></span>
          <span className="track debt"><span style={{ transform: `scaleX(${s.debt / max})` }} /></span>
          <b className="num nowrap">{money(s.debt)}</b>
        </Link>
      ))}
    </div>
  );
}

export function AttendanceList({ rows }: { rows: { group_id: number; name: string; rate: number | null; absent: number }[] }) {
  return (
    <div className="rank">
      {rows.map((g, i) => (
        <Link key={g.group_id} to={`/groups/${g.group_id}`} className="rank-row" style={{ '--i': i } as CSSProperties}>
          <span className="who"><span className="ellipsis">{g.name}</span><span className="muted small">{g.absent} {plural(g.absent, 'пропуск', 'пропуска', 'пропусков')}</span></span>
          <RateMeter rate={g.rate} />
          <b className="num nowrap">{pct(g.rate)}</b>
        </Link>
      ))}
    </div>
  );
}
export const pct = (n: number | null | undefined) => (n == null ? '—' : `${String(n).replace('.', ',')}%`);

export function RateMeter({ rate }: { rate: number | null }) {
  const cls = rate == null ? '' : rate < 75 ? 'bad' : rate < 85 ? 'warn' : '';
  return <span className={`track ${cls}`} aria-hidden><span style={{ transform: `scaleX(${(rate ?? 0) / 100})` }} /></span>;
}
