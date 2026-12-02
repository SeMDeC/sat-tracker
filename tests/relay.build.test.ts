import { describe, it, expect, vi } from 'vitest';
// @ts-expect-error plain JS module without type declarations
import { USER_AGENT, buildRelay, fetchCelestrakGroup, groupUrl, isUsableRecord, parseGroupText } from '../scripts/relay.mjs';
import stations from './fixtures/stations.json';

const NOW = 1_800_000_000_000;
const PREV = 'https://example.github.io/app';
const noSleep = async () => {};

type Handler = (url: string, init?: { headers?: Record<string, string> }) => Response | Promise<Response>;

/** fetch mock: routes by URL substring, in the order given. */
function mockFetch(routes: [string, Handler][]) {
  const calls: { url: string; headers?: Record<string, string> }[] = [];
  const fn = vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, headers: init?.headers });
    for (const [part, handler] of routes) if (url.includes(part)) return handler(url, init);
    return new Response('not found', { status: 404 });
  });
  return { fn, calls };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const records = (n: number) => (stations as object[]).slice(0, n);

describe('isUsableRecord / parseGroupText', () => {
  it('accepts the real fixture and rejects broken records', () => {
    expect(stations.every((r) => isUsableRecord(r))).toBe(true);
    expect(isUsableRecord({ ...stations[0], MEAN_MOTION: 0 })).toBe(false);
    expect(isUsableRecord({ ...stations[0], BSTAR: null })).toBe(false);
    expect(isUsableRecord({ ...stations[0], EPOCH: 'nope' })).toBe(false);
    expect(isUsableRecord(null)).toBe(false);
  });

  it('keeps only usable records and throws readable errors otherwise', () => {
    const text = JSON.stringify([...records(3), { OBJECT_NAME: 'BAD' }]);
    expect(parseGroupText('stations', text)).toHaveLength(3);
    expect(() => parseGroupText('stations', 'No GP data found')).toThrow('No GP data found');
    expect(() => parseGroupText('stations', '{"a":1}')).toThrow('not a JSON array');
    expect(() => parseGroupText('stations', '[]')).toThrow('no usable records');
    expect(() => parseGroupText('stations', '')).toThrow('empty response');
  });
});

