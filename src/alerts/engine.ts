import type { SatRec } from 'satellite.js';
import type { Observer } from '../passes/geometry';
import { findPasses, type Pass } from '../passes/predictor';
import { formatCompass } from '../ui/format';

const WATCH_KEY = 'sat-tracker.watch';
const FIRED_KEY = 'sat-tracker.alerts-fired';
const MAX_FIRED = 200;
const DEFAULT_LEAD_MIN = 10;
/** How often the pass list is rebuilt, and how far ahead it looks. */
const REFRESH_MS = 30 * 60_000;
const LOOKAHEAD_MS = 36 * 3_600_000;
const MIN_MS = 60_000;

export interface AlertCandidate {
  /** Identifies one pass of one satellite, so it alerts only once. */
  key: string;
  satId: number;
  name: string;
  pass: Pass;
}

export interface AlertMessage {
  title: string;
  body: string;
}

/** What `notify` receives: the message plus which satellite it is about. */
export interface FiredAlert extends AlertMessage {
  satId: number;
  key: string;
}

/** Same pass gives the same key even when a refresh moves its rise time by a few seconds. */
export function alertKey(satId: number, riseMs: number): string {
  return `${satId}:${Math.round(riseMs / MIN_MS)}`;
}

/**
 * Passes that should alert at `nowMs`: from `leadMs` before the rise until the highest point,
 * minus any already sent. Soonest first.
 */
export function dueAlerts(
  candidates: readonly AlertCandidate[],
  nowMs: number,
  leadMs: number,
  fired: ReadonlySet<string>,
): AlertCandidate[] {
  return candidates
    .filter((c) => !fired.has(c.key) && nowMs >= c.pass.rise.timeMs - leadMs && nowMs < c.pass.culmination.timeMs)
    .sort((a, b) => a.pass.rise.timeMs - b.pass.rise.timeMs);
}

const defaultTime = (ms: number) =>
  new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }).format(ms);

export function alertMessage(name: string, pass: Pass, nowMs: number, fmtTime: (ms: number) => string = defaultTime): AlertMessage {
  const minutes = Math.round((pass.rise.timeMs - nowMs) / MIN_MS);
  const when = minutes <= 0 ? 'starting now' : `in ${minutes} min`;
  const end = pass.visibleEndMs ?? pass.set.timeMs;
  return {
    title: `${name}: visible pass ${when}`,
    body:
      `Rises in the ${formatCompass(pass.rise.azDeg)} at ${fmtTime(pass.rise.timeMs)}, ` +
      `peaks at ${Math.round(pass.culmination.elDeg)}° in the ${formatCompass(pass.culmination.azDeg)} at ${fmtTime(pass.culmination.timeMs)}, ` +
      `visible until ${fmtTime(end)}.`,
  };
}

type ReadStorage = Pick<Storage, 'getItem'>;
type WriteStorage = Pick<Storage, 'setItem' | 'removeItem'>;

export interface WatchSettings {
  /** NORAD ids to alert for. */
  ids: number[];
  leadMin: number;
}

/** Settings from this browser; junk or blocked storage gives the defaults. */
export function loadWatch(storage?: ReadStorage): WatchSettings {
  try {
    const raw = (storage ?? localStorage).getItem(WATCH_KEY);
    const v = raw ? (JSON.parse(raw) as Partial<WatchSettings>) : {};
    const ids = Array.isArray(v.ids) ? v.ids.filter((n): n is number => Number.isInteger(n) && n > 0) : [];
    const leadMin = typeof v.leadMin === 'number' && v.leadMin > 0 && v.leadMin <= 240 ? v.leadMin : DEFAULT_LEAD_MIN;
    return { ids: [...new Set(ids)], leadMin };
  } catch {
    return { ids: [], leadMin: DEFAULT_LEAD_MIN };
  }
}

