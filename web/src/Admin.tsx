import { useState } from 'react';
import { api } from './api';
import type { Order, OrderStatus, Rider } from './types';
import { Badge, Empty, ErrorText, StatusBadge, clock, rupees, shortId, useAction, usePolling } from './ui';

type Stats = {
  orders: Record<OrderStatus, number>;
  waiting_for_rider: number;
  oldest_wait_seconds: number | null;
  riders_online: number;
  payments: { received: number; refunded: number };
  offers: { accepted: number; rejected: number; expired: number; batched: number };
  average_assign_seconds: number | null;
};
type Delays = {
  late_orders: number;
  by_reason: Record<string, number>;
  orders: { order_id: string; status: OrderStatus; minutes_late: number; reason: string }[];
};
type Offer = {
  offer_id: string; order_id: string; rider_name: string; distance_m: number; batched: boolean; created_at: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
};

const statuses: OrderStatus[] = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'];
const reasonText: Record<string, string> = {
  PAYMENT_PENDING: 'Slow payment', RESTAURANT_DELAY: 'Restaurant slow', NO_RIDER_AVAILABLE: 'No rider free',
  OFFERS_NOT_ACCEPTED: 'Riders did not accept', PICKUP_DELAY: 'Slow pickup', RIDER_OFFLINE: 'Rider offline', DELIVERY_DELAY: 'Slow delivery',
};
const offerBadge: Record<Offer['status'], [string, string, string]> = {
  PENDING: ['…', 'neutral', 'Waiting'], ACCEPTED: ['✓', 'good', 'Accepted'], REJECTED: ['✕', 'warning', 'Declined'],
  EXPIRED: ['⏱', 'warning', 'Expired'], CANCELLED: ['✕', 'neutral', 'Cancelled'],
};
const wait = (s: number) => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`);

export function Admin() {
  const [tab, setTab] = useState<'orders' | 'riders' | 'dispatch' | 'delays'>('orders');
  const stats = usePolling(() => api<Stats>('GET', '/admin/stats'), 5000);
  const s = stats.data;
  return (
    <section>
      <h2>Operations</h2>
      <p className="hint">Waiting orders and riders are live. Everything else covers the last 24 hours.</p>
      <ErrorText>{stats.error}</ErrorText>
      {s && (
        <div className="tiles">
          <Tile label="Waiting for a rider" value={s.waiting_for_rider} note={s.oldest_wait_seconds === null ? 'Nobody is waiting' : `Longest: ${wait(s.oldest_wait_seconds)}`} />
          <Tile label="Riders online" value={s.riders_online} />
          <Tile label="Average time to assign" value={s.average_assign_seconds === null ? '–' : wait(s.average_assign_seconds)} note="From ready to accepted" />
          <Tile label="Delivered" value={s.orders.DELIVERED} note={`${s.orders.CANCELLED} cancelled`} />
          <Tile label="Payments received" value={rupees(s.payments.received)} note={`${rupees(s.payments.refunded)} refunded`} />
          <Tile label="Offers accepted" value={s.offers.accepted} note={`${s.offers.rejected} declined, ${s.offers.expired} expired, ${s.offers.batched} batched`} />
        </div>
      )}
      <div className="tabs">
        {(['orders', 'riders', 'dispatch', 'delays'] as const).map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t[0]!.toUpperCase() + t.slice(1)}</button>
        ))}
      </div>
      {tab === 'orders' && <Orders counts={s?.orders} />}
      {tab === 'riders' && <Riders />}
      {tab === 'dispatch' && <Dispatch />}
      {tab === 'delays' && <DelayReport />}
    </section>
  );
}

const Tile = ({ label, value, note }: { label: string; value: string | number; note?: string }) => (
  <div className="card tile"><span className="muted">{label}</span><strong>{typeof value === 'number' ? value.toLocaleString('en-IN') : value}</strong><small className="muted">{note}</small></div>
);

function Orders({ counts }: { counts?: Stats['orders'] }) {
  const [status, setStatus] = useState<OrderStatus | ''>('');
  const { data, error, reload } = usePolling(() => api<{ orders: Order[] }>('GET', `/orders?limit=50${status && `&status=${status}`}`), 5000, [status]);
  const action = useAction();
  const cancel = (o: Order) => {
    if (!confirm(`Cancel order ${shortId(o.id)}? A paid order is refunded.`)) return;
    void action.run(async () => { await api('POST', `/orders/${o.id}/status`, { status: 'CANCELLED', reason: 'Cancelled by operations' }); await reload(); });
  };
  return (
    <>
      <label className="filter">Status
        <select value={status} onChange={(e) => setStatus(e.target.value as OrderStatus | '')}>
          <option value="">All</option>
          {statuses.map((x) => <option key={x} value={x}>{x.replace('_', ' ').toLowerCase()}{counts ? ` (${counts[x]})` : ''}</option>)}
        </select>
      </label>
      <ErrorText>{error ?? action.error}</ErrorText>
      {data?.orders.length === 0 && <Empty>No orders here.</Empty>}
      {data && data.orders.length > 0 && (
        <Table head={['Order', 'Restaurant', 'Placed', 'Status', 'Payment', 'Rider', 'Total', '']}>
          {data.orders.map((o) => (
            <tr key={o.id}>
              <td>{shortId(o.id)}</td><td>{o.pickup.name}</td><td>{clock(o.created_at)}</td><td><StatusBadge status={o.status} /></td>
              <td>{o.payment_status.toLowerCase()}</td>
              <td>{o.rider_id ? shortId(o.rider_id) : o.status === 'READY' ? o.dispatch_status.toLowerCase() : '–'}</td>
              <td className="number">{rupees(o.total)}</td>
              <td>{['PLACED', 'ACCEPTED', 'READY'].includes(o.status) && <button disabled={action.busy} onClick={() => cancel(o)}>Cancel</button>}</td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

function Riders() {
  const { data, error } = usePolling(() => api<{ riders: Rider[] }>('GET', '/riders'), 5000);
  return (
    <>
      <ErrorText>{error}</ErrorText>
      {data?.riders.length === 0 && <Empty>No riders have joined yet.</Empty>}
      {data && data.riders.length > 0 && (
        <Table head={['Rider', 'Name', 'Presence', 'Last seen', 'Carrying', 'Offered', 'Capacity']}>
          {data.riders.toSorted((a, b) => Number(b.online) - Number(a.online)).map((r) => (
            <tr key={r.id}>
              <td>{shortId(r.id)}</td><td>{r.name}</td>
              <td>{r.online ? <Badge icon="●" tone="good">Online</Badge> : <Badge icon="○" tone="neutral">Offline</Badge>}</td>
              <td>{r.last_seen ? clock(r.last_seen) : '–'}</td>
              <td className="number">{r.active_orders}</td><td className="number">{r.reserved_slots}</td><td className="number">{r.capacity}</td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

function Dispatch() {
  const { data, error } = usePolling(() => api<{ offers: Offer[] }>('GET', '/admin/offers'), 5000);
  return (
    <>
      <ErrorText>{error}</ErrorText>
      {data?.offers.length === 0 && <Empty>No offers yet. They start when a restaurant marks an order ready.</Empty>}
      {data && data.offers.length > 0 && (
        <Table head={['Time', 'Order', 'Offered to', 'Distance', 'Answer', 'Trip']}>
          {data.offers.map((o) => {
            const [icon, tone, label] = offerBadge[o.status];
            return (
              <tr key={o.offer_id}>
                <td>{clock(o.created_at)}</td><td>{shortId(o.order_id)}</td><td>{o.rider_name}</td>
                <td className="number">{(o.distance_m / 1000).toFixed(1)} km</td><td><Badge icon={icon} tone={tone}>{label}</Badge></td>
                <td>{o.batched ? 'Shared by 2 orders' : 'Single'}</td>
              </tr>
            );
          })}
        </Table>
      )}
    </>
  );
}

function DelayReport() {
  const { data, error } = usePolling(() => api<Delays>('GET', '/admin/delays'), 10_000);
  if (!data) return <ErrorText>{error}</ErrorText>;
  if (data.late_orders === 0) return <Empty>No late orders in the last 24 hours.</Empty>;
  const reasons = Object.entries(data.by_reason).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const most = reasons[0]![1];
  return (
    <>
      <ErrorText>{error}</ErrorText>
      <h3>{data.late_orders} late {data.late_orders === 1 ? 'order' : 'orders'}, by main cause</h3>
      <dl className="bars">
        {reasons.map(([reason, n]) => (
          <div key={reason} title={`${reasonText[reason]}: ${n} of ${data.late_orders}`}>
            <dt>{reasonText[reason]}</dt><dd><i style={{ width: `${(n / most) * 100}%` }} /><span>{n}</span></dd>
          </div>
        ))}
      </dl>
      <Table head={['Order', 'Status', 'Late by', 'Main cause']}>
        {data.orders.slice(0, 50).map((o) => (
          <tr key={o.order_id}><td>{shortId(o.order_id)}</td><td><StatusBadge status={o.status} /></td><td className="number">{wait(o.minutes_late * 60)}</td><td>{reasonText[o.reason]}</td></tr>
        ))}
      </Table>
    </>
  );
}

const Table = ({ head, children }: { head: string[]; children: React.ReactNode }) => (
  <div className="scroll"><table><thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
);
