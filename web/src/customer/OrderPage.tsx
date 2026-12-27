import { ArrowLeft, Bike, Check, MessageCircleQuestion, Phone, RotateCcw, SendHorizontal, WifiOff } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { api, trackOrder } from '../shared/api';
import { Map } from '../shared/Map';
import type { Marker } from '../shared/Map';
import { Link } from '../shared/router';
import type { Order, OrderStatus, Tracking } from '../shared/types';
import { Badge, ConfirmButton, ErrorText, Initials, Skeleton, clock, dayAndTime, minutes, plural, rupees, shortId, useAction, usePolling } from '../shared/ui';
import { reorder } from './Orders';

const steps: [OrderStatus, string][] = [
  ['PLACED', 'Order placed'], ['ACCEPTED', 'Being prepared'], ['READY', 'Food ready'], ['PICKED_UP', 'On the way'], ['DELIVERED', 'Delivered'],
];

function headline(order: Order, t: Tracking): [string, string] {
  if (t.status === 'CANCELLED') return ['Order cancelled', order.payment_status === 'REFUNDED' ? 'Your payment has been refunded.' : 'You have not been charged.'];
  if (t.status === 'DELIVERED') return ['Delivered', 'Enjoy your meal!'];
  if (order.payment_status === 'PENDING') return ['Waiting for payment', 'The restaurant starts once you have paid.'];
  const later = t.deliveries_before_yours ? ` Your rider has ${plural(t.deliveries_before_yours, 'delivery', 'deliveries')} before yours.` : '';
  if (t.eta_seconds !== null) return [`Arriving in about ${minutes(t.eta_seconds)}`, (t.status === 'PICKED_UP' ? 'Your rider has your food.' : 'Your rider is going to the restaurant.') + later];
  if (t.eta_unavailable_reason === 'RIDER_OFFLINE') return ['We lost contact with your rider', 'The map shows where they were last seen.'];
  if (t.eta_unavailable_reason === 'FINDING_RIDER') return ['Finding you a rider', 'Your food is ready. We are asking the nearest rider first.'];
  return t.status === 'PLACED'
    ? ['Waiting for the restaurant', `${order.pickup.name} has your order and will confirm it soon.`]
    : ['Your food is being prepared', `Promised by ${clock(order.promised_at)}.`];
}

