import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { api, trackOrder } from './api';
import { Map } from './Map';
import type { Marker } from './Map';
import type { MenuItem, Order, OrderStatus, Restaurant, Tracking } from './types';
import { Badge, Empty, ErrorText, Items, StatusBadge, clock, minutes, rupees, shortId, useAction, usePolling } from './ui';

export function Customer() {
  const [openId, setOpenId] = useState<string>();
  const orders = usePolling(() => api<{ orders: Order[] }>('GET', '/orders'), 10_000);
  if (openId) {
    return <OrderPage key={openId} id={openId} onBack={() => { setOpenId(undefined); void orders.reload(); }} />;
  }
  return (
    <div className="columns">
      <NewOrder onPlaced={setOpenId} />
      <section>
        <h2>Your orders</h2>
        <ErrorText>{orders.error}</ErrorText>
        {orders.data?.orders.length === 0 && <Empty>Nothing ordered yet. Pick a restaurant to start.</Empty>}
        {orders.data?.orders.map((o) => (
          <button key={o.id} className="card row-button" onClick={() => setOpenId(o.id)}>
            <span className="row"><strong>{o.pickup.name}</strong><StatusBadge status={o.status} /></span>
            <span className="row muted"><Items order={o} /><span>{rupees(o.total)}</span></span>
          </button>
        ))}
      </section>
    </div>
  );
}

function NewOrder({ onPlaced }: { onPlaced: (id: string) => void }) {
  const { data, error } = usePolling(() => api<{ restaurants: Restaurant[] }>('GET', '/restaurants'), 60_000);
  const [chosen, setChosen] = useState<Restaurant>();
  if (chosen) return <Menu restaurant={chosen} onBack={() => setChosen(undefined)} onPlaced={onPlaced} />;
  return (
    <section>
      <h2>Restaurants</h2>
      <ErrorText>{error}</ErrorText>
      {data?.restaurants.length === 0 && <Empty>No restaurants have joined yet.</Empty>}
      {data?.restaurants.map((r) => (
        <button key={r.id} className="card row-button" onClick={() => setChosen(r)}>
          <span className="row"><strong>{r.name}</strong><span className="muted">{r.prep_minutes} min</span></span>
          <span className="muted">{r.address}</span>
        </button>
      ))}
    </section>
  );
}

function Menu({ restaurant, onBack, onPlaced }: { restaurant: Restaurant; onBack: () => void; onPlaced: (id: string) => void }) {
  const { data, error } = usePolling(() => api<{ items: MenuItem[] }>('GET', `/restaurants/${restaurant.id}/menu`), 30_000);
  const [cart, setCart] = useState<Record<string, number>>({});
  const order = useAction();
  // The same basket keeps the same key, so a repeated click or a retry cannot order twice.
  const key = useRef(crypto.randomUUID());
  const add = (id: string, change: number) => {
    key.current = crypto.randomUUID();
    setCart((c) => ({ ...c, [id]: Math.min(50, Math.max(0, (c[id] ?? 0) + change)) }));
  };
  const lines = (data?.items ?? []).filter((i) => i.is_available && cart[i.id]);
  const total = lines.reduce((sum, i) => sum + i.price * cart[i.id]!, 0);
  const place = () =>
    order.run(async () => {
      const items = lines.map((i) => ({ menu_item_id: i.id, quantity: cart[i.id] }));
      const placed = await api<Order>('POST', '/orders', { restaurant_id: restaurant.id, items }, { 'Idempotency-Key': key.current });
      onPlaced(placed.id);
    });
  return (
    <section>
      <button className="link" onClick={onBack}>← All restaurants</button>
      <h2>{restaurant.name}</h2>
      <ErrorText>{error}</ErrorText>
      {data?.items.length === 0 && <Empty>This menu is empty.</Empty>}
      {data?.items.map((i) => (
        <div key={i.id} className="card row">
          <span><strong>{i.name}</strong><br /><span className="muted">{rupees(i.price)}</span></span>
          {i.is_available ? (
            <span className="stepper">
              <button aria-label={`Remove one ${i.name}`} disabled={!cart[i.id]} onClick={() => add(i.id, -1)}>−</button>
              <output>{cart[i.id] ?? 0}</output>
              <button aria-label={`Add one ${i.name}`} onClick={() => add(i.id, 1)}>+</button>
            </span>
          ) : <span className="muted">Not available</span>}
        </div>
      ))}
      <ErrorText>{order.error}</ErrorText>
      <button className="primary wide" disabled={total === 0 || order.busy} onClick={place}>
        {total ? `Place order · ${rupees(total)}` : 'Add something to order'}
      </button>
    </section>
  );
}

const steps: [OrderStatus, string][] = [
  ['PLACED', 'Placed'], ['ACCEPTED', 'Preparing'], ['READY', 'Ready'], ['PICKED_UP', 'On the way'], ['DELIVERED', 'Delivered'],
];

