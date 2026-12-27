import { api } from '../shared/api';
import { Link } from '../shared/router';
import { BarList, Stat } from '../shared/stats';
import { Badge, Empty, ErrorText, Skeleton, StatusBadge, dayAndTime, kilometres, plural, shortId, usePolling } from '../shared/ui';
import { Table, offerBadge, reasonText, wait } from './shared';
import type { DelayReport, Offer, Stats } from './shared';

export function Dispatch({ source }: { source: string }) {
  const stats = usePolling(() => api<Stats>('GET', `/admin/stats?${source}`), 5000, [source]);
  const { data, error } = usePolling(() => api<{ offers: Offer[] }>('GET', `/admin/offers?${source}`), 5000, [source]);
  const o = stats.data?.offers;
  return (
    <>
      <ErrorText>{stats.error ?? error}</ErrorText>
      {o && (
        <div className="tiles">
          <Stat label="Accepted" value={o.accepted} note="Last 24 hours" />
          <Stat label="Declined" value={o.rejected} />
          <Stat label="Expired" value={o.expired} note="No answer in time" />
          <Stat label="Shared trips" value={o.batched} note="Accepted with another order" />
          <Stat label="Average time to assign" value={stats.data!.average_assign_seconds === null ? '–' : wait(stats.data!.average_assign_seconds)} />
        </div>
      )}
      {!data && !error && <Skeleton rows={5} height={46} />}
      {data?.offers.length === 0 && <Empty title="No offers yet">They start when a restaurant marks an order ready.</Empty>}
      {data && data.offers.length > 0 && (
        <><h2>Latest offers</h2>
          <Table head={['Time', 'Order', 'Offered to', '#Distance', 'Answer', 'Trip']}>
            {data.offers.map((f) => {
              const [icon, tone, label] = offerBadge[f.status];
              return (
                <tr key={f.offer_id}><td>{dayAndTime(f.created_at)}</td><td><Link to={`/admin/orders/${f.order_id}`}>{shortId(f.order_id)}</Link></td><td>{f.rider_name}</td>
                  <td className="number">{kilometres(f.distance_m)}</td><td><Badge icon={icon} tone={tone}>{label}</Badge></td><td>{f.batched ? 'Shared' : 'Single'}</td></tr>
              );
            })}
          </Table></>
      )}
    </>
  );
}

export function Delays({ source }: { source: string }) {
  const { data, error } = usePolling(() => api<DelayReport>('GET', `/admin/delays?${source}`), 10_000, [source]);
  if (!data) return error ? <ErrorText>{error}</ErrorText> : <Skeleton />;
  if (data.late_orders === 0) return <Empty title="No late orders in the last 24 hours" />;
  const reasons = Object.entries(data.by_reason).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <ErrorText>{error}</ErrorText>
      <section className="card stack"><h2>{plural(data.late_orders, 'late order')}, by main cause</h2><BarList items={reasons.map(([r, n]) => [reasonText[r] ?? r, n])} /></section>
      <Table head={['Order', 'Status', 'Promised by', '#Late by', 'Main cause']}>
        {data.orders.slice(0, 100).map((o) => (
          <tr key={o.order_id}><td><Link to={`/admin/orders/${o.order_id}`}>{shortId(o.order_id)}</Link></td><td><StatusBadge status={o.status} /></td><td>{dayAndTime(o.promised_at)}</td>
            <td className="number">{wait(o.minutes_late * 60)}</td><td>{reasonText[o.reason]}</td></tr>
        ))}
      </Table>
    </>
  );
}
