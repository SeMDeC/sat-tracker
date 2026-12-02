import type { OMMJsonObject } from 'satellite.js';
import type { GroupId } from './groups';

export type FetchFn = (url: string) => Promise<Response>;

const BASE = 'https://celestrak.org/NORAD/elements/gp.php';

export function groupUrl(group: GroupId): string {
  return `${BASE}?GROUP=${encodeURIComponent(group)}&FORMAT=json`;
}

const NUMERIC_FIELDS = [
  'MEAN_MOTION',
  'ECCENTRICITY',
  'INCLINATION',
  'RA_OF_ASC_NODE',
  'ARG_OF_PERICENTER',
  'MEAN_ANOMALY',
  'BSTAR',
  'MEAN_MOTION_DOT',
  'MEAN_MOTION_DDOT',
  'NORAD_CAT_ID',
] as const;

/** True when a record has everything SGP4 needs and the numbers are usable. */
export function isValidOmm(value: unknown): value is OMMJsonObject {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  if (typeof r.OBJECT_NAME !== 'string' || r.OBJECT_NAME.length === 0) return false;
  if (typeof r.EPOCH !== 'string' || Number.isNaN(Date.parse(r.EPOCH + 'Z'))) return false;
  for (const f of NUMERIC_FIELDS) {
    if (r[f] === null || r[f] === undefined || r[f] === '' || !Number.isFinite(Number(r[f]))) return false;
  }
  // A mean motion of 0 or a negative one cannot be propagated.
  return Number(r.MEAN_MOTION) > 0;
}

export interface ParsedGroup {
  records: OMMJsonObject[];
  /** Records that were present in the response but failed validation. */
  dropped: number;
}

export function parseGroup(json: unknown): ParsedGroup {
  if (!Array.isArray(json)) {
    throw new Error('CelesTrak response was not a JSON array');
  }
  const records = json.filter(isValidOmm);
  return { records, dropped: json.length - records.length };
}

export async function fetchGroup(group: GroupId, fetchFn: FetchFn = (u) => fetch(u)): Promise<ParsedGroup> {
  const res = await fetchFn(groupUrl(group));
  if (!res.ok) {
    // CelesTrak explains rate limits in the body (e.g. "GP data has not updated since...").
    const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 140);
    throw new Error(`CelesTrak ${group}: HTTP ${res.status}${detail ? ` - ${detail}` : ''}`);
  }
  const text = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // CelesTrak returns plain-text errors (e.g. "No GP data found") with HTTP 200.
    throw new Error(`CelesTrak ${group}: ${text.slice(0, 120) || 'empty response'}`);
  }
  return parseGroup(json);
}
