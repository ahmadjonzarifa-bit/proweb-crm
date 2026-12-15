import { useState } from 'react';
import { Database, Lock, RotateCcw } from 'lucide-react';
import { post } from '../api.ts';
import { useApi } from '../hooks.ts';
import { useAuth } from '../auth.tsx';
import { Badge, Button } from '../components/ui.tsx';
import { ChatLog, Composer, type ChatItem } from '../components/Chat.tsx';
import { ROLE_LABEL } from '../format.ts';

const SUGGEST: Record<string, string[]> = {
  admin: ['Кто из группы AI-1 не заплатил?', 'Сколько денег поступило в этом месяце?', 'Как идёт воронка лидов?', 'Кто пропускал занятия в группе FE-12?'],
  manager: ['Кто из группы AI-1 не заплатил?', 'Покажи всех должников', 'Как идёт воронка лидов за месяц?', 'Расписание на неделю'],
  teacher: ['Кто пропускал занятия в группе AI-1?', 'Моё расписание на неделю', 'Состав группы PY-7', 'Кто из группы AI-1 не заплатил?'],
};

export function AssistantPage() {
  const { user } = useAuth();
  const info = useApi<any>('/assistant/info');
  const [items, setItems] = useState<ChatItem[]>([]);
  const [busy, setBusy] = useState(false);
  async function send(text: string) {
    const history = [...items, { role: 'user' as const, content: text }];
    setItems(history); setBusy(true);
    try {
      const r = await post('/assistant', { messages: history.map(({ role, content }) => ({ role, content })) });
      setItems([...history, { role: 'assistant', content: r.reply, extra: (
        <div className="chips">
          {r.denied && <span className="chip denied"><Lock /> Ограничено правами роли</span>}
          {r.tools_used.map((t: any, i: number) => <span key={i} className={`chip ${t.denied ? 'denied' : ''}`}><Database /> {t.label}</span>)}
        </div>
      ) }]);
    } catch (x: any) {
      setItems([...history, { role: 'assistant', content: `Ошибка: ${x.message}` }]);
    } finally { setBusy(false); }
  }
  return (
    <div className="chat">
      <div className="ai-head">
        <span className="ai-mark" aria-hidden />
        <div><h1>AI-ассистент</h1><p><span className="wide-only">Отвечает по данным CRM с вашими правами: </span><span className="narrow-only">Права: </span>{ROLE_LABEL[user!.role].toLowerCase()}</p></div>
        <span className="spacer" />
        {info.data?.mode === 'offline' && <Badge tone="info">Базовый режим</Badge>}
        {items.length > 0 && <Button size="sm" variant="ghost" icon={<RotateCcw />} onClick={() => setItems([])} style={{ color: 'var(--nav-muted)' }}>Новый диалог</Button>}
      </div>
      <div className="chat-card" style={{ borderTopLeftRadius: 0, borderTopRightRadius: 0 }}>
        <ChatLog items={items} busy={busy} empty={
          <div className="stack" style={{ margin: 'auto', maxWidth: 560, textAlign: 'center', alignItems: 'center' }}>
            <p className="muted">Спросите о группах, расписании, посещаемости{user!.role !== 'teacher' ? ', оплатах, долгах и лидах' : ''}. Ассистент берёт данные только из CRM и не видит то, что закрыто для вашей роли.</p>
            <div className="suggestions" style={{ justifyContent: 'center' }}>{(SUGGEST[user!.role] || []).map((s) => <button key={s} className="suggestion" onClick={() => send(s)}>{s}</button>)}</div>
            {info.data && <p className="muted small">Доступные источники: {info.data.tools.map((t: any) => t.label).join(', ')}</p>}
          </div>
        } />
        <Composer onSend={send} busy={busy} placeholder="Спросите о группах, расписании, посещаемости" />
      </div>
    </div>
  );
}
