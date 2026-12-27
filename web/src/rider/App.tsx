import { History, LogOut, Navigation, UserRound } from 'lucide-react';
import { api, saveSession } from '../shared/api';
import { AccountForm } from '../shared/AccountForm';
import { Logo } from '../shared/Brand';
import { NotificationBell, useLiveUpdates } from '../shared/live';
import { Link } from '../shared/router';
import { Stat } from '../shared/stats';
import type { Rider, Stop, User } from '../shared/types';
import { Badge, Empty, ErrorText, Skeleton, StatusBadge, dayAndTime, kilometres, shortId, usePolling } from '../shared/ui';
import { usePastOrders } from '../shared/usePastOrders';
import { Drive } from './Drive';
import './rider.css';
import { metres, usePosition } from './usePosition';
import { VehicleForm } from './VehicleForm';

export default function App({ path, user }: { path: string; user: User }) {
  const live = useLiveUpdates(user);
  const info = usePolling(() => api<Rider>('GET', `/riders/${user.id}`), 5000);
  const route = usePolling(() => api<{ stops: Stop[] }>('GET', `/riders/${user.id}/route`), 4000);
  const place = usePosition(user, info.data, route.data?.stops[0]);
  const signOut = async () => {
    await api('POST', `/riders/${user.id}/offline`).catch(() => {}); // running deliveries stay with the rider
    place.change('offline');
    saveSession(null);
  };
  const online = place.mode !== 'offline';
  return (
    <div className="rider-app">
      <header className="rider-top">
        <span className="rider-brand"><Logo />{path === '/rider' ? 'Rider' : path === '/rider/history' ? 'Your deliveries' : 'Your profile'}</span>
        <span className="buttons">
          {!live && <Badge tone="warning">Reconnecting</Badge>}
          <span className={online ? 'presence on' : 'presence'}><i />{online ? 'Online' : 'Offline'}</span>
          <NotificationBell user={user} />
        </span>
      </header>
      {path === '/rider' ? <Drive user={user} info={info} route={route} place={place} />
        : path === '/rider/history' ? <HistoryPage user={user} />
        : path === '/rider/profile' ? (
          <main className="rider-page">
            {info.data ? <VehicleForm rider={info.data} onSaved={info.reload} /> : <Skeleton rows={1} />}
            <AccountForm user={user} />
            <button className="btn" onClick={signOut}><LogOut />Sign out</button>
          </main>
        ) : <Empty title="This page does not exist"><Link to="/rider">Go to the map</Link></Empty>}
      <nav className="rider-nav" aria-label="Main">
        {([['/rider', 'Drive', Navigation], ['/rider/history', 'Deliveries', History], ['/rider/profile', 'Profile', UserRound]] as const).map(([to, label, Icon]) => (
          <Link key={to} to={to} aria-current={path === to ? 'page' : undefined}><Icon /><span>{label}</span></Link>
        ))}
      </nav>
    </div>
  );
}

type Summary = { delivered_today: number; delivered_week: number; offers_accepted: number; offers_total: number; average_delivery_minutes: number | null };

function HistoryPage({ user }: { user: User }) {
  const summary = usePolling(() => api<Summary>('GET', `/riders/${user.id}/summary`), 60_000);
  const { orders, error, loading, loadMore } = usePastOrders();
  const s = summary.data;
  return (
    <main className="rider-page">
      <ErrorText>{summary.error ?? error}</ErrorText>
      {s && (
        <div className="tiles">
          <Stat label="Last 24 hours" value={s.delivered_today} note="delivered" />
          <Stat label="Last 7 days" value={s.delivered_week} note="delivered" />
          <Stat label="Offers accepted" value={s.offers_total ? `${Math.round((s.offers_accepted / s.offers_total) * 100)}%` : '–'} note={s.offers_total ? `${s.offers_accepted} of ${s.offers_total} in 7 days` : 'No offers yet'} />
          <Stat label="Average trip" value={s.average_delivery_minutes === null ? '–' : `${s.average_delivery_minutes} min`} note="Pickup to delivery" />
        </div>
      )}
      {!orders && !error && <Skeleton />}
      {orders?.length === 0 && <Empty title="No deliveries yet">Finished deliveries appear here.</Empty>}
      {orders?.map((o) => (
        <article key={o.id} className="card stack">
          <div className="row"><strong>{o.pickup.name}</strong><StatusBadge status={o.status} /></div>
          <p className="muted">To {o.delivery.address ?? 'the customer'}</p>
          <div className="row muted"><span>{dayAndTime(o.updated_at)}</span><span>{shortId(o.id)} · {kilometres(metres(o.pickup.location, o.delivery.location))}</span></div>
        </article>
      ))}
      {loadMore && <button className="btn" disabled={loading} onClick={loadMore}>Show older deliveries</button>}
    </main>
  );
}
