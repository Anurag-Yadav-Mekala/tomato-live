import { Bike, CookingPot, House, Layers, Navigation, Phone, Power } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../shared/api';
import { Map } from '../shared/Map';
import type { Marker } from '../shared/Map';
import type { Order, Point, Rider, Stop, User } from '../shared/types';
import { Badge, ErrorText, kilometres, minutes, plural, rupees, shortId, useAction, useNow, usePolling } from '../shared/ui';
import { metres } from './usePosition';
import type { usePosition } from './usePosition';

type Loaded<T> = { data?: T; error?: string; reload: () => Promise<void> };
type Offer = {
  offer_id: string; order_id: string; expires_at: string; distance_m: number; trip_m: number; shared_trip: boolean; items: number; total: number;
  pickup: { name: string; address: string; location: Point }; delivery: { address: string | null; location: Point };
};
const OFFER_SECONDS = 30;

export function Drive({ user, info, route, place }: { user: User; info: Loaded<Rider>; route: Loaded<{ stops: Stop[] }>; place: ReturnType<typeof usePosition> }) {
  const me = `/riders/${user.id}`;
  const { mode, change, position, setPosition } = place;
  const offers = usePolling(async () => {
    const answer = await api<{ offers: Offer[]; server_time: string }>('GET', `${me}/offers/details`);
    // The device clock may be wrong, so deadlines are moved onto it.
    return { offers: answer.offers, behind: Date.now() - Date.parse(answer.server_time) };
  }, 3000);
  const orders = usePolling(() => api<{ orders: Order[] }>('GET', '/orders?scope=active'), 10_000);
  const stops = route.data?.stops ?? [];
  const open = offers.data?.offers ?? [];
  // Kept here, so a message stays when the card it belongs to disappears.
  const action = useAction();
  const refresh = async () => { await Promise.all([offers.reload(), route.reload(), info.reload(), orders.reload()]); };

  const sheet = useRef<HTMLElement>(null);
  const [covered, setCovered] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(() => setCovered(innerWidth < 900 ? Math.round(sheet.current!.offsetHeight / 40) * 40 : 0));
    observer.observe(sheet.current!);
    return () => observer.disconnect();
  }, []);

  const markers = useMemo<Marker[]>(() => [
    ...(position ? [{ id: 'me', at: position, kind: 'rider' as const, label: 'You', faded: mode === 'offline' }] : []),
    ...stops.map((s) => ({ id: s.type + s.order_id, at: s.location, kind: s.type === 'pickup' ? 'restaurant' as const : 'home' as const, label: `${s.type === 'pickup' ? 'Collect' : 'Deliver'} ${shortId(s.order_id)}` })),
    ...open.flatMap((o) => [
      { id: `offer-${o.order_id}`, at: o.pickup.location, kind: 'restaurant' as const, label: o.pickup.name },
      { id: `offer-to-${o.order_id}`, at: o.delivery.location, kind: 'home' as const, label: 'Customer' },
    ]),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [position, route.data, offers.data, mode]);
  const line = useMemo(() => (position && stops.length ? [position, ...stops.map((s) => s.location)] : undefined), [position, route.data]);

  const goOffline = () => action.run(async () => { await api('POST', `${me}/offline`); change('offline'); await refresh(); });
  const load = info.data && `${info.data.active_orders} of ${plural(info.data.capacity, 'order')}`;
  return (
    <main className="drive">
      <Map markers={markers} line={line} bottomSpace={covered} className="drive-map" onPick={mode === 'gps' ? undefined : setPosition} />
      <section className="sheet" ref={sheet} aria-live="polite">
        <ErrorText>{action.error ?? place.error ?? info.error ?? offers.error}</ErrorText>
        {open.map((o) => <OfferCard key={o.offer_id} me={me} offer={o} behind={offers.data!.behind} action={action} onDone={refresh} />)}
        {stops.map((s, i) => (
          <StopCard key={s.type + s.order_id} stop={s} order={orders.data?.orders.find((o) => o.id === s.order_id)} position={position} first={i === 0}
            waiting={s.type === 'delivery' && stops.some((x) => x.type === 'pickup' && x.order_id === s.order_id)} onDone={refresh} />
        ))}
        {mode === 'offline' ? (
          <div className="stack">
            <div><h2>You are offline</h2><p className="muted">{stops.length ? 'Go online so your customers can follow you.' : 'Go online to get offers from restaurants nearby.'}</p></div>
            <button className="btn leaf big" onClick={() => change('gps')}><Power />Go online</button>
            <button className="btn" onClick={() => change('practice')}><Bike />Practice ride</button>
            <small className="muted">A practice ride moves you to each stop by itself, for demonstrations. Click the map to choose where it starts.</small>
          </div>
        ) : (
          <div className="stack">
            {open.length === 0 && stops.length === 0 && <div className="searching"><span className="pulse"><Bike /></span><div><h2>Looking for orders</h2><p className="muted">Stay near restaurants. The nearest free rider is asked first.</p></div></div>}
            <div className="row"><span className="muted">{mode === 'practice' ? 'Practice ride' : 'Using your location'}{load && ` · carrying ${load}`}</span>
              <button className="btn small" disabled={action.busy} onClick={goOffline}><Power />Go offline</button></div>
          </div>
        )}
      </section>
    </main>
  );
}

