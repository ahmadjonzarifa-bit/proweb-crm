import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle, Inbox, RefreshCw, Lock, ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { money } from '../format.ts';

// ---------- Button ----------
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md'; loading?: boolean; icon?: ReactNode };
export function Button({ variant = 'secondary', size = 'md', loading, icon, children, className = '', disabled, ...rest }: BtnProps) {
  const iconOnly = !children;
  return (
    <button {...rest} disabled={disabled || loading} className={`btn btn-${variant} ${size === 'sm' ? 'btn-sm' : ''} ${iconOnly ? 'btn-icon' : ''} ${className}`}>
      {loading ? <span className="spinner" aria-hidden /> : icon}
      {children}
    </button>
  );
}

// ---------- Form fields ----------
export function Field({ label, hint, error, children, className = '' }: { label?: ReactNode; hint?: ReactNode; error?: string | null; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={`field ${className}`}>
      {label && <label htmlFor={id}>{label}</label>}
      {children(id)}
      {error ? <span className="err" role="alert">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}
export const Input = ({ invalid, className = '', ...p }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) => <input {...p} className={`input ${invalid ? 'invalid' : ''} ${className}`} />;
export const Select = ({ invalid, className = '', children, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) => <select {...p} className={`select ${invalid ? 'invalid' : ''} ${className}`}>{children}</select>;
export const Textarea = ({ className = '', ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={`textarea ${className}`} />;

// ---------- Badge ----------
export function Badge({ tone = 'neutral', children, plain }: { tone?: string; children: ReactNode; plain?: boolean }) {
  return <span className={`badge ${tone} ${plain ? 'plain' : ''}`}>{children}</span>;
}

// ---------- Card / PageHeader ----------
export function Card({ title, actions, children, flush, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && <div className="card-head">{title && <h2>{title}</h2>}{actions && <div className="actions">{actions}</div>}</div>}
      <div className={`card-body ${flush ? 'flush' : ''}`}>{children}</div>
    </section>
  );
}
export function PageHeader({ title, sub, actions, back }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; back?: { to: string; label: string } }) {
  useEffect(() => { if (typeof title === 'string') document.title = `${title} · PROWEB CRM`; }, [title]);
  return (
    <div className="page-head">
      <div style={{ minWidth: 0 }}>
        {back && <Link className="back" to={back.to}><ArrowLeft size={14} /> {back.label}</Link>}
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

// ---------- Tabs / segmented ----------
/** Position of the selected option, so the marker can glide to it instead of jumping (DESIGN §10). */
function useMarker(value: string, selector: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ x: number; w: number } | null>(null);
  const [live, setLive] = useState(false); // no glide on the very first placement
  useLayoutEffect(() => {
    const wrap = ref.current;
    if (!wrap) return;
    const measure = () => { const el = wrap.querySelector<HTMLElement>(selector); if (el) setBox({ x: el.offsetLeft, w: el.offsetWidth }); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(wrap);
    for (const c of wrap.children) ro.observe(c);
    const raf = requestAnimationFrame(() => setLive(true));
    return () => { ro.disconnect(); cancelAnimationFrame(raf); };
  }, [value, selector]);
  const marker = box && <span className={`marker ${live ? 'live' : ''}`} aria-hidden style={{ width: box.w, transform: `translateX(${box.x}px)` }} />;
  return { ref, marker };
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[] }) {
  const { ref, marker } = useMarker(value, '[aria-selected="true"]');
  function onKey(e: React.KeyboardEvent) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = (items.findIndex((it) => it.value === value) + step + items.length) % items.length;
    onChange(items[i].value);
    ref.current?.querySelectorAll<HTMLElement>('[role="tab"]')[i]?.focus();
  }
  return (
    <div className="tabs" role="tablist" ref={ref} onKeyDown={onKey}>
      {marker}
      {items.map((it) => (
        <button key={it.value} role="tab" className="tab" aria-selected={value === it.value} tabIndex={value === it.value ? 0 : -1}
          onClick={(e) => { onChange(it.value); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); }}>{it.label}</button>
      ))}
    </div>
  );
}
export function Segmented<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[]; label: string }) {
  const { ref, marker } = useMarker(value, '[aria-pressed="true"]');
  return (
    <div className="seg" role="group" aria-label={label} ref={ref}>
      {marker}
      {items.map((it) => <button key={it.value} type="button" aria-pressed={value === it.value} onClick={() => onChange(it.value)}>{it.label}</button>)}
    </div>
  );
}

// ---------- Number that glides to its new value ----------
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Shows the value as is on first render and tweens only when it changes, so motion always means "this number changed". */
export function NumberTween({ value, format }: { value: number; format: (n: number) => string }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const a = from.current;
    if (a === value) return;
    if (still()) { from.current = value; setShown(value); return; }
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / 600), v = a + (value - a) * (1 - (1 - k) ** 3);
      from.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(tick); else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <><span aria-hidden className="num">{format(Math.round(shown))}</span><span className="sr-only">{format(value)}</span></>;
}

