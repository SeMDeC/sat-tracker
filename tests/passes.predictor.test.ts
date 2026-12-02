import { describe, it, expect } from 'vitest';
import { json2satrec, type OMMJsonObject } from 'satellite.js';
import stations from './fixtures/stations.json';
import { DARK_SUN_ELEVATION_DEG, findPasses, type Pass } from '../src/passes/predictor';
import { isSunlit, lookAngles, satelliteEci, sunElevationDeg, type Observer } from '../src/passes/geometry';
import { sunPosition } from '../src/astro/sun';
import { EARTH_RADIUS_KM } from '../src/globe/coords';

const ISS = (stations as unknown as OMMJsonObject[])[0];
const EPOCH = Date.parse(ISS.EPOCH + 'Z');
const issRec = json2satrec(ISS);
const BRUSSELS: Observer = { latDeg: 50.85, lonDeg: 4.35, altKm: 0.05 };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const el = (rec: typeof issRec, obs: Observer, t: number) => lookAngles(rec, obs, t)!.elDeg;

/** Independent, slow reference: scan every second and collect runs above the threshold. */
function bruteForcePasses(rec: typeof issRec, obs: Observer, from: number, to: number, minEl: number) {
  const out: { rise: number; set: number; maxEl: number; maxT: number }[] = [];
  let cur: { rise: number; set: number; maxEl: number; maxT: number } | null = null;
  for (let t = from; t <= to; t += 1000) {
    const e = el(rec, obs, t);
    if (e >= minEl) {
      if (!cur) cur = { rise: t, set: t, maxEl: e, maxT: t };
      cur.set = t;
      if (e > cur.maxEl) {
        cur.maxEl = e;
        cur.maxT = t;
      }
    } else if (cur) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  return out;
}

describe('findPasses: ISS over Brussels', () => {
  const from = EPOCH;
  const to = EPOCH + DAY;
  const passes = findPasses(issRec, BRUSSELS, from, to, { minElevationDeg: 10 });

  it('finds a plausible number of passes in a day', () => {
    expect(passes.length).toBeGreaterThanOrEqual(2);
    expect(passes.length).toBeLessThanOrEqual(8);
  });

  it('returns well-formed, ordered, non-overlapping passes', () => {
    for (const p of passes) {
      expect(p.rise.timeMs).toBeLessThan(p.culmination.timeMs);
      expect(p.culmination.timeMs).toBeLessThan(p.set.timeMs);
      expect(p.durationMs).toBe(p.set.timeMs - p.rise.timeMs);
      expect(p.culmination.elDeg).toBeGreaterThanOrEqual(10);
      for (const pt of [p.rise, p.culmination, p.set]) {
        expect(pt.azDeg).toBeGreaterThanOrEqual(0);
        expect(pt.azDeg).toBeLessThan(360);
      }
    }
    for (let i = 1; i < passes.length; i++) expect(passes[i].rise.timeMs).toBeGreaterThan(passes[i - 1].set.timeMs);
  });

  it('rises and sets exactly at the threshold elevation', () => {
    for (const p of passes) {
      expect(el(issRec, BRUSSELS, p.rise.timeMs)).toBeCloseTo(10, 1);
      expect(el(issRec, BRUSSELS, p.set.timeMs)).toBeCloseTo(10, 1);
      expect(p.rise.elDeg).toBeCloseTo(10, 1);
      expect(p.set.elDeg).toBeCloseTo(10, 1);
    }
  });

  it('agrees with a 1-second brute-force scan', () => {
    const ref = bruteForcePasses(issRec, BRUSSELS, from, to, 10).filter((r) => r.rise > from && r.set < to);
    const mine = passes.filter((p) => p.rise.timeMs > from && p.set.timeMs < to);
    expect(mine).toHaveLength(ref.length);
    mine.forEach((p, i) => {
      expect(Math.abs(p.rise.timeMs - ref[i].rise)).toBeLessThanOrEqual(1500);
      expect(Math.abs(p.set.timeMs - ref[i].set)).toBeLessThanOrEqual(1500);
      expect(Math.abs(p.culmination.timeMs - ref[i].maxT)).toBeLessThanOrEqual(2500);
      expect(p.culmination.elDeg).toBeGreaterThanOrEqual(ref[i].maxEl - 0.01);
      expect(p.culmination.elDeg).toBeLessThan(ref[i].maxEl + 0.05);
    });
  });

  it('keeps visible windows inside the pass, with a sunlit satellite and a dark sky', () => {
    let visibleCount = 0;
    for (const p of passes) {
      if (!p.visible) {
        expect(p.visibleStartMs).toBeNull();
        expect(p.visibleEndMs).toBeNull();
        continue;
      }
      visibleCount++;
      const a = p.visibleStartMs!;
      const b = p.visibleEndMs!;
      expect(a).toBeGreaterThanOrEqual(p.rise.timeMs - 1000);
      expect(b).toBeLessThanOrEqual(p.set.timeMs + 1000);
      expect(b).toBeGreaterThanOrEqual(a);
      for (const t of [a + 1000, (a + b) / 2, b - 1000]) {
        if (t < a || t > b) continue;
        const sat = satelliteEci(issRec, t)!;
        expect(isSunlit(sat, sunPosition(new Date(t)).eci)).toBe(true);
        expect(sunElevationDeg(BRUSSELS, t)).toBeLessThan(DARK_SUN_ELEVATION_DEG + 0.05);
      }
    }
    // Not asserting a count (it depends on the season); just that the flags are consistent.
    expect(visibleCount).toBeLessThanOrEqual(passes.length);
  });
});

describe('findPasses: visibility over a longer span', () => {
  it('marks some passes visible and some not over ten days, and a visible pass has its edges at real transitions', () => {
    const passes = findPasses(issRec, BRUSSELS, EPOCH, EPOCH + 10 * DAY, { minElevationDeg: 10 });
    const vis = passes.filter((p) => p.visible);
    const hidden = passes.filter((p) => !p.visible);
    expect(vis.length).toBeGreaterThan(0);
    expect(hidden.length).toBeGreaterThan(0);

    const dark = (t: number) =>
      sunElevationDeg(BRUSSELS, t) < DARK_SUN_ELEVATION_DEG && isSunlit(satelliteEci(issRec, t)!, sunPosition(new Date(t)).eci);
    for (const p of vis) {
      const a = p.visibleStartMs!;
      const b = p.visibleEndMs!;
      expect(dark(a + 1500)).toBe(true);
      expect(dark(b - 1500)).toBe(true);
      // Unless the window starts or ends with the pass, one second beyond its edge must not qualify.
      if (a > p.rise.timeMs + 2000) expect(dark(a - 2500)).toBe(false);
      if (b < p.set.timeMs - 2000) expect(dark(b + 2500)).toBe(false);
    }
    for (const p of hidden) {
      for (let t = p.rise.timeMs; t <= p.set.timeMs; t += 20_000) expect(dark(t)).toBe(false);
    }
  });
});

describe('findPasses: threshold and edge cases', () => {
  it('a 0° threshold gives the same culminations with longer passes', () => {
    const low = findPasses(issRec, BRUSSELS, EPOCH, EPOCH + DAY, { minElevationDeg: 0 });
    const high = findPasses(issRec, BRUSSELS, EPOCH, EPOCH + DAY, { minElevationDeg: 10 });
    expect(low.length).toBeGreaterThanOrEqual(high.length);
    for (const h of high) {
      const match = low.find((l) => Math.abs(l.culmination.timeMs - h.culmination.timeMs) < 3000);
      expect(match).toBeDefined();
      expect(match!.durationMs).toBeGreaterThan(h.durationMs);
      expect(match!.rise.timeMs).toBeLessThan(h.rise.timeMs);
    }
  });

  it('reports a pass already in progress at the start of the window, with its true rise', () => {
    const [p] = findPasses(issRec, BRUSSELS, EPOCH, EPOCH + DAY, { minElevationDeg: 10 });
    const mid = p.culmination.timeMs;
    const inProgress = findPasses(issRec, BRUSSELS, mid, mid + 2 * HOUR, { minElevationDeg: 10 });
    expect(inProgress[0].rise.timeMs).toBeLessThan(mid);
    expect(Math.abs(inProgress[0].rise.timeMs - p.rise.timeMs)).toBeLessThanOrEqual(1500);
    expect(Math.abs(inProgress[0].set.timeMs - p.set.timeMs)).toBeLessThanOrEqual(1500);
  });

  it('completes a pass that is still going when the window ends', () => {
    const [p] = findPasses(issRec, BRUSSELS, EPOCH, EPOCH + DAY, { minElevationDeg: 10 });
    const cut = findPasses(issRec, BRUSSELS, EPOCH, p.culmination.timeMs, { minElevationDeg: 10 });
    const same = cut.find((c) => Math.abs(c.rise.timeMs - p.rise.timeMs) < 2000)!;
    expect(Math.abs(same.set.timeMs - p.set.timeMs)).toBeLessThanOrEqual(1500);
  });

  it('finds nothing for a satellite that never rises (ISS from the north pole)', () => {
    const pole: Observer = { latDeg: 89.5, lonDeg: 0, altKm: 0 };
    expect(findPasses(issRec, pole, EPOCH, EPOCH + 2 * DAY, { minElevationDeg: 0 })).toEqual([]);
  });

  it('finds nothing when the window is empty or reversed', () => {
    expect(findPasses(issRec, BRUSSELS, EPOCH, EPOCH)).toEqual([]);
    expect(findPasses(issRec, BRUSSELS, EPOCH + DAY, EPOCH)).toEqual([]);
  });

  it('survives a satellite SGP4 cannot propagate', () => {
    const decayed = json2satrec({ ...ISS, MEAN_MOTION: 15.5, BSTAR: 0.5, MEAN_MOTION_DOT: 0.5 });
    expect(() => findPasses(decayed, BRUSSELS, EPOCH + 90 * DAY, EPOCH + 91 * DAY)).not.toThrow();
  });
});

describe('findPasses: analytic check with an equatorial circular orbit', () => {
  // A satellite in the equatorial plane passes through the zenith of an equatorial observer on every revolution.
  const MEAN_MOTION = 15; // rev/day
  const omm: OMMJsonObject = {
    ...ISS,
    OBJECT_NAME: 'EQUATORIAL',
    MEAN_MOTION,
    ECCENTRICITY: 0.0001,
    INCLINATION: 0.001,
    RA_OF_ASC_NODE: 0,
    ARG_OF_PERICENTER: 0,
    MEAN_ANOMALY: 0,
    BSTAR: 0,
    MEAN_MOTION_DOT: 0,
  };
  const rec = json2satrec(omm);
  const obs: Observer = { latDeg: 0, lonDeg: 20, altKm: 0 };
  const passes = findPasses(rec, obs, EPOCH, EPOCH + 12 * HOUR, { minElevationDeg: 0 });

  it('passes through the zenith each time', () => {
    expect(passes.length).toBeGreaterThanOrEqual(5);
    for (const p of passes) expect(p.culmination.elDeg).toBeGreaterThan(89);
  });

  it('lasts as long as the geometry says', () => {
    // Central angle from zenith to horizon: cos γ = R / a. Relative angular speed = n - ωEarth.
    const n = (MEAN_MOTION * 2 * Math.PI) / 86_400;
    const a = Math.cbrt(398600.4418 / (n * n));
    const gamma = Math.acos(EARTH_RADIUS_KM / a);
    const wEarth = 7.2921159e-5;
    const expectedS = (2 * gamma) / (n - wEarth);
    const full = passes.filter((p) => p.rise.timeMs > EPOCH && p.set.timeMs < EPOCH + 12 * HOUR);
    expect(full.length).toBeGreaterThan(0);
    for (const p of full) expect(Math.abs(p.durationMs / 1000 - expectedS)).toBeLessThan(20);
  });

  it('rises in the west and sets in the east for a prograde orbit seen from the equator', () => {
    const p = passes.find((x) => x.rise.timeMs > EPOCH)!;
    // Rising from the west (≈270°) and setting in the east (≈90°) through the zenith, where azimuth flips; the
    // exact numbers near the zenith are unstable, but the horizon ends are not.
    expect(Math.abs(((p.rise.azDeg - 270 + 540) % 360) - 180)).toBeLessThan(5);
    expect(Math.abs(((p.set.azDeg - 90 + 540) % 360) - 180)).toBeLessThan(5);
  });
});

describe('findPasses: reference passes from Heavens-Above', () => {
  // Heavens-Above "ISS passes" for Brussels (50.85°N 4.35°E, 50 m), 2-12 Dec 2026, UTC, fetched 2026-12-02 15:07 UTC.
  // They use the same element set as the fixture (epoch 2026-12-02 00:55:31). Heavens-Above lists only visible passes.
  const utc = (d: number, h: number, m: number, s: number) => Date.UTC(2026, 11, d, h, m, s);
  const passes = findPasses(issRec, BRUSSELS, Date.UTC(2026, 11, 2), Date.UTC(2026, 11, 12), { minElevationDeg: 10 });
  const visible = passes.filter((p) => p.visible);
  const reference = [
    { start: utc(2, 16, 53, 32), peak: utc(2, 16, 55, 15), peakEl: 13, end: utc(2, 16, 56, 57), startAz: 'WSW', peakAz: 'SW', endAz: 'S' },
    { start: utc(11, 6, 27, 34), peak: utc(11, 6, 29, 33), peakEl: 15, end: utc(11, 6, 31, 33), startAz: 'S', peakAz: 'SE', endAz: 'ESE' },
  ];
  const compass = (az: number) =>
    ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(az / 22.5) % 16];

  it('finds exactly the passes Heavens-Above calls visible', () => {
    expect(visible).toHaveLength(reference.length);
  });

  it('matches their start, highest point and end times within 2 seconds, and altitudes within a degree', () => {
    reference.forEach((ref, i) => {
      const p = visible[i];
      expect(Math.abs(p.rise.timeMs - ref.start)).toBeLessThanOrEqual(2000);
      expect(Math.abs(p.culmination.timeMs - ref.peak)).toBeLessThanOrEqual(2000);
      expect(Math.abs(p.set.timeMs - ref.end)).toBeLessThanOrEqual(2000);
      expect(Math.abs(p.culmination.elDeg - ref.peakEl)).toBeLessThan(1);
      expect(Math.abs(p.rise.elDeg - 10)).toBeLessThan(0.1);
    });
  });

  it('matches their compass directions', () => {
    reference.forEach((ref, i) => {
      const p = visible[i];
      expect(compass(p.rise.azDeg)).toBe(ref.startAz);
      expect(compass(p.culmination.azDeg)).toBe(ref.peakAz);
      expect(compass(p.set.azDeg)).toBe(ref.endAz);
    });
  });
});