function OfferCard({ me, offer, behind, action, onDone }: { me: string; offer: Offer; behind: number; action: ReturnType<typeof useAction>; onDone: () => Promise<void> }) {
  const now = useNow();
  const left = Math.max(0, Math.ceil((Date.parse(offer.expires_at) + behind - now) / 1000));
  const answer = (what: 'accept' | 'reject') =>
    action.run(async () => { try { await api('POST', `${me}/offers/${offer.offer_id}/${what}`); } finally { await onDone(); } });
  return (
    <article className="offer">
      <div className="row">
        <div><h2>New delivery</h2><span className="muted">{plural(offer.items, 'item')} · order of {rupees(offer.total)}</span></div>
        <Ring left={left} />
      </div>
      {offer.shared_trip && <Badge icon={Layers} tone="good">Fits with your other order</Badge>}
      <ol className="legs">
        <li><CookingPot /><span><strong>{offer.pickup.name}</strong><small>{offer.pickup.address}</small></span><b>{kilometres(offer.distance_m)}</b></li>
        <li><House /><span><strong>Customer</strong><small>{offer.delivery.address ?? 'Address on the map'}</small></span><b>{kilometres(offer.trip_m)}</b></li>
      </ol>
      <div className="offer-buttons">
        <button className="btn" disabled={action.busy} onClick={() => answer('reject')}>Decline</button>
        <button className="btn leaf big" disabled={action.busy || left === 0} onClick={() => answer('accept')}>Accept</button>
      </div>
    </article>
  );
}

const Ring = ({ left }: { left: number }) => (
  <span className={left <= 10 ? 'ring soon' : 'ring'} role="timer" aria-label={`${left} seconds left to answer`}>
    <svg viewBox="0 0 64 64" aria-hidden>
      <circle cx="32" cy="32" r="28" />
      <circle cx="32" cy="32" r="28" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - Math.min(1, left / OFFER_SECONDS)} />
    </svg>
    <b>{left}</b>
  </span>
);

function StopCard({ stop, order, position, first, waiting, onDone }: { stop: Stop; order?: Order; position?: Point; first: boolean; waiting: boolean; onDone: () => Promise<void> }) {
  const { busy, error, run } = useAction();
  const pickup = stop.type === 'pickup';
  const here = first && position && metres(position, stop.location) < 60;
  const person = pickup ? order?.restaurant : order?.customer;
  return (
    <article className={first ? 'stop first' : 'stop'}>
      <div className="row">
        <span className="row start"><span className={pickup ? 'stop-icon' : 'stop-icon home'}>{pickup ? <CookingPot /> : <House />}</span>
          <span><small className="muted">{pickup ? 'Collect from' : 'Deliver to'}</small><br /><strong>{person?.name ?? shortId(stop.order_id)}</strong></span></span>
        {here ? <Badge tone="good">You are here</Badge> : <strong>{minutes(stop.seconds)}</strong>}
      </div>
      {first && (
        <>
          <p className="muted">{pickup ? order?.pickup.address : order?.delivery.address}{order?.note && <><br />Note: {order.note}</>}</p>
          {pickup && order && <p>{shortId(order.id)}: {order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>}
        </>
      )}
      <ErrorText>{error}</ErrorText>
      {!waiting && (
        <div className="buttons">
          <button className={first ? 'btn leaf grow' : 'btn small'} disabled={busy}
            onClick={() => run(async () => { await api('POST', `/orders/${stop.order_id}/status`, { status: pickup ? 'PICKED_UP' : 'DELIVERED' }); await onDone(); })}>
            {pickup ? 'Picked up' : 'Delivered'}
          </button>
          {first && <a className="btn" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&travelmode=two-wheeler&destination=${stop.location.lat},${stop.location.lng}`}><Navigation />Directions</a>}
          {person?.phone && <a className={first ? 'btn' : 'btn small'} aria-label={`Call ${person.name}`} href={`tel:${person.phone.replaceAll(' ', '')}`}><Phone /></a>}
        </div>
      )}
    </article>
  );
}
