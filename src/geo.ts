import { config } from './config.js';
import type { Location } from './validation.js';

const EARTH_RADIUS_M = 6_371_000;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Straight-line (haversine) distance in metres. */
export function distanceMetres(a: Location, b: Location): number {
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Estimated travel time in seconds by road. */
export function travelSeconds(a: Location, b: Location): number {
  const metresPerSecond = (config.RIDER_SPEED_KMH * 1000) / 3600;
  return (distanceMetres(a, b) * config.ROAD_FACTOR) / metresPerSecond;
}
