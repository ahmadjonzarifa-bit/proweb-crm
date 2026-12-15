import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Send } from 'lucide-react';
import { Button, Input } from './ui.tsx';

export interface ChatItem { role: 'user' | 'assistant'; content: string; extra?: ReactNode }

export function ChatLog({ items, busy, empty }: { items: ChatItem[]; busy: boolean; empty?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: 'smooth' }); }, [items.length, busy]);
  return (
    <div className="chat-log" ref={ref} aria-live="polite">
      {!items.length && empty}
      {items.map((m, i) => (
        <div key={i} className={`msg ${m.role}`}>
          {m.role === 'assistant' && <span className="ai-mark" aria-hidden />}
          <div><div className="bubble">{m.content}</div>{m.extra}</div>
        </div>
      ))}
      {busy && <div className="msg assistant"><span className="ai-mark" aria-hidden /><div className="bubble"><span className="typing" aria-label="Ассистент печатает"><span /><span /><span /></span></div></div>}
    </div>
  );
}

export function Composer({ onSend, busy, placeholder }: { onSend: (text: string) => void; busy: boolean; placeholder: string }) {
  const [text, setText] = useState('');
  function submit(e: FormEvent) { e.preventDefault(); const t = text.trim(); if (!t || busy) return; onSend(t); setText(''); }
  return (
    <form className="composer" onSubmit={submit}>
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label="Сообщение" maxLength={1000} />
      <Button variant="primary" type="submit" icon={<Send />} disabled={!text.trim() || busy} aria-label="Отправить"><span className="wide-only">Спросить</span></Button>
    </form>
  );
}
