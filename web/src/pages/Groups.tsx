import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Pencil } from 'lucide-react';
import { useApi } from '../hooks.ts';
import { post, patch } from '../api.ts';
import { useAuth } from '../auth.tsx';
import { PageHeader, Button, Card, Field, Input, Select, Textarea, Modal, Alert, Skeleton, ErrorState, EmptyState, Badge, Tabs, useToast } from '../components/ui.tsx';
import { money, daysLabel, DAY_SHORT, todayIso } from '../format.ts';

export function GroupsPage() {
  const { can, user } = useAuth();
  const [tab, setTab] = useState<'groups' | 'courses' | 'rooms'>('groups');
  const [editing, setEditing] = useState<any>(null);
  const groups = useApi<any[]>('/groups');
  const admin = can('groups.write');
  return (
    <>
      <PageHeader title={user?.role === 'teacher' ? 'Мои группы' : 'Группы и курсы'}
        actions={admin && tab === 'groups' && <Button variant="primary" icon={<Plus />} onClick={() => setEditing({})}>Новая группа</Button>} />
      {user?.role !== 'teacher' && <Tabs value={tab} onChange={setTab} items={[{ value: 'groups', label: 'Группы' }, { value: 'courses', label: 'Курсы' }, ...(can('classrooms.read') ? [{ value: 'rooms' as const, label: 'Аудитории' }] : [])]} />}
      {tab === 'groups' && <GroupsTable q={groups} onEdit={admin ? setEditing : undefined} />}
      {tab === 'courses' && <CoursesTab />}
      {tab === 'rooms' && <RoomsTab />}
      {editing && <GroupModal group={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); groups.reload(); }} />}
    </>
  );
}

function GroupsTable({ q, onEdit }: { q: ReturnType<typeof useApi<any[]>>; onEdit?: (g: any) => void }) {
  const nav = useNavigate();
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />;
  if (q.loading && !q.data) return <Card><Skeleton rows={6} /></Card>;
  return (
    <Card flush>
      {q.data!.length ? (
        <div className="table-wrap"><table className="table responsive">
          <thead><tr><th>Группа</th><th>Курс</th><th>Преподаватель</th><th>Расписание</th><th>Аудитория</th><th>Студенты</th><th>Статус</th>{onEdit && <th />}</tr></thead>
          <tbody>{q.data!.map((g) => (
            <tr key={g.id} className="link" onClick={() => nav(`/groups/${g.id}`)}>
              <td className="primary-cell"><b>{g.name}</b></td><td data-label="Курс">{g.course}</td><td data-label="Преподаватель">{g.teacher}</td>
              <td data-label="Расписание" className="nowrap">{daysLabel(g.days)}, <span className="num">{g.start_time}–{g.end_time}</span></td>
              <td data-label="Аудитория" className="lbl">{g.classroom}</td>
              <td data-label="Студенты" className="lbl num">{g.students}/{g.capacity}{g.students >= g.capacity && <span className="muted small"> · мест нет</span>}</td>
              <td data-label="Статус" className="key">{g.status === 'active' ? <Badge tone="success">Идёт</Badge> : <Badge>Завершена</Badge>}</td>
              {onEdit && <td className="act right"><Button size="sm" variant="ghost" icon={<Pencil />} aria-label={`Изменить ${g.name}`} onClick={(e) => { e.stopPropagation(); onEdit(g); }} /></td>}
            </tr>
          ))}</tbody>
        </table></div>
      ) : <EmptyState title="Групп пока нет" />}
    </Card>
  );
}

