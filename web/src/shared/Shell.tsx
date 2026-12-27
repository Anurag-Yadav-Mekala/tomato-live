import { LogOut } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import { saveSession } from './api';
import { Brand } from './Brand';
import { NotificationBell, useLiveUpdates } from './live';
import { Link } from './router';
import './shell.css';
import type { User } from './types';
import { Badge } from './ui';

export type NavItem = { to: string; label: string; icon: ComponentType; count?: number };

/** Side menu and top bar for the restaurant and operations screens. On a phone the menu moves to the bottom. */
export function Shell({ user, brand, nav, path, title, actions, children }: {
  user: User; brand: string; nav: NavItem[]; path: string; title: string; actions?: ReactNode; children: ReactNode;
}) {
  const live = useLiveUpdates(user);
  const home = nav[0]!.to;
  return (
    <div className="shell">
      <aside className="side">
        <Brand to={home} name={brand} />
        <nav aria-label="Main">
          {nav.map(({ to, label, icon: Icon, count }) => (
            <Link key={to} to={to} aria-current={(to === home ? path === home : path.startsWith(to)) ? 'page' : undefined}>
              <Icon /><span>{label}</span>{count ? <b>{count}</b> : null}
            </Link>
          ))}
        </nav>
        <button className="sign-out" onClick={() => saveSession(null)}><LogOut /><span>Sign out</span></button>
      </aside>
      <div className="shell-main">
        <header className="bar">
          <h1>{title}</h1>
          {!live && <Badge tone="warning">Reconnecting</Badge>}
          <div className="bar-actions">
            {actions}<NotificationBell user={user} />
            <button className="icon-btn phone-only" aria-label="Sign out" onClick={() => saveSession(null)}><LogOut /></button>
          </div>
        </header>
        <main className="shell-page">{children}</main>
      </div>
    </div>
  );
}
