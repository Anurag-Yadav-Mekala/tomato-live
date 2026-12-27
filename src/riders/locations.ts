import { config } from '../config.js';
import { redis } from '../redis.js';
import { riderChannel } from '../tracking/events.js';
import type { Location } from '../validation.js';

// Two keys hold every rider: the latest position, and when it was received (epoch ms).
// Both are overwritten in place, so nothing grows with the number of pings.
const GEO_KEY = 'riders:geo';
const SEEN_KEY = 'riders:seen';

/** How long an offline rider's last position is kept, so tracking can show it as stale. */
const KEEP_POSITION_MS = 10 * 60_000;

const onlineSince = () => Date.now() - config.RIDER_OFFLINE_SECONDS * 1000;

/** Saves positions and last-seen times in one atomic step, and tells anyone tracking these riders. */
export async function recordLocations(pings: { riderId: string; location: Location }[]) {
  if (pings.length === 0) return;
  const now = Date.now();
  const transaction = redis
    .multi()
    .geoadd(GEO_KEY, ...pings.flatMap(({ riderId, location }) => [location.lng, location.lat, riderId]))
    .zadd(SEEN_KEY, ...pings.flatMap(({ riderId }) => [now, riderId]));
  for (const { riderId } of pings) transaction.publish(riderChannel(riderId), '');
  const results = await transaction.exec();
  const failure = results?.find(([err]) => err)?.[0];
  if (failure || !results) throw failure ?? new Error('Location write was aborted');
}

export type NearbyRider = { riderId: string; distanceM: number };

/** Online riders within the radius, nearest first. */
export async function findNearbyRiders(centre: Location, radiusM: number): Promise<NearbyRider[]> {
  const found = (await redis.geosearch(
    GEO_KEY, 'FROMLONLAT', centre.lng, centre.lat, 'BYRADIUS', radiusM, 'm', 'ASC', 'WITHDIST',
  )) as [string, string][];
  if (found.length === 0) return [];
  const seen = await redis.zmscore(SEEN_KEY, ...found.map(([id]) => id));
  const since = onlineSince();
  return found
    .filter((_, i) => Number(seen[i] ?? 0) > since)
    .map(([riderId, distance]) => ({ riderId, distanceM: Number(distance) }));
}

export const countOnlineRiders = () => redis.zcount(SEEN_KEY, `(${onlineSince()}`, '+inf');

/** The riders seen most recently who are still online. */
export const onlineRiderIds = (limit: number) =>
  redis.zrange(SEEN_KEY, '+inf', `(${onlineSince()}`, 'BYSCORE', 'REV', 'LIMIT', 0, limit);

export type RiderPosition = { location: Location; lastSeen: Date; online: boolean };

/** Latest known positions. Riders without one are missing from the result. */
export async function getPositions(riderIds: string[]): Promise<Map<string, RiderPosition>> {
  const result = new Map<string, RiderPosition>();
  if (riderIds.length === 0) return result;
  const [positions, seen] = await Promise.all([
    redis.geopos(GEO_KEY, ...riderIds),
    redis.zmscore(SEEN_KEY, ...riderIds),
  ]);
  const since = onlineSince();
  riderIds.forEach((id, i) => {
    const position = positions[i];
    const seenAt = Number(seen[i] ?? 0);
    if (!position || !seenAt) return;
    result.set(id, {
      // Redis stores positions to within about half a metre, so 6 decimals is enough.
      location: { lat: Number(Number(position[1]).toFixed(6)), lng: Number(Number(position[0]).toFixed(6)) },
      lastSeen: new Date(seenAt),
      online: seenAt > since,
    });
  });
  return result;
}

// A script, so a rider who pings during the cleanup is not removed by mistake.
const PURGE_SCRIPT = `
  local ids = redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', ARGV[1], 'LIMIT', 0, 1000)
  if #ids > 0 then
    redis.call('ZREM', KEYS[1], unpack(ids))
    redis.call('ZREM', KEYS[2], unpack(ids))
  end
  return #ids`;

/** Forgets riders who have been silent for a long time. Returns how many were removed. */
export async function purgeOldPositions(): Promise<number> {
  return Number(await redis.eval(PURGE_SCRIPT, 2, GEO_KEY, SEEN_KEY, Date.now() - KEEP_POSITION_MS));
}
