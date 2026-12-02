import { describe, it, expect, vi } from 'vitest';
import type { OMMJsonObject } from 'satellite.js';
import { RelaySource, type GroupRelay, type RelayGroup } from '../src/data/relay';
import { loadGroup, loadGroups, MAX_AGE_MS } from '../src/data/loader';
import { MemoryStore, type CachedGroup, type GroupStore } from '../src/data/store';
import stations from './fixtures/stations.json';

const T0 = 1_800_000_000_000;
const RECORDS = stations as unknown as OMMJsonObject[];

const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function relayFetch(manifest: unknown, files: Record<string, unknown> = {}) {
  return vi.fn(async (url: string) => {
    if (url.endsWith('manifest.json')) return manifest === undefined ? new Response('', { status: 404 }) : jsonRes(manifest);
    const name = url.split('/').pop()!.replace('.json', '');
    return name in files ? jsonRes(files[name]) : new Response('', { status: 404 });
  });
}

describe('RelaySource', () => {
  const manifest = {
    generatedAt: T0,
    groups: { stations: { count: 18, fetchedAt: T0 - 600_000 }, visual: { count: 18, fetchedAt: T0 - 7_200_000 } },
  };

  it('returns the group with the time CelesTrak was downloaded, not the time we fetched it', async () => {
    const fetchFn = relayFetch(manifest, { stations: RECORDS });
    const relay = new RelaySource('./data/', fetchFn);
    const g = await relay.fetchGroup('stations');
    expect(g.records).toHaveLength(RECORDS.length);
    expect(g.dropped).toBe(0);
    expect(g.fetchedAt).toBe(T0 - 600_000);
    expect(fetchFn).toHaveBeenCalledWith('./data/manifest.json');
    expect(fetchFn).toHaveBeenCalledWith('./data/stations.json');
  });

  it('adds a missing trailing slash to the base', async () => {
    const fetchFn = relayFetch(manifest, { stations: RECORDS });
    await new RelaySource('/app/data', fetchFn).fetchGroup('stations');
    expect(fetchFn).toHaveBeenCalledWith('/app/data/manifest.json');
  });

  it('fetches the manifest once for many groups', async () => {
    const fetchFn = relayFetch(manifest, { stations: RECORDS, visual: RECORDS });
    const relay = new RelaySource('./data/', fetchFn);
    await Promise.all([relay.fetchGroup('stations'), relay.fetchGroup('visual')]);
    expect(fetchFn.mock.calls.filter(([u]) => u.endsWith('manifest.json'))).toHaveLength(1);
  });

  it('rejects groups the manifest does not list, without requesting the file', async () => {
    const fetchFn = relayFetch(manifest, { weather: RECORDS });
    await expect(new RelaySource('./data/', fetchFn).fetchGroup('weather')).rejects.toThrow('relay has no weather');
    expect(fetchFn.mock.calls.some(([u]) => u.endsWith('weather.json'))).toBe(false);
  });

  it('rejects everything, with one request, when there is no manifest', async () => {
    const fetchFn = relayFetch(undefined);
    const relay = new RelaySource('./data/', fetchFn);
    await expect(relay.fetchGroup('stations')).rejects.toThrow('manifest: HTTP 404');
    await expect(relay.fetchGroup('visual')).rejects.toThrow('manifest: HTTP 404');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('rejects a malformed manifest', async () => {
    for (const bad of [{ groups: {} }, { generatedAt: 'x', groups: {} }, { generatedAt: 1 }, 'text', null]) {
      const relay = new RelaySource('./data/', relayFetch(bad));
      await expect(relay.fetchGroup('stations'), JSON.stringify(bad)).rejects.toThrow(/relay manifest/);
    }
    const notJson = vi.fn(async () => new Response('<html>404</html>', { status: 200 }));
    await expect(new RelaySource('./data/', notJson).fetchGroup('stations')).rejects.toThrow('not valid JSON');
  });

  it('rejects a group file that is missing, not an array, or empty of usable records', async () => {
    const fetchFn = relayFetch(manifest, { visual: { oops: 1 } });
    const relay = new RelaySource('./data/', fetchFn);
    await expect(relay.fetchGroup('stations')).rejects.toThrow('stations: HTTP 404');
    await expect(relay.fetchGroup('visual')).rejects.toThrow('not a JSON array');
    const empty = new RelaySource('./data/', relayFetch(manifest, { stations: [{ junk: 1 }] }));
    await expect(empty.fetchGroup('stations')).rejects.toThrow('no usable records');
  });
});

describe('loadGroup with a relay', () => {
  const relayGroup = (fetchedAt: number, records = RECORDS): RelayGroup => ({ records, dropped: 0, fetchedAt });
  const fakeRelay = (impl: GroupRelay['fetchGroup']) => ({ fetchGroup: vi.fn(impl) });
  const celestrak = () => vi.fn(async () => new Response(JSON.stringify(RECORDS.slice(0, 2))));
  const cached = (fetchedAt: number): CachedGroup => ({ group: 'stations', fetchedAt, records: [RECORDS[0]] });

  it('uses the relay first and never touches CelesTrak', async () => {
    const relay = fakeRelay(async () => relayGroup(T0 - 900_000));
    const fetchFn = celestrak();
    const store = new MemoryStore();
    const g = await loadGroup('stations', { store, relay, fetchFn, now: () => T0 });
    expect(g.source).toBe('network');
    expect(g.via).toBe('relay');
    expect(g.fetchedAt).toBe(T0 - 900_000); // true data age, so freshness checks are honest
    expect(g.records).toHaveLength(RECORDS.length);
    expect(fetchFn).not.toHaveBeenCalled();
    expect((await store.get('stations'))?.fetchedAt).toBe(T0 - 900_000);
  });

  it('falls back to CelesTrak when the relay cannot help', async () => {
    const relay = fakeRelay(async () => {
      throw new Error('relay manifest: HTTP 404');
    });
    const fetchFn = celestrak();
    const g = await loadGroup('stations', { store: new MemoryStore(), relay, fetchFn, now: () => T0 });
    expect(g.via).toBe('celestrak');
    expect(g.fetchedAt).toBe(T0);
    expect(g.records).toHaveLength(2);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('works unchanged without a relay', async () => {
    const g = await loadGroup('stations', { store: new MemoryStore(), fetchFn: celestrak(), now: () => T0 });
    expect(g.via).toBe('celestrak');
  });

  it('reports the failure when relay and CelesTrak both fail and nothing is cached', async () => {
    const relay = fakeRelay(async () => {
      throw new Error('no relay');
    });
    const fetchFn = vi.fn(async () => new Response('', { status: 403 }));
    await expect(loadGroup('stations', { store: new MemoryStore(), relay, fetchFn, now: () => T0 })).rejects.toThrow('HTTP 403');
  });

  it('does not replace newer cached data with an older relay copy', async () => {
    const store = new MemoryStore();
    await store.put(cached(T0 - MAX_AGE_MS - 1000)); // stale, but newer than the relay's data
    const relay = fakeRelay(async () => relayGroup(T0 - 5 * 3_600_000));
    const g = await loadGroup('stations', { store, relay, now: () => T0 });
    expect(g.source).toBe('stale-cache');
    expect(g.records).toHaveLength(1);
    expect((await store.get('stations'))?.fetchedAt).toBe(T0 - MAX_AGE_MS - 1000);
  });

  it('replaces stale cache when the relay has newer data', async () => {
    const store = new MemoryStore();
    await store.put(cached(T0 - 6 * 3_600_000));
    const relay = fakeRelay(async () => relayGroup(T0 - 600_000));
    const g = await loadGroup('stations', { store, relay, now: () => T0 });
    expect(g.source).toBe('network');
    expect(g.fetchedAt).toBe(T0 - 600_000);
  });

  it('a stalled relay (data older than the max age) is still used, and is asked again next time', async () => {
    const store = new MemoryStore();
    const relay = fakeRelay(async () => relayGroup(T0 - 5 * 3_600_000));
    const first = await loadGroup('stations', { store, relay, now: () => T0 });
    expect(first.source).toBe('network');
    expect(first.fetchedAt).toBe(T0 - 5 * 3_600_000);
    // The stored copy is already older than the max age, so the next load asks the relay again.
    await loadGroup('stations', { store, relay, now: () => T0 + 1000 });
    expect(relay.fetchGroup).toHaveBeenCalledTimes(2);
  });

  it('serves a fresh cache without asking the relay', async () => {
    const store = new MemoryStore();
    await store.put(cached(T0 - 1000));
    const relay = fakeRelay(async () => relayGroup(T0));
    const g = await loadGroup('stations', { store, relay, now: () => T0 });
    expect(g.source).toBe('cache');
    expect(relay.fetchGroup).not.toHaveBeenCalled();
  });

  it('a relay that serves some groups and not others mixes sources per group', async () => {
    const relay = fakeRelay(async (group) => {
      if (group === 'weather') throw new Error('relay has no weather');
      return relayGroup(T0 - 1000);
    });
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(RECORDS.slice(0, 3))));
    const { loaded, failed } = await loadGroups(['stations', 'weather'], { store: new MemoryStore(), relay, fetchFn, now: () => T0 });
    expect(failed).toEqual([]);
    expect(Object.fromEntries(loaded.map((l) => [l.group, l.via]))).toEqual({ stations: 'relay', weather: 'celestrak' });
  });

  it('keeps data when the store cannot be written', async () => {
    const broken: GroupStore = {
      get: async () => undefined,
      put: async () => {
        throw new Error('quota');
      },
    };
    const relay = fakeRelay(async () => relayGroup(T0));
    const g = await loadGroup('stations', { store: broken, relay, now: () => T0 });
    expect(g.source).toBe('network');
  });
});
