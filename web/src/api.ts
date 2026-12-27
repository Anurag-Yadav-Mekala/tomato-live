import type { Session, Tracking } from './types';

const KEY = 'tomato-session';

// Session storage, so each browser tab can be signed in as a different role.
export const loadSession = (): Session | null => JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
export const saveSession = (session: Session | null) =>
  session ? sessionStorage.setItem(KEY, JSON.stringify(session)) : sessionStorage.removeItem(KEY);

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

async function toError(response: Response): Promise<ApiError> {
  const { error } = await response.json().catch(() => ({ error: null }));
  const details = (error?.details as { path: string; message: string }[] | undefined)
    ?.map((d) => (d.path ? `${d.path}: ${d.message}` : d.message))
    .join('. ');
  return new ApiError(response.status, error?.code ?? 'UNKNOWN', details || error?.message || 'The server did not answer');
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
  });
  if (response.status === 401 && loadSession()) {
    // The login has expired, so go back to the sign-in page.
    saveSession(null);
    location.reload();
  }
  if (!response.ok) throw await toError(response);
  return response.json();
}

/**
 * Follows an order over Server-Sent Events. It uses fetch because EventSource cannot send
 * the Authorization header. Reconnects by itself until the order is finished or it is stopped.
 */
export function trackOrder(orderId: string, onMessage: (t: Tracking) => void, onConnection: (live: boolean) => void) {
  const stop = new AbortController();
  let finished = false;
  (async () => {
    while (!stop.signal.aborted && !finished) {
      try {
        const response = await fetch(`/api/orders/${orderId}/track`, { headers: auth(), signal: stop.signal });
        if (!response.ok) {
          // Signing in again or a different order is needed, so retrying would not help.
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
            if (!part.startsWith('data: ')) continue;
            const message = JSON.parse(part.slice(6)) as Tracking;
            finished = message.status === 'DELIVERED' || message.status === 'CANCELLED';
            onMessage(message);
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
