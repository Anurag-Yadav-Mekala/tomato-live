import './shared/styles.css'; // first, so each part's own styles can override it
import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CustomerApp } from './customer/App';
import { currentRole, loadSession, portals } from './shared/api';
import { AuthPage } from './shared/Auth';
import { navigate, usePath } from './shared/router';
import type { Role } from './shared/types';
import { Skeleton, Toasts } from './shared/ui';

// Customers download only their own screens.
const apps = {
  restaurant: lazy(() => import('./partner/App')),
  rider: lazy(() => import('./rider/App')),
  admin: lazy(() => import('./admin/App')),
};
const titles: Record<Role, string> = {
  customer: 'Tomato Live', restaurant: 'Tomato Live Partner', rider: 'Tomato Live Rider', admin: 'Tomato Live Operations',
};

function Root() {
  const path = usePath();
  const [, redraw] = useState(0);
  useEffect(() => {
    const listener = () => redraw((n) => n + 1);
    addEventListener('session', listener);
    addEventListener('storage', listener); // signed in or out in another tab
    return () => { removeEventListener('session', listener); removeEventListener('storage', listener); };
  }, []);

  const role = currentRole();
  const portal = portals[role];
  const session = loadSession(role);
  const mode = path === portal.login ? 'login' : path === portal.register ? 'register' : null;
  // Customers can look around first. Every other part of the site needs an account.
  const mustSignIn = !session && !mode && role !== 'customer';
  const target = mode && session ? portal.home : mustSignIn ? portal.login : null;
  useEffect(() => { document.title = titles[role]; }, [role]);
  useEffect(() => { if (target) navigate(target, true); }, [target]);
  if (target) return null;
  if (mode) return <AuthPage key={path} role={role} mode={mode} />;
  if (role === 'customer') return <CustomerApp key={session?.user.id ?? 'guest'} path={path} user={session?.user} />;
  const App = apps[role];
  return <Suspense fallback={<Skeleton />}><App key={session!.user.id} path={path} user={session!.user} /></Suspense>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /><Toasts /></StrictMode>);
