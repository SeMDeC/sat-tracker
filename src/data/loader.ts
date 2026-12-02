import type { OMMJsonObject } from 'satellite.js';
import { fetchGroup, type FetchFn } from './celestrak';
import type { GroupId } from './groups';
import type { GroupStore } from './store';

/** CelesTrak updates elements about every 2 hours; asking more often is discouraged. */
export const MAX_AGE_MS = 2 * 60 * 60 * 1000;

export type LoadSource = 'cache' | 'network' | 'stale-cache';

export interface LoadedGroup {
  group: GroupId;
  records: OMMJsonObject[];
  fetchedAt: number;
  source: LoadSource;
  dropped: number;
}

export interface LoaderDeps {
  store: GroupStore;
  fetchFn?: FetchFn;
  now?: () => number;
  maxAgeMs?: number;
}

/**
 * Returns a group from cache when fresh, otherwise downloads it.
 * If the download fails and an older copy exists, that copy is returned
 * (source "stale-cache") so the app still works offline.
 */
export async function loadGroup(group: GroupId, deps: LoaderDeps): Promise<LoadedGroup> {
  const { store, fetchFn, now = Date.now, maxAgeMs = MAX_AGE_MS } = deps;

  const cached = await store.get(group).catch(() => undefined);
  if (cached && now() - cached.fetchedAt < maxAgeMs) {
    return { group, records: cached.records, fetchedAt: cached.fetchedAt, source: 'cache', dropped: 0 };
  }

  try {
    const { records, dropped } = await fetchGroup(group, fetchFn);
    if (records.length === 0) throw new Error(`CelesTrak ${group}: no usable records`);
    const fetchedAt = now();
    // A failing cache write must not lose freshly downloaded data.
    await store.put({ group, fetchedAt, records }).catch(() => undefined);
    return { group, records, fetchedAt, source: 'network', dropped };
  } catch (err) {
    if (cached) {
      return { group, records: cached.records, fetchedAt: cached.fetchedAt, source: 'stale-cache', dropped: 0 };
    }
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
