import type { FormEvent } from 'react';
import { api } from './api';
import type { MenuItem, Order, OrderStatus, User } from './types';
import { Badge, Empty, ErrorText, Items, StatusBadge, clock, rupees, shortId, useAction, usePolling } from './ui';

const OPEN: OrderStatus[] = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP'];

export function Restaurant({ user }: { user: User }) {
  const { data, error, reload } = usePolling(() => api<{ orders: Order[] }>('GET', '/orders?limit=100'), 3000);
  const orders = data?.orders ?? [];
  const open = orders.filter((o) => OPEN.includes(o.status)).reverse(); // oldest first
  const done = orders.filter((o) => !OPEN.includes(o.status)).slice(0, 10);
  return (
    <div className="columns">
      <section>
        <h2>Open orders</h2>
        <ErrorText>{error}</ErrorText>
        {data && open.length === 0 && <Empty>No open orders. New ones appear here by themselves.</Empty>}
        {open.map((o) => <OpenOrder key={o.id} order={o} onChange={reload} />)}
        {done.length > 0 && <h3>Finished</h3>}
        {done.map((o) => (
          <div key={o.id} className="card row"><span><strong>{shortId(o.id)}</strong> <Items order={o} /></span><StatusBadge status={o.status} /></div>
        ))}
      </section>
      <MenuEditor id={user.id} />
    </div>
  );
}

function OpenOrder({ order, onChange }: { order: Order; onChange: () => Promise<void> }) {
  const { busy, error, run } = useAction();
  const move = (status: OrderStatus) =>
    run(async () => { await api('POST', `/orders/${order.id}/status`, { status }); await onChange(); });
  const rider = { NONE: '', SEARCHING: 'Finding a rider', OFFERED: 'Asking a rider', ASSIGNED: 'Rider on the way' }[order.dispatch_status];
  return (
    <div className="card stack">
      <span className="row"><strong>{shortId(order.id)}</strong><StatusBadge status={order.status} /></span>
      <span className="row"><Items order={order} /><strong>{rupees(order.total)}</strong></span>
      <span className="row muted">
        <span>Placed {clock(order.created_at)}</span>
        {order.status === 'PLACED' && (order.payment_status === 'PAID' ? <Badge icon="✓" tone="good">Paid</Badge> : <Badge icon="…" tone="neutral">Waiting for payment</Badge>)}
        {order.status === 'READY' && <span>{rider}</span>}
      </span>
      <ErrorText>{error}</ErrorText>
      <span className="buttons">
        {order.status === 'PLACED' && <button className="primary" disabled={busy || order.payment_status !== 'PAID'} onClick={() => move('ACCEPTED')}>Accept</button>}
        {order.status === 'ACCEPTED' && <button className="primary" disabled={busy} onClick={() => move('READY')}>Food is ready</button>}
        {order.status !== 'PICKED_UP' && <button disabled={busy} onClick={() => move('CANCELLED')}>{order.status === 'PLACED' ? 'Reject' : 'Cancel'}</button>}
      </span>
    </div>
  );
}

function MenuEditor({ id }: { id: string }) {
  const { data, error, reload } = usePolling(() => api<{ items: MenuItem[] }>('GET', `/restaurants/${id}/menu`), 30_000);
  const action = useAction();
  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const { name, price } = Object.fromEntries(new FormData(form)) as Record<string, string>;
    void action.run(async () => {
      await api('POST', `/restaurants/${id}/menu`, { name, price: Math.round(Number(price) * 100) });
      form.reset();
      await reload();
    });
  };
  const change = (item: MenuItem, changes: Partial<MenuItem>) =>
    action.run(async () => { await api('PATCH', `/restaurants/${id}/menu/${item.id}`, changes); await reload(); });
  const editPrice = (item: MenuItem) => {
    const price = Number(prompt(`New price for ${item.name}, in rupees`, String(item.price / 100)) ?? NaN);
    if (price > 0) void change(item, { price: Math.round(price * 100) });
  };
  return (
    <section>
      <h2>Menu</h2>
      <ErrorText>{error ?? action.error}</ErrorText>
      {data?.items.length === 0 && <Empty>Add your first item below.</Empty>}
      {data?.items.map((item) => (
        <div key={item.id} className="card row">
          <span><strong>{item.name}</strong><br /><span className="muted">{rupees(item.price)}</span></span>
          <span className="buttons">
            <button disabled={action.busy} onClick={() => editPrice(item)}>Edit price</button>
            <button disabled={action.busy} onClick={() => change(item, { is_available: !item.is_available })}>
              {item.is_available ? 'Mark sold out' : 'Mark available'}
            </button>
          </span>
        </div>
      ))}
      <form className="card stack" onSubmit={add}>
        <strong>Add an item</strong>
        <label>Name<input name="name" required maxLength={120} /></label>
        <label>Price (₹)<input name="price" type="number" min="1" max="100000" step="0.01" required /></label>
        <button className="primary" disabled={action.busy}>Add to menu</button>
      </form>
    </section>
  );
}