// ---------- Modal / Drawer ----------
function useDialog(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const first = el?.querySelector<HTMLElement>('input, select, textarea, button:not(.dialog-close)');
    (first || el)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && el) {
        const f = [...el.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.hasAttribute('disabled'));
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ref;
}
export function Modal({ title, onClose, children, footer, size }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'md' }) {
  const ref = useDialog(onClose);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${size || ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} ref={ref} tabIndex={-1}>
        <div className="modal-head"><h2>{title}</h2><span className="spacer" /><Button variant="ghost" size="sm" className="dialog-close" icon={<X />} aria-label="Закрыть" onClick={onClose} /></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
export function Drawer({ title, onClose, children, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useDialog(onClose);
  return createPortal(
    <div className="overlay drawer-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="drawer" role="dialog" aria-modal="true" ref={ref} tabIndex={-1}>
        <div className="modal-head"><h2>{title}</h2><span className="spacer" /><Button variant="ghost" size="sm" className="dialog-close" icon={<X />} aria-label="Закрыть" onClick={onClose} /></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ---------- Toasts ----------
type Toast = { id: number; tone: 'success' | 'error'; text: string };
const ToastCtx = createContext<(text: string, tone?: 'success' | 'error') => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: 'success' | 'error' = 'success') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, tone, text }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`toast ${t.tone}`}>{t.tone === 'success' ? <CheckCircle2 /> : <XCircle />}{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ---------- Alert / states ----------
export function Alert({ tone = 'info', children }: { tone?: 'info' | 'warning' | 'danger' | 'success'; children: ReactNode }) {
  const Icon = tone === 'info' ? Info : tone === 'success' ? CheckCircle2 : AlertTriangle;
  return <div className={`alert ${tone}`} role={tone === 'danger' ? 'alert' : undefined}><Icon /><div>{children}</div></div>;
}
export function EmptyState({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: ReactNode; action?: ReactNode }) {
  return <div className="empty">{icon || <Inbox />}<b>{title}</b>{text && <span>{text}</span>}{action}</div>;
}
export function ErrorState({ error, onRetry }: { error: { message: string; status?: number } | null; onRetry?: () => void }) {
  if (error?.status === 403) return <Forbidden />;
  if (error?.status === 404) return <EmptyState title="Не найдено" text="Запись не существует или недоступна для вашей роли." />;
  return <EmptyState icon={<AlertTriangle />} title="Не удалось загрузить данные" text={error?.message} action={onRetry && <Button size="sm" icon={<RefreshCw />} onClick={onRetry}>Повторить</Button>} />;
}
export function Forbidden() {
  return (
    <div className="center-page">
      <EmptyState icon={<Lock />} title="Нет доступа" text="Этот раздел недоступен для вашей роли." action={<Link className="btn btn-secondary btn-sm" to="/">На обзор</Link>} />
    </div>
  );
}
export function Skeleton({ rows = 5, height = 14 }: { rows?: number; height?: number }) {
  return <div className="stack-sm" style={{ padding: 20 }} aria-busy="true" aria-label="Загрузка">{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" style={{ height, width: `${90 - (i % 3) * 15}%` }} />)}</div>;
}

// ---------- Money ----------
export function Money({ value, tone }: { value: number | null | undefined; tone?: 'debt' | 'auto' }) {
  const color = tone === 'debt' && (value ?? 0) > 0 ? 'var(--danger)' : undefined;
  return <span className="num money nowrap" style={{ fontWeight: 600, color }}>{money(value)}</span>;
}
export function BalanceBadge({ debt, credit }: { debt: number; credit?: number }) {
  if (debt > 0) return <Badge tone="danger">Долг {money(debt)}</Badge>;
  if (credit && credit > 0) return <Badge tone="info">Переплата {money(credit)}</Badge>;
  return <Badge tone="success">Оплачено</Badge>;
}

// ---------- Pagination ----------
export function usePaged<T>(rows: T[] | null | undefined, size = 25) {
  const [page, setPage] = useState(0);
  const list = rows || [];
  const pages = Math.max(1, Math.ceil(list.length / size));
  useEffect(() => { if (page >= pages) setPage(0); }, [pages, page]);
  return {
    slice: list.slice(page * size, page * size + size),
    pager: list.length > size ? (
      <div className="pager">
        <span>{page * size + 1}–{Math.min(list.length, page * size + size)} из {list.length}</span>
        <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Назад</Button>
        <Button size="sm" variant="ghost" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Вперёд</Button>
      </div>
    ) : null,
  };
}
