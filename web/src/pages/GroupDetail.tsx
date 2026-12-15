import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Pencil, UserPlus, Check } from 'lucide-react';
import { useApi } from '../hooks.ts';
import { put, post } from '../api.ts';
import { useAuth } from '../auth.tsx';
import { PageHeader, Button, Card, Select, Field, Modal, Alert, Skeleton, ErrorState, EmptyState, Badge, useToast } from '../components/ui.tsx';
import { RateMeter } from '../components/charts.tsx';
import { GroupModal } from './Groups.tsx';
import { money, date, daysLabel, DAY_SHORT, weekdayOf, todayIso, ATT_LABEL } from '../format.ts';

export function GroupDetailPage() {
  const { id } = useParams();
  const [sp, setSp] = useSearchParams();
  const { can, user } = useAuth();
  const { data: g, error, loading, reload } = useApi<any>(`/groups/${id}`);
  const report = useApi<any[]>(user?.role !== 'student' ? `/groups/${id}/attendance-report` : null);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const t = todayIso();
  const past = (g?.lesson_dates || []).filter((d: any) => d.date <= t);
  const selected = sp.get('date') || past[past.length - 1]?.date || null;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !g) return <Card><Skeleton rows={8} /></Card>;
  const rep = new Map((report.data || []).map((r) => [r.student_id, r]));
  return (
    <>
      <PageHeader title={`Группа ${g.name}`} back={user?.role === 'student' ? undefined : { to: '/groups', label: 'Группы' }}
        sub={<>{g.course} · {daysLabel(g.days)}, <span className="num">{g.start_time}–{g.end_time}</span> · ауд. {g.classroom} · {g.teacher}</>}
        actions={<>
          {can('enroll') && <Button icon={<UserPlus />} onClick={() => setAdding(true)} disabled={g.students >= g.capacity}>Добавить студента</Button>}
          {can('groups.write') && <Button icon={<Pencil />} onClick={() => setEditing(true)}>Изменить</Button>}
        </>} />
      <div className="grid-main">
        {g.can_mark || user?.role !== 'student' ? (
          <AttendanceCard group={g} dates={g.lesson_dates} selected={selected} onSelect={(d) => setSp({ date: d })} onSaved={() => { reload(); report.reload(); }} />
        ) : <div />}
        {user?.role !== 'student' && (
          <Card title={`Студенты · ${g.students}/${g.capacity}`} flush>
            {g.roster.length ? g.roster.map((s: any) => {
              const r: any = rep.get(s.student_id);
              return (
                <Link key={s.student_id} to={`/students/${s.student_id}`} className="list-row">
                  <div style={{ flex: 1, minWidth: 0 }}><div className="ellipsis">{s.full_name}</div><div className="muted small">{s.phone ? <span className="num">{s.phone}</span> : `в группе с ${date(s.joined_at)}`}</div></div>
                  <div style={{ width: 70 }}><RateMeter rate={r?.rate ?? null} /></div>
                  <span className="num small muted" style={{ width: 36, textAlign: 'right' }}>{r?.rate != null ? `${r.rate}%` : '—'}</span>
                </Link>
              );
            }) : <EmptyState title="В группе пока нет студентов" />}
            <div className="list-row muted small">Посещаемость за 30 дней · стоимость {money(g.monthly_price)}/мес</div>
          </Card>
        )}
      </div>
      {editing && <GroupModal group={g} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
      {adding && <AddStudentModal group={g} onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />}
    </>
  );
}

