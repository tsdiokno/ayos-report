/**
 * Geographic bounds and country-verification helpers for the Philippines.
 */

import { DEFAULT_PH_COORDS } from './constants';

export const PH_DEFAULT_CENTER = DEFAULT_PH_COORDS;

/**
 * Deterministic check verifying whether WGS84 coordinates fall within the
 * Philippine archipelago (Batanes to Tawi-Tawi, Palawan/Kalayaan to Eastern Mindanao),
 * excluding neighboring Sabah/Borneo, Taiwan, and distant international regions.
 */
export function isWithinPhilippines(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;

  // Overall archipelago bounding box
  if (lat < 4.4 || lat > 21.35 || lng < 114.0 || lng > 127.0) {
    return false;
  }

  // Exclude Sabah / Malaysian Borneo (southwest corner below Balabac)
  if (lat < 6.5 && lng < 118.8) {
    return false;
  }

  // Exclude mainland Vietnam / South China Sea north of Kalayaan
  if (lat > 12.2 && lng < 119.3) {
    return false;
  }

  // Exclude Sangihe / Sulawesi islands south of Sarangani/Tawi-Tawi east edge
  if (lat < 5.3 && lng > 125.6) {
    return false;
  }

  return true;
}

export function formatCoordPair(lat: number, lng: number): string {
  const latStr = `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}`;
  const lngStr = `${Math.abs(lng).toFixed(4)}° ${lng >= 0 ? 'E' : 'W'}`;
  return `${latStr}, ${lngStr}`;
}
