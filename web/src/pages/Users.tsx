import { useState, type FormEvent } from 'react';
import { Plus, Pencil } from 'lucide-react';
import { useApi } from '../hooks.ts';
import { post, patch } from '../api.ts';
import { useAuth } from '../auth.tsx';
import { PageHeader, Button, Card, Field, Input, Select, Modal, Alert, Skeleton, ErrorState, Badge, useToast } from '../components/ui.tsx';
import { ROLE_LABEL, date } from '../format.ts';

const ROLE_TONE: Record<string, string> = { admin: 'ai', manager: 'info', teacher: 'warning', student: 'neutral' };

export function UsersPage() {
  const { user: me } = useAuth();
  const { data, error, loading, reload } = useApi<any[]>('/users');
  const [edit, setEdit] = useState<any>(null);
  return (
    <>
      <PageHeader title="Пользователи" sub="Учётные записи и роли" actions={<Button variant="primary" icon={<Plus />} onClick={() => setEdit({ role: 'manager' })}>Добавить</Button>} />
      <Card flush>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Skeleton rows={6} /> : (
          <div className="table-wrap"><table className="table responsive">
            <thead><tr><th>Имя</th><th>E-mail</th><th>Роль</th><th>Статус</th><th>Создан</th><th /></tr></thead>
            <tbody>{data!.map((u) => (
              <tr key={u.id}>
                <td className="primary-cell">{u.full_name}{u.id === me?.id && <span className="muted"> (вы)</span>}</td><td data-label="E-mail">{u.email}</td>
                <td data-label="Роль" className="key"><Badge tone={ROLE_TONE[u.role]} plain>{ROLE_LABEL[u.role]}</Badge></td>
                <td data-label="Статус">{u.is_active ? <Badge tone="success">Активен</Badge> : <Badge>Отключён</Badge>}</td>
                <td data-label="Создан" className="lbl num">{date(u.created_at)}</td>
                <td className="act right"><Button size="sm" variant="ghost" icon={<Pencil />} aria-label={`Изменить ${u.full_name}`} onClick={() => setEdit(u)} /></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {edit && <UserModal u={edit} self={edit.id === me?.id} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function UserModal({ u, self, onClose, onSaved }: { u: any; self: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const isNew = !u.id;
  const [f, setF] = useState({ full_name: u.full_name || '', email: u.email || '', phone: u.phone || '', role: u.role, is_active: u.is_active ?? 1, password: '' });
  const [err, setErr] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (isNew) { const r = await post('/users', { ...f, password: f.password || undefined }); if (r.password) setCreated(r.password); else onSaved(); toast('Пользователь создан'); }
      else { await patch(`/users/${u.id}`, { full_name: f.full_name, phone: f.phone, role: f.role, is_active: !!f.is_active }); toast('Сохранено'); onSaved(); }
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }
  if (created) return (
    <Modal title="Пользователь создан" onClose={onSaved} footer={<Button variant="primary" onClick={onSaved}>Готово</Button>}>
      <Alert tone="warning">Временный пароль показывается один раз: <b className="num">{created}</b>. Передайте его сотруднику и попросите сменить в настройках.</Alert>
    </Modal>
  );
  return (
    <Modal title={isNew ? 'Новый пользователь' : f.full_name} onClose={onClose} footer={<><Button onClick={onClose}>Отмена</Button><Button variant="primary" type="submit" form="u-form" loading={busy}>{isNew ? 'Создать' : 'Сохранить'}</Button></>}>
      <form id="u-form" className="form-grid" onSubmit={submit}>
        {err && <div className="full"><Alert tone="danger">{err}</Alert></div>}
        <Field className="full" label="Имя">{(id) => <Input id={id} value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} required />}</Field>
        <Field label="E-mail">{(id) => <Input id={id} type="email" value={f.email} disabled={!isNew} onChange={(e) => setF({ ...f, email: e.target.value })} required />}</Field>
        <Field label="Телефон">{(id) => <Input id={id} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />}</Field>
        <Field label="Роль" hint={self ? 'Нельзя изменить собственную роль' : undefined}>{(id) => <Select id={id} value={f.role} disabled={self} onChange={(e) => setF({ ...f, role: e.target.value })}>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
        {isNew ? <Field label="Пароль" hint="Пусто — сгенерировать">{(id) => <Input id={id} type="password" minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" />}</Field>
          : <label className="checkbox" style={{ alignSelf: 'end', height: 36 }}><input type="checkbox" disabled={self} checked={!!f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked ? 1 : 0 })} /> Активен</label>}
      </form>
    </Modal>
  );
}
