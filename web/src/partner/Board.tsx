import { Bike, ChefHat, Clock3, MessageSquareText, PackageCheck, Phone, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { api } from '../shared/api';
import type { Order } from '../shared/types';
import { Badge, ConfirmButton, Empty, ErrorText, Skeleton, ago, clock, rupees, shortId, useAction, useNow } from '../shared/ui';

type Orders = { data?: { orders: Order[] }; error?: string; reload: () => Promise<void> };

const columns: { title: string; empty: string; shows: (o: Order) => boolean }[] = [
  { title: 'New', empty: 'New paid orders appear here with a sound.', shows: (o) => o.status === 'PLACED' && o.payment_status === 'PAID' },
  { title: 'Preparing', empty: 'Orders you accept move here.', shows: (o) => o.status === 'ACCEPTED' },
  { title: 'Ready', empty: 'Finished food waits here for its rider.', shows: (o) => o.status === 'READY' },
  { title: 'Picked up', empty: 'On the way to the customer.', shows: (o) => o.status === 'PICKED_UP' },
];

export function Board({ orders, prepMinutes }: { orders: Orders; prepMinutes: number }) {
  const { data, error, reload } = orders;
  const list = data?.orders.toSorted((a, b) => a.created_at.localeCompare(b.created_at));
  return (
    <>
      <ErrorText>{error}</ErrorText>
      {!list && !error && <Skeleton />}
      {list && (
        <div className="board">
          {columns.map(({ title, empty, shows }) => {
            const mine = list.filter(shows);
            return (
              <section key={title} aria-label={title}>
                <h2>{title}<span>{mine.length}</span></h2>
                {mine.length === 0 && <p className="board-empty">{empty}</p>}
                {mine.map((o) => <Ticket key={o.id} order={o} prepMinutes={prepMinutes} onDone={reload} />)}
              </section>
            );
          })}
        </div>
      )}
      {list?.length === 0 && <Empty icon={ChefHat} title="No orders right now">Keep this page open. You will hear a sound when one arrives.</Empty>}
    </>
  );
}

function Ticket({ order: o, prepMinutes, onDone }: { order: Order; prepMinutes: number; onDone: () => Promise<void> }) {
  const { busy, error, run } = useAction();
  const move = (status: string, reason?: string) => async () => { await api('POST', `/orders/${o.id}/status`, { status, ...(reason && { reason }) }); await onDone(); };
  return (
    <article className={o.status === 'PLACED' ? 'ticket new' : 'ticket'}>
      <div className="row"><strong className="ticket-id">{shortId(o.id)}</strong><State order={o} prepMinutes={prepMinutes} /></div>
      <ul>{o.items.map((i) => <li key={i.menu_item_id}><b>{i.quantity} ×</b> {i.name}</li>)}</ul>
      {o.note && <p className="ticket-note"><MessageSquareText />{o.note}</p>}
      <div className="row muted"><span>{o.customer.name.split(' ')[0]} · {ago(o.created_at)}</span><strong>{rupees(o.total)}</strong></div>
      <ErrorText>{error}</ErrorText>
      <div className="buttons">
        {o.status === 'PLACED' && <button className="btn leaf small" disabled={busy} onClick={() => run(move('ACCEPTED'))}>Accept</button>}
        {o.status === 'ACCEPTED' && <button className="btn leaf small" disabled={busy} onClick={() => run(move('READY'))}><PackageCheck />Food is ready</button>}
        {o.customer.phone && o.status !== 'PICKED_UP' && <a className="btn small" aria-label={`Call ${o.customer.name}`} href={`tel:${o.customer.phone.replaceAll(' ', '')}`}><Phone /></a>}
        {o.status !== 'PICKED_UP' && (
          <ConfirmButton className="btn quiet small" title={o.status === 'PLACED' ? `Decline ${shortId(o.id)}?` : `Cancel ${shortId(o.id)}?`}
            text={`${o.customer.name} gets ${rupees(o.total)} back.`} action={o.status === 'PLACED' ? 'Decline order' : 'Cancel order'}
            onConfirm={move('CANCELLED', o.status === 'PLACED' ? 'The restaurant could not take the order' : 'Cancelled by the restaurant')}>
            {o.status === 'PLACED' ? 'Decline' : 'Cancel'}
          </ConfirmButton>
        )}
      </div>
    </article>
  );
}

/** The timer counts from the moment the order was accepted, against the restaurant's own cooking time. */
function State({ order: o, prepMinutes }: { order: Order; prepMinutes: number }) {
  const now = useNow();
  if (o.status === 'PLACED') {
    const waited = Math.floor((now - Date.parse(o.created_at)) / 60_000);
    return <Badge icon={Clock3} tone="warning">{waited < 1 ? 'Just in' : `Waiting ${waited} min`}</Badge>;
  }
  if (o.status === 'ACCEPTED') {
    const left = Math.round((Date.parse(o.accepted_at ?? o.updated_at) + prepMinutes * 60_000 - now) / 1000);
    const text = `${Math.floor(Math.abs(left) / 60)}:${String(Math.abs(left) % 60).padStart(2, '0')}`;
    return <Badge icon={Clock3} tone={left < 0 ? 'bad' : left < 120 ? 'warning' : 'info'}>{left < 0 ? `${text} over` : `${text} left`}</Badge>;
  }
  if (o.status === 'READY') return o.rider ? <Badge icon={Bike} tone="good">{o.rider.name.split(' ')[0]} is coming</Badge> : <Badge icon={Search} tone="warning">Finding a rider</Badge>;
  return <Rider>{o.rider?.name.split(' ')[0]}, due {clock(o.promised_at)}</Rider>;
}
const Rider = ({ children }: { children: ReactNode }) => <Badge icon={Bike} tone="info">{children}</Badge>;
