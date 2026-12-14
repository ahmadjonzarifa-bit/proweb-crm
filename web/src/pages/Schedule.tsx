import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useApi } from '../hooks.ts';
import { useAuth } from '../auth.tsx';
import { PageHeader, Button, Card, Select, Skeleton, ErrorState, EmptyState } from '../components/ui.tsx';
import { date, addDays, todayIso, weekdayOf, DAY_SHORT } from '../format.ts';

const START = 8, END = 21, HOUR = 48;
const PALETTE = [['#E4F0FD', '#0077E6'], ['#FFF2D6', '#C2740A'], ['#E3F6EA', '#127A3E'], ['#EFEAFF', '#6C3BFF'], ['#FDE7E7', '#C4282D'], ['#E6F6F7', '#0E7C86']];
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Overlapping lessons (different rooms) are placed side by side; lanes are computed per overlap cluster. */
function withLanes(lessons: any[]) {
  const sorted = [...lessons].sort((a, b) => a.start_time.localeCompare(b.start_time));
  const out: any[] = [];
  let cluster: any[] = [], laneEnd: string[] = [], clusterEnd = '';
  const flush = () => { cluster.forEach((l) => out.push({ ...l, lanes: laneEnd.length })); cluster = []; laneEnd = []; };
  for (const l of sorted) {
    if (cluster.length && l.start_time >= clusterEnd) flush();
    let lane = laneEnd.findIndex((end) => end <= l.start_time);
    if (lane === -1) { lane = laneEnd.length; laneEnd.push(l.end_time); } else laneEnd[lane] = l.end_time;
    clusterEnd = cluster.length ? (l.end_time > clusterEnd ? l.end_time : clusterEnd) : l.end_time;
    cluster.push({ ...l, lane });
  }
  flush();
  return out;
}

export function SchedulePage() {
  const { user, can } = useAuth();
  const t = todayIso();
  const [monday, setMonday] = useState(addDays(t, 1 - weekdayOf(t)));
  const [room, setRoom] = useState('');
  const [teacher, setTeacher] = useState('');
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 767px)').matches);
  useEffect(() => { const m = window.matchMedia('(max-width: 767px)'); const f = () => setMobile(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  const params = new URLSearchParams({ from: monday, to: addDays(monday, 6), ...(room && { classroom_id: room }), ...(teacher && { teacher_id: teacher }) });
  const { data, error, loading, reload } = useApi<any[]>(`/schedule?${params}`);
  const rooms = useApi<any[]>(can('classrooms.read') ? '/classrooms' : null);
  const staff = useApi<any[]>(user?.role === 'admin' || user?.role === 'manager' ? '/staff' : null);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const roomIds = [...new Set((data || []).map((l) => l.classroom_id))].sort();
  const color = (l: any) => PALETTE[roomIds.indexOf(l.classroom_id) % PALETTE.length];

  return (
    <>
      <PageHeader title="Расписание" sub={`${date(monday)} — ${date(addDays(monday, 6))}`}
        actions={<>
          <Button icon={<ChevronLeft />} aria-label="Предыдущая неделя" onClick={() => setMonday(addDays(monday, -7))} />
          <Button onClick={() => setMonday(addDays(t, 1 - weekdayOf(t)))}>Сегодня</Button>
          <Button icon={<ChevronRight />} aria-label="Следующая неделя" onClick={() => setMonday(addDays(monday, 7))} />
        </>} />
      {(rooms.data || staff.data) && (
        <div className="toolbar">
          {rooms.data && <Select value={room} onChange={(e) => setRoom(e.target.value)} style={{ width: 200 }} aria-label="Аудитория"><option value="">Все аудитории</option>{rooms.data.map((r) => <option key={r.id} value={r.id}>Аудитория {r.name}</option>)}</Select>}
          {staff.data && <Select value={teacher} onChange={(e) => setTeacher(e.target.value)} style={{ width: 220 }} aria-label="Преподаватель"><option value="">Все преподаватели</option>{staff.data.filter((s) => s.role === 'teacher').map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</Select>}
          <span className="muted small">Цвет блока — аудитория</span>
        </div>
      )}
      <Card flush>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Skeleton rows={8} /> : !data!.length ? <EmptyState title="На этой неделе занятий нет" /> : mobile ? (
          <div className="day-list">
            {days.map((d) => { const ls = data!.filter((l) => l.date === d); return ls.length ? (
              <div key={d} className="day"><h3 style={{ color: d === t ? 'var(--primary)' : undefined }}>{DAY_SHORT[weekdayOf(d)]}, {date(d)}</h3>
                {ls.map((l, i) => <Link key={i} to={`/groups/${l.group_id}?date=${l.date}`} className="row" style={{ padding: '4px 0', color: 'inherit' }}><span className="num">{l.start_time}–{l.end_time}</span><b>{l.group}</b><span className="muted">ауд. {l.classroom}</span></Link>)}
              </div>) : null; })}
          </div>
        ) : (
          <div className="table-wrap">
            <div className="week">
              <div className="week-head" />
              {days.map((d) => <div key={d} className={`week-head ${d === t ? 'today' : ''}`}>{DAY_SHORT[weekdayOf(d)]}<small>{date(d).slice(0, 5)}</small></div>)}
              <div>{Array.from({ length: END - START }, (_, i) => <div key={i} className="hour">{String(START + i).padStart(2, '0')}:00</div>)}</div>
              {days.map((d) => (
                <div key={d} className="week-col">
                  {Array.from({ length: END - START }, (_, i) => <div key={i} className="slot" />)}
                  {withLanes(data!.filter((l) => l.date === d)).map((l, i) => {
                    const [bg, fg] = color(l);
                    const top = ((toMin(l.start_time) - START * 60) / 60) * HOUR, h = ((toMin(l.end_time) - toMin(l.start_time)) / 60) * HOUR;
                    return (
                      <Link key={i} to={`/groups/${l.group_id}?date=${l.date}`} className="event" style={{ top, height: h - 2, background: bg, borderLeftColor: fg, left: `calc(${(l.lane / l.lanes) * 100}% + 3px)`, width: `calc(${100 / l.lanes}% - 6px)`, right: 'auto' }} title={`${l.group} · ${l.course} · ${l.teacher} · ауд. ${l.classroom}`}>
                        <b>{l.group}</b><span className="num">{l.start_time}–{l.end_time}</span><div className="muted">ауд. {l.classroom}</div>{h > 90 && <div className="muted ellipsis">{l.teacher}</div>}
                      </Link>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