export function GroupModal({ group, onClose, onSaved }: { group: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const isNew = !group.id;
  const courses = useApi<any[]>('/courses');
  const rooms = useApi<any[]>('/classrooms');
  const staff = useApi<any[]>('/staff');
  const [f, setF] = useState({
    name: group.name || '', course_id: group.course_id ? String(group.course_id) : '', teacher_id: group.teacher_id ? String(group.teacher_id) : '',
    classroom_id: group.classroom_id ? String(group.classroom_id) : '', days: group.days ? group.days.split(',').map(Number) : [] as number[],
    start_time: group.start_time || '18:30', end_time: group.end_time || '20:30', start_date: group.start_date || todayIso(), end_date: group.end_date || '',
    capacity: String(group.capacity || 15), status: group.status || 'active',
  });
  const [err, setErr] = useState<{ field?: string; message: string; conflicts?: any[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const toggleDay = (d: number) => setF({ ...f, days: f.days.includes(d) ? f.days.filter((x: number) => x !== d) : [...f.days, d].sort() });
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    const body = { ...f, course_id: Number(f.course_id), teacher_id: Number(f.teacher_id), classroom_id: Number(f.classroom_id), capacity: Number(f.capacity), end_date: f.end_date || null };
    try { isNew ? await post('/groups', body) : await patch(`/groups/${group.id}`, body); toast(isNew ? 'Группа создана' : 'Группа сохранена'); onSaved(); }
    catch (x: any) { setErr({ field: x.details?.field, message: x.message, conflicts: x.details?.conflicts }); } finally { setBusy(false); }
  }
  const fe = (k: string) => (err?.field === k ? err.message : null);
  return (
    <Modal title={isNew ? 'Новая группа' : `Группа ${group.name}`} size="md" onClose={onClose}
      footer={<><Button onClick={onClose}>Отмена</Button><Button variant="primary" type="submit" form="grp-form" loading={busy}>{isNew ? 'Создать группу' : 'Сохранить'}</Button></>}>
      <form id="grp-form" className="form-grid" onSubmit={submit}>
        {err && !err.field && (
          <div className="full"><Alert tone="danger">
            {err.conflicts ? <><p><b>Расписание пересекается</b></p><ul>{err.conflicts.map((c, i) => <li key={i}>{c.reason === 'classroom' ? 'Аудитория занята' : 'Преподаватель занят'}: группа «{c.group}», {c.days}, {c.time}</li>)}</ul></> : err.message}
          </Alert></div>
        )}
        <Field label="Название" error={fe('name')} hint="Например, AI-2">{(id) => <Input id={id} value={f.name} onChange={set('name')} required />}</Field>
        <Field label="Курс" error={fe('course_id')}>{(id) => <Select id={id} value={f.course_id} onChange={set('course_id')} required><option value="">Выберите</option>{courses.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
        <Field label="Преподаватель" error={fe('teacher_id')}>{(id) => <Select id={id} value={f.teacher_id} onChange={set('teacher_id')} required><option value="">Выберите</option>{staff.data?.filter((u) => u.role === 'teacher').map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</Select>}</Field>
        <Field label="Аудитория" error={fe('classroom_id')}>{(id) => <Select id={id} value={f.classroom_id} onChange={set('classroom_id')} required><option value="">Выберите</option>{rooms.data?.map((r) => <option key={r.id} value={r.id}>{r.name} (до {r.capacity} чел.)</option>)}</Select>}</Field>
        <div className="field full"><span className="field-label">Дни недели</span>
          <div className="days" role="group" aria-label="Дни недели">{[1, 2, 3, 4, 5, 6, 7].map((d) => <button type="button" key={d} className="day-toggle" aria-pressed={f.days.includes(d)} onClick={() => toggleDay(d)}>{DAY_SHORT[d]}</button>)}</div>
          {fe('days') && <span className="err">{fe('days')}</span>}
        </div>
        <Field label="Начало занятия" error={fe('start_time')}>{(id) => <Input id={id} type="time" value={f.start_time} onChange={set('start_time')} required />}</Field>
        <Field label="Окончание" error={fe('end_time')}>{(id) => <Input id={id} type="time" value={f.end_time} onChange={set('end_time')} required />}</Field>
        <Field label="Дата старта" error={fe('start_date')}>{(id) => <Input id={id} type="date" value={f.start_date} onChange={set('start_date')} required />}</Field>
        <Field label="Дата окончания" hint="Необязательно" error={fe('end_date')}>{(id) => <Input id={id} type="date" value={f.end_date} onChange={set('end_date')} />}</Field>
        <Field label="Вместимость" error={fe('capacity')}>{(id) => <Input id={id} type="number" min={1} max={100} value={f.capacity} onChange={set('capacity')} />}</Field>
        {!isNew && <Field label="Статус">{(id) => <Select id={id} value={f.status} onChange={set('status')}><option value="active">Идёт</option><option value="finished">Завершена</option></Select>}</Field>}
      </form>
    </Modal>
  );
}

function CoursesTab() {
  const { can } = useAuth();
  const toast = useToast();
  const { data, error, loading, reload } = useApi<any[]>('/courses');
  const [edit, setEdit] = useState<any>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    const body = { name: edit.name, description: edit.description, monthly_price: Number(String(edit.monthly_price).replace(/\s/g, '')), duration_months: Number(edit.duration_months), is_active: edit.is_active !== 0 && edit.is_active !== false };
    try { edit.id ? await patch(`/courses/${edit.id}`, body) : await post('/courses', body); toast('Курс сохранён'); setEdit(null); reload(); } catch (x: any) { toast(x.message, 'error'); }
  }
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <Card flush title="Курсы" actions={can('courses.write') && <Button size="sm" icon={<Plus />} onClick={() => setEdit({ name: '', description: '', monthly_price: '', duration_months: 6, is_active: 1 })}>Новый курс</Button>}>
      {loading && !data ? <Skeleton rows={4} /> : (
        <div className="table-wrap"><table className="table responsive">
          <thead><tr><th>Курс</th><th>Описание</th><th className="right">Стоимость в месяц</th><th>Длительность</th><th>Статус</th>{can('courses.write') && <th />}</tr></thead>
          <tbody>{data!.map((c) => (
            <tr key={c.id}><td className="primary-cell"><b>{c.name}</b></td><td data-label="Описание" className="muted">{c.description}</td>
              <td data-label="Стоимость" className="key right num nowrap">{money(c.monthly_price)}</td><td data-label="Длительность">{c.duration_months} мес.</td>
              <td data-label="Статус">{c.is_active ? <Badge tone="success">В продаже</Badge> : <Badge>Снят</Badge>}</td>
              {can('courses.write') && <td className="act right"><Button size="sm" variant="ghost" icon={<Pencil />} aria-label={`Изменить ${c.name}`} onClick={() => setEdit(c)} /></td>}</tr>
          ))}</tbody>
        </table></div>
      )}
      {edit && (
        <Modal title={edit.id ? edit.name : 'Новый курс'} onClose={() => setEdit(null)} footer={<><Button onClick={() => setEdit(null)}>Отмена</Button><Button variant="primary" type="submit" form="course-form">Сохранить</Button></>}>
          <form id="course-form" className="form-grid" onSubmit={save}>
            <Field className="full" label="Название">{(id) => <Input id={id} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required />}</Field>
            <Field className="full" label="Описание">{(id) => <Textarea id={id} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} rows={2} />}</Field>
            <Field label="Стоимость в месяц, сум" hint="Новая цена применяется к будущим начислениям">{(id) => <Input id={id} inputMode="numeric" value={edit.monthly_price} onChange={(e) => setEdit({ ...edit, monthly_price: e.target.value })} required />}</Field>
            <Field label="Длительность, мес.">{(id) => <Input id={id} type="number" min={1} value={edit.duration_months} onChange={(e) => setEdit({ ...edit, duration_months: e.target.value })} />}</Field>
            <label className="checkbox full"><input type="checkbox" checked={!!edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked ? 1 : 0 })} /> В продаже (показывается в форме заявки)</label>
          </form>
        </Modal>
      )}
    </Card>
  );
}

