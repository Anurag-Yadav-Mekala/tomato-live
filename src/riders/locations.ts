import { config } from '../config.js';
import { redis } from '../redis.js';
import { riderChannel } from '../tracking/events.js';
import type { Location } from '../validation.js';

// Positions, and when each was received (epoch ms). They are overwritten in place, so nothing
// grows with the number of pings. Evaluation riders have their own map, so a test order can never
// be offered to a real or demo rider, or the other way round.
const EVAL_GEO_KEY = 'riders:geo';
const LIVE_GEO_KEY = 'riders:geo:live';
const geoKey = (isEval: boolean) => (isEval ? EVAL_GEO_KEY : LIVE_GEO_KEY);
const SEEN_KEY = 'riders:seen';

/** How long an offline rider's last position is kept, so tracking can show it as stale. */
const KEEP_POSITION_MS = 10 * 60_000;

const onlineSince = () => Date.now() - config.RIDER_OFFLINE_SECONDS * 1000;

/** Saves positions and last-seen times in one atomic step, and tells anyone tracking these riders. */
export async function recordLocations(pings: { riderId: string; location: Location }[], isEval = true) {
  if (pings.length === 0) return;
  const now = Date.now();
  const transaction = redis
    .multi()
    .geoadd(geoKey(isEval), ...pings.flatMap(({ riderId, location }) => [location.lng, location.lat, riderId]))
    .zadd(SEEN_KEY, ...pings.flatMap(({ riderId }) => [now, riderId]));
  for (const { riderId } of pings) transaction.publish(riderChannel(riderId), '');
  const results = await transaction.exec();
  const failure = results?.find(([err]) => err)?.[0];
  if (failure || !results) throw failure ?? new Error('Location write was aborted');
}

export type NearbyRider = { riderId: string; distanceM: number };

/** Online riders of one group within the radius, nearest first. */
export async function findNearbyRiders(centre: Location, radiusM: number, isEval = true): Promise<NearbyRider[]> {
  const found = (await redis.geosearch(
    geoKey(isEval), 'FROMLONLAT', centre.lng, centre.lat, 'BYRADIUS', radiusM, 'm', 'ASC', 'WITHDIST',
  )) as [string, string][];
  if (found.length === 0) return [];
  const seen = await redis.zmscore(SEEN_KEY, ...found.map(([id]) => id));
  const since = onlineSince();
  return found
    .filter((_, i) => Number(seen[i] ?? 0) > since)
    .map(([riderId, distance]) => ({ riderId, distanceM: Number(distance) }));
}

/** Counts both groups, or only the one asked for. */
export async function countOnlineRiders(source?: 'live' | 'test'): Promise<number> {
  if (!source) return redis.zcount(SEEN_KEY, `(${onlineSince()}`, '+inf');
  const online = await redis.zrange(SEEN_KEY, `(${onlineSince()}`, '+inf', 'BYSCORE');
  if (online.length === 0) return 0;
  const inGroup = await redis.zmscore(geoKey(source === 'test'), ...online);
  return inGroup.filter((score) => score !== null).length;
}

/** The riders seen most recently who are still online. */
export const onlineRiderIds = (limit: number) =>
  redis.zrange(SEEN_KEY, '+inf', `(${onlineSince()}`, 'BYSCORE', 'REV', 'LIMIT', 0, limit);

export type RiderPosition = { location: Location; lastSeen: Date; online: boolean };

/** Latest known positions. Riders without one are missing from the result. */
export async function getPositions(riderIds: string[]): Promise<Map<string, RiderPosition>> {
  const result = new Map<string, RiderPosition>();
  if (riderIds.length === 0) return result;
  const [evalPositions, livePositions, seen] = await Promise.all([
    redis.geopos(EVAL_GEO_KEY, ...riderIds),
    redis.geopos(LIVE_GEO_KEY, ...riderIds),
    redis.zmscore(SEEN_KEY, ...riderIds),
  ]);
  const since = onlineSince();
  riderIds.forEach((id, i) => {
    const position = evalPositions[i] ?? livePositions[i];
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
  local ids = redis.call('ZRANGEBYSCORE', KEYS[3], '-inf', ARGV[1], 'LIMIT', 0, 1000)
  if #ids > 0 then
    redis.call('ZREM', KEYS[1], unpack(ids))
    redis.call('ZREM', KEYS[2], unpack(ids))
    redis.call('ZREM', KEYS[3], unpack(ids))
  end
  return #ids`;

/** Forgets riders who have been silent for a long time. Returns how many were removed. */
export async function purgeOldPositions(): Promise<number> {
  return Number(await redis.eval(PURGE_SCRIPT, 3, EVAL_GEO_KEY, LIVE_GEO_KEY, SEEN_KEY, Date.now() - KEEP_POSITION_MS));
}

/** Takes a rider off the map now. The next ping puts them back. */
export async function forgetPosition(riderId: string) {
  await redis.multi().zrem(EVAL_GEO_KEY, riderId).zrem(LIVE_GEO_KEY, riderId).zrem(SEEN_KEY, riderId).exec();
}
