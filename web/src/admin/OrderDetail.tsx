import { useMemo } from 'react';
import { api } from '../shared/api';
import { Map } from '../shared/Map';
import type { Marker } from '../shared/Map';
import { Link } from '../shared/router';
import type { Order, Rider } from '../shared/types';
import { ConfirmButton, ErrorText, Skeleton, StatusBadge, dayAndTime, rupees, shortId, statusLabel, toast, usePolling } from '../shared/ui';
import { paymentText } from './Orders';

const who = { customer: 'the customer', restaurant: 'the restaurant', rider: 'the rider', admin: 'operations' };

export function OrderDetail({ id }: { id: string }) {
  const { data: o, error, reload } = usePolling(() => api<Order>('GET', `/orders/${id}`), 6000);
  const riderId = o?.status === 'READY' || o?.status === 'PICKED_UP' ? o.rider_id : null;
  const rider = usePolling(async () => (riderId ? api<Rider>('GET', `/riders/${riderId}`) : null), 4000, [riderId]);
  const markers = useMemo<Marker[]>(() => (o ? [
    { id: 'from', at: o.pickup.location, kind: 'restaurant', label: o.pickup.name }, { id: 'to', at: o.delivery.location, kind: 'home', label: o.customer.name },
    ...(rider.data?.location ? [{ id: 'rider', at: rider.data.location, kind: 'rider' as const, label: rider.data.name, faded: !rider.data.online }] : []),
  ] : []), [o, rider.data]);
  if (!o) return error ? <ErrorText>{error}</ErrorText> : <Skeleton />;
  const cancel = async () => {
    await api('POST', `/orders/${id}/status`, { status: 'CANCELLED', reason: 'Cancelled by operations' });
    await reload();
    toast('The order is cancelled', 'good');
  };
  return (
    <>
      <div className="toolbar">
        <h2>{shortId(o.id)}</h2><StatusBadge status={o.status} /><span className="muted">Placed {dayAndTime(o.created_at)}, promised by {dayAndTime(o.promised_at)}</span>
        {['PLACED', 'ACCEPTED', 'READY'].includes(o.status) && (
          <ConfirmButton className="btn small push" title={`Cancel ${shortId(o.id)}?`} action="Cancel order" onConfirm={cancel}
            text={o.payment_status === 'PAID' ? `${o.customer.name} gets ${rupees(o.total)} back.` : 'It has not been paid.'}>Cancel order</ConfirmButton>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="panels">
        <section className="card stack">
          <h2>Details</h2>
          <dl className="facts">
            <dt>Restaurant</dt><dd>{o.pickup.name}<small>{o.pickup.address}</small>{o.restaurant.phone && <small>{o.restaurant.phone}</small>}</dd>
            <dt>Customer</dt><dd>{o.customer.name}<small>{o.delivery.address ?? 'Address on the map'}</small>{o.customer.phone && <small>{o.customer.phone}</small>}</dd>
            <dt>Rider</dt><dd>{o.rider ? <>{o.rider.name}<small>{[o.rider.vehicle_type, o.rider.vehicle_number, o.rider.phone].filter(Boolean).join(', ')}</small></> : 'Not assigned'}</dd>
            <dt>Payment</dt><dd>{paymentText[o.payment_status]}</dd>
            {o.note && <><dt>Note</dt><dd>{o.note}</dd></>}
          </dl>
          <ul className="stack">{o.items.map((i) => <li key={i.menu_item_id} className="row"><span>{i.quantity} × {i.name}</span><span>{rupees(i.unit_price * i.quantity)}</span></li>)}</ul>
          <div className="row"><strong>Total</strong><strong>{rupees(o.total)}</strong></div>
        </section>
        <div className="stack">
          <Map markers={markers} className="order-map" />
          <section className="card stack"><h2>What happened</h2>
            <ul className="stack">{o.history?.map((h) => <li key={h.to} className="row"><span>{statusLabel(h.to)} <span className="muted">by {who[h.by]}{h.reason && `: ${h.reason}`}</span></span><span className="muted">{dayAndTime(h.at)}</span></li>)}</ul>
          </section>
        </div>
      </div>
      <p><Link to="/admin/orders">All orders</Link></p>
    </>
  );
}
