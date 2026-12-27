import { useState } from 'react';
import { api } from '../shared/api';
import { usePastOrders } from '../shared/usePastOrders';
import type { Order } from '../shared/types';
import { Empty, ErrorText, Items, Modal, Skeleton, StatusBadge, clock, dayAndTime, rupees, shortId, statusLabel, usePolling } from '../shared/ui';

export function HistoryPage() {
  const { orders, error, loading, loadMore } = usePastOrders();
  const [open, setOpen] = useState<Order>();
  return (
    <>
      <ErrorText>{error}</ErrorText>
      {!orders && !error && <Skeleton rows={6} height={46} />}
      {orders?.length === 0 && <Empty title="No finished orders yet">Delivered and cancelled orders appear here.</Empty>}
      {orders && orders.length > 0 && (
        <div className="table-box">
          <table>
            <thead><tr><th>Order</th><th>Placed</th><th>Customer</th><th>Dishes</th><th>Result</th><th className="number">Total</th></tr></thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} className="clickable" onClick={() => setOpen(o)}>
                  <td><button className="link" onClick={() => setOpen(o)}>{shortId(o.id)}</button></td><td>{dayAndTime(o.created_at)}</td><td>{o.customer.name}</td>
                  <td><Items order={o} /></td><td><StatusBadge status={o.status} /></td><td className="number">{rupees(o.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {loadMore && <button className="btn" disabled={loading} onClick={loadMore}>Show older orders</button>}
      {open && <OrderDetails order={open} onClose={() => setOpen(undefined)} />}
    </>
  );
}

function OrderDetails({ order, onClose }: { order: Order; onClose: () => void }) {
  const { data, error } = usePolling(() => api<Order>('GET', `/orders/${order.id}`), 60_000);
  return (
    <Modal title={`Order ${shortId(order.id)}`} onClose={onClose}>
      <div className="row"><span>{order.customer.name}</span><StatusBadge status={order.status} /></div>
      <ul className="stack">{order.items.map((i) => <li key={i.menu_item_id} className="row"><span>{i.quantity} × {i.name}</span><span>{rupees(i.unit_price * i.quantity)}</span></li>)}</ul>
      <div className="row"><strong>Total</strong><strong>{rupees(order.total)}</strong></div>
      {order.note && <p className="muted">Note: {order.note}</p>}
      <ErrorText>{error}</ErrorText>
      <ul className="stack">{data?.history?.map((h) => <li key={h.to} className="row"><span>{statusLabel(h.to)}{h.reason && <span className="muted">: {h.reason}</span>}</span><span className="muted">{clock(h.at)}</span></li>)}</ul>
    </Modal>
  );
}
