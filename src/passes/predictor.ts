import type { SatRec } from 'satellite.js';
import { sunPosition } from '../astro/sun';
import { isSunlit, lookAngles, satelliteEci, sunElevationDeg, type Observer } from './geometry';

/** The sky is dark enough to see a lit satellite when the Sun is more than this far below the horizon (end of civil twilight). */
export const DARK_SUN_ELEVATION_DEG = -6;

export interface PassPoint {
  timeMs: number;
  azDeg: number;
  elDeg: number;
}

export interface Pass {
  /** Where the satellite climbs above the threshold elevation. */
  rise: PassPoint;
  /** Highest point of the pass. */
  culmination: PassPoint;
  /** Where it drops below the threshold again. */
  set: PassPoint;
  durationMs: number;
  /** True when part of the pass is both sunlit (satellite) and dark (observer's sky). */
  visible: boolean;
  /** First and last instants inside the pass that satisfy both conditions; null when not visible. */
  visibleStartMs: number | null;
  visibleEndMs: number | null;
  /** Is the satellite in sunlight at its highest point? */
  sunlitAtCulmination: boolean;
  /** Sun elevation at the observer at the highest point, degrees. */
  sunElAtCulmination: number;
}

export interface PassOptions {
  /** Passes count from this elevation up. Default 10°, like most pass lists. */
  minElevationDeg?: number;
  /** Observer's sky counts as dark below this Sun elevation. Default -6°. */
  sunElevationMaxDeg?: number;
}

const DEFAULT_MIN_EL = 10;
const MIN_STEP_MS = 10_000;
const MAX_STEP_MS = 60_000;
/** Bisection stops when the bracket is this narrow. */
const TIME_TOLERANCE_MS = 250;
/** Sampling step inside a pass when looking for the visible window. */
const VISIBILITY_STEP_MS = 5_000;
/** How far past the end of the window a pass in progress is followed to find its end. */
const MAX_OVERRUN_MS = 30 * 60_000;
const GOLDEN = (Math.sqrt(5) - 1) / 2;

/** Elevation minus the threshold; -Infinity where SGP4 has no result, so those instants count as "below". */
function margin(rec: SatRec, obs: Observer, minEl: number, ms: number): number {
  const la = lookAngles(rec, obs, ms);
  return la ? la.elDeg - minEl : -Infinity;
}

