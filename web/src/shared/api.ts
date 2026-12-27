import type { Notification, Role, Session, Tracking } from './types';

/** Each role has its own part of the site, its own sign-in page and its own saved session. */
export const portals = {
  customer: { home: '/', login: '/login', register: '/register' },
  restaurant: { home: '/partner', login: '/partner/login', register: '/partner/register' },
  rider: { home: '/rider', login: '/rider/login', register: '/rider/register' },
  admin: { home: '/admin', login: '/admin/login', register: null },
} as const satisfies Record<Role, { home: string; login: string; register: string | null }>;

export function currentRole(): Role {
  const [, first] = location.pathname.split('/');
  return first === 'partner' ? 'restaurant' : first === 'rider' || first === 'admin' ? first : 'customer';
}

const key = (role: Role) => `tomato-session-${role}`;
export function loadSession(role = currentRole()): Session | null {
  try {
    return JSON.parse(localStorage.getItem(key(role)) ?? 'null');
  } catch {
    return null;
  }
}
/** Tells the page to draw again with the new session. */
export function saveSession(session: Session | null, role = currentRole()) {
  if (session) localStorage.setItem(key(role), JSON.stringify(session));
  else localStorage.removeItem(key(role));
  dispatchEvent(new Event('session'));
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message);
  }
}

async function toError(response: Response): Promise<ApiError> {
  const { error } = await response.json().catch(() => ({ error: null }));
  const invalid = Array.isArray(error?.details) ? (error.details as { path: string; message: string }[]) : [];
  const text = invalid.map((d) => (d.path ? `${d.path.replaceAll('_', ' ')}: ${d.message}` : d.message)).join('. ');
  return new ApiError(response.status, error?.code ?? 'UNKNOWN', text || error?.message || 'The server did not answer', error?.details);
}

const auth = (): Record<string, string> => {
  const session = loadSession();
  return session ? { Authorization: `Bearer ${session.token}` } : {};
};

export async function api<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: { ...auth(), ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }).catch(() => {
    throw new Error('We could not reach Tomato Live. Check your connection and try again.');
  });
  if (response.status === 401 && loadSession()) {
    saveSession(null); // the login has expired, which brings back the sign-in page
  }
  if (!response.ok) throw await toError(response);
  return response.json();
}

/**
 * Reads Server-Sent Events and reconnects by itself until it is stopped or `onMessage` returns
 * true. It uses fetch, because EventSource cannot send the Authorization header.
 */
function listen<T>(path: string, onMessage: (message: T) => boolean | void, onConnection: (live: boolean) => void) {
  const stop = new AbortController();
  let finished = false;
  (async () => {
    while (!stop.signal.aborted && !finished) {
      try {
        const response = await fetch(`/api${path}`, { headers: auth(), signal: stop.signal });
        if (!response.ok) {
          // Another account is needed, so retrying would not help.
          if (response.status < 500 && response.status !== 429) return;
          throw await toError(response);
        }
        onConnection(true);
        const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += value;
          const parts = buffer.split('\n\n');
          buffer = parts.pop()!;
          for (const part of parts) {
            if (part.startsWith('data: ') && onMessage(JSON.parse(part.slice(6)) as T)) finished = true;
          }
        }
      } catch {
        // Fall through and reconnect.
      }
      if (stop.signal.aborted || finished) return;
      onConnection(false);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  })();
  return () => stop.abort();
}

/** Follows one order until it is finished. */
export const trackOrder = (orderId: string, onMessage: (t: Tracking) => void, onConnection: (live: boolean) => void) =>
  listen<Tracking>(`/orders/${orderId}/track`, (message) => {
    onMessage(message);
    return message.status === 'DELIVERED' || message.status === 'CANCELLED';
  }, onConnection);

/** Hears about every change to the signed-in person's orders. */
export const listenToNotifications = (onMessage: (n: Notification) => void, onConnection: (live: boolean) => void) =>
  listen<Notification>('/notifications/stream', (message) => onMessage(message), onConnection);
