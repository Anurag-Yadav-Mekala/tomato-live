import { ArrowLeft, Plus, ShieldCheck, ShoppingBag } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, api } from '../shared/api';
import { Link, navigate } from '../shared/router';
import type { Order, User } from '../shared/types';
import { Empty, ErrorText, Skeleton, Submit, rupees, toast, useAction } from '../shared/ui';
import { AddAddress, useAddresses } from './addresses';
import { cartTotal, setCart, useCart } from './cart';
import { BasketLines } from './RestaurantPage';

/**
 * The same order keeps the same key, even after a reload, so a repeated click or a retry after a
 * lost answer cannot order twice.
 */
function keyFor(body: object): string {
  const text = JSON.stringify(body);
  const saved = JSON.parse(localStorage.getItem('tomato-order-key') ?? 'null') as { text: string; key: string } | null;
  if (saved?.text === text) return saved.key;
  const key = crypto.randomUUID();
  localStorage.setItem('tomato-order-key', JSON.stringify({ text, key }));
  return key;
}

export function Checkout({ user }: { user?: User }) {
  const cart = useCart();
  const { list, chosen, choose } = useAddresses();
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();

  if (!cart) return <Empty icon={ShoppingBag} title="Your basket is empty"><Link className="btn primary" to="/">Find something to eat</Link></Empty>;
  const total = cartTotal(cart);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!chosen) return;
    const body = {
      restaurant_id: cart.restaurant.id,
      items: cart.lines.map((l) => ({ menu_item_id: l.id, quantity: l.quantity })),
      delivery: { address: chosen.address, location: chosen.location },
      ...(note.trim() && { note: note.trim() }),
    };
    void run(async () => {
      const order = await api<Order>('POST', '/orders', body, { 'Idempotency-Key': keyFor(body) });
      localStorage.removeItem('tomato-order-key');
      // The menu decides the price. When it changed, the customer sees the new total before paying.
      if (order.total !== total) toast(`The menu has changed. Your total is ${rupees(order.total)}`);
      else {
        try {
          await api('POST', `/payments/orders/${order.id}/pay`);
        } catch (err) {
          if (!(err instanceof ApiError && err.code === 'NOT_PAYABLE')) toast('The payment did not go through. Try again below', 'bad');
        }
      }
      setCart(null);
      navigate(`/orders/${order.id}`, true);
    });
  };
  return (
    <>
      <Link to={`/restaurant/${cart.restaurant.id}`} className="link"><ArrowLeft />{cart.restaurant.name}</Link>
      <h1>Checkout</h1>
      <form className="with-basket" onSubmit={submit}>
        <div className="stack">
          <section className="card stack">
            <h2>Deliver to</h2>
            {!user && <><p className="muted">Sign in to choose your address and place the order. Your basket stays as it is.</p><div className="buttons"><Link className="btn primary" to="/login?next=/checkout">Sign in</Link><Link className="btn" to="/register?next=/checkout">Create an account</Link></div></>}
            {user && !list && <Skeleton rows={1} height={64} />}
            {list?.map((a) => (
              <label key={a.id} className="choice">
                <input type="radio" name="address" checked={a.id === chosen?.id} onChange={() => choose(a.id)} />
                <span><strong>{a.label}</strong><br /><span className="muted">{a.address}</span></span>
              </label>
            ))}
            {list && <button type="button" className="link" onClick={() => setAdding(true)}><Plus />Add an address</button>}
          </section>
          <section className="card stack">
            <h2>Anything we should know?</h2>
            <textarea aria-label="Instructions" rows={2} maxLength={255} placeholder="Less spicy, ring the bell, leave at the gate" value={note} onChange={(e) => setNote(e.target.value)} />
          </section>
          <section className="card stack">
            <h2>Payment</h2>
            <div className="row start"><ShieldCheck className="leaf" /><span>Simulated payment. <span className="muted">No card is needed and no real money moves.</span></span></div>
          </section>
        </div>
        <aside className="basket card shown">
          <div className="stack">
            <h2>{cart.restaurant.name}</h2>
            <BasketLines cart={cart} />
            <div className="row muted"><span>Delivery</span><span>Free</span></div>
            <div className="row total"><span>Total</span><strong>{rupees(total)}</strong></div>
            <ErrorText>{error}</ErrorText>
            <Submit busy={busy} disabled={!chosen} className="wide">Pay {rupees(total)} and order</Submit>
          </div>
        </aside>
      </form>
      {adding && <AddAddress onClose={() => setAdding(false)} />}
    </>
  );
}
