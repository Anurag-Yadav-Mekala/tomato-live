import { useEffect, useRef, useState } from 'react';
import { api } from '../shared/api';
import type { Point, Rider, Stop, User } from '../shared/types';

/** 'gps' sends the device's position. 'practice' rides to the next stop by itself, for demonstrations. */
export type Mode = 'offline' | 'gps' | 'practice';
const PING_MS = 5000;
const STEP_MS = 1000;
/** Metres per second. Much faster than a real rider, so a practice delivery takes about a minute. */
const PRACTICE_SPEED = 60;
const START = { lat: 12.9739, lng: 77.6066 };

export const metres = (a: Point, b: Point) =>
  Math.hypot((b.lat - a.lat) * 111_195, (b.lng - a.lng) * 111_195 * Math.cos((a.lat * Math.PI) / 180));
const stepTowards = (from: Point, to: Point, distance: number): Point => {
  const share = Math.min(1, distance / Math.max(metres(from, to), 0.01));
  return { lat: from.lat + (to.lat - from.lat) * share, lng: from.lng + (to.lng - from.lng) * share };
};

/** Owns the rider's position. It lives above the pages, so location keeps being sent on all of them. */
export function usePosition(user: User, info: Rider | undefined, next: Stop | undefined) {
  const key = `tomato-rider-mode-${user.id}`;
  const [mode, setMode] = useState<Mode>(() => (sessionStorage.getItem(key) as Mode | null) ?? 'offline');
  const [position, setPosition] = useState<Point>();
  const [error, setError] = useState<string>();
  const latest = useRef<Point>(undefined);
  latest.current = position;

  const change = (to: Mode) => {
    sessionStorage.setItem(key, to); // a reload in the middle of a delivery must not take the rider offline
    setError(undefined);
    if (to === 'practice') setPosition((p) => p ?? START);
    setMode(to);
  };

  // Start from the last position the server knows.
  useEffect(() => {
    if (!latest.current && info) setPosition(info.location ?? (mode === 'practice' ? START : undefined));
  }, [info, mode]);

  useEffect(() => {
    if (mode !== 'gps') return;
    const watch = navigator.geolocation.watchPosition(
      (p) => setPosition({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => {
        // A short loss of signal is normal. Only a refusal ends it.
        if (e.code === e.PERMISSION_DENIED) {
          change('offline');
          setError('Allow this page to use your location to go online');
        }
      },
      { enableHighAccuracy: true },
    );
    return () => navigator.geolocation.clearWatch(watch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  useEffect(() => {
    if (mode !== 'practice' || !next) return;
    const timer = setInterval(() => setPosition((p) => p && stepTowards(p, next.location, (PRACTICE_SPEED * STEP_MS) / 1000)), STEP_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, next?.order_id, next?.type]);

  const hasPosition = position !== undefined;
  useEffect(() => {
    if (mode === 'offline' || !hasPosition) return;
    const send = () =>
      api('POST', `/riders/${user.id}/location`, latest.current).then(() => setError(undefined), (e: Error) => setError(`Your location was not sent: ${e.message}`));
    void send();
    const timer = setInterval(send, PING_MS);
    return () => clearInterval(timer);
  }, [mode, hasPosition, user.id]);

  return { mode, change, position, setPosition, error };
}
