import type { Observer } from '../passes/geometry';

const STORAGE_KEY = 'sat-tracker.location';

/**
 * Reads one coordinate: "50.85", "-4.35", "50,85 N", "33.9 S", "74w". `limit` is 90 for latitude
 * and 180 for longitude; a hemisphere letter must belong to that axis. Null when it cannot be read.
 */
export function parseCoordinate(text: string, limit: 90 | 180): number | null {
  const m = /^([+-]?)(\d+(?:[.,]\d+)?)\s*°?\s*([NSEWnsew]?)$/.exec(text.trim());
  if (!m) return null;
  const [, sign, digits, hemi] = m;
  let value = Number(digits.replace(',', '.'));
  if (!Number.isFinite(value)) return null;
  const letter = hemi.toUpperCase();
  if (letter) {
    const allowed = limit === 90 ? 'NS' : 'EW';
    if (!allowed.includes(letter)) return null;
    if (sign) return null; // "-5 S" is ambiguous
    if (letter === 'S' || letter === 'W') value = -value;
  } else if (sign === '-') {
    value = -value;
  }
  return Math.abs(value) <= limit ? value : null;
}

/** Observer at sea level from two text fields; null when either is invalid. */
export function parseLocation(latText: string, lonText: string): Observer | null {
  const latDeg = parseCoordinate(latText, 90);
  const lonDeg = parseCoordinate(lonText, 180);
  return latDeg === null || lonDeg === null ? null : { latDeg, lonDeg, altKm: 0 };
}

/** "50.85°N 4.35°W" */
export function formatLocationLabel(o: Observer): string {
  const lat = `${Math.abs(o.latDeg).toFixed(2)}°${o.latDeg >= 0 ? 'N' : 'S'}`;
  const lon = `${Math.abs(o.lonDeg).toFixed(2)}°${o.lonDeg >= 0 ? 'E' : 'W'}`;
  return `${lat} ${lon}`;
}

function isObserver(v: unknown): v is Observer {
  const o = v as Observer;
  return (
    !!o &&
    typeof o.latDeg === 'number' &&
    typeof o.lonDeg === 'number' &&
    typeof o.altKm === 'number' &&
    Math.abs(o.latDeg) <= 90 &&
    Math.abs(o.lonDeg) <= 180 &&
    Number.isFinite(o.altKm)
  );
}

/** The location saved in this browser, if any. Storage can be blocked or hold junk, so failures give null. */
export function loadLocation(storage?: Pick<Storage, 'getItem'>): Observer | null {
  try {
    const raw = (storage ?? localStorage).getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return isObserver(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveLocation(o: Observer | null, storage?: Pick<Storage, 'setItem' | 'removeItem'>): void {
  try {
    const s = storage ?? localStorage;
    if (o) s.setItem(STORAGE_KEY, JSON.stringify(o));
    else s.removeItem(STORAGE_KEY);
  } catch {
    // Private mode or full storage: the location just is not remembered.
  }
}
