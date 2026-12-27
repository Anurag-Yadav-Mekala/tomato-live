import { ReceiptText, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { api } from '../shared/api';
import { Link, navigate } from '../shared/router';
import type { MenuItem, Order, Restaurant } from '../shared/types';
import { Empty, ErrorText, Items, Skeleton, StatusBadge, dayAndTime, rupees, toast, useAction, usePolling } from '../shared/ui';
import { setCart } from './cart';

/** Puts a past order in the basket again, with today's prices and only what is still sold. */
export async function reorder(order: Order) {
  const [restaurant, menu] = await Promise.all([
    api<Restaurant>('GET', `/restaurants/${order.restaurant_id}`),
    api<{ items: MenuItem[] }>('GET', `/restaurants/${order.restaurant_id}/menu`),
  ]);
  if (!restaurant.is_open) throw new Error(`${restaurant.name} is closed right now`);
  const lines = order.items.flatMap((i) => {
    const item = menu.items.find((m) => m.id === i.menu_item_id && m.is_available);
    return item ? [{ id: item.id, name: item.name, price: item.price, is_veg: item.is_veg, quantity: i.quantity }] : [];
  });
  if (lines.length === 0) throw new Error('Nothing from this order is on the menu any more');
  if (lines.length < order.items.length) toast('Some dishes are not available any more, so they were left out');
  setCart({ restaurant: { id: restaurant.id, name: restaurant.name, image: restaurant.image }, lines });
  navigate('/checkout');
}

const PAGE = 20;

export function Orders() {
  const active = usePolling(() => api<{ orders: Order[] }>('GET', '/orders?scope=active'), 15_000);
  const past = usePolling(() => api<{ orders: Order[] }>('GET', `/orders?scope=past&limit=${PAGE}`), 60_000);
  const [older, setOlder] = useState<Order[]>([]);
  const [end, setEnd] = useState(false);
  const more = useAction();
  const again = useAction();
  const list = [...(past.data?.orders ?? []), ...older.filter((o) => !past.data?.orders.some((p) => p.id === o.id))];
  const loadMore = () => more.run(async () => {
    const { orders } = await api<{ orders: Order[] }>('GET', `/orders?scope=past&limit=${PAGE}&before=${list.at(-1)!.created_at}`);
    setOlder([...older, ...orders]);
    setEnd(orders.length < PAGE);
  });
  const loading = !active.data || !past.data;
  return (
    <div className="narrow">
      <h1>Your orders</h1>
      <ErrorText>{active.error ?? past.error ?? again.error}</ErrorText>
      {loading && !active.error && !past.error && <Skeleton />}
      {!loading && active.data!.orders.length === 0 && list.length === 0 && (
        <Empty icon={ReceiptText} title="No orders yet"><Link className="btn primary" to="/">Find something to eat</Link></Empty>
      )}
      {active.data && active.data.orders.length > 0 && <h2>In progress</h2>}
      {active.data?.orders.map((o) => <OrderCard key={o.id} order={o} />)}
      {list.length > 0 && <h2>Past orders</h2>}
      {list.map((o) => (
        <OrderCard key={o.id} order={o}>
          <button className="btn small" disabled={again.busy} onClick={() => again.run(() => reorder(o))}><RotateCcw />Order again</button>
        </OrderCard>
      ))}
      {!end && list.length >= PAGE && <button className="btn" disabled={more.busy} onClick={loadMore}>Show older orders</button>}
      <ErrorText>{more.error}</ErrorText>
    </div>
  );
}

const OrderCard = ({ order: o, children }: { order: Order; children?: React.ReactNode }) => (
  <article className="card stack order-card">
    <div className="row"><h3><Link to={`/orders/${o.id}`}>{o.pickup.name}</Link></h3><StatusBadge status={o.status} /></div>
    <p className="muted"><Items order={o} /></p>
    <div className="row"><span className="muted">{dayAndTime(o.created_at)} · <strong>{rupees(o.total)}</strong></span>
      <span className="buttons">{children}<Link className="btn small" to={`/orders/${o.id}`}>{children ? 'Details' : 'Follow'}</Link></span>
    </div>
  </article>
);
