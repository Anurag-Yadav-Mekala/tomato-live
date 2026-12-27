import { Bot, ChevronRight, MessageCircle, RotateCcw, SendHorizontal, SquarePen, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { api } from '../shared/api';
import { Link } from '../shared/router';
import type { SupportAnswer, User } from '../shared/types';
import { ErrorText, StatusBadge, clock, shortId } from '../shared/ui';

type Message = { from: 'me' | 'assistant'; text: string; at: string; reply?: SupportAnswer };
type Conversation = {
  id?: string;
  messages: Message[];
  /** The order page the assistant was last told about. */
  order?: string;
};
type Question = { text: string; shown?: string; order?: string };

const START = ['Where is my food?', 'How much longer should I wait?', 'Can I cancel it now?', 'Mera order kab aayega?'];
const KEEP_MESSAGES = 40;

/** Opens the assistant from anywhere on the page, and asks something if a question is given. */
export const openChat = (question?: string) => dispatchEvent(new CustomEvent('open-chat', { detail: question }));

/** Kept for this browser tab only, so it survives a reload but not the end of the visit. */
function useConversation(userId: string) {
  const key = `tomato-chat-${userId}`;
  const [value, setValue] = useState<Conversation>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? '') as Conversation;
    } catch {
      return { messages: [] };
    }
  });
  useEffect(() => sessionStorage.setItem(key, JSON.stringify(value)), [key, value]);
  return [value, setValue] as const;
}

export function Chat({ user, path }: { user: User; path: string }) {
  const [open, setOpen] = useState(false);
  const [talk, setTalk] = useConversation(user.id);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ question: Question; error: string }>();
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const current = useRef(0);
  const pageOrder = /^\/orders\/([\w-]+)/.exec(path)?.[1];

  async function send(question: Question) {
    if (busy) return;
    const run = ++current.current;
    const order = question.order ?? (pageOrder !== talk.order ? pageOrder : undefined);
    setBusy(true);
    setFailed(undefined);
    try {
      const reply = await api<SupportAnswer>('POST', '/support/ask', {
        question: question.text,
        ...(order && { order_id: order }),
        ...(talk.id && { conversation_id: talk.id }),
      });
      if (run !== current.current) return; // a new chat was started meanwhile
      setTalk((t) => ({
        id: reply.conversation_id,
        order: pageOrder ?? t.order,
        messages: [...t.messages, { from: 'assistant' as const, text: reply.answer, at: new Date().toISOString(), reply }].slice(-KEEP_MESSAGES),
      }));
    } catch (err) {
      if (run === current.current) setFailed({ question, error: (err as Error).message });
    } finally {
      if (run === current.current) setBusy(false);
    }
  }

  function ask(question: Question) {
    if (busy || !question.text.trim()) return;
    setText('');
    setTalk((t) => ({ ...t, messages: [...t.messages, { from: 'me', text: question.shown ?? question.text, at: new Date().toISOString() }] }));
    void send(question);
  }

  function startAgain() {
    current.current++;
    setBusy(false);
    setFailed(undefined);
    setTalk({ messages: [] });
    input.current?.focus();
  }

  function close() {
    setOpen(false);
    requestAnimationFrame(() => opener.current?.focus());
  }

  // The listener stays the same, but always uses the newest state.
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    const listen = (event: Event) => {
      setOpen(true);
      const question = (event as CustomEvent<string | undefined>).detail;
      if (question) latest.current({ text: question });
    };
    addEventListener('open-chat', listen);
    return () => removeEventListener('open-chat', listen);
  }, []);
  useEffect(() => {
    if (open) log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [open, talk.messages.length, busy, failed]);
  useEffect(() => {
    if (open && matchMedia('(pointer: fine)').matches) input.current?.focus();
  }, [open]);

  if (!open) {
    const basketBar = path.startsWith('/restaurant') || path.startsWith('/checkout');
    return (
      <button ref={opener} className={basketBar ? 'chat-open raised' : 'chat-open'} aria-label="Open the assistant" onClick={() => setOpen(true)}>
        <MessageCircle /><span>Help</span>
      </button>
    );
  }

  const last = talk.messages.at(-1);
  const lastQuestion = talk.messages.findLast((m) => m.from === 'me')?.text ?? 'Where is my order?';
  const suggestions = busy || failed ? [] : talk.messages.length === 0 ? START : (last?.reply?.suggestions ?? []);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask({ text: text.trim() }); }
  };
  return (
    <section className="chat" role="dialog" aria-label="Assistant" onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
      <header className="chat-head">
        <span className="chat-face"><Bot /></span>
        <span><strong>Tomato assistant</strong><br /><small>Answers from your live order</small></span>
        <button className="icon-btn" aria-label="Start a new chat" title="New chat" disabled={talk.messages.length === 0} onClick={startAgain}><SquarePen /></button>
        <button className="icon-btn" aria-label="Close the assistant" title="Close" onClick={close}><X /></button>
      </header>
      <div className="chat-log" ref={log} role="log" aria-live="polite">
        <div className="said"><p className="bubble">Hi {user.name.split(' ')[0]}! Ask me about your orders, arrival times, payments or cancelling. English, हिंदी or Hinglish, as you like.</p></div>
        {talk.messages.map((m, i) => (
          <div key={i} className={m.from === 'me' ? 'said me' : 'said'}>
            <p className="bubble">{m.text}</p>
            {m === last && m.reply && m.reply.options.length > 0 && (
              <div className="chat-options">
                {m.reply.options.map((o) => (
                  <button key={o.order_id} className="btn" disabled={busy} onClick={() => ask({ text: lastQuestion, shown: `${o.label}, ${shortId(o.order_id)}`, order: o.order_id })}>
                    <span>{o.label} <small className="muted">{shortId(o.order_id)}</small></span><StatusBadge status={o.status} />
                  </button>
                ))}
              </div>
            )}
            {m.reply?.order_id && m.reply.status && m.reply.tool_calls.length > 0 && (
              <Link className="chat-order" to={`/orders/${m.reply.order_id}`} onClick={() => { if (matchMedia('(max-width: 720px)').matches) setOpen(false); }}><StatusBadge status={m.reply.status} />Order {shortId(m.reply.order_id)}<ChevronRight /></Link>
            )}
            <small>{clock(m.at)}</small>
          </div>
        ))}
        {busy && <div className="said"><p className="bubble typing" role="status" aria-label="The assistant is typing"><i /><i /><i /></p></div>}
        {failed && (
          <div className="said">
            <ErrorText>{failed.error}</ErrorText>
            <button className="link" onClick={() => void send(failed.question)}><RotateCcw />Try again</button>
          </div>
        )}
      </div>
      <footer className="chat-foot">
        {suggestions.length > 0 && <div className="chips">{suggestions.map((q) => <button key={q} className="chip" onClick={() => ask({ text: q })}>{q}</button>)}</div>}
        <form onSubmit={(e) => { e.preventDefault(); ask({ text: text.trim() }); }}>
          <textarea ref={input} rows={1} aria-label="Your message" value={text} maxLength={500} placeholder="Type a message" onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
          <button className="btn primary" aria-label="Send" disabled={busy || !text.trim()}><SendHorizontal /></button>
        </form>
      </footer>
    </section>
  );
}