export function saveWatch(s: WatchSettings, storage?: WriteStorage): void {
  try {
    (storage ?? localStorage).setItem(WATCH_KEY, JSON.stringify(s));
  } catch {
    // Not remembered; the alerts still work this session.
  }
}

export function loadFired(storage?: ReadStorage): string[] {
  try {
    const raw = (storage ?? localStorage).getItem(FIRED_KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string').slice(-MAX_FIRED) : [];
  } catch {
    return [];
  }
}

export function saveFired(keys: readonly string[], storage?: WriteStorage): void {
  try {
    (storage ?? localStorage).setItem(FIRED_KEY, JSON.stringify(keys.slice(-MAX_FIRED)));
  } catch {
    // Worst case an alert repeats after a reload.
  }
}

export interface AlertDeps {
  getObserver(): Observer | null;
  /** Name and orbit for a NORAD id; null if it is not in the catalogue. */
  resolve(id: number): { name: string; rec: SatRec } | null;
  notify(alert: FiredAlert): void;
  now(): number;
  storage?: ReadStorage & WriteStorage;
}

/**
 * Watches a set of satellites and calls `notify` shortly before each of their visible passes.
 * Runs in the page: `tick()` is meant to be called every few seconds. Pass lists are rebuilt
 * from real time every half hour, whenever the watch list or location changes, and on demand.
 */
export class AlertEngine {
  private watched: Set<number>;
  private lead: number;
  private candidates: AlertCandidate[] = [];
  private fired: string[];
  private lastRefreshMs = Number.NEGATIVE_INFINITY;

  private readonly deps: AlertDeps;

  constructor(deps: AlertDeps) {
    this.deps = deps;
    const saved = loadWatch(deps.storage);
    this.watched = new Set(saved.ids);
    this.lead = saved.leadMin;
    this.fired = loadFired(deps.storage);
  }

  get leadMin(): number {
    return this.lead;
  }

  isWatched(id: number): boolean {
    return this.watched.has(id);
  }

  get watchedIds(): number[] {
    return [...this.watched];
  }

  setWatched(id: number, on: boolean): void {
    if (on) this.watched.add(id);
    else this.watched.delete(id);
    this.persist();
    this.refresh();
  }

  setLeadMin(min: number): void {
    if (!(min > 0)) return;
    this.lead = min;
    this.persist();
  }

  /** Passes still ahead for the watched satellites, soonest first. */
  upcoming(): AlertCandidate[] {
    return [...this.candidates].sort((a, b) => a.pass.rise.timeMs - b.pass.rise.timeMs);
  }

  /** Rebuilds the list of upcoming visible passes. */
  refresh(): void {
    const now = this.deps.now();
    this.lastRefreshMs = now;
    const observer = this.deps.getObserver();
    const out: AlertCandidate[] = [];
    if (observer) {
      for (const id of this.watched) {
        const sat = this.deps.resolve(id);
        if (!sat) continue;
        for (const pass of findPasses(sat.rec, observer, now, now + LOOKAHEAD_MS, { minElevationDeg: 10 })) {
          if (pass.visible) out.push({ key: alertKey(id, pass.rise.timeMs), satId: id, name: sat.name, pass });
        }
      }
    }
    this.candidates = out;
  }

  /** Sends any alert that has come due. Cheap; call every few seconds. */
  tick(): void {
    const now = this.deps.now();
    if (now - this.lastRefreshMs >= REFRESH_MS || now < this.lastRefreshMs) this.refresh();
    const due = dueAlerts(this.candidates, now, this.lead * MIN_MS, new Set(this.fired));
    for (const c of due) {
      this.fired.push(c.key);
      saveFired(this.fired, this.deps.storage);
      this.deps.notify({ ...alertMessage(c.name, c.pass, now), satId: c.satId, key: c.key });
    }
  }

  private persist(): void {
    saveWatch({ ids: [...this.watched], leadMin: this.lead }, this.deps.storage);
  }
}