function headline(order: Order, t: Tracking): string {
  if (t.status === 'CANCELLED') return order.payment_status === 'REFUNDED' ? 'Cancelled and refunded' : 'Cancelled';
  if (t.status === 'DELIVERED') return 'Delivered. Enjoy!';
  if (t.eta_seconds !== null) return `Arriving in about ${minutes(t.eta_seconds)}`;
  switch (t.eta_unavailable_reason) {
    case 'RIDER_OFFLINE': return 'We lost contact with the rider';
    case 'FINDING_RIDER': return 'Finding a rider';
    default:
      if (order.payment_status === 'PENDING') return 'Waiting for payment';
      return t.status === 'PLACED' ? 'Waiting for the restaurant' : 'Your food is being prepared';
  }
}

function OrderPage({ id, onBack }: { id: string; onBack: () => void }) {
  const [tracking, setTracking] = useState<Tracking>();
  const [live, setLive] = useState(true);
  const { data: order, error, reload } = usePolling(() => api<Order>('GET', `/orders/${id}`), 30_000, [id]);
  const action = useAction();
  useEffect(() => trackOrder(id, setTracking, setLive), [id]);
  // The stream has no payment details, so read the order again whenever it changes.
  useEffect(() => void reload(), [tracking?.version, reload]);

  const markers = useMemo<Marker[]>(() => {
    if (!order) return [];
    return [
      { id: 'pickup', at: order.pickup.location, icon: '🍳', label: order.pickup.name },
      { id: 'home', at: order.delivery.location, icon: '🏠', label: 'Delivery address' },
      ...(tracking?.rider_location
        ? [{ id: 'rider', at: tracking.rider_location, icon: '🛵', label: 'Rider', faded: !tracking.rider_online }]
        : []),
    ];
  }, [order, tracking]);

  if (!order || !tracking) return <section><button className="link" onClick={onBack}>← Back</button><ErrorText>{error}</ErrorText></section>;
  const reached = steps.findIndex(([s]) => s === tracking.status);
  const act = (path: string, body?: object) => action.run(async () => { await api('POST', path, body); await reload(); });
  return (
    <div className="columns">
      <section>
        <button className="link" onClick={onBack}>← Back</button>
        <div className="row"><h2>{headline(order, tracking)}</h2>{!live && <Badge icon="↻" tone="warning">Reconnecting</Badge>}</div>
        {tracking.deliveries_before_yours ? <p className="muted">The rider has another delivery on the way to you.</p> : null}
        {tracking.status !== 'CANCELLED' && (
          <ol className="steps">
            {steps.map(([status, label], i) => (
              <li key={status} className={i <= reached ? 'done' : ''} aria-current={i === reached ? 'step' : undefined}>{label}</li>
            ))}
          </ol>
        )}
        <Map markers={markers} />
        <div className="card stack">
          <span className="row"><strong>{order.pickup.name}</strong><span className="muted">{shortId(order.id)}</span></span>
          <span className="row"><Items order={order} /><strong>{rupees(order.total)}</strong></span>
          <span className="muted">Promised by {clock(order.promised_at)}. Arrival times are estimates.</span>
          <ErrorText>{action.error}</ErrorText>
          <span className="buttons">
            {tracking.status === 'PLACED' && order.payment_status === 'PENDING' && (
              <button className="primary" disabled={action.busy} onClick={() => act(`/payments/orders/${id}/pay`)}>Pay {rupees(order.total)} (simulated)</button>
            )}
            {(tracking.status === 'PLACED' || tracking.status === 'ACCEPTED') && (
              <button disabled={action.busy} onClick={() => act(`/orders/${id}/status`, { status: 'CANCELLED' })}>Cancel order</button>
            )}
          </span>
        </div>
      </section>
      <Support orderId={id} />
    </div>
  );
}

function Support({ orderId }: { orderId: string }) {
  const [log, setLog] = useState<{ question: string; answer: string }[]>([]);
  const [text, setText] = useState('');
  const { busy, error, run } = useAction();
  const ask = (question: string) =>
    run(async () => {
      const { answer } = await api<{ answer: string }>('POST', '/support/ask', { question, order_id: orderId });
      setLog((l) => [...l, { question, answer }]);
      setText('');
    });
  const submit = (e: FormEvent) => { e.preventDefault(); if (text.trim()) void ask(text); };
  return (
    <section>
      <h2>Need help?</h2>
      <div className="card stack">
        <div className="chat" aria-live="polite">
          {log.map((entry, i) => <div key={i}><p className="asked">{entry.question}</p><p className="answered">{entry.answer}</p></div>)}
          {log.length === 0 && <p className="muted">Ask about this order.</p>}
        </div>
        <span className="buttons">
          {['Where is my order?', 'Why is it late?'].map((q) => <button key={q} disabled={busy} onClick={() => ask(q)}>{q}</button>)}
        </span>
        <form className="row" onSubmit={submit}>
          <input aria-label="Your question" value={text} maxLength={500} placeholder="Type a question" onChange={(e) => setText(e.target.value)} />
          <button className="primary" disabled={busy || !text.trim()}>Ask</button>
        </form>
        <ErrorText>{error}</ErrorText>
      </div>
    </section>
  );
}