function RoomsTab() {
  const { can } = useAuth();
  const toast = useToast();
  const { data, error, loading, reload } = useApi<any[]>('/classrooms');
  const [name, setName] = useState('');
  const [cap, setCap] = useState('15');
  async function add(e: FormEvent) {
    e.preventDefault();
    try { await post('/classrooms', { name, capacity: Number(cap) }); setName(''); reload(); toast('Аудитория добавлена'); } catch (x: any) { toast(x.message, 'error'); }
  }
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <div className="grid-main">
      <Card flush title="Аудитории">
        {loading && !data ? <Skeleton rows={4} /> : data!.map((r) => <div key={r.id} className="list-row"><b style={{ flex: 1 }}>{r.name}</b><span className="muted">до {r.capacity} человек</span></div>)}
      </Card>
      {can('groups.write') && (
        <Card title="Добавить аудиторию">
          <form className="stack-sm" onSubmit={add}>
            <Field label="Название">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required />}</Field>
            <Field label="Вместимость">{(id) => <Input id={id} type="number" min={1} value={cap} onChange={(e) => setCap(e.target.value)} />}</Field>
            <Button type="submit" icon={<Plus />} disabled={!name.trim()}>Добавить</Button>
          </form>
        </Card>
      )}
    </div>
  );
}
