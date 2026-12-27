import { Search } from 'lucide-react';
import { useState } from 'react';
import { api } from '../shared/api';
import { Link, navigate } from '../shared/router';
import type { Order, OrderStatus } from '../shared/types';
import { Empty, ErrorText, Skeleton, StatusBadge, dayAndTime, rupees, shortId, statusLabel, usePolling } from '../shared/ui';
import { Table, statuses } from './shared';

export function Orders({ source }: { source: string }) {
  const [status, setStatus] = useState<OrderStatus | ''>('');
  const [text, setText] = useState('');
  const { data, error } = usePolling(() => api<{ orders: Order[] }>('GET', `/orders?limit=200&${source}${status && `&status=${status}`}`), 6000, [status, source]);
  const words = text.trim().toLowerCase().replace(/^#/, '');
  const list = data?.orders.filter((o) => [o.id, o.pickup.name, o.customer.name, o.rider?.name ?? ''].some((x) => x.toLowerCase().includes(words)));
  return (
    <>
      <div className="toolbar">
        <div className="search"><Search /><input type="search" aria-label="Find an order" placeholder="Order, restaurant, customer or rider" value={text} onChange={(e) => setText(e.target.value)} /></div>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as OrderStatus | '')}>
          <option value="">All statuses</option>{statuses.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
        </select>
        {list && <span className="muted">{list.length} of the latest {data!.orders.length}</span>}
      </div>
      <ErrorText>{error}</ErrorText>
      {!data && !error && <Skeleton rows={6} height={46} />}
      {list?.length === 0 && <Empty title="No orders here" />}
      {list && list.length > 0 && (
        <Table head={['Order', 'Placed', 'Restaurant', 'Customer', 'Rider', 'Status', 'Payment', '#Total']}>
          {list.map((o) => (
            <tr key={o.id} className="clickable" onClick={(e) => { if (!(e.target as Element).closest('a')) navigate(`/admin/orders/${o.id}`); }}>
              <td><Link to={`/admin/orders/${o.id}`}>{shortId(o.id)}</Link></td><td>{dayAndTime(o.created_at)}</td><td>{o.pickup.name}</td><td>{o.customer.name}</td>
              <td>{o.rider?.name ?? (o.status === 'READY' ? <span className="muted">{o.dispatch_status === 'OFFERED' ? 'Offered' : 'Searching'}</span> : '–')}</td>
              <td><StatusBadge status={o.status} /></td><td>{paymentText[o.payment_status]}</td><td className="number">{rupees(o.total)}</td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
export const paymentText: Record<Order['payment_status'], string> = { PENDING: 'Not paid', PAID: 'Paid', REFUNDED: 'Refunded' };
