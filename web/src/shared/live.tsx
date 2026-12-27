import { Bell } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, listenToNotifications } from './api';
import { navigate } from './router';
import type { Notification, OrderEvent, Role, User } from './types';
import { ago, shortId, toast } from './ui';

type Texts = Partial<Record<OrderEvent, (n: Notification) => string>>;

/** What each role is told. Events without a text still refresh the screen. */
const texts: Record<Role, Texts> = {
  customer: {
    PAID: (n) => `Payment received for your order from ${n.restaurant_name}`,
    ACCEPTED: (n) => `${n.restaurant_name} is preparing your food`,
    READY: () => 'Your food is ready. We are getting it a rider',
    RIDER_ASSIGNED: (n) => `A rider is on the way to ${n.restaurant_name}`,
    PICKED_UP: () => 'Your order is on its way',
    DELIVERED: () => 'Your order has been delivered. Enjoy!',
    CANCELLED: (n) => `Your order from ${n.restaurant_name} was cancelled`,
  },
  restaurant: {
    PAID: (n) => `New paid order ${shortId(n.order_id)}`,
    RIDER_ASSIGNED: (n) => `A rider is coming for ${shortId(n.order_id)}`,
    PICKED_UP: (n) => `${shortId(n.order_id)} was picked up`,
    DELIVERED: (n) => `${shortId(n.order_id)} was delivered`,
    CANCELLED: (n) => `${shortId(n.order_id)} was cancelled`,
  },
  rider: {
    OFFERED: (n) => `New delivery from ${n.restaurant_name}`,
    PICKED_UP: (n) => `${shortId(n.order_id)} collected`,
    DELIVERED: (n) => `${shortId(n.order_id)} delivered`,
    CANCELLED: (n) => `${shortId(n.order_id)} was cancelled`,
  },
  admin: {
    CANCELLED: (n) => `${shortId(n.order_id)} from ${n.restaurant_name} was cancelled`,
    DELIVERED: (n) => `${shortId(n.order_id)} from ${n.restaurant_name} was delivered`,
    PLACED: (n) => `New order at ${n.restaurant_name}`,
  },
};
/** Events worth a sound, because someone has to act on them soon. */
const chimes: Partial<Record<Role, OrderEvent>> = { restaurant: 'PAID', rider: 'OFFERED' };

function chime() {
  try {
    const audio = new AudioContext();
    for (const [i, pitch] of [660, 880].entries()) {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(0.15, audio.currentTime + i * 0.18);
      volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + i * 0.18 + 0.3);
      tone.connect(volume).connect(audio.destination);
      tone.start(audio.currentTime + i * 0.18);
      tone.stop(audio.currentTime + i * 0.18 + 0.3);
    }
    setTimeout(() => void audio.close(), 1000);
  } catch {
    // Browsers block sound until the page has been clicked.
  }
}

/** Keeps the screens current: every message makes all visible lists load again. */
export function useLiveUpdates(user: User) {
  const [live, setLive] = useState(true);
  useEffect(() => {
    let first = true;
    return listenToNotifications(
      (n) => {
        dispatchEvent(new CustomEvent('orders-changed', { detail: n }));
        const text = texts[user.role][n.event]?.(n);
        // No pop-up for what the page already shows, or for what the rider has just tapped.
        const known = location.pathname.endsWith(n.order_id) || (user.role === 'rider' && (n.event === 'PICKED_UP' || n.event === 'DELIVERED'));
        if (text && !known) toast(text, n.event === 'CANCELLED' ? 'bad' : n.event === 'DELIVERED' ? 'good' : 'info');
        if (chimes[user.role] === n.event) chime();
      },
      (connected) => {
        setLive(connected);
        // Anything may have happened while the connection was down.
        if (connected && !first) dispatchEvent(new CustomEvent('orders-changed'));
        first = false;
      },
    );
  }, [user.id, user.role]);
  return live;
}

const orderPage: Record<Role, (id: string) => string> = {
  customer: (id) => `/orders/${id}`, restaurant: () => '/partner', rider: () => '/rider', admin: (id) => `/admin/orders/${id}`,
};

export function NotificationBell({ user }: { user: User }) {
  const seenKey = `tomato-seen-${user.id}`;
  const [items, setItems] = useState<Notification[]>([]);
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(() => localStorage.getItem(seenKey) ?? '');
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const load = () => void api<{ notifications: Notification[] }>('GET', '/notifications').then((r) => setItems(r.notifications), () => {});
    load();
    addEventListener('orders-changed', load);
    return () => removeEventListener('orders-changed', load);
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    addEventListener('mousedown', close);
    addEventListener('keydown', close);
    return () => { removeEventListener('mousedown', close); removeEventListener('keydown', close); };
  }, [open]);

  const shown = items.flatMap((n) => { const text = texts[user.role][n.event]?.(n); return text ? [{ ...n, text }] : []; });
  const unread = shown.filter((n) => n.at > seen).length;
  const toggle = () => {
    setOpen(!open);
    if (shown[0]) { localStorage.setItem(seenKey, shown[0].at); setSeen(shown[0].at); }
  };
  return (
    <div className="popover-box" ref={box}>
      <button className="icon-btn" aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'} aria-expanded={open} onClick={toggle}>
        <Bell />{unread > 0 && <span className="count">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="popover notifications">
          <strong>Notifications</strong>
          {shown.length === 0 && <p className="muted">Nothing yet. Updates to your orders appear here.</p>}
          {shown.map((n) => (
            <button key={n.order_id + n.event + n.at} onClick={() => { setOpen(false); navigate(orderPage[user.role](n.order_id)); }}>
              <span>{n.text}</span><small>{ago(n.at)}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