export function OrderPage({ id }: { id: string }) {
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
      { id: 'pickup', at: order.pickup.location, kind: 'restaurant', label: order.pickup.name },
      { id: 'home', at: order.delivery.location, kind: 'home', label: 'Your address' },
      ...(tracking?.rider_location
        ? [{ id: 'rider', at: tracking.rider_location, kind: 'rider' as const, label: 'Your rider', faded: !tracking.rider_online }] : []),
    ];
  }, [order, tracking]);
  const line = useMemo(() => {
    if (!order || !tracking || tracking.status === 'DELIVERED' || tracking.status === 'CANCELLED') return undefined;
    const rider = tracking.rider_location;
    if (tracking.status === 'PICKED_UP') return rider ? [rider, order.delivery.location] : undefined;
    return [...(rider ? [rider] : []), order.pickup.location, order.delivery.location];
  }, [order, tracking]);

  const back = <Link to="/orders" className="link"><ArrowLeft />Your orders</Link>;
  if (!order || !tracking) return <>{back}{error ? <ErrorText>{error}</ErrorText> : <Skeleton rows={3} height={150} />}</>;
  const [title, text] = headline(order, tracking);
  const reached = steps.findIndex(([s]) => s === tracking.status);
  const finished = tracking.status === 'DELIVERED' || tracking.status === 'CANCELLED';
  const cancellable = tracking.status === 'PLACED' || tracking.status === 'ACCEPTED';
  const timeOf = (status: OrderStatus) => order.history?.find((h) => h.to === status)?.at;
  const reason = order.history?.find((h) => h.to === 'CANCELLED')?.reason;
  return (
    <>
      {back}
      <div className="track">
        <div className="stack">
          <div className="track-head" aria-live="polite">
            <h1>{title}</h1>
            <p>{text}{reason && ` Reason: ${reason}.`}</p>
            {!live && !finished && <Badge icon={WifiOff} tone="warning">Reconnecting</Badge>}
          </div>
          {tracking.status === 'PLACED' && order.payment_status === 'PENDING' && (
            <button className="btn primary" disabled={action.busy} onClick={() => action.run(async () => { await api('POST', `/payments/orders/${id}/pay`); await reload(); })}>
              Pay {rupees(order.total)} (simulated)
            </button>
          )}
          {!finished && <Map markers={markers} line={line} className="track-map" />}
          {order.rider && !finished && (
            <div className="card row">
              <span className="row start"><Initials name={order.rider.name} /><span><strong>{order.rider.name}</strong><br /><small className="muted row start"><Bike />{[order.rider.vehicle_type, order.rider.vehicle_number].filter(Boolean).join(' · ') || 'Your rider'}</small></span></span>
              {order.rider.phone && <a className="btn small" href={`tel:${order.rider.phone.replaceAll(' ', '')}`}><Phone />Call</a>}
            </div>
          )}
          {tracking.status !== 'CANCELLED' && (
            <ol className="timeline card">
              {steps.map(([status, label], i) => (
                <li key={status} className={i <= reached ? 'done' : ''} aria-current={i === reached ? 'step' : undefined}>
                  <i>{i <= reached && <Check />}</i><span>{label}</span>{timeOf(status) && <small className="muted">{clock(timeOf(status)!)}</small>}
                </li>
              ))}
            </ol>
          )}
        </div>
        <div className="stack">
          <section className="card stack">
            <div className="row"><h2>{order.pickup.name}</h2><span className="muted">{shortId(order.id)}</span></div>
            <ul className="basket-lines">{order.items.map((i) => <li key={i.menu_item_id}><span className="grow">{i.quantity} × {i.name}</span><span className="number">{rupees(i.unit_price * i.quantity)}</span></li>)}</ul>
            <div className="row total"><span>Total {order.payment_status === 'PAID' ? 'paid' : order.payment_status === 'REFUNDED' ? 'refunded' : 'to pay'}</span><strong>{rupees(order.total)}</strong></div>
            <p className="muted">To {order.delivery.address ?? 'your address'}<br />Ordered {dayAndTime(order.created_at)}{order.note && <><br />Note: {order.note}</>}</p>
            <ErrorText>{action.error}</ErrorText>
            <span className="buttons">
              {order.restaurant.phone && !finished && <a className="btn small" href={`tel:${order.restaurant.phone.replaceAll(' ', '')}`}><Phone />Call the restaurant</a>}
              {cancellable && (
                <ConfirmButton className="btn small" title="Cancel this order?" action="Cancel order"
                  text={order.payment_status === 'PAID' ? `${rupees(order.total)} is refunded at once.` : 'You have not paid yet, so nothing is charged.'}
                  onConfirm={async () => { await api('POST', `/orders/${id}/status`, { status: 'CANCELLED', reason: 'Cancelled by the customer' }); await reload(); }}>
                  Cancel order
                </ConfirmButton>
              )}
              {finished && <button className="btn primary small" disabled={action.busy} onClick={() => action.run(() => reorder(order))}><RotateCcw />Order again</button>}
            </span>
          </section>
          <Support orderId={id} />
        </div>
      </div>
    </>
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
  const submit = (e: FormEvent) => { e.preventDefault(); if (text.trim()) void ask(text.trim()); };
  return (
    <section className="card stack">
      <h2 className="row start"><MessageCircleQuestion />Need help?</h2>
      <div className="chat" aria-live="polite">
        {log.map((entry, i) => <div key={i} className="stack"><p className="asked">{entry.question}</p><p className="answered">{entry.answer}</p></div>)}
        {log.length === 0 && <p className="muted">Our assistant answers from your order's live details.</p>}
      </div>
      <div className="chips">
        {['Where is my order?', 'Why is it late?', 'Can I cancel?'].map((q) => <button key={q} className="chip" disabled={busy} onClick={() => ask(q)}>{q}</button>)}
      </div>
      <form className="row" onSubmit={submit}>
        <input aria-label="Your question" value={text} maxLength={500} placeholder="Type a question" onChange={(e) => setText(e.target.value)} />
        <button className="btn primary" aria-label="Ask" disabled={busy || !text.trim()}><SendHorizontal /></button>
      </form>
      <ErrorText>{error}</ErrorText>
    </section>
  );
}
