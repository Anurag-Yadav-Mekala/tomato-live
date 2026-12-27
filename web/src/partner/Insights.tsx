import { api } from '../shared/api';
import { BarList, Stat } from '../shared/stats';
import { Empty, ErrorText, Skeleton, rupees, usePolling } from '../shared/ui';

type Summary = { orders: number; delivered: number; cancelled: number; sales: number; average_prep_minutes: number | null; top_items: { name: string; quantity: number }[] };

export function Insights({ id }: { id: string }) {
  const { data, error } = usePolling(() => api<Summary>('GET', `/restaurants/${id}/summary`), 30_000);
  if (!data) return error ? <ErrorText>{error}</ErrorText> : <Skeleton rows={2} />;
  return (
    <>
      <p className="muted">The last 24 hours.</p>
      <div className="tiles">
        <Stat label="Sales" value={rupees(data.sales)} note="Paid and not cancelled" />
        <Stat label="Orders" value={data.orders} />
        <Stat label="Delivered" value={data.delivered} />
        <Stat label="Cancelled" value={data.cancelled} />
        <Stat label="Average cooking time" value={data.average_prep_minutes === null ? '–' : `${data.average_prep_minutes} min`} note="From accepted to ready" />
      </div>
      <section className="card stack">
        <h2>Best sellers</h2>
        {data.top_items.length === 0 ? <Empty title="Nothing sold in the last 24 hours" /> : <BarList items={data.top_items.map((i) => [i.name, i.quantity])} />}
      </section>
    </>
  );
}
