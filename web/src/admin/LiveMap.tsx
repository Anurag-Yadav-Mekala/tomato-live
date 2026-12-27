import { useMemo } from 'react';
import { api } from '../shared/api';
import { Map } from '../shared/Map';
import type { Marker } from '../shared/Map';
import { Link, navigate } from '../shared/router';
import type { Order, Rider } from '../shared/types';
import { ErrorText, StatusBadge, plural, shortId, usePolling } from '../shared/ui';

/** Riders who are online, with the restaurant and customer of every running order. */
export function LiveMap({ source }: { source: string }) {
  const riders = usePolling(() => api<{ riders: Rider[] }>('GET', `/riders?${source}`), 4000, [source]);
  const orders = usePolling(() => api<{ orders: Order[] }>('GET', `/orders?scope=active&limit=200&${source}`), 6000, [source]);
  const online = useMemo(() => (riders.data?.riders ?? []).filter((r) => r.online && r.location), [riders.data]);
  const running = useMemo(() => orders.data?.orders ?? [], [orders.data]);
  const markers = useMemo<Marker[]>(() => [
    ...new globalThis.Map(running.map((o) => [o.restaurant_id, { id: `r:${o.restaurant_id}`, at: o.pickup.location, kind: 'restaurant' as const, label: o.pickup.name }])).values(),
    ...running.map((o) => ({ id: `o:${o.id}`, at: o.delivery.location, kind: 'home' as const, label: `Order ${shortId(o.id)} for ${o.customer.name}` })),
    ...online.map((r) => ({ id: `d:${r.id}`, at: r.location!, kind: 'rider' as const, label: `${r.name}, carrying ${r.active_orders} of ${r.capacity}` })),
  ], [online, running]);
  return (
    <>
      <ErrorText>{riders.error ?? orders.error}</ErrorText>
      <div className="live-map">
        <Map markers={markers} onSelect={(id) => { if (id.startsWith('o:')) navigate(`/admin/orders/${id.slice(2)}`); }} />
        <aside className="card stack">
          <div><h2>{plural(running.length, 'running order')}</h2><p className="muted">{plural(online.length, 'rider')} online</p></div>
          <ul>{running.map((o) => (
            <li key={o.id}><Link to={`/admin/orders/${o.id}`}><span><strong>{shortId(o.id)}</strong><small className="muted">{o.pickup.name}{o.rider && `, ${o.rider.name}`}</small></span><StatusBadge status={o.status} /></Link></li>
          ))}</ul>
        </aside>
      </div>
    </>
  );
}