describe('fetchCelestrakGroup', () => {
  it('requests the GP json url with only a generic user agent', async () => {
    const { fn, calls } = mockFetch([['celestrak.org', () => json(records(2))]]);
    const out = await fetchCelestrakGroup('stations', fn, { sleep: noSleep });
    expect(out).toHaveLength(2);
    expect(calls[0].url).toBe(groupUrl('stations'));
    expect(calls[0].headers).toEqual({ 'User-Agent': USER_AGENT });
    // Privacy: nothing identifying the owner or project may leave in outside requests.
    expect(USER_AGENT).not.toMatch(/semdec|sat-tracker|@|github/i);
  });

  it('does not retry a 403 rate limit and includes CelesTrak explanation', async () => {
    const { fn } = mockFetch([['celestrak.org', () => new Response('GP data has not updated since\nyour last download', { status: 403 })]]);
    await expect(fetchCelestrakGroup('starlink', fn, { sleep: noSleep })).rejects.toThrow(
      'HTTP 403 GP data has not updated since your last download',
    );
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries 5xx and network errors, then succeeds', async () => {
    let n = 0;
    const fn = vi.fn(async () => {
      n++;
      if (n === 1) throw new TypeError('fetch failed');
      if (n === 2) return new Response('', { status: 503 });
      return json(records(2));
    });
    const sleep = vi.fn(noSleep);
    expect(await fetchCelestrakGroup('stations', fn, { sleep })).toHaveLength(2);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('gives up after the retries are used', async () => {
    const fn = vi.fn(async () => new Response('', { status: 502 }));
    await expect(fetchCelestrakGroup('stations', fn, { retries: 1, sleep: noSleep })).rejects.toThrow('HTTP 502');
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('buildRelay', () => {
  it('publishes fresh data with the download time in the manifest', async () => {
    const { fn } = mockFetch([['celestrak.org', () => json([...records(4), { OBJECT_NAME: 'BAD' }])]]);
    const r = await buildRelay({ fetchFn: fn, groups: ['stations', 'visual'], now: () => NOW, sleep: noSleep });
    expect(r.missing).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(Object.keys(r.files)).toEqual(['stations', 'visual']);
    expect(r.files.stations).toHaveLength(4); // the broken record was dropped
    expect(r.manifest).toEqual({
      generatedAt: NOW,
      groups: {
        stations: { count: 4, fetchedAt: NOW, origin: 'celestrak' },
        visual: { count: 4, fetchedAt: NOW, origin: 'celestrak' },
      },
    });
  });

  it('keeps the previously published copy of a group CelesTrak refuses, with its old timestamp', async () => {
    const OLD = NOW - 3 * 3_600_000;
    const { fn } = mockFetch([
      ['GROUP=starlink', () => new Response('GP data has not updated', { status: 403 })],
      ['celestrak.org', () => json(records(3))],
      [`${PREV}/data/manifest.json`, () => json({ generatedAt: OLD, groups: { starlink: { count: 2, fetchedAt: OLD, origin: 'celestrak' } } })],
      [`${PREV}/data/starlink.json`, () => json(records(2))],
    ]);
    const r = await buildRelay({ fetchFn: fn, prevBase: PREV, groups: ['stations', 'starlink'], now: () => NOW, sleep: noSleep });
    expect(r.missing).toEqual([]);
    expect(r.files.starlink).toHaveLength(2);
    expect(r.manifest.groups.stations.origin).toBe('celestrak');
    expect(r.manifest.groups.starlink).toEqual({ count: 2, fetchedAt: OLD, origin: 'previous' });
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/starlink: CelesTrak failed \(HTTP 403/);
  });

  it('fetches the previous manifest only once however many groups fall back', async () => {
    const OLD = NOW - 3_600_000;
    const { fn, calls } = mockFetch([
      ['celestrak.org', () => new Response('', { status: 403 })],
      [`${PREV}/data/manifest.json`, () => json({ generatedAt: OLD, groups: { a: 1, stations: { fetchedAt: OLD }, visual: { fetchedAt: OLD } } })],
      [`${PREV}/data/`, () => json(records(2))],
    ]);
    const r = await buildRelay({ fetchFn: fn, prevBase: PREV, groups: ['stations', 'visual'], now: () => NOW, sleep: noSleep });
    expect(r.missing).toEqual([]);
    expect(calls.filter((c) => c.url.endsWith('manifest.json'))).toHaveLength(1);
  });

  it('reports a group as missing when CelesTrak fails and nothing was published before', async () => {
    const { fn } = mockFetch([
      ['GROUP=weather', () => new Response('', { status: 403 })],
      ['celestrak.org', () => json(records(2))],
    ]); // previous site answers 404 to everything
    const r = await buildRelay({ fetchFn: fn, prevBase: PREV, groups: ['stations', 'weather'], now: () => NOW, sleep: noSleep });
    expect(r.missing).toEqual(['weather']);
    expect(r.files.weather).toBeUndefined();
    expect(r.manifest.groups.weather).toBeUndefined();
    expect(r.files.stations).toBeDefined();
    expect(r.warnings[0]).toMatch(/weather: CelesTrak failed .* and no previous copy/);
  });

  it('works without any previous site configured', async () => {
    const { fn } = mockFetch([['celestrak.org', () => new Response('', { status: 403 })]]);
    const r = await buildRelay({ fetchFn: fn, groups: ['stations'], now: () => NOW, sleep: noSleep });
    expect(r.missing).toEqual(['stations']);
    expect(r.warnings[0]).toContain('no previously published copy configured');
  });

  it('treats a plain-text 200 reply as a failure and falls back', async () => {
    const { fn } = mockFetch([
      ['celestrak.org', () => new Response('No GP data found', { status: 200 })],
      [`${PREV}/data/manifest.json`, () => json({ generatedAt: 1, groups: { stations: { count: 2, fetchedAt: 5 } } })],
      [`${PREV}/data/stations.json`, () => json(records(2))],
    ]);
    const r = await buildRelay({ fetchFn: fn, prevBase: PREV, groups: ['stations'], now: () => NOW, sleep: noSleep });
    expect(r.manifest.groups.stations).toEqual({ count: 2, fetchedAt: 5, origin: 'previous' });
  });

  it('ignores an empty or garbage previous copy', async () => {
    const { fn } = mockFetch([
      ['celestrak.org', () => new Response('', { status: 403 })],
      [`${PREV}/data/manifest.json`, () => json({ groups: { stations: { fetchedAt: 5 } } })],
      [`${PREV}/data/stations.json`, () => json([{ junk: true }])],
    ]);
    const r = await buildRelay({ fetchFn: fn, prevBase: PREV, groups: ['stations'], now: () => NOW, sleep: noSleep });
    expect(r.missing).toEqual(['stations']);
  });

  it('pauses between CelesTrak requests but not before the first', async () => {
    const { fn } = mockFetch([['celestrak.org', () => json(records(2))]]);
    const sleep = vi.fn(noSleep);
    await buildRelay({ fetchFn: fn, groups: ['stations', 'visual', 'weather'], now: () => NOW, sleep, delayMs: 1500 });
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1500, 1500]);
  });
});
