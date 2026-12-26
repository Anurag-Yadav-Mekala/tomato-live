import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Order, OrderStatus } from './types';

export const rupees = (paise: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: paise % 100 ? 2 : 0 }).format(paise / 100);
export const shortId = (id: string) => `#${id.slice(0, 6)}`;
export const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;
export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Loads data now, every `ms`, and whenever `reload` is called. Keeps the last good data on failure. */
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
    return () => {
      clearInterval(timer);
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

export const ErrorText = ({ children }: { children?: ReactNode }) =>
  children ? <p className="error" role="alert">{children}</p> : null;
export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;

const statusText: Record<OrderStatus, [icon: string, label: string, tone: string]> = {
  PLACED: ['○', 'Placed', 'neutral'],
  ACCEPTED: ['◔', 'Preparing', 'neutral'],
  READY: ['◑', 'Ready', 'warning'],
  PICKED_UP: ['➜', 'On the way', 'warning'],
  DELIVERED: ['✓', 'Delivered', 'good'],
  CANCELLED: ['✕', 'Cancelled', 'critical'],
};
export function StatusBadge({ status }: { status: OrderStatus }) {
  const [icon, label, tone] = statusText[status];
  return <Badge icon={icon} tone={tone}>{label}</Badge>;
}
export const Badge = ({ icon, tone, children }: { icon: string; tone: string; children: ReactNode }) => (
  <span className={`badge ${tone}`}><i aria-hidden>{icon}</i>{children}</span>
);

export const Items = ({ order }: { order: Order }) => (
  <span>{order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</span>
);
