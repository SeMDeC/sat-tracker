import type { OMMJsonObject } from 'satellite.js';
import { fetchGroup, type FetchFn } from './celestrak';
import type { GroupId } from './groups';
import type { GroupRelay } from './relay';
import type { GroupStore } from './store';

/** CelesTrak updates elements about every 2 hours; asking more often is discouraged. */
export const MAX_AGE_MS = 2 * 60 * 60 * 1000;

export type LoadSource = 'cache' | 'network' | 'stale-cache';

export interface LoadedGroup {
  group: GroupId;
  records: OMMJsonObject[];
  /** When the data was downloaded from CelesTrak (by us, or by the relay job), Unix ms. */
  fetchedAt: number;
  source: LoadSource;
  dropped: number;
  /** For source "network": which route delivered it. */
  via?: 'relay' | 'celestrak';
}

export interface LoaderDeps {
  store: GroupStore;
  /** Same-origin copy of the data, tried before CelesTrak. */
  relay?: GroupRelay;
  fetchFn?: FetchFn;
  now?: () => number;
  maxAgeMs?: number;
}

interface Downloaded {
  records: OMMJsonObject[];
  dropped: number;
  fetchedAt: number;
  via: 'relay' | 'celestrak';
}

/** Relay first (no rate limit), CelesTrak directly if the relay cannot help. */
async function download(group: GroupId, deps: LoaderDeps, now: () => number): Promise<Downloaded> {
  if (deps.relay) {
    try {
      const r = await deps.relay.fetchGroup(group);
      return { records: r.records, dropped: r.dropped, fetchedAt: r.fetchedAt, via: 'relay' };
    } catch {
      // No relay on this host (e.g. dev server) or it lacks this group: ask CelesTrak instead.
    }
  }
  const { records, dropped } = await fetchGroup(group, deps.fetchFn);
  if (records.length === 0) throw new Error(`CelesTrak ${group}: no usable records`);
  return { records, dropped, fetchedAt: now(), via: 'celestrak' };
}

/**
 * Returns a group from cache when fresh, otherwise downloads it.
 * If the download fails and an older copy exists, that copy is returned
 * (source "stale-cache") so the app still works offline.
 */
export async function loadGroup(group: GroupId, deps: LoaderDeps): Promise<LoadedGroup> {
  const { store, now = Date.now, maxAgeMs = MAX_AGE_MS } = deps;

  const cached = await store.get(group).catch(() => undefined);
  if (cached && now() - cached.fetchedAt < maxAgeMs) {
    return { group, records: cached.records, fetchedAt: cached.fetchedAt, source: 'cache', dropped: 0 };
  }

  const stale = (): LoadedGroup | undefined =>
    cached && { group, records: cached.records, fetchedAt: cached.fetchedAt, source: 'stale-cache', dropped: 0 };

  try {
    const got = await download(group, deps, now);
    // Never replace newer data with an older copy (a stalled relay can lag behind a direct download).
    if (cached && cached.fetchedAt >= got.fetchedAt) return stale()!;
    // A failing cache write must not lose freshly downloaded data.
    await store.put({ group, fetchedAt: got.fetchedAt, records: got.records }).catch(() => undefined);
    return { group, records: got.records, fetchedAt: got.fetchedAt, source: 'network', dropped: got.dropped, via: got.via };
  } catch (err) {
    const fallback = stale();
    if (fallback) return fallback;
    throw err;
  }
}

export interface LoadAllResult {
  loaded: LoadedGroup[];
  failed: { group: GroupId; error: Error }[];
}

/** Loads several groups in parallel; one failing group does not block the others. */
export async function loadGroups(groups: readonly GroupId[], deps: LoaderDeps): Promise<LoadAllResult> {
  const settled = await Promise.allSettled(groups.map((g) => loadGroup(g, deps)));
  const loaded: LoadedGroup[] = [];
  const failed: LoadAllResult['failed'] = [];
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') loaded.push(r.value);
    else failed.push({ group: groups[i], error: r.reason instanceof Error ? r.reason : new Error(String(r.reason)) });
  });
  return { loaded, failed };
}
