import { Activity, Bike, ClipboardList, Clock3, LayoutDashboard, Map as MapIcon, Route, Store } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from '../shared/router';
import { Shell } from '../shared/Shell';
import type { User } from '../shared/types';
import { Empty, Switch } from '../shared/ui';
import './admin.css';
import { Delays, Dispatch } from './Dispatch';
import { LiveMap } from './LiveMap';
import { OrderDetail } from './OrderDetail';
import { Orders } from './Orders';
import { Overview } from './Overview';
import { Restaurants, Riders } from './People';
import { System } from './System';

const nav = [
  { to: '/admin', label: 'Overview', icon: LayoutDashboard }, { to: '/admin/map', label: 'Live map', icon: MapIcon },
  { to: '/admin/orders', label: 'Orders', icon: ClipboardList }, { to: '/admin/restaurants', label: 'Restaurants', icon: Store },
  { to: '/admin/riders', label: 'Riders', icon: Bike }, { to: '/admin/dispatch', label: 'Dispatch', icon: Route },
  { to: '/admin/delays', label: 'Delays', icon: Clock3 }, { to: '/admin/system', label: 'System', icon: Activity },
];

export default function App({ path, user }: { path: string; user: User }) {
  // Simulator and evaluation orders are left out unless the operator asks for them.
  const [tests, setTests] = useState(() => sessionStorage.getItem('tomato-show-tests') === '1');
  const change = (on: boolean) => { sessionStorage.setItem('tomato-show-tests', on ? '1' : '0'); setTests(on); };
  const source = tests ? '' : 'source=live';
  const pages: Record<string, ReactNode> = {
    '/admin': <Overview source={source} />, '/admin/map': <LiveMap source={source} />, '/admin/orders': <Orders source={source} />,
    '/admin/restaurants': <Restaurants />, '/admin/riders': <Riders source={source} />, '/admin/dispatch': <Dispatch source={source} />,
    '/admin/delays': <Delays source={source} />, '/admin/system': <System />,
  };
  const orderId = path.match(/^\/admin\/orders\/([0-9a-f-]{36})$/)?.[1];
  const usesSource = !orderId && path in pages && path !== '/admin/restaurants' && path !== '/admin/system';
  return (
    <div className="ops">
      <Shell user={user} brand="Operations" nav={nav} path={path} title={orderId ? 'Order' : (nav.find((n) => n.to === path)?.label ?? 'Not found')}
        actions={usesSource && <label className="test-switch"><span>Test traffic</span><Switch checked={tests} label="Show test traffic" onChange={change} /></label>}>
        {orderId ? <OrderDetail key={orderId} id={orderId} /> : pages[path] ?? <Empty title="This page does not exist"><Link to="/admin">Go to the overview</Link></Empty>}
      </Shell>
    </div>
  );
}
