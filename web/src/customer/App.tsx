import { ChevronRight, ReceiptText, ShoppingBag, UserRound } from 'lucide-react';
import { api } from '../shared/api';
import { Brand } from '../shared/Brand';
import { NotificationBell, useLiveUpdates } from '../shared/live';
import { Link } from '../shared/router';
import type { Order, User } from '../shared/types';
import { Empty, usePolling } from '../shared/ui';
import { AccountPage } from './Account';
import { AddressMenu, AddressProvider } from './addresses';
import { cartCount, useCart } from './cart';
import { Chat } from './Chat';
import { Checkout } from './Checkout';
import './customer.css';
import { Home } from './Home';
import { OrderPage } from './OrderPage';
import { Orders } from './Orders';
import { RestaurantPage } from './RestaurantPage';

export function CustomerApp({ path, user }: { path: string; user?: User }) {
  const [, section, id] = path.split('/');
  const page = () => {
    if (path === '/') return <Home />;
    if (section === 'restaurant' && id) return <RestaurantPage key={id} id={id} />;
    if (section === 'checkout') return <Checkout user={user} />;
    if (section === 'orders' || section === 'account') {
      if (!user) return <SignInFirst path={path} />;
      if (section === 'account') return <AccountPage user={user} />;
      return id ? <OrderPage key={id} id={id} /> : <Orders />;
    }
    return <Empty title="This page does not exist"><Link to="/">Go to the restaurants</Link></Empty>;
  };
  return (
    <AddressProvider user={user}>
      <Header user={user} path={path} />
      {user && !path.startsWith('/orders') && <ActiveOrder />}
      <main className="page">{page()}</main>
      {user && <Chat key={user.id} user={user} path={path} />}
      <footer className="footer">
        <span>Tomato Live is a demonstration. Restaurants and people are invented, and no real money moves.</span>
        <nav className="buttons"><Link to="/partner/login">For restaurants</Link><Link to="/rider/login">For riders</Link><a href="/docs">API</a><a href="https://unsplash.com">Photos: Unsplash</a></nav>
      </footer>
    </AddressProvider>
  );
}

function Header({ user, path }: { user?: User; path: string }) {
  const count = cartCount(useCart());
  return (
    <header className="top">
      <div className="top-inner">
        <Brand to="/" />
        {user && <AddressMenu />}
        <nav className="top-nav" aria-label="Main">
          {user ? (
            <>
              <Link to="/orders" className="top-link" aria-current={path === '/orders' ? 'page' : undefined}><ReceiptText /><span>Orders</span></Link>
              <Link to="/account" className="top-link" aria-current={path === '/account' ? 'page' : undefined}><UserRound /><span>Account</span></Link>
              <Live user={user} />
            </>
          ) : <Link to="/login" className="btn small">Sign in</Link>}
          <Link to="/checkout" className="icon-btn" aria-label={`Basket, ${count} items`}><ShoppingBag />{count > 0 && <span className="count">{count}</span>}</Link>
        </nav>
      </div>
    </header>
  );
}

function Live({ user }: { user: User }) {
  useLiveUpdates(user);
  return <NotificationBell user={user} />;
}

const progress = { PLACED: 'is waiting for the restaurant', ACCEPTED: 'is being prepared', READY: 'is ready', PICKED_UP: 'is on its way' };

/** Keeps the way back to a running order in sight. */
function ActiveOrder() {
  const { data } = usePolling(() => api<{ orders: Order[] }>('GET', '/orders?scope=active&limit=1'), 30_000);
  const order = data?.orders[0];
  if (!order) return null;
  const text = order.payment_status === 'PENDING' ? 'is waiting for payment' : progress[order.status as keyof typeof progress];
  return (
    <Link to={`/orders/${order.id}`} className="active-order">
      <span><strong>Your order from {order.pickup.name}</strong> {text}</span><span className="row">Follow it<ChevronRight /></span>
    </Link>
  );
}

const SignInFirst = ({ path }: { path: string }) => (
  <Empty title="Sign in to see this page"><Link className="btn primary" to={`/login?next=${path}`}>Sign in</Link></Empty>
);
