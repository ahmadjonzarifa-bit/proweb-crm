import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import { useApi, useDebounced } from '../hooks.ts';
import { post } from '../api.ts';
import { useAuth } from '../auth.tsx';
import { PageHeader, Button, Card, Field, Input, Select, Modal, Alert, Skeleton, ErrorState, EmptyState, Money, Badge, useToast, usePaged } from '../components/ui.tsx';
import { plural } from '../format.ts';

export function StudentsPage() {
  const { can, user } = useAuth();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [debtOnly, setDebtOnly] = useState(false);
  const [creating, setCreating] = useState(false);
  const dq = useDebounced(q);
  const params = new URLSearchParams({ ...(dq && { q: dq }), ...(group && { group_id: group }), ...(debtOnly && { debt: '1' }) }).toString();
  const { data, error, loading, reload } = useApi<any[]>(`/students?${params}`);
  const groups = useApi<any[]>('/groups');
  const { slice, pager } = usePaged(data);
  const finance = can('finance.read'), contacts = can('students.contacts');

  return (
    <>
      <PageHeader title={user?.role === 'teacher' ? 'Мои студенты' : 'Студенты'} sub={data ? `${data.length} ${plural(data.length, 'студент', 'студента', 'студентов')}` : ' '}
        actions={can('students.write') && <Button variant="primary" icon={<Plus />} onClick={() => setCreating(true)}>Добавить студента</Button>} />
      <div className="toolbar">
        <div className="search"><Search /><Input placeholder={contacts ? 'ФИО или телефон' : 'ФИО'} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск студентов" /></div>
        <Select value={group} onChange={(e) => setGroup(e.target.value)} style={{ width: 200 }} aria-label="Группа">
          <option value="">Все группы</option>{groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
        {finance && <label className="checkbox"><input type="checkbox" checked={debtOnly} onChange={(e) => setDebtOnly(e.target.checked)} /> Только должники</label>}
      </div>
      <Card flush>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Skeleton rows={8} /> : data!.length ? (
          <>
            <div className="table-wrap"><table className="table responsive">
              <thead><tr><th>ФИО</th><th>Группы</th>{contacts && <th>Телефон</th>}{finance && <th className="right">Баланс</th>}</tr></thead>
              <tbody>{slice.map((s) => (
                <tr key={s.id} className="link" onClick={() => nav(`/students/${s.id}`)}>
                  <td className="primary-cell"><a href={`/students/${s.id}`} onClick={(e) => e.preventDefault()}>{s.full_name}</a></td>
                  <td data-label="Группы">{s.groups || <span className="muted">нет активных групп</span>}</td>
                  {contacts && <td data-label="Телефон" className="num nowrap">{s.phone}</td>}
                  {finance && <td data-label="Баланс" className="key right">{s.debt > 0 ? <Money value={s.debt} tone="debt" /> : s.balance < 0 ? <Badge tone="info">Переплата</Badge> : <Badge tone="success">Оплачено</Badge>}</td>}
                </tr>
              ))}</tbody>
            </table></div>
            {pager}
          </>
        ) : <EmptyState title="Студенты не найдены" text={q || group || debtOnly ? 'Измените фильтры.' : undefined} />}
      </Card>
      {creating && <NewStudentModal onClose={() => setCreating(false)} onSaved={(id) => nav(`/students/${id}`)} />}
    </>
  );
}

function NewStudentModal({ onClose, onSaved }: { onClose: () => void; onSaved: (id: number) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ full_name: '', phone: '', email: '', birth_date: '', parent_name: '', parent_phone: '' });
  const [err, setErr] = useState<{ field?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await post('/students', f); toast('Студент добавлен'); onSaved(r.id); }
    catch (x: any) { setErr({ field: x.details?.field, message: x.message }); } finally { setBusy(false); }
  }
  const fe = (k: string) => (err?.field === k ? err.message : null);
  return (
    <Modal title="Новый студент" onClose={onClose} footer={<><Button onClick={onClose}>Отмена</Button><Button variant="primary" type="submit" form="st-form" loading={busy}>Добавить</Button></>}>
      <form id="st-form" className="form-grid" onSubmit={submit}>
        {err && !err.field && <div className="full"><Alert tone="danger">{err.message}</Alert></div>}
        <Field className="full" label="ФИО" error={fe('full_name')}>{(id) => <Input id={id} value={f.full_name} onChange={set('full_name')} required />}</Field>
        <Field label="Телефон" error={fe('phone')}>{(id) => <Input id={id} value={f.phone} onChange={set('phone')} inputMode="tel" required />}</Field>
        <Field label="E-mail" error={fe('email')}>{(id) => <Input id={id} type="email" value={f.email} onChange={set('email')} />}</Field>
        <Field label="Дата рождения" error={fe('birth_date')}>{(id) => <Input id={id} type="date" value={f.birth_date} onChange={set('birth_date')} />}</Field>
        <span />
        <Field label="Родитель">{(id) => <Input id={id} value={f.parent_name} onChange={set('parent_name')} />}</Field>
        <Field label="Телефон родителя">{(id) => <Input id={id} value={f.parent_phone} onChange={set('parent_phone')} inputMode="tel" />}</Field>
        <p className="full muted small">Зачисление в группу — из профиля студента после сохранения.</p>
      </form>
    </Modal>
  );
}
