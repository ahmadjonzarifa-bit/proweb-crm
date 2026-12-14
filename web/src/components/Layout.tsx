import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { LayoutDashboard, Users, GraduationCap, Layers, CalendarDays, Wallet, BarChart3, Sparkles, BookOpen, UserCog, Settings, LogOut, Menu, UserRound } from 'lucide-react';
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

interface Item { to: string; label: string; icon: ReactNode; show: boolean; ai?: boolean; end?: boolean }

export function Layout() {
  const { user, can, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  if (!user) return null;
  const staff = user.role !== 'student';
  const items: Item[] = [
    { to: '/', label: 'Обзор', icon: <LayoutDashboard />, show: true, end: true },
    { to: '/leads', label: 'Лиды', icon: <Users />, show: can('leads.read') },
    { to: '/students', label: user.role === 'teacher' ? 'Мои студенты' : 'Студенты', icon: <GraduationCap />, show: staff },
    { to: '/groups', label: user.role === 'teacher' ? 'Мои группы' : 'Группы и курсы', icon: <Layers />, show: staff },
    { to: '/schedule', label: 'Расписание', icon: <CalendarDays />, show: true },
    { to: '/finance', label: 'Финансы', icon: <Wallet />, show: can('finance.read') },
    { to: '/analytics', label: 'Аналитика', icon: <BarChart3 />, show: can('dashboard.full') },
    { to: `/students/${user.student_id}`, label: 'Мой профиль', icon: <UserRound />, show: user.role === 'student' && !!user.student_id },
  ];
  const aiItems: Item[] = [
    { to: '/assistant', label: 'AI-ассистент', icon: <Sparkles />, show: can('assistant.use'), ai: true },
    { to: '/knowledge', label: 'База знаний', icon: <BookOpen />, show: can('kb.manage') },
  ];
  const adminItems: Item[] = [
    { to: '/users', label: 'Пользователи', icon: <UserCog />, show: can('users.manage') },
    { to: '/settings', label: 'Настройки', icon: <Settings />, show: true },
  ];
  const render = (list: Item[]) => list.filter((i) => i.show).map((i) => (
    <NavLink key={i.to} to={i.to} end={i.end} title={i.label}>{i.icon}<span>{i.label}</span>{i.ai && <i className="ai-dot" aria-hidden />}</NavLink>
  ));
  const aiVisible = aiItems.some((i) => i.show);
  return (
    <div className="shell">
      <header className="topbar">
        <button className="icon-btn-dark" aria-label="Открыть меню" onClick={() => setOpen(true)}><Menu size={20} /></button>
        <BrandMark size={24} /> PROWEB CRM
      </header>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Основная навигация">
        <div className="brand"><BrandMark /><span>PROWEB <small>CRM</small></span></div>
        <nav className="nav">
          {render(items)}
          {aiVisible && <div className="nav-section">AI</div>}
          {render(aiItems)}
          <div className="nav-section">Система</div>
          {render(adminItems)}
        </nav>
        <div className="sidebar-foot">
          <div className="avatar" aria-hidden>{initials(user.full_name)}</div>
          <div className="who"><b className="ellipsis">{user.full_name}</b><span>{ROLE_LABEL[user.role]}</span></div>
          <button className="icon-btn-dark" onClick={logout} aria-label="Выйти" title="Выйти"><LogOut size={18} /></button>
        </div>
        <div className="demo-tag">Демо-данные · вымышленные</div>
      </aside>
      <main className="main"><div className="content"><Outlet /></div></main>
    </div>
  );
}