/** Finds the moment f changes sign between lo (f(lo) has sign `loSign`) and hi. */
function bisect(f: (t: number) => boolean, lo: number, hi: number): number {
  // f(lo) is the state at lo; f(hi) is the opposite.
  while (hi - lo > TIME_TOLERANCE_MS) {
    const mid = (lo + hi) / 2;
    if (f(mid) === f(lo)) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function pointAt(rec: SatRec, obs: Observer, ms: number): PassPoint {
  const la = lookAngles(rec, obs, ms)!;
  return { timeMs: ms, azDeg: la.azDeg, elDeg: la.elDeg };
}

/** Highest point of a pass: golden-section search, valid because elevation rises then falls within a pass. */
function findCulmination(rec: SatRec, obs: Observer, rise: number, set: number): number {
  const f = (t: number) => lookAngles(rec, obs, t)?.elDeg ?? -90;
  let a = rise;
  let b = set;
  let c = b - GOLDEN * (b - a);
  let d = a + GOLDEN * (b - a);
  let fc = f(c);
  let fd = f(d);
  while (b - a > TIME_TOLERANCE_MS) {
    if (fc > fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - GOLDEN * (b - a);
      fc = f(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + GOLDEN * (b - a);
      fd = f(d);
    }
  }
  return (a + b) / 2;
}

/**
 * All passes of a satellite above `minElevationDeg` between startMs and endMs, in time order.
 *
 * A pass already under way at startMs is reported with its true rise (earlier than startMs), and one
 * still under way at endMs with its true set, so the caller always gets whole passes.
 *
 * Method: step through time (about 1/180 of an orbit), spot where elevation crosses the threshold, refine
 * each crossing by bisection, then find the peak by golden-section search. Visibility inside each pass
 * is found by sampling every few seconds and refining the edges.
 */
export function findPasses(
  rec: SatRec,
  obs: Observer,
  startMs: number,
  endMs: number,
  options: PassOptions = {},
): Pass[] {
  if (!(endMs > startMs)) return [];
  const minEl = options.minElevationDeg ?? DEFAULT_MIN_EL;
  const darkBelow = options.sunElevationMaxDeg ?? DARK_SUN_ELEVATION_DEG;
  const periodMs = rec.no > 0 ? ((2 * Math.PI) / rec.no) * 60_000 : 90 * 60_000; // rec.no is rad/min
  const step = Math.min(MAX_STEP_MS, Math.max(MIN_STEP_MS, periodMs / 180));

  const above = (t: number) => margin(rec, obs, minEl, t) >= 0;
  const passes: Pass[] = [];

  let t = startMs;
  let wasAbove = above(t);
  let riseMs: number | null = null;

  if (wasAbove) {
    // Already up: walk back (at most one orbit) to where it came up.
    let back = t;
    const limit = t - periodMs;
    while (back > limit && above(back - step)) back -= step;
    riseMs = back > limit ? bisect(above, back - step, back) : back;
  }

  const finishPass = (rise: number, set: number) => {
    passes.push(buildPass(rec, obs, rise, set, darkBelow));
  };

  // Scan to the end of the window, then keep going only to close a pass that is still in progress.
  const hardEnd = endMs + MAX_OVERRUN_MS;
  while (t < hardEnd) {
    const next = t + step;
    if (next > endMs && riseMs === null) break;
    const nowAbove = above(next);
    if (nowAbove && !wasAbove) {
      riseMs = bisect(above, t, next);
    } else if (!nowAbove && wasAbove && riseMs !== null) {
      finishPass(riseMs, bisect(above, t, next));
      riseMs = null;
    }
    wasAbove = nowAbove;
    t = next;
  }

  // A pass that begins after the window's end is not wanted; one that began inside it was closed above.
  return passes.filter((p) => p.rise.timeMs < endMs);
}

function buildPass(rec: SatRec, obs: Observer, riseMs: number, setMs: number, darkBelow: number): Pass {
  const peakMs = findCulmination(rec, obs, riseMs, setMs);
  const culmination = pointAt(rec, obs, peakMs);
  const sunDirAtPeak = sunPosition(new Date(peakMs)).eci;
  const peakEci = satelliteEci(rec, peakMs);

  const visibleAt = (ms: number): boolean => {
    const sat = satelliteEci(rec, ms);
    if (!sat) return false;
    return sunElevationDeg(obs, ms) < darkBelow && isSunlit(sat, sunPosition(new Date(ms)).eci);
  };

  let first: number | null = null;
  let last: number | null = null;
  let prevT = riseMs;
  let prevV = visibleAt(riseMs);
  if (prevV) first = last = riseMs;
  for (let ms = riseMs + VISIBILITY_STEP_MS; ; ms += VISIBILITY_STEP_MS) {
    const tt = Math.min(ms, setMs);
    const v = visibleAt(tt);
    if (v && !prevV) {
      const edge = bisect(visibleAt, prevT, tt);
      if (first === null) first = edge;
    }
    if (!v && prevV) last = bisect(visibleAt, prevT, tt);
    if (v) last = tt;
    prevT = tt;
    prevV = v;
    if (tt >= setMs) break;
  }
  // A window that closes between samples ends at the bisected edge, not at the last sampled instant.
  const visible = first !== null && last !== null;

  return {
    rise: pointAt(rec, obs, riseMs),
    culmination,
    set: pointAt(rec, obs, setMs),
    durationMs: setMs - riseMs,
    visible,
    visibleStartMs: visible ? first : null,
    visibleEndMs: visible ? last : null,
    sunlitAtCulmination: peakEci ? isSunlit(peakEci, sunDirAtPeak) : false,
    sunElAtCulmination: sunElevationDeg(obs, peakMs),
  };
}
