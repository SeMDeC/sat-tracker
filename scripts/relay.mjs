// Core of the data relay: download CelesTrak orbit groups, validate them, and fall back to the
// previously published copy when CelesTrak refuses (it answers 403 to repeat downloads of
// unchanged data). Pure functions with injected fetch/clock so they can be tested.

export const GROUPS = ['stations', 'visual', 'weather', 'gps-ops', 'starlink', 'active'];

/** Generic on purpose: no project, account or contact details in outside requests. */
export const USER_AGENT = 'satellite-data-relay/1.0';

const BASE = 'https://celestrak.org/NORAD/elements/gp.php';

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
];

export function groupUrl(group) {
  return `${BASE}?GROUP=${encodeURIComponent(group)}&FORMAT=json`;
}

/** True when SGP4 can use the record (same rules as the app's own validation). */
export function isUsableRecord(r) {
  if (typeof r !== 'object' || r === null) return false;
  if (typeof r.OBJECT_NAME !== 'string' || r.OBJECT_NAME.length === 0) return false;
  if (typeof r.EPOCH !== 'string' || Number.isNaN(Date.parse(r.EPOCH + 'Z'))) return false;
  for (const f of NUMERIC_FIELDS) {
    if (r[f] === null || r[f] === undefined || r[f] === '' || !Number.isFinite(Number(r[f]))) return false;
  }
  return Number(r.MEAN_MOTION) > 0;
}

/** Parses a response body; throws a readable error unless it holds at least one usable record. */
export function parseGroupText(group, text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    // CelesTrak sends plain-text errors (e.g. "No GP data found") with HTTP 200.
    throw new Error(`${text.slice(0, 120).replace(/\s+/g, ' ').trim() || 'empty response'}`);
  }
  if (!Array.isArray(json)) throw new Error('response was not a JSON array');
  const records = json.filter(isUsableRecord);
  if (records.length === 0) throw new Error('no usable records');
  return records;
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One group from CelesTrak. Retries network errors and 5xx a couple of times;
 * 4xx (including the rate-limit 403) is final because retrying cannot help.
 */
export async function fetchCelestrakGroup(group, fetchFn, { retries = 2, sleep = defaultSleep } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(2000 * attempt);
    let res;
    try {
      res = await fetchFn(groupUrl(group), { headers: { 'User-Agent': USER_AGENT } });
    } catch (err) {
      lastError = new Error(`network error: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    const text = await res.text().catch(() => '');
    if (res.status >= 500) {
      lastError = new Error(`HTTP ${res.status}`);
      continue;
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${text.replace(/\s+/g, ' ').trim().slice(0, 140)}`.trim());
    }
    return parseGroupText(group, text);
  }
  throw lastError;
}

async function getJson(url, fetchFn) {
  const res = await fetchFn(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return JSON.parse(await res.text());
}

/**
 * Builds the relay contents.
 * @returns {{files: Record<string, object[]>, manifest: object, warnings: string[], missing: string[]}}
 *   `files[group]` are the records to publish; `manifest.groups[group]` records when the data
 *   was downloaded (`fetchedAt`) and where from (`celestrak` or `previous`).
 */
export async function buildRelay({
  fetchFn,
  prevBase,
  groups = GROUPS,
  now = Date.now,
  sleep = defaultSleep,
  delayMs = 0,
  retries = 2,
}) {
  const files = {};
  const manifest = { generatedAt: now(), groups: {} };
  const warnings = [];
  const missing = [];
  let previousManifest; // fetched lazily, once

  async function fromPrevious(group) {
    if (!prevBase) throw new Error('no previously published copy configured');
    previousManifest ??= getJson(`${prevBase}/data/manifest.json`, fetchFn);
    const meta = (await previousManifest).groups?.[group];
    if (!meta || !Number.isFinite(meta.fetchedAt)) throw new Error('previous manifest has no entry');
    const records = (await getJson(`${prevBase}/data/${group}.json`, fetchFn)).filter(isUsableRecord);
    if (records.length === 0) throw new Error('previous copy is empty');
    return { records, fetchedAt: meta.fetchedAt };
  }

  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    if (i > 0 && delayMs > 0) await sleep(delayMs); // be gentle with CelesTrak
    try {
      const records = await fetchCelestrakGroup(group, fetchFn, { retries, sleep });
      files[group] = records;
      manifest.groups[group] = { count: records.length, fetchedAt: now(), origin: 'celestrak' };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      try {
        const prev = await fromPrevious(group);
        files[group] = prev.records;
        manifest.groups[group] = { count: prev.records.length, fetchedAt: prev.fetchedAt, origin: 'previous' };
        warnings.push(`${group}: CelesTrak failed (${reason}); kept the previously published copy`);
      } catch (prevErr) {
        missing.push(group);
        const why = prevErr instanceof Error ? prevErr.message : String(prevErr);
        warnings.push(`${group}: CelesTrak failed (${reason}) and no previous copy (${why})`);
      }
    }
  }
  return { files, manifest, warnings, missing };
}
