import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate, Link } from 'react-router-dom';
import { Check, MessageCircleQuestion } from 'lucide-react';
import { useAuth } from '../auth.tsx';
import { Button, Field, Input, Alert } from '../components/ui.tsx';
import { BrandMark } from '../components/Layout.tsx';

const DEMO = [['admin@proweb.demo', 'Админ'], ['manager@proweb.demo', 'Менеджер'], ['teacher@proweb.demo', 'Преподаватель'], ['student@proweb.demo', 'Студент']];

export function LoginPage() {
  const { user, login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as any;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to={loc.state?.from || '/'} replace />;
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await login(email.trim(), password); nav(loc.state?.from || '/', { replace: true }); }
    catch (err: any) { setError(err.status === 429 ? 'Слишком много попыток. Подождите 15 минут и попробуйте снова.' : err.message); }
    finally { setBusy(false); }
  }
  return (
    <div className="login">
      <section className="login-brand">
        <div className="brand"><BrandMark size={32} /><span>PROWEB <small>CRM</small></span></div>
        <div>
          <h1>Заявки, группы и оплаты учебного центра — <em>в одном месте</em></h1>
          <ul>
            <li><Check /> Воронка лидов и конвертация в студента</li>
            <li><Check /> Расписание без пересечений и посещаемость</li>
            <li><Check /> Долг считается автоматически</li>
            <li><Check /> AI-ассистент по данным CRM с учётом прав</li>
          </ul>
        </div>
        <Link to="/consult" style={{ color: '#C6C8D1', display: 'inline-flex', gap: 8, alignItems: 'center' }}><MessageCircleQuestion size={16} /> Консультант по курсам для посетителей</Link>
      </section>
      <section className="login-form">
        <form onSubmit={submit} noValidate>
          <div><h2>Вход в систему</h2><p className="muted" style={{ marginTop: 4 }}>Используйте рабочий e-mail и пароль</p></div>
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label="E-mail">{(id) => <Input id={id} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />}</Field>
          <Field label="Пароль">{(id) => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
          <Button variant="primary" type="submit" loading={busy} disabled={!email || !password}>Войти</Button>
          <div className="demo-box">
            Демо-доступ: выберите роль и введите пароль из материалов сдачи
            <div className="demo-roles">{DEMO.map(([e, l]) => <Button key={e} type="button" size="sm" variant="secondary" onClick={() => setEmail(e)}>{l}</Button>)}</div>
          </div>
        </form>
      </section>
    </div>
  );
}
