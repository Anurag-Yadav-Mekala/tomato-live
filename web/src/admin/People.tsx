import { api } from '../shared/api';
import type { Rider } from '../shared/types';
import { Badge, Empty, ErrorText, Skeleton, ago, rupees, usePolling } from '../shared/ui';
import { Table } from './shared';

type Row = {
  id: string; name: string; address: string; phone: string | null; is_open: boolean; prep_minutes: number; to_accept: number; preparing: number; ready: number;
  orders_today: number; cancelled_today: number; sales_today: number; average_prep_minutes: number | null;
};

export function Restaurants() {
  const { data, error } = usePolling(() => api<{ restaurants: Row[] }>('GET', '/admin/restaurants'), 8000);
  return (
    <>
      <p className="muted">Orders in the kitchen now, and the last 24 hours.</p>
      <ErrorText>{error}</ErrorText>
      {!data && !error && <Skeleton rows={6} height={46} />}
      {data?.restaurants.length === 0 && <Empty title="No restaurants have joined yet" />}
      {data && data.restaurants.length > 0 && (
        <Table head={['Restaurant', 'State', '#To accept', '#Preparing', '#Ready', '#Orders', '#Cancelled', '#Sales', '#Cooking time']}>
          {data.restaurants.map((r) => (
            <tr key={r.id}>
              <td><strong>{r.name}</strong><small className="cell-note">{r.phone ?? r.address}</small></td>
              <td><Badge tone={r.is_open ? 'good' : 'neutral'}>{r.is_open ? 'Open' : 'Closed'}</Badge></td>
              <td className="number">{r.to_accept}</td><td className="number">{r.preparing}</td><td className="number">{r.ready}</td>
              <td className="number">{r.orders_today}</td><td className="number">{r.cancelled_today}</td><td className="number">{rupees(r.sales_today)}</td>
              <td className="number">{r.average_prep_minutes === null ? '–' : `${r.average_prep_minutes} min`}<small className="cell-note">usual {r.prep_minutes}</small></td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

export function Riders({ source }: { source: string }) {
  const { data, error } = usePolling(() => api<{ riders: Rider[] }>('GET', `/riders?${source}`), 5000, [source]);
  const list = data?.riders.toSorted((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
  return (
    <>
      <ErrorText>{error}</ErrorText>
      {!data && !error && <Skeleton rows={6} height={46} />}
      {list?.length === 0 && <Empty title="No riders have joined yet" />}
      {list && list.length > 0 && (
        <Table head={['Rider', 'State', 'Last seen', 'Vehicle', '#Carrying', '#Offered', '#Capacity']}>
          {list.map((r) => (
            <tr key={r.id}>
              <td><strong>{r.name}</strong><small className="cell-note">{r.phone ?? 'No phone number'}</small></td>
              <td><Badge tone={r.online ? 'good' : 'neutral'}>{r.online ? 'Online' : 'Offline'}</Badge></td><td>{r.last_seen ? ago(r.last_seen) : 'Never'}</td>
              <td>{r.vehicle_type ? <span className="capital">{r.vehicle_type}</span> : '–'}<small className="cell-note">{r.vehicle_number}</small></td>
              <td className="number">{r.active_orders}</td><td className="number">{r.reserved_slots}</td><td className="number">{r.capacity}</td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