function AttendanceCard({ group, dates, selected, onSelect, onSaved }: { group: any; dates: any[]; selected: string | null; onSelect: (d: string) => void; onSaved: () => void }) {
  const toast = useToast();
  const t = todayIso();
  const lesson = useApi<any>(selected ? `/groups/${group.id}/lessons/${selected}` : null);
  const [marks, setMarks] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (lesson.data) setMarks(Object.fromEntries(lesson.data.roster.map((r: any) => [r.student_id, r.status || (lesson.data.editable && !lesson.data.marked ? 'present' : '')])));
    setErr(null);
  }, [lesson.data]);
  async function save() {
    setBusy(true); setErr(null);
    try {
      const r = await put(`/groups/${group.id}/lessons/${selected}/attendance`, { marks: Object.entries(marks).filter(([, s]) => s).map(([sid, status]) => ({ student_id: Number(sid), status })) });
      toast(r.changed ? `Посещаемость сохранена (${r.changed} изм.)` : 'Изменений нет'); lesson.reload(); onSaved();
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }
  const datesRef = useRef<HTMLDivElement>(null);
  useEffect(() => { // bring the chosen lesson into view inside the strip, without moving the page
    const strip = datesRef.current, chip = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (strip && chip) strip.scrollTo({ left: chip.offsetLeft - strip.offsetLeft - (strip.clientWidth - chip.offsetWidth) / 2, behavior: 'smooth' });
  }, [selected, dates.length]);
  const L = lesson.data;
  const dirty = !!L && (!L.marked || L.roster.some((r: any) => (marks[r.student_id] || '') !== (r.status || '')));
  const counts: any = Object.values(marks).reduce((a: any, s) => { if (s) a[s] = (a[s] || 0) + 1; return a; }, {});
  return (
    <Card title="Посещаемость">
      <div className="stack">
        <div className="dates" role="group" aria-label="Даты занятий" ref={datesRef}>
          {dates.map((d) => (
            <button key={d.date} className={`date-chip ${d.marked ? 'marked' : ''} ${d.date > t ? 'future' : ''}`} aria-pressed={selected === d.date} disabled={d.date > t} onClick={() => onSelect(d.date)} title={d.marked ? 'Отмечено' : d.date > t ? 'Будущее занятие' : 'Не отмечено'}>
              <small>{DAY_SHORT[weekdayOf(d.date)]}</small>{date(d.date).slice(0, 5)}
            </button>
          ))}
        </div>
        {!selected ? <EmptyState title="Нет прошедших занятий" /> : lesson.error ? <ErrorState error={lesson.error} onRetry={lesson.reload} /> : !L ? <Skeleton rows={5} /> : (
          <>
            <div className="row-wrap">
              <b>{DAY_SHORT[weekdayOf(selected)]}, {date(selected)}</b>
              {L.marked ? <Badge tone="success">Отмечено</Badge> : <Badge tone="warning">Не отмечено</Badge>}
            </div>
            {!L.editable && L.reason && <Alert tone="warning">{L.reason}</Alert>}
            {err && <Alert tone="danger">{err}</Alert>}
            {L.roster.length ? (
              <>
                <ul className="att-list">{L.roster.map((r: any) => (
                  <li key={r.student_id}>
                    <span>{r.full_name}</span>
                    <div className="att-toggle" role="group" aria-label={`Отметка: ${r.full_name}`}>
                      {(['present', 'absent', 'excused'] as const).map((s) => (
                        <button key={s} type="button" className={s} aria-pressed={marks[r.student_id] === s} disabled={!L.editable} onClick={() => setMarks({ ...marks, [r.student_id]: s })}>{ATT_LABEL[s]}</button>
                      ))}
                    </div>
                  </li>
                ))}</ul>
                <div className="att-foot">
                  <span className="num">Был {counts.present || 0}, не был {counts.absent || 0}, уваж. {counts.excused || 0}</span>
                  {L.editable && <Button variant="primary" icon={<Check />} loading={busy} disabled={!dirty} onClick={save}>{dirty ? 'Сохранить отметки' : 'Сохранено'}</Button>}
                </div>
              </>
            ) : <EmptyState title="На эту дату в группе не было студентов" />}
          </>
        )}
      </div>
    </Card>
  );
}

function AddStudentModal({ group, onClose, onDone }: { group: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const students = useApi<any[]>('/students');
  const inGroup = new Set(group.roster.map((r: any) => r.student_id));
  const [sid, setSid] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true); setErr(null);
    try { await post(`/groups/${group.id}/enroll`, { student_id: Number(sid) }); toast('Студент зачислен'); onDone(); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <Modal title={`Добавить в ${group.name}`} onClose={onClose} footer={<><Button onClick={onClose}>Отмена</Button><Button variant="primary" loading={busy} disabled={!sid} onClick={submit}>Зачислить</Button></>}>
      <div className="stack">
        {err && <Alert tone="danger">{err}</Alert>}
        <Field label="Студент">{(id) => <Select id={id} value={sid} onChange={(e) => setSid(e.target.value)}><option value="">Выберите студента</option>{students.data?.filter((s) => !inGroup.has(s.id)).map((s) => <option key={s.id} value={s.id}>{s.full_name}{s.groups ? ` (${s.groups})` : ''}</option>)}</Select>}</Field>
        <Alert>Будет создано начисление за текущий месяц: {money(group.monthly_price)}.</Alert>
      </div>
    </Modal>
  );
}
