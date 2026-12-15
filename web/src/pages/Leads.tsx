import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Search, Columns3, List, Phone, ArrowRightLeft, UserCheck } from 'lucide-react';
import { useApi, useDebounced } from '../hooks.ts';
import { post, patch } from '../api.ts';
import { useAuth } from '../auth.tsx';
import { PageHeader, Button, Card, Badge, Field, Input, Select, Textarea, Modal, Drawer, Alert, Skeleton, ErrorState, EmptyState, Segmented, useToast, usePaged } from '../components/ui.tsx';
import { STAGE_LABEL, STAGE_TONE, SOURCE_LABEL, METHOD_LABEL, date, dateTime, money, daysLabel } from '../format.ts';

const STAGES = ['new', 'contacted', 'trial', 'paid', 'lost'];
const daysAgo = (iso: string) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86400000));

export function LeadsPage() {
  const [view, setView] = useState<'kanban' | 'table'>('kanban');
  const [q, setQ] = useState('');
  const [course, setCourse] = useState('');
  const [source, setSource] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const dq = useDebounced(q);
  const params = new URLSearchParams({ ...(dq && { q: dq }), ...(course && { course_id: course }), ...(source && { source }) }).toString();
  const { data, error, loading, reload } = useApi<any[]>(`/leads?${params}`);
  const courses = useApi<any[]>('/courses');
  const byStage = useMemo(() => Object.fromEntries(STAGES.map((s) => [s, (data || []).filter((l) => l.stage === s)])), [data]);
  const { slice, pager } = usePaged(data);

  return (
    <>
      <PageHeader title="Лиды" sub={data ? `${data.length} в выборке · ${byStage.new.length} новых` : ' '}
        actions={<Button variant="primary" icon={<Plus />} onClick={() => setCreating(true)}>Новый лид</Button>} />
      <div className="toolbar">
        <div className="search"><Search /><Input placeholder="ФИО или телефон" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск лидов" /></div>
        <Select value={course} onChange={(e) => setCourse(e.target.value)} style={{ width: 200 }} aria-label="Курс">
          <option value="">Все курсы</option>{courses.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <Select value={source} onChange={(e) => setSource(e.target.value)} style={{ width: 170 }} aria-label="Источник">
          <option value="">Все источники</option>{Object.entries(SOURCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <span className="spacer" />
        <Segmented label="Вид" value={view} onChange={setView} items={[{ value: 'kanban', label: <><Columns3 /> Воронка</> }, { value: 'table', label: <><List /> Таблица</> }]} />
      </div>
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Card><Skeleton rows={8} /></Card> : view === 'kanban' ? (
        <div className="kanban">
          {STAGES.map((s) => (
            <div key={s} className="kcol" aria-label={STAGE_LABEL[s]}>
              <div className="kcol-head"><span>{STAGE_LABEL[s]}</span><span className="count">{byStage[s].length}</span></div>
              {byStage[s].length ? byStage[s].slice(0, 40).map((l: any) => (
                <button key={l.id} className="kcard" onClick={() => setOpenId(l.id)}>
                  <b>{l.full_name}</b>
                  <span className="muted small">{l.course || 'Курс не выбран'}</span>
                  <span className="row small muted"><Phone size={12} /> <span className="num">{l.phone}</span></span>
                  <span className="row small muted"><span className="ellipsis">{SOURCE_LABEL[l.source] || l.source}</span><span className="spacer" /><span className="nowrap" title="Последнее изменение">{s === 'paid' || s === 'lost' ? date(l.updated_at) : daysAgo(l.updated_at) ? `${daysAgo(l.updated_at)} дн. в этапе` : 'сегодня'}</span></span>
                </button>
              )) : <div className="kcol-empty">Нет лидов</div>}
            </div>
          ))}
        </div>
      ) : (
        <Card flush>
          {data!.length ? (
            <>
              <div className="table-wrap"><table className="table responsive">
                <thead><tr><th>ФИО</th><th>Телефон</th><th>Курс</th><th>Этап</th><th>Источник</th><th>Менеджер</th><th>Создан</th></tr></thead>
                <tbody>{slice.map((l) => (
                  <tr key={l.id} className="link" onClick={() => setOpenId(l.id)}>
                    <td className="primary-cell">{l.full_name}</td><td data-label="Телефон" className="num nowrap">{l.phone}</td><td data-label="Курс">{l.course || '—'}</td>
                    <td data-label="Этап" className="key"><Badge tone={STAGE_TONE[l.stage]}>{STAGE_LABEL[l.stage]}</Badge></td><td data-label="Источник">{SOURCE_LABEL[l.source] || l.source}</td>
                    <td data-label="Менеджер">{l.manager || '—'}</td><td data-label="Создан" className="num">{date(l.created_at)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
              {pager}
            </>
          ) : <EmptyState title="Лиды не найдены" text="Измените фильтры или создайте новый лид." />}
        </Card>
      )}
      {creating && <NewLeadModal courses={courses.data || []} onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); reload(); setOpenId(id); }} />}
      {openId && <LeadDrawer id={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
    </>
  );
}

function NewLeadModal({ courses, onClose, onSaved }: { courses: any[]; onClose: () => void; onSaved: (id: number) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ full_name: '', phone: '', course_id: '', source: 'instagram', comment: '' });
  const [err, setErr] = useState<{ field?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await post('/leads', { ...f, course_id: f.course_id ? Number(f.course_id) : null }); toast('Лид создан'); onSaved(r.id); }
    catch (x: any) { setErr({ field: x.details?.field, message: x.message }); } finally { setBusy(false); }
  }
  return (
    <Modal title="Новый лид" onClose={onClose} footer={<><Button onClick={onClose}>Отмена</Button><Button variant="primary" loading={busy} type="submit" form="lead-form">Создать лид</Button></>}>
      <form id="lead-form" className="form-grid" onSubmit={submit}>
        {err && !err.field && <div className="full"><Alert tone="danger">{err.message}</Alert></div>}
        <Field className="full" label="ФИО" error={err?.field === 'full_name' ? err.message : null}>{(id) => <Input id={id} value={f.full_name} onChange={set('full_name')} required />}</Field>
        <Field label="Телефон" error={err?.field === 'phone' ? err.message : null}>{(id) => <Input id={id} value={f.phone} onChange={set('phone')} placeholder="+998 90 123 45 67" inputMode="tel" required />}</Field>
        <Field label="Источник">{(id) => <Select id={id} value={f.source} onChange={set('source')}>{Object.entries(SOURCE_LABEL).filter(([k]) => k !== 'consultant').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
        <Field className="full" label="Интересующий курс">{(id) => <Select id={id} value={f.course_id} onChange={set('course_id')}><option value="">Не выбран</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
        <Field className="full" label="Комментарий">{(id) => <Textarea id={id} value={f.comment} onChange={set('comment')} rows={3} />}</Field>
      </form>
    </Modal>
  );
}

function LeadDrawer({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const { data: l, error, loading, reload } = useApi<any>(`/leads/${id}`);
  const [stage, setStage] = useState('');
  const [comment, setComment] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [converting, setConverting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => { reload(); onChanged(); };

  async function changeStage() {
    if (!stage) return;
    setBusy(true); setErr(null);
    try { await patch(`/leads/${id}`, { stage, stage_comment: comment, lost_reason: stage === 'lost' ? comment : undefined }); toast(`Этап: ${STAGE_LABEL[stage]}`); setStage(''); setComment(''); refresh(); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }
  async function addNote(e: FormEvent) {
    e.preventDefault(); if (!note.trim()) return;
    try { await post(`/leads/${id}/notes`, { text: note }); setNote(''); reload(); } catch (x: any) { toast(x.message, 'error'); }
  }

  return (
    <Drawer title={l?.full_name || 'Лид'} onClose={onClose}
      footer={l && l.convertible && can('finance.write') ? <Button variant="primary" icon={<ArrowRightLeft />} onClick={() => setConverting(true)}>Конвертировать в студента</Button> : undefined}>
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !l ? <Skeleton rows={8} /> : l && (
        <div className="stack">
          <div className="row-wrap"><Badge tone={STAGE_TONE[l.stage]}>{STAGE_LABEL[l.stage]}</Badge><span className="muted small">создан {dateTime(l.created_at)}</span></div>
          {l.student_id && <Alert tone="success">Конвертирован в студента: <Link to={`/students/${l.student_id}`}>{l.student_name}</Link></Alert>}
          {!l.student_id && l.duplicates?.length > 0 && <Alert tone="warning">В базе уже есть студент с этим телефоном: {l.duplicates.map((d: any) => <Link key={d.id} to={`/students/${d.id}`}>{d.full_name}</Link>)}. При конвертации можно привязать лида к нему.</Alert>}
          {l.stage === 'lost' && l.lost_reason && <Alert tone="warning">Причина отказа: {l.lost_reason}</Alert>}
          <dl className="dl">
            <dt>Телефон</dt><dd className="num"><a href={`tel:${l.phone}`}>{l.phone}</a></dd>
            <dt>Курс</dt><dd>{l.course || '—'}</dd>
            <dt>Источник</dt><dd>{SOURCE_LABEL[l.source] || l.source}</dd>
            <dt>Менеджер</dt><dd>{l.manager || '—'}</dd>
            {l.comment && <><dt>Комментарий</dt><dd>{l.comment}</dd></>}
          </dl>
          {l.allowed_stages.length > 0 && can('leads.write') && (
            <Card title="Сменить этап">
              <div className="stack-sm">
                {err && <Alert tone="danger">{err}</Alert>}
                <div className="row-wrap">{l.allowed_stages.map((s: string) => <Button key={s} size="sm" variant={stage === s ? 'primary' : 'secondary'} onClick={() => setStage(s)}>{STAGE_LABEL[s]}</Button>)}</div>
                {stage && (
                  <>
                    <Field label={stage === 'lost' ? 'Причина отказа' : 'Комментарий'}>{(fid) => <Input id={fid} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={stage === 'trial' ? 'Например: пробный урок в субботу 14:00' : ''} />}</Field>
                    <div className="row"><Button variant="primary" size="sm" loading={busy} disabled={stage === 'lost' && !comment.trim()} onClick={changeStage}>Сохранить</Button><Button size="sm" variant="ghost" onClick={() => setStage('')}>Отмена</Button></div>
                  </>
                )}
                <p className="muted small">Этап «Оплатил» устанавливается конвертацией в студента.</p>
              </div>
            </Card>
          )}
          <div>
            <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 10 }}>История</h3>
            {can('leads.write') && <form onSubmit={addNote} className="row" style={{ marginBottom: 14 }}><Input placeholder="Добавить комментарий о контакте" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Комментарий" /><Button type="submit" disabled={!note.trim()}>Добавить</Button></form>}
            <ul className="timeline">
              {l.events.map((e: any) => (
                <li key={e.id} className={e.type}>
                  <div>{e.type === 'created' ? 'Лид создан' : e.type === 'note' ? 'Комментарий' : e.type === 'converted' ? 'Конвертирован в студента' : <>Этап: {STAGE_LABEL[e.from_stage]} → <b>{STAGE_LABEL[e.to_stage]}</b></>}</div>
                  {e.text && <div className="muted">{e.text}</div>}
                  <div className="muted small">{dateTime(e.created_at)}{e.user_name ? ` · ${e.user_name}` : ''}</div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {converting && l && <ConvertModal lead={l} onClose={() => setConverting(false)} onDone={() => { setConverting(false); refresh(); }} />}
    </Drawer>
  );
}

function ConvertModal({ lead, onClose, onDone }: { lead: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const groups = useApi<any[]>('/groups');
  const active = (groups.data || []).filter((g) => g.status === 'active');
  const suggested = active.filter((g) => g.course_id === lead.course_id);
  const [groupId, setGroupId] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [account, setAccount] = useState(false);
  const [existing, setExisting] = useState<string>(lead.duplicates?.[0] ? String(lead.duplicates[0].id) : '');
  const [dups, setDups] = useState<any[]>(lead.duplicates || []);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [key] = useState(() => crypto.randomUUID());
  const g = active.find((x) => String(x.id) === groupId);
  const amt = Number(amount.replace(/\s/g, ''));

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const r = await post(`/leads/${lead.id}/convert`, {
        group_id: Number(groupId), amount: amt, method, create_account: account, idempotency_key: key,
        existing_student_id: existing && existing !== 'new' ? Number(existing) : null, force_new: existing === 'new',
      });
      toast('Лид конвертирован в студента');
      if (r.login) setResult(r); else { onDone(); nav(`/students/${r.student_id}`); }
    } catch (x: any) {
      if (x.details?.duplicates) { setDups(x.details.duplicates); setExisting(String(x.details.duplicates[0].id)); }
      setErr(x.message);
    } finally { setBusy(false); }
  }
  if (result) return (
    <Modal title="Учётная запись студента создана" onClose={() => { onDone(); nav(`/students/${result.student_id}`); }}
      footer={<Button variant="primary" onClick={() => { onDone(); nav(`/students/${result.student_id}`); }}>Открыть профиль</Button>}>
      <div className="stack-sm"><Alert tone="warning">Передайте данные для входа студенту. Пароль показывается один раз.</Alert>
        <dl className="dl"><dt>Логин</dt><dd className="num">{result.login.email}</dd><dt>Пароль</dt><dd className="num"><b>{result.login.password}</b></dd></dl></div>
    </Modal>
  );
  return (
    <Modal title="Конвертация в студента" onClose={onClose} size="md"
      footer={<><Button onClick={onClose}>Отмена</Button><Button variant="primary" type="submit" form="conv-form" loading={busy} icon={<UserCheck />} disabled={!groupId || !(amt > 0)}>Зачислить и принять оплату</Button></>}>
      <form id="conv-form" className="stack" onSubmit={submit}>
        <p className="muted">Будет создан студент «{lead.full_name}», он будет зачислен в группу, создано начисление за текущий месяц и зарегистрирован первый платёж. Лид перейдёт в этап «Оплатил».</p>
        {err && <Alert tone="danger">{err}</Alert>}
        {dups.length > 0 && (
          <Field label="Студент с таким телефоном уже есть">{(id) => (
            <Select id={id} value={existing} onChange={(e) => setExisting(e.target.value)}>
              {dups.map((d) => <option key={d.id} value={d.id}>Привязать к существующему: {d.full_name}</option>)}
              <option value="new">Создать нового студента</option>
            </Select>)}</Field>
        )}
        <Field label="Группа" hint={suggested.length ? `Группы по курсу «${lead.course}» показаны первыми` : undefined}>{(id) => (
          <Select id={id} value={groupId} onChange={(e) => setGroupId(e.target.value)} required>
            <option value="">Выберите группу</option>
            {[...suggested, ...active.filter((x) => !suggested.includes(x))].map((x) => (
              <option key={x.id} value={x.id} disabled={x.students >= x.capacity}>{x.name} — {x.course}, {daysLabel(x.days)} {x.start_time} ({x.students}/{x.capacity}{x.students >= x.capacity ? ', мест нет' : ''})</option>
            ))}
          </Select>)}</Field>
        <div className="form-grid">
          <Field label="Сумма первого платежа, сум" hint={g ? `Стоимость месяца: ${money(g.monthly_price)}` : undefined}>{(id) => <Input id={id} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d\s]/g, ''))} required />}</Field>
          <Field label="Способ оплаты">{(id) => <Select id={id} value={method} onChange={(e) => setMethod(e.target.value)}>{Object.entries(METHOD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
        </div>
        {g && amt > 0 && <p className="small muted">После операции: начислено {money(g.monthly_price)}, оплачено {money(amt)} — {amt >= g.monthly_price ? 'долга нет' : <b style={{ color: 'var(--danger)' }}>долг {money(g.monthly_price - amt)}</b>}.</p>}
        <label className="checkbox"><input type="checkbox" checked={account} onChange={(e) => setAccount(e.target.checked)} /> Создать учётную запись студента для входа в CRM</label>
      </form>
    </Modal>
  );
}
