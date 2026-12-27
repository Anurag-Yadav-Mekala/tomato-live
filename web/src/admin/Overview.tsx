import { api } from '../shared/api';
import { Link } from '../shared/router';
import { BarList, Stat } from '../shared/stats';
import { ErrorText, Skeleton, plural, rupees, statusLabel, usePolling } from '../shared/ui';
import { HourChart } from './HourChart';
import { reasonText, statuses, wait } from './shared';
import type { DelayReport, Stats } from './shared';

type Trends = { hours: { start: string; orders: number; delivered: number; average_assign_seconds: number | null }[] };

export function Overview({ source }: { source: string }) {
  const stats = usePolling(() => api<Stats>('GET', `/admin/stats?${source}`), 5000, [source]);
  const trends = usePolling(() => api<Trends>('GET', `/admin/trends?${source}`), 30_000, [source]);
  const delays = usePolling(() => api<DelayReport>('GET', `/admin/delays?${source}`), 30_000, [source]);
  const s = stats.data;
  const answered = s ? s.offers.accepted + s.offers.rejected + s.offers.expired : 0;
  const reasons = Object.entries(delays.data?.by_reason ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <ErrorText>{stats.error ?? trends.error ?? delays.error}</ErrorText>
      <p className="muted">Waiting orders and riders are live. Everything else covers the last 24 hours.</p>
      {!s && !stats.error && <Skeleton rows={2} />}
      {s && (
        <div className="tiles">
          <Stat label="Waiting for a rider" value={s.waiting_for_rider} alert={(s.oldest_wait_seconds ?? 0) > 300} note={s.oldest_wait_seconds === null ? 'Nobody is waiting' : `Longest: ${wait(s.oldest_wait_seconds)}`} />
          <Stat label="Riders online" value={s.riders_online} />
          <Stat label="Average time to assign" value={s.average_assign_seconds === null ? '–' : wait(s.average_assign_seconds)} note="From ready to accepted" />
          <Stat label="Payments received" value={rupees(s.payments.received)} note={`${rupees(s.payments.refunded)} refunded`} />
          <Stat label="Offers accepted" value={answered ? `${Math.round((s.offers.accepted / answered) * 100)}%` : '–'} note={`${s.offers.accepted} of ${plural(answered, 'answered offer')}`} />
          <Stat label="Late orders" value={delays.data?.late_orders ?? '–'} note={<Link to="/admin/delays">See the causes</Link>} />
        </div>
      )}
      {trends.data && (
        <div className="panels">
          <HourChart title="Orders by hour" hours={trends.data.hours.map((h) => ({ start: h.start, value: h.orders }))} format={(n) => plural(n, 'order')} />
          <HourChart title="Average time to assign" hours={trends.data.hours.map((h) => ({ start: h.start, value: h.average_assign_seconds }))} format={wait} />
        </div>
      )}
      <div className="panels">
        {s && <section className="card stack"><h2>Orders by status</h2>
          {statuses.some((x) => s.orders[x] > 0) ? <BarList items={statuses.map((x) => [statusLabel(x), s.orders[x]])} /> : <p className="muted">No orders in the last 24 hours.</p>}</section>}
        {delays.data && <section className="card stack"><h2>Why orders were late</h2>
          {reasons.length ? <BarList items={reasons.map(([r, n]) => [reasonText[r] ?? r, n])} /> : <p className="muted">No late orders in the last 24 hours.</p>}</section>}
      </div>
    </>
  );
}
