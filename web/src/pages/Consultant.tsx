import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { FileText, CheckCircle2 } from 'lucide-react';
import { api, post } from '../api.ts';
import { Button, Field, Input, Select, Alert } from '../components/ui.tsx';
import { ChatLog, Composer, type ChatItem } from '../components/Chat.tsx';
import { BrandMark } from '../components/Layout.tsx';

const SUGGEST = ['Сколько стоит курс AI-разработка?', 'Сколько длится курс Frontend?', 'Есть ли пробный урок?', 'Можно ли платить частями?'];

export function ConsultantPage() {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { document.title = 'Консультант по курсам · PROWEB'; }, []);
  async function ask(q: string) {
    const next = [...items, { role: 'user' as const, content: q }];
    setItems(next); setBusy(true);
    try {
      const r = await post('/public/consult', { question: q });
      setItems([...next, { role: 'assistant', content: r.answer, extra: r.found && r.sources.length ? (
        <div className="sources"><h4>Источники</h4>
          {r.sources.map((s: any) => <div key={s.n} className="source"><b><FileText size={13} style={{ verticalAlign: -2 }} /> [{s.n}] {s.title}{s.heading ? ` · ${s.heading}` : ''}</b><p>{s.excerpt}</p></div>)}
        </div>
      ) : !r.found ? <a href="#apply" className="small" style={{ display: 'inline-block', marginTop: 6 }}>Оставить заявку →</a> : undefined }]);
    } catch (x: any) {
      setItems([...next, { role: 'assistant', content: x.status === 429 ? 'Слишком много вопросов подряд. Подождите несколько минут.' : 'Не удалось получить ответ. Попробуйте ещё раз.' }]);
    } finally { setBusy(false); }
  }
  return (
    <div className="public">
      <header className="public-top"><div className="inner"><BrandMark /><b>PROWEB</b><span className="spacer" /><Link to="/login" style={{ color: '#C6C8D1' }}>Вход для сотрудников</Link></div></header>
      <div className="public-hero">
        <h1>Консультант по курсам</h1>
        <p className="muted" style={{ marginTop: 6 }}>Отвечает по материалам учебного центра и показывает, откуда взят ответ. Если ответа нет в материалах — так и скажет.</p>
      </div>
      <div className="public-grid">
        <div className="chat-card">
          <div className="ai-head"><span className="ai-mark" aria-hidden /><div><h2>AI-консультант</h2><p>По базе знаний о курсах</p></div></div>
          <ChatLog items={items} busy={busy} empty={<div className="suggestions" style={{ margin: 'auto', justifyContent: 'center', maxWidth: 520 }}>{SUGGEST.map((s) => <button key={s} className="suggestion" onClick={() => ask(s)}>{s}</button>)}</div>} />
          <Composer onSend={ask} busy={busy} placeholder="Спросите о курсах, цене, расписании…" />
        </div>
        <ApplyForm />
      </div>
    </div>
  );
}

function ApplyForm() {
  const [courses, setCourses] = useState<any[]>([]);
  const [f, setF] = useState({ full_name: '', phone: '', course_id: '', comment: '', website: '' });
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('/public/courses').then(setCourses).catch(() => {}); }, []);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await post('/public/leads', { ...f, course_id: f.course_id ? Number(f.course_id) : null, source: 'consultant' }); setDone(true); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <section className="card" id="apply">
      <div className="card-head"><h2>Оставить заявку</h2></div>
      <div className="card-body">
        {done ? <Alert tone="success"><p><b>Заявка отправлена</b></p><p>Менеджер свяжется с вами в рабочее время.</p></Alert> : (
          <form className="stack-sm" onSubmit={submit}>
            {err && <Alert tone="danger">{err}</Alert>}
            <Field label="Имя и фамилия">{(id) => <Input id={id} value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} required autoComplete="name" />}</Field>
            <Field label="Телефон">{(id) => <Input id={id} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required inputMode="tel" autoComplete="tel" placeholder="+998" />}</Field>
            <Field label="Курс">{(id) => <Select id={id} value={f.course_id} onChange={(e) => setF({ ...f, course_id: e.target.value })}><option value="">Ещё не выбрал</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
            <input tabIndex={-1} autoComplete="off" className="sr-only" aria-hidden value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} />
            <Button variant="primary" type="submit" loading={busy} icon={<CheckCircle2 />} disabled={!f.full_name || !f.phone}>Отправить заявку</Button>
            <p className="muted small">Нажимая кнопку, вы соглашаетесь на обработку контактных данных для связи по заявке.</p>
          </form>
        )}
      </div>
    </section>
  );
}
