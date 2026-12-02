import { parseGroup, type FetchFn, type ParsedGroup } from './celestrak';
import type { GroupId } from './groups';

export interface RelayManifest {
  /** When the relay last ran, Unix ms. */
  generatedAt: number;
  groups: Partial<Record<GroupId, { count: number; fetchedAt: number; origin?: string }>>;
}

export interface RelayGroup extends ParsedGroup {
  /** When this data was downloaded from CelesTrak (not when we fetched it from the relay), Unix ms. */
  fetchedAt: number;
}

/** What the loader needs from a relay; lets tests supply a fake. */
export interface GroupRelay {
  fetchGroup(group: GroupId): Promise<RelayGroup>;
}

function isManifest(value: unknown): value is RelayManifest {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Record<string, unknown>;
  return Number.isFinite(m.generatedAt) && typeof m.groups === 'object' && m.groups !== null;
}

/**
 * Reads orbit data that a scheduled job published next to the site (see scripts/relay.mjs).
 * Same-origin static files: no CelesTrak rate limit and no CORS surprises.
 */
export class RelaySource implements GroupRelay {
  private readonly base: string;
  private readonly fetchFn: FetchFn;
  private manifestPromise: Promise<RelayManifest> | undefined;

  /** @param base URL prefix of the data folder, ending in "/", e.g. "./data/". */
  constructor(base: string, fetchFn: FetchFn = (u) => fetch(u)) {
    this.base = base.endsWith('/') ? base : `${base}/`;
    this.fetchFn = fetchFn;
  }

  /** Loaded once per page; a failure is remembered so six groups do not fetch it six times. */
  private manifest(): Promise<RelayManifest> {
    this.manifestPromise ??= (async () => {
      const res = await this.fetchFn(`${this.base}manifest.json`);
      if (!res.ok) throw new Error(`relay manifest: HTTP ${res.status}`);
      const json: unknown = await res.json().catch(() => {
        throw new Error('relay manifest: not valid JSON');
      });
      if (!isManifest(json)) throw new Error('relay manifest: unexpected shape');
      return json;
    })();
    return this.manifestPromise;
  }

  async fetchGroup(group: GroupId): Promise<RelayGroup> {
    const meta = (await this.manifest()).groups[group];
    if (!meta || !Number.isFinite(meta.fetchedAt)) throw new Error(`relay has no ${group}`);

    const res = await this.fetchFn(`${this.base}${group}.json`);
    if (!res.ok) throw new Error(`relay ${group}: HTTP ${res.status}`);
    const json: unknown = await res.json().catch(() => {
      throw new Error(`relay ${group}: not valid JSON`);
    });
    const parsed = parseGroup(json);
    if (parsed.records.length === 0) throw new Error(`relay ${group}: no usable records`);
    return { ...parsed, fetchedAt: meta.fetchedAt };
  }
}
