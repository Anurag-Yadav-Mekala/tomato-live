import { ChartColumn, ClipboardList, History, Store, UtensilsCrossed } from 'lucide-react';
import { useState } from 'react';
import { api } from '../shared/api';
import { Link } from '../shared/router';
import { Shell } from '../shared/Shell';
import type { Order, RestaurantProfile, User } from '../shared/types';
import { ConfirmButton, Empty, ErrorText, Switch, toast, usePolling } from '../shared/ui';
import { Board } from './Board';
import { HistoryPage } from './History';
import { Insights } from './Insights';
import { MenuPage } from './Menu';
import './partner.css';
import { ProfilePage } from './Profile';

const titles: Record<string, string> = {
  '/partner': 'Orders', '/partner/menu': 'Menu', '/partner/history': 'Order history', '/partner/insights': 'Insights', '/partner/profile': 'Restaurant profile',
};

export default function App({ path, user }: { path: string; user: User }) {
  const profile = usePolling(() => api<RestaurantProfile>('GET', `/restaurants/${user.id}/profile`), 60_000);
  const orders = usePolling(() => api<{ orders: Order[] }>('GET', '/orders?scope=active&limit=200'), 10_000);
  // An unpaid order may still be abandoned, so the kitchen does not see it yet.
  const waiting = orders.data?.orders.filter((o) => o.status === 'PLACED' && o.payment_status === 'PAID').length;
  const setOpen = async (is_open: boolean) => {
    await api('PATCH', `/restaurants/${user.id}`, { is_open });
    await profile.reload();
    toast(is_open ? 'You are open for orders' : 'You are closed. Running orders continue', 'good');
  };
  return (
    <Shell user={user} brand="Partner" path={path} title={titles[path] ?? 'Not found'}
      nav={[
        { to: '/partner', label: 'Orders', icon: ClipboardList, count: waiting }, { to: '/partner/menu', label: 'Menu', icon: UtensilsCrossed },
        { to: '/partner/history', label: 'History', icon: History }, { to: '/partner/insights', label: 'Insights', icon: ChartColumn },
        { to: '/partner/profile', label: 'Profile', icon: Store },
      ]}
      actions={profile.data && <OpenSwitch open={profile.data.is_open} onChange={setOpen} />}>
      <ErrorText>{profile.error}</ErrorText>
      {profile.data && !profile.data.is_open && <p className="notice">You are closed. Customers can see your menu but cannot order.</p>}
      {profile.data?.item_count === 0 && path === '/partner' && <p className="notice"><span>Customers see your restaurant once your menu has a dish. <Link to="/partner/menu">Add your first dish</Link></span></p>}
      {path === '/partner' ? <Board orders={orders} prepMinutes={profile.data?.prep_minutes ?? 15} />
        : path === '/partner/menu' ? <MenuPage id={user.id} />
        : path === '/partner/history' ? <HistoryPage />
        : path === '/partner/insights' ? <Insights id={user.id} />
        : path === '/partner/profile' ? profile.data && <ProfilePage profile={profile.data} onSaved={profile.reload} />
        : <Empty title="This page does not exist"><Link to="/partner">Go to your orders</Link></Empty>}
    </Shell>
  );
}

function OpenSwitch({ open, onChange }: { open: boolean; onChange: (open: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  if (open) {
    return (
      <ConfirmButton className="open-state on" title="Stop taking orders?" text="Customers cannot place new orders until you open again. Orders you already have continue." action="Close restaurant" onConfirm={() => onChange(false)}>
        <i />Open
      </ConfirmButton>
    );
  }
  return (
    <label className="open-state">Closed
      <Switch checked={false} disabled={busy} label="Open for orders" onChange={async () => {
        setBusy(true);
        await onChange(true).catch((e: Error) => toast(e.message, 'bad'));
        setBusy(false);
      }} />
    </label>
  );
}
