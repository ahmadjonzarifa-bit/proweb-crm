import { useRef, useState, type FormEvent } from 'react';
import { Upload, Eye, EyeOff, Trash2, FileText, Search, RefreshCw } from 'lucide-react';
import { useApi } from '../hooks.ts';
import { post, put, patch, del } from '../api.ts';
import { PageHeader, Button, Card, Field, Input, Modal, Alert, Skeleton, ErrorState, EmptyState, Badge, useToast } from '../components/ui.tsx';
import { dateTime, num } from '../format.ts';

const MAX = 1024 * 1024;

export function KnowledgePage() {
  const toast = useToast();
  const { data, error, loading, reload } = useApi<any[]>('/kb/documents');
  const [view, setView] = useState<number | null>(null);
  const [replaceId, setReplaceId] = useState<number | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function onFile(file: File | undefined) {
    setFileErr(null);
    if (!file) return;
    if (!/\.(md|txt)$/i.test(file.name)) { setFileErr('Допустимы только файлы .md и .txt'); return; }
    if (file.size > MAX) { setFileErr('Файл больше 1 МБ'); return; }
    const content = await file.text();
    const title = content.match(/^#\s+(.+)/m)?.[1]?.trim() || file.name.replace(/\.(md|txt)$/i, '');
    try {
      if (replaceId) { await put(`/kb/documents/${replaceId}`, { filename: file.name, content }); toast('Документ обновлён, индекс перестроен'); }
      else { await post('/kb/documents', { title, filename: file.name, content }); toast('Документ загружен и проиндексирован'); }
      reload();
    } catch (x: any) { setFileErr(x.message); } finally { setReplaceId(null); if (fileRef.current) fileRef.current.value = ''; }
  }
  const pick = (id: number | null) => { setReplaceId(id); fileRef.current?.click(); };
  async function toggle(d: any) { await patch(`/kb/documents/${d.id}`, { is_published: !d.is_published }); toast(d.is_published ? 'Документ снят с публикации' : 'Документ опубликован'); reload(); }
  async function remove(d: any) {
    if (!confirm(`Удалить «${d.title}»? Его фрагменты сразу исчезнут из ответов консультанта.`)) return;
    await del(`/kb/documents/${d.id}`); toast('Документ удалён'); reload();
  }
  return (
    <>
      <PageHeader title="База знаний" sub="Документы, по которым отвечает публичный AI-консультант"
        actions={<><a className="btn btn-secondary" href="/consult" target="_blank" rel="noreferrer">Открыть консультант</a><Button variant="primary" icon={<Upload />} onClick={() => pick(null)}>Загрузить документ</Button></>} />
      <input ref={fileRef} type="file" accept=".md,.txt,text/markdown,text/plain" hidden onChange={(e) => onFile(e.target.files?.[0])} />
      {fileErr && <div style={{ marginBottom: 16 }}><Alert tone="danger">{fileErr}</Alert></div>}
      <div className="grid-main">
        <Card flush>
          {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Skeleton rows={5} /> : data!.length ? (
            <div className="table-wrap"><table className="table responsive">
              <thead><tr><th>Документ</th><th>Статус</th><th>Версия</th><th>Фрагменты</th><th>Обновлён</th><th /></tr></thead>
              <tbody>{data!.map((d) => (
                <tr key={d.id}>
                  <td className="primary-cell"><button className="btn btn-ghost btn-sm" style={{ padding: 0, height: 'auto', color: 'var(--text)', fontWeight: 600 }} onClick={() => setView(d.id)}><FileText size={15} /> {d.title}</button><div className="muted small">{d.filename} · {num(Math.round(d.size / 1024 * 10) / 10)} КБ</div></td>
                  <td data-label="Статус">{d.is_published ? <Badge tone="success">Опубликован</Badge> : <Badge>Скрыт</Badge>}</td>
                  <td data-label="Версия" className="num">v{d.version}</td><td data-label="Фрагменты" className="num">{d.chunks}</td>
                  <td data-label="Обновлён" className="num nowrap">{dateTime(d.updated_at)}</td>
                  <td className="right nowrap">
                    <Button size="sm" variant="ghost" icon={<RefreshCw />} aria-label="Заменить файл" title="Заменить файл" onClick={() => pick(d.id)} />
                    <Button size="sm" variant="ghost" icon={d.is_published ? <EyeOff /> : <Eye />} aria-label={d.is_published ? 'Скрыть' : 'Опубликовать'} title={d.is_published ? 'Снять с публикации' : 'Опубликовать'} onClick={() => toggle(d)} />
                    <Button size="sm" variant="ghost" icon={<Trash2 />} aria-label="Удалить" title="Удалить" onClick={() => remove(d)} />
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <EmptyState title="Документов нет" text="Загрузите описание курсов, условия оплаты и ответы на частые вопросы в формате .md или .txt." />}
        </Card>
        <SearchTester />
      </div>
      {view && <DocModal id={view} onClose={() => setView(null)} />}
    </>
  );
}

function SearchTester() {
  const [q, setQ] = useState('');
  const [r, setR] = useState<any>(null);
  async function run(e: FormEvent) { e.preventDefault(); if (q.trim()) setR(await post('/kb/search', { question: q })); }
  return (
    <Card title="Проверить поиск">
      <form className="stack-sm" onSubmit={run}>
        <p className="muted small">Какие фрагменты найдёт консультант по вопросу (BM25). Ответ строится только из них.</p>
        <div className="row"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Сколько стоит курс?" aria-label="Тестовый вопрос" /><Button type="submit" icon={<Search />} aria-label="Найти" /></div>
        {r && (r.hits.length ? r.hits.map((h: any, i: number) => (
          <div key={i} className="source"><b>{h.title}{h.heading ? ` · ${h.heading}` : ''}</b> <span className="muted small num">score {h.score}</span><p>{h.text}</p></div>
        )) : <p className="muted">Ничего не найдено — консультант ответит «нет информации».</p>)}
        {r && <p className="muted small">Покрытие запроса: {Math.round(r.coverage * 100)}%</p>}
      </form>
    </Card>
  );
}

function DocModal({ id, onClose }: { id: number; onClose: () => void }) {
  const { data } = useApi<any>(`/kb/documents/${id}`);
  return (
    <Modal title={data?.title || 'Документ'} size="md" onClose={onClose}>
      {!data ? <Skeleton rows={6} /> : (
        <div className="stack-sm">
          <p className="muted small">{data.filename} · v{data.version} · {data.chunks.length} фрагментов</p>
          {data.chunks.map((c: any) => <div key={c.idx} className="source"><b>#{c.idx + 1}{c.heading ? ` · ${c.heading}` : ''}</b><p style={{ WebkitLineClamp: 'unset' as any }}>{c.text}</p></div>)}
        </div>
      )}
    </Modal>
  );
}
