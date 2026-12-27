import { useState } from 'react';
import { api } from './api';
import type { Order } from './types';
import { useAction, usePolling } from './ui';

const PAGE = 25;

/** Finished orders, newest first, one page at a time. */
export function usePastOrders() {
  const first = usePolling(() => api<{ orders: Order[] }>('GET', `/orders?scope=past&limit=${PAGE}`), 60_000);
  const [older, setOlder] = useState<Order[]>([]);
  const [end, setEnd] = useState(false);
  const more = useAction();
  const newest = first.data?.orders;
  const orders = newest && [...newest, ...older.filter((o) => !newest.some((n) => n.id === o.id))];
  const loadMore = () => more.run(async () => {
    const page = await api<{ orders: Order[] }>('GET', `/orders?scope=past&limit=${PAGE}&before=${orders!.at(-1)!.created_at}`);
    setOlder([...older, ...page.orders]);
    setEnd(page.orders.length < PAGE);
  });
  return { orders, error: first.error ?? more.error, loading: more.busy, loadMore: orders && orders.length >= PAGE && !end ? loadMore : undefined };
}
