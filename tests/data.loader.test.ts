import { describe, it, expect, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { loadGroup, loadGroups, MAX_AGE_MS } from '../src/data/loader';
import { IdbStore, MemoryStore, type CachedGroup, type GroupStore } from '../src/data/store';
import type { OMMJsonObject } from 'satellite.js';
import stations from './fixtures/stations.json';

const T0 = 1_800_000_000_000;
const ok = () => vi.fn(async () => new Response(JSON.stringify(stations)));
const down = () => vi.fn(async (): Promise<Response> => { throw new TypeError('Failed to fetch'); });
const cachedEntry = (fetchedAt: number): CachedGroup => ({
  group: 'stations',
  fetchedAt,
  records: [stations[0]] as OMMJsonObject[],
});

describe('loadGroup', () => {
  it('downloads and caches when nothing is stored', async () => {
    const store = new MemoryStore();
    const fetchFn = ok();
    const res = await loadGroup('stations', { store, fetchFn, now: () => T0 });
    expect(res.source).toBe('network');
    expect(res.records).toHaveLength(stations.length);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect((await store.get('stations'))?.fetchedAt).toBe(T0);
  });

  it('uses a fresh cache without touching the network', async () => {
    const store = new MemoryStore();
    await store.put(cachedEntry(T0));
    const fetchFn = ok();
    const res = await loadGroup('stations', { store, fetchFn, now: () => T0 + MAX_AGE_MS - 1 });
    expect(res.source).toBe('cache');
    expect(res.records).toHaveLength(1);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('refreshes once the cache is older than the max age', async () => {
    const store = new MemoryStore();
    await store.put(cachedEntry(T0));
    const fetchFn = ok();
    const res = await loadGroup('stations', { store, fetchFn, now: () => T0 + MAX_AGE_MS });
    expect(res.source).toBe('network');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('falls back to the stale cache when offline', async () => {
    const store = new MemoryStore();
    await store.put(cachedEntry(T0));
    const res = await loadGroup('stations', { store, fetchFn: down(), now: () => T0 + 5 * MAX_AGE_MS });
    expect(res.source).toBe('stale-cache');
    expect(res.fetchedAt).toBe(T0);
  });

  it('throws when offline and nothing is cached', async () => {
    await expect(loadGroup('stations', { store: new MemoryStore(), fetchFn: down(), now: () => T0 })).rejects.toThrow(
      'Failed to fetch',
    );
  });

  it('treats an empty download as a failure and keeps the old data', async () => {
    const store = new MemoryStore();
    await store.put(cachedEntry(T0));
    const fetchFn = vi.fn(async () => new Response('[]'));
    const res = await loadGroup('stations', { store, fetchFn, now: () => T0 + 5 * MAX_AGE_MS });
    expect(res.source).toBe('stale-cache');
  });

  it('still returns fresh data when the cache cannot be written or read', async () => {
    const broken: GroupStore = {
      get: async () => { throw new Error('read denied'); },
      put: async () => { throw new Error('quota exceeded'); },
    };
    const res = await loadGroup('stations', { store: broken, fetchFn: ok(), now: () => T0 });
    expect(res.source).toBe('network');
    expect(res.records).toHaveLength(stations.length);
  });
});

describe('loadGroups', () => {
  it('reports failed groups without blocking the others', async () => {
    const fetchFn = vi.fn(async (url: string) =>
      url.includes('GROUP=weather') ? new Response('', { status: 500 }) : new Response(JSON.stringify(stations)),
    );
    const { loaded, failed } = await loadGroups(['stations', 'weather', 'visual'], {
      store: new MemoryStore(),
      fetchFn,
      now: () => T0,
    });
    expect(loaded.map((l) => l.group).sort()).toEqual(['stations', 'visual']);
    expect(failed).toHaveLength(1);
    expect(failed[0].group).toBe('weather');
    expect(failed[0].error.message).toContain('HTTP 500');
  });
});

describe('IdbStore (IndexedDB)', () => {
  it('round-trips a group and returns undefined for a missing one', async () => {
    const store = new IdbStore(new IDBFactory());
    expect(await store.get('stations')).toBeUndefined();
    const entry = cachedEntry(T0);
    await store.put(entry);
    expect(await store.get('stations')).toEqual(entry);
    expect(await store.get('weather')).toBeUndefined();
  });

  it('overwrites an existing group', async () => {
    const store = new IdbStore(new IDBFactory());
    await store.put(cachedEntry(T0));
    await store.put(cachedEntry(T0 + 1000));
    expect((await store.get('stations'))?.fetchedAt).toBe(T0 + 1000);
  });

  it('works end to end with the loader', async () => {
    const store = new IdbStore(new IDBFactory());
    const fetchFn = ok();
    await loadGroup('stations', { store, fetchFn, now: () => T0 });
    const second = await loadGroup('stations', { store, fetchFn, now: () => T0 + 1000 });
    expect(second.source).toBe('cache');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
