import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { LayoutDashboard, Users, GraduationCap, Layers, CalendarDays, Wallet, BarChart3, Sparkles, BookOpen, UserCog, Settings, LogOut, Menu, UserRound, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { useAuth } from '../auth.tsx';
import { ROLE_LABEL, initials } from '../format.ts';

export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="7" fill="#1E1D22" />
      <path d="M10 23V9h7a4.5 4.5 0 0 1 0 9h-7" fill="none" stroke="#F6F9FF" strokeWidth="3" strokeLinejoin="round" />
      <circle cx="23.5" cy="23" r="2.5" fill="#B2FF55" />
    </svg>
  );
}

interface Item { to: string; label: string; short?: string; icon: ReactNode; show: boolean; ai?: boolean; end?: boolean }

const STORE = 'crm.sidebar';
const readHidden = () => { try { return localStorage.getItem(STORE) === 'hidden'; } catch { return false; } };
const isDocked = () => window.matchMedia('(min-width: 1024px)').matches;

/** Desktop: the sidebar can be put away and is remembered. Tablet and phone: it slides over the page. */
export function Layout() {
  const { user, can, logout } = useAuth();
  const [hidden, setHidden] = useState(readHidden);
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const closeRef = useRef<HTMLButtonElement>(null);
  const showRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);

  const toggle = useCallback((next?: boolean) => setHidden((h) => {
    const v = next ?? !h;
    try { localStorage.setItem(STORE, v ? 'hidden' : 'shown'); } catch { /* private mode: just not remembered */ }
    return v;
  }), []);

  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === 'KeyB') { e.preventDefault(); isDocked() ? toggle() : setOpen((o) => !o); }
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; menuRef.current?.focus({ preventScroll: true }); };
  }, [open]);

  if (!user) return null;
  const staff = user.role !== 'student';
  const teacher = user.role === 'teacher';
  const items: Item[] = [
    { to: '/', label: 'Обзор', icon: <LayoutDashboard />, show: true, end: true },
    { to: '/leads', label: 'Лиды', icon: <Users />, show: can('leads.read') },
    { to: '/students', label: teacher ? 'Мои студенты' : 'Студенты', short: 'Студенты', icon: <GraduationCap />, show: staff },
    { to: '/groups', label: teacher ? 'Мои группы' : 'Группы и курсы', short: 'Группы', icon: <Layers />, show: staff },
    { to: '/schedule', label: 'Расписание', icon: <CalendarDays />, show: true },
    { to: '/finance', label: 'Финансы', icon: <Wallet />, show: can('finance.read') },
    { to: '/analytics', label: 'Аналитика', icon: <BarChart3 />, show: can('dashboard.full') },
    { to: `/students/${user.student_id}`, label: 'Мой профиль', short: 'Профиль', icon: <UserRound />, show: user.role === 'student' && !!user.student_id },
  ];
  const aiItems: Item[] = [
    { to: '/assistant', label: 'AI-ассистент', short: 'Ассистент', icon: <Sparkles />, show: can('assistant.use'), ai: true },
    { to: '/knowledge', label: 'База знаний', icon: <BookOpen />, show: can('kb.manage') },
  ];
  const adminItems: Item[] = [
    { to: '/users', label: 'Пользователи', icon: <UserCog />, show: can('users.manage') },
    { to: '/settings', label: 'Настройки', icon: <Settings />, show: true },
  ];
  const render = (list: Item[]) => list.filter((i) => i.show).map((i) => (
    <NavLink key={i.to} to={i.to} end={i.end}>{i.icon}<span>{i.label}</span>{i.ai && <i className="ai-dot" aria-hidden />}</NavLink>
  ));
  // phone bottom bar: the four sections each role opens most
  const all = [...items, ...aiItems, ...adminItems];
  const quick = (teacher ? ['/', '/groups', '/schedule', '/assistant'] : staff ? ['/', '/leads', '/students', '/finance'] : ['/', '/schedule', `/students/${user.student_id}`, '/settings'])
    .map((to) => all.find((i) => i.to === to && i.show)).filter((i): i is Item => !!i);

  return (
    <div className={`shell ${hidden ? 'nav-hidden' : ''} ${open ? 'nav-open' : ''}`}>
      <header className="topbar">
        <button ref={menuRef} className="icon-btn-dark menu-btn" aria-label="Открыть меню" aria-expanded={open} onClick={() => setOpen(true)}><Menu size={20} /></button>
        <BrandMark size={26} /><span className="brand-word">PROWEB <small>CRM</small></span>
      </header>
      <div className="scrim" onClick={() => setOpen(false)} aria-hidden />
      <aside className="sidebar" id="main-nav" aria-label="Основная навигация">
        <div className="brand">
          <BrandMark /><span className="brand-word">PROWEB <small>CRM</small></span>
          <button className="icon-btn-dark hide-btn" aria-label="Скрыть панель" title="Скрыть панель (Ctrl+B)" onClick={() => { toggle(true); requestAnimationFrame(() => showRef.current?.focus({ preventScroll: true })); }}><PanelLeftClose size={18} /></button>
          <button ref={closeRef} className="icon-btn-dark close-btn" aria-label="Закрыть меню" onClick={() => setOpen(false)}><X size={20} /></button>
        </div>
        <nav className="nav">
          <div className="nav-group">{render(items)}</div>
          {aiItems.some((i) => i.show) && <div className="nav-group"><div className="nav-section">AI</div>{render(aiItems)}</div>}
          <div className="nav-group"><div className="nav-section">Система</div>{render(adminItems)}</div>
        </nav>
        <div className="sidebar-foot">
          <div className="avatar" aria-hidden>{initials(user.full_name)}</div>
          <div className="who"><b className="ellipsis" title={user.full_name}>{user.full_name}</b><span>{ROLE_LABEL[user.role]}</span></div>
          <button className="icon-btn-dark" onClick={logout} aria-label="Выйти" title="Выйти"><LogOut size={18} /></button>
        </div>
        <div className="demo-tag">Демо-данные, вымышленные</div>
      </aside>
      <button ref={showRef} className="nav-show" aria-label="Показать панель" title="Показать панель (Ctrl+B)" aria-controls="main-nav" aria-expanded={!hidden} onClick={() => toggle(false)}><PanelLeftOpen size={18} /></button>
      <main className="main"><div className="content"><div className="page" key={loc.pathname}><Outlet /></div></div></main>
      <nav className="bottom-nav" aria-label="Быстрый переход">
        {quick.map((i) => <NavLink key={i.to} to={i.to} end={i.end}>{i.icon}<span>{i.short || i.label}</span></NavLink>)}
        {staff && <button type="button" aria-expanded={open} onClick={() => setOpen(true)}><Menu /><span>Ещё</span></button>}
      </nav>
    </div>
  );
}
