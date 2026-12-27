import {
  Bike, Check, ChefHat, CircleAlert, CircleCheck, CircleX, Clock3, CookingPot, Info, LoaderCircle, PackageCheck, UtensilsCrossed, X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { ComponentType, InputHTMLAttributes, ReactNode } from 'react';
import type { Order, OrderStatus } from './types';

export const rupees = (paise: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: paise % 100 ? 2 : 0 }).format(paise / 100);
export const shortId = (id: string) => `#${id.slice(0, 6).toUpperCase()}`;
export const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;
export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const dayAndTime = (iso: string) => {
  const date = new Date(iso);
  return date.toDateString() === new Date().toDateString()
    ? `Today, ${clock(iso)}`
    : date.toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};
export const ago = (iso: string) => {
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  return dayAndTime(iso);
};
export const kilometres = (metres: number) => `${(metres / 1000).toFixed(1)} km`;
export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
export function groupBy<T>(list: T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of list) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return [...groups];
}

/** Loads data now, every `ms`, when something changes on the server, and on `reload`. Keeps the last good data on failure. */
export function usePolling<T>(load: () => Promise<T>, ms: number, deps: unknown[] = []) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const run = ++latest.current;
    try {
      const result = await load();
      if (run !== latest.current) return; // a newer request has started
      setData(result);
      setError(undefined);
    } catch (err) {
      if (run === latest.current) setError((err as Error).message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    void reload();
    const timer = setInterval(reload, ms);
    addEventListener('orders-changed', reload);
    return () => {
      clearInterval(timer);
      removeEventListener('orders-changed', reload);
      latest.current++;
    };
  }, [reload, ms]);
  return { data, error, reload };
}

/** Runs one action at a time and shows its error. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** The current time, updated every second, for timers and countdowns. */
export function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

// --- short messages at the edge of the screen
type Toast = { id: number; text: string; tone: 'good' | 'info' | 'bad' };
let toasts: Toast[] = [];
const toastListeners = new Set<() => void>();
const setToasts = (next: Toast[]) => { toasts = next; toastListeners.forEach((l) => l()); };
export function toast(text: string, tone: Toast['tone'] = 'info') {
  const id = Date.now() + Math.random();
  setToasts([...toasts.filter((t) => t.text !== text).slice(-2), { id, text, tone }]);
  setTimeout(() => setToasts(toasts.filter((t) => t.id !== id)), 5000);
}
export function Toasts() {
  const list = useSyncExternalStore((l) => { toastListeners.add(l); return () => toastListeners.delete(l); }, () => toasts);
  return (
    <div className="toasts" role="status">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>
          {t.tone === 'good' ? <CircleCheck /> : t.tone === 'bad' ? <CircleAlert /> : <Info />}
          <span>{t.text}</span>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => setToasts(toasts.filter((x) => x.id !== t.id))}><X /></button>
        </div>
      ))}
    </div>
  );
}

// --- building blocks
export const ErrorText = ({ children }: { children?: ReactNode }) =>
  children ? <p className="error" role="alert"><CircleAlert />{children}</p> : null;

export const Empty = ({ icon: Icon = UtensilsCrossed, title, children }: { icon?: ComponentType; title: string; children?: ReactNode }) => (
  <div className="empty"><span className="empty-icon"><Icon /></span><strong>{title}</strong>{children && <p>{children}</p>}</div>
);

export const Skeleton = ({ rows = 3, height = 88 }: { rows?: number; height?: number }) => (
  <div className="stack" aria-label="Loading" role="status">
    {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" style={{ height }} />)}
  </div>
);

export function Field({ label, hint, children, ...input }: { label: string; hint?: string; children?: (id: string) => ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, 'children'>) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children ? children(id) : <input id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...input} />}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  );
}

export const Submit = ({ busy, children, className = '', disabled = false }: { busy: boolean; children: ReactNode; className?: string; disabled?: boolean }) => (
  <button className={`btn primary ${className}`} disabled={busy || disabled}>{busy && <LoaderCircle className="spin" />}{children}</button>
);

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" disabled={disabled} onClick={() => onChange(!checked)}>
      <i />
    </button>
  );
}

/** A native dialog: the browser keeps the focus inside and closes it on Escape. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current!.showModal(); }, []);
  return (
    <dialog ref={ref} className={wide ? 'modal wide' : 'modal'} aria-label={title} onClose={onClose}
      onMouseDown={(e) => { if (e.target === ref.current) ref.current!.close(); }}>
      <div className="modal-body">
        <header className="row"><h2>{title}</h2><button className="icon-btn" aria-label="Close" onClick={() => ref.current!.close()}><X /></button></header>
        {children}
      </div>
    </dialog>
  );
}

/** A button that asks once more before something that cannot be undone. */
export function ConfirmButton({ children, title, text, action, onConfirm, className = 'btn', disabled, label }: {
  children: ReactNode; title: string; text: string; action: string; onConfirm: () => Promise<unknown>; className?: string; disabled?: boolean; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <>
      <button type="button" className={className} disabled={disabled} aria-label={label} onClick={() => setOpen(true)}>{children}</button>
      {open && (
        <Modal title={title} onClose={() => setOpen(false)}>
          <p className="muted">{text}</p>
          <ErrorText>{error}</ErrorText>
          <div className="buttons end">
            <button className="btn" onClick={() => setOpen(false)}>Go back</button>
            <button className="btn danger" disabled={busy} onClick={() => run(async () => { await onConfirm(); setOpen(false); })}>{action}</button>
          </div>
        </Modal>
      )}
    </>
  );
}

const statusText: Record<OrderStatus, [icon: ComponentType, label: string, tone: string]> = {
  PLACED: [Clock3, 'Placed', 'neutral'],
  ACCEPTED: [CookingPot, 'Preparing', 'info'],
  READY: [PackageCheck, 'Ready', 'warning'],
  PICKED_UP: [Bike, 'On the way', 'info'],
  DELIVERED: [Check, 'Delivered', 'good'],
  CANCELLED: [CircleX, 'Cancelled', 'bad'],
};
export const statusLabel = (status: OrderStatus) => statusText[status][1];
export function StatusBadge({ status }: { status: OrderStatus }) {
  const [icon, label, tone] = statusText[status];
  return <Badge icon={icon} tone={tone}>{label}</Badge>;
}
export const Badge = ({ icon: Icon, tone, children }: { icon?: ComponentType; tone: string; children: ReactNode }) => (
  <span className={`badge ${tone}`}>{Icon && <Icon />}{children}</span>
);

export const Items = ({ order }: { order: Pick<Order, 'items'> }) => (
  <span>{order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</span>
);

/** Food photo, or a quiet placeholder when there is none. */
export const Photo = ({ name, className = '' }: { name: string | null | undefined; className?: string }) =>
  name ? <img className={`photo ${className}`} src={`/food/${name}.jpg`} alt="" loading="lazy" />
    : <span className={`photo none ${className}`}><ChefHat /></span>;

/** The square mark used on Indian food packaging: green dot for vegetarian, brown triangle for not. */
export const VegMark = ({ veg }: { veg: boolean | null }) =>
  veg === null ? null : <span className={veg ? 'veg-mark' : 'veg-mark non'} role="img" aria-label={veg ? 'Vegetarian' : 'Not vegetarian'}><i /></span>;

export const Initials = ({ name }: { name: string }) => (
  <span className="initials" aria-hidden>{name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')}</span>
);
