import { ArrowLeft, Clock3, MapPin, Minus, Plus, Search, SearchX, ShoppingBag } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../shared/api';
import { Link } from '../shared/router';
import type { MenuItem, Restaurant } from '../shared/types';
import { Badge, Empty, ErrorText, Modal, Photo, Skeleton, VegMark, groupBy, plural, rupees, usePolling } from '../shared/ui';
import { cartCount, cartTotal, changeQuantity, useCart } from './cart';
import type { Cart } from './cart';

export function RestaurantPage({ id }: { id: string }) {
  const { data: restaurant, error } = usePolling(() => api<Restaurant>('GET', `/restaurants/${id}`), 30_000, [id]);
  const { data: menu, error: menuError } = usePolling(() => api<{ items: MenuItem[] }>('GET', `/restaurants/${id}/menu`), 30_000, [id]);
  const [text, setText] = useState('');
  const [vegOnly, setVegOnly] = useState(false);
  const cart = useCart();
  const mine = cart?.restaurant.id === id ? cart : null;
  /** An item waiting for the answer to "replace your basket?". */
  const [replacing, setReplacing] = useState<MenuItem>();

  const sections = useMemo(() => {
    const words = text.trim().toLowerCase();
    const items = (menu?.items ?? []).filter((i) => (!vegOnly || i.is_veg) && (!words || `${i.name} ${i.description ?? ''}`.toLowerCase().includes(words)));
    return groupBy(items, (i) => i.category);
  }, [menu, text, vegOnly]);

  if (!restaurant) return error ? <ErrorText>{error}</ErrorText> : <Skeleton rows={4} height={120} />;
  const change = (item: MenuItem, by: number) => {
    if (cart && !mine && by > 0) setReplacing(item);
    else changeQuantity(restaurant, item, by);
  };
  return (
    <>
      <Link to="/" className="link"><ArrowLeft />All restaurants</Link>
      <section className="restaurant-head">
        <Photo name={restaurant.image} />
        <div className="stack">
          <h1>{restaurant.name}</h1>
          <p className="muted">{restaurant.cuisines.join(', ')}</p>
          {restaurant.description && <p>{restaurant.description}</p>}
          <div className="buttons muted">
            <span className="row"><Clock3 />{restaurant.prep_minutes} min to cook</span>
            <span className="row"><MapPin />{restaurant.address}</span>
          </div>
          {!restaurant.is_open && <Badge tone="warning">Closed now. You can look at the menu, but not order.</Badge>}
        </div>
      </section>
      <div className="with-basket">
        <div className="stack">
          <div className="menu-tools">
            <div className="search small"><Search /><input type="search" aria-label="Search this menu" placeholder="Search this menu" value={text} onChange={(e) => setText(e.target.value)} /></div>
            <button className="chip" aria-pressed={vegOnly} onClick={() => setVegOnly(!vegOnly)}><VegMark veg />Veg only</button>
          </div>
          <ErrorText>{menuError}</ErrorText>
          {!menu && !menuError && <Skeleton rows={4} height={110} />}
          {menu && sections.length === 0 && <Empty icon={SearchX} title={menu.items.length ? 'No dish matches' : 'This menu is empty'} />}
          {sections.length > 1 && (
            <nav className="chips" aria-label="Menu sections">{sections.map(([name], i) => <a key={name} className="chip" href={`#section-${i}`}>{name}</a>)}</nav>
          )}
          {sections.map(([name, items], i) => (
            <section key={name} id={`section-${i}`} className="menu-section">
              <h2>{name}</h2>
              {items.map((item) => {
                const quantity = mine?.lines.find((l) => l.id === item.id)?.quantity ?? 0;
                return (
                  <article key={item.id} className="dish">
                    <div className="stack">
                      <VegMark veg={item.is_veg} />
                      <h3>{item.name}</h3>
                      <strong>{rupees(item.price)}</strong>
                      {item.description && <p className="muted">{item.description}</p>}
                    </div>
                    <div className={item.image ? 'dish-side' : 'dish-side plain'}>
                      {item.image && <Photo name={item.image} />}
                      {!item.is_available ? <span className="badge">Sold out</span>
                        : !restaurant.is_open ? null
                        : quantity > 0 ? <Stepper name={item.name} quantity={quantity} onChange={(by) => change(item, by)} />
                        : <button className="add" aria-label={`Add ${item.name}`} onClick={() => change(item, 1)}>Add<Plus /></button>}
                    </div>
                  </article>
                );
              })}
            </section>
          ))}
        </div>
        <aside className="basket card">{mine ? <Basket cart={mine} /> : <Empty icon={ShoppingBag} title="Your basket is empty">Add a dish to start.</Empty>}</aside>
      </div>
      {mine && (
        <Link to="/checkout" className="basket-bar btn primary"><span>{plural(cartCount(mine), 'item')} · {rupees(cartTotal(mine))}</span><span>View basket</span></Link>
      )}
      {replacing && cart && (
        <Modal title="Start a new basket?" onClose={() => setReplacing(undefined)}>
          <p className="muted">Your basket has food from {cart.restaurant.name}. An order comes from one restaurant, so adding {replacing.name} empties it.</p>
          <div className="buttons end">
            <button className="btn" onClick={() => setReplacing(undefined)}>Keep my basket</button>
            <button className="btn primary" onClick={() => { changeQuantity(restaurant, replacing, 1); setReplacing(undefined); }}>Start new basket</button>
          </div>
        </Modal>
      )}
    </>
  );
}

export const Stepper = ({ name, quantity, onChange }: { name: string; quantity: number; onChange: (by: number) => void }) => (
  <span className="stepper">
    <button aria-label={`Remove one ${name}`} onClick={() => onChange(-1)}><Minus /></button>
    <output aria-label={`${quantity} ${name}`}>{quantity}</output>
    <button aria-label={`Add one ${name}`} disabled={quantity >= 50} onClick={() => onChange(1)}><Plus /></button>
  </span>
);

function Basket({ cart }: { cart: Cart }) {
  return (
    <div className="stack">
      <h2>Your basket</h2>
      <BasketLines cart={cart} />
      <div className="row total"><span>Total</span><strong>{rupees(cartTotal(cart))}</strong></div>
      <Link to="/checkout" className="btn primary wide">Go to checkout</Link>
    </div>
  );
}

export const BasketLines = ({ cart }: { cart: Cart }) => (
  <ul className="basket-lines">
    {cart.lines.map((l) => (
      <li key={l.id}>
        <VegMark veg={l.is_veg} /><span className="grow">{l.name}</span>
        <Stepper name={l.name} quantity={l.quantity} onChange={(by) => changeQuantity(cart.restaurant as Restaurant, l, by)} />
        <span className="number">{rupees(l.price * l.quantity)}</span>
      </li>
    ))}
  </ul>
);
