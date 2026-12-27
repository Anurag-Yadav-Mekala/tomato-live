import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { Map } from './Map';
import type { Marker } from './Map';
import type { Order, Point, Rider as RiderInfo, Stop, User } from './types';
import { Badge, Empty, ErrorText, Items, minutes, rupees, shortId, useAction, usePolling } from './ui';

type Mode = 'offline' | 'gps' | 'demo';
const PING_MS = 5000;
const DEMO_STEP_MS = 1000;
/** Much faster than a real rider, so a demo delivery takes about a minute. */
const DEMO_SPEED = 60;

const metres = (a: Point, b: Point) =>
  Math.hypot((b.lat - a.lat) * 111_195, (b.lng - a.lng) * 111_195 * Math.cos((a.lat * Math.PI) / 180));
const stepTowards = (from: Point, to: Point, distance: number): Point => {
  const share = Math.min(1, distance / Math.max(metres(from, to), 0.01));
  return { lat: from.lat + (to.lat - from.lat) * share, lng: from.lng + (to.lng - from.lng) * share };
};

export function Rider({ user }: { user: User }) {
  const me = `/riders/${user.id}`;
  const [mode, setMode] = useState<Mode>('offline');
  const [position, setPosition] = useState<Point>();
  const [sendError, setSendError] = useState<string>();
  const latest = useRef<Point>(undefined);
  latest.current = position;

  const info = usePolling(() => api<RiderInfo>('GET', me), 5000);
  const offers = usePolling(() => api<{ offers: { offer_id: string; order_id: string }[] }>('GET', `${me}/offers`), 2000);
  const route = usePolling(() => api<{ stops: Stop[] }>('GET', `${me}/route`), 4000);
  const stops = route.data?.stops ?? [];
  const next = stops[0];

  // Start from the last position the server knows.
  useEffect(() => {
    if (!latest.current && info.data?.location) setPosition(info.data.location);
  }, [info.data]);

  useEffect(() => {
    if (mode !== 'gps') return;
    const watch = navigator.geolocation.watchPosition(
      (p) => setPosition({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => { setSendError(`No GPS: ${e.message}`); setMode('offline'); },
      { enableHighAccuracy: true },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [mode]);

  useEffect(() => {
    if (mode !== 'demo' || !next) return;
    const timer = setInterval(
      () => setPosition((p) => p && stepTowards(p, next.location, (DEMO_SPEED * DEMO_STEP_MS) / 1000)),
      DEMO_STEP_MS,
    );
    return () => clearInterval(timer);
  }, [mode, next?.order_id, next?.type]);

  const hasPosition = position !== undefined;
  useEffect(() => {
    if (mode === 'offline' || !hasPosition) return;
    const send = () =>
      api('POST', `${me}/location`, latest.current).then(() => setSendError(undefined), (e: Error) => setSendError(e.message));
    void send();
    const timer = setInterval(send, PING_MS);
    return () => clearInterval(timer);
  }, [mode, hasPosition, me]);

  // Kept here, so the message stays when an expired offer's card disappears.
  const offerAction = useAction();
  const refresh = async () => { await Promise.all([offers.reload(), route.reload(), info.reload()]); };
  const markers = useMemo<Marker[]>(
    () => [
      ...(position ? [{ id: 'me', at: position, icon: '🛵', label: 'You', faded: mode === 'offline' }] : []),
      ...stops.map((s) => ({ id: s.type + s.order_id, at: s.location, icon: s.type === 'pickup' ? '🍳' : '🏠', label: `${s.type} ${shortId(s.order_id)}` })),
    ],
    [position, route.data, mode],
  );

  return (
    <div className="columns">
      <section>
        <div className="row">
          <h2>{mode === 'offline' ? 'You are offline' : 'You are online'}</h2>
          {info.data && <span className="muted">{info.data.active_orders} of {info.data.capacity} orders</span>}
        </div>
        <span className="buttons">
          {mode === 'offline' ? (
            <>
              <button className="primary" onClick={() => setMode('gps')}>Go online with GPS</button>
              <button disabled={!position} onClick={() => setMode('demo')}>Go online in demo mode</button>
            </>
          ) : <button onClick={() => setMode('offline')}>Go offline</button>}
        </span>
        <p className="hint">
          {mode === 'demo' ? 'Demo mode rides to your next stop by itself. Click the map to jump somewhere.'
            : mode === 'gps' ? 'Sending your location every 5 seconds.'
            : 'For demo mode, click the map to choose where you start.'}
        </p>
        <ErrorText>{sendError ?? info.error}</ErrorText>
        <Map markers={markers} centre={{ lat: 12.9716, lng: 77.6100 }} onPick={mode === 'gps' ? undefined : setPosition} />
      </section>
      <section>
        <h2>Offers</h2>
        <ErrorText>{offers.error ?? offerAction.error}</ErrorText>
        {offers.data?.offers.length === 0 && <Empty>{mode === 'offline' ? 'Go online to get offers.' : 'No offers right now.'}</Empty>}
        {offers.data?.offers.map((o) => <Offer key={o.offer_id} me={me} offer={o} action={offerAction} onDone={refresh} />)}
        <h2>Your route</h2>
        {stops.length === 0 && <Empty>Accepted orders appear here.</Empty>}
        {stops.map((s, i) => (
          <StopCard key={s.type + s.order_id} stop={s} position={position} first={i === 0}
            waiting={s.type === 'delivery' && stops.some((x) => x.type === 'pickup' && x.order_id === s.order_id)} onDone={refresh} />
        ))}
      </section>
    </div>
  );
}

function Offer({ me, offer, action, onDone }: {
  me: string; offer: { offer_id: string; order_id: string }; action: ReturnType<typeof useAction>; onDone: () => Promise<void>;
}) {
  const { data: order } = usePolling(() => api<Order>('GET', `/orders/${offer.order_id}`), 60_000);
  const { busy, run } = action;
  const answer = (what: 'accept' | 'reject') =>
    run(async () => { try { await api('POST', `${me}/offers/${offer.offer_id}/${what}`); } finally { await onDone(); } });
  return (
    <div className="card stack highlight">
      <span className="row"><strong>{order?.pickup.name ?? shortId(offer.order_id)}</strong>{order && <span>{rupees(order.total)}</span>}</span>
      {order && <span className="muted">To {order.delivery.address ?? 'the customer'} · <Items order={order} /></span>}
      <span className="buttons">
        <button className="primary" disabled={busy} onClick={() => answer('accept')}>Accept</button>
        <button disabled={busy} onClick={() => answer('reject')}>Decline</button>
      </span>
      <span className="hint">You have 30 seconds to answer.</span>
    </div>
  );
}

function StopCard({ stop, position, first, waiting, onDone }: {
  stop: Stop; position?: Point; first: boolean; waiting: boolean; onDone: () => Promise<void>;
}) {
  const { busy, error, run } = useAction();
  const status = stop.type === 'pickup' ? 'PICKED_UP' : 'DELIVERED';
  const near = position && metres(position, stop.location) < 50;
  return (
    <div className="card stack">
      <span className="row">
        <strong>{stop.type === 'pickup' ? '🍳 Collect' : '🏠 Deliver'} {shortId(stop.order_id)}</strong>
        {near && first ? <Badge icon="✓" tone="good">You are here</Badge> : <span className="muted">{minutes(stop.seconds)}</span>}
      </span>
      <ErrorText>{error}</ErrorText>
      {!waiting && (
        <button className={first ? 'primary' : ''} disabled={busy}
          onClick={() => run(async () => { await api('POST', `/orders/${stop.order_id}/status`, { status }); await onDone(); })}>
          {stop.type === 'pickup' ? 'Picked up' : 'Delivered'}
        </button>
      )}
    </div>
  );
}
