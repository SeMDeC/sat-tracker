import { describe, it, expect } from 'vitest';
import { json2satrec, gstime, eciToEcf, type OMMJsonObject } from 'satellite.js';
import { subsolarPoint, sunPosition } from '../src/astro/sun';
import { isSunlit, lookAngles, satelliteEci, sunElevationDeg, type Observer } from '../src/passes/geometry';
import stations from './fixtures/stations.json';

const ISS = (stations as unknown as OMMJsonObject[])[0];
const EPOCH = Date.parse(ISS.EPOCH + 'Z');
const R = 6378.137;

describe('sunElevationDeg', () => {
  it('is ~90° at the sub-solar point and ~-90° on the opposite side of the Earth', () => {
    const t = Date.UTC(2026, 5, 21, 10, 30);
    const p = subsolarPoint(new Date(t));
    const here: Observer = { latDeg: p.latDeg, lonDeg: p.lonDeg, altKm: 0 };
    expect(sunElevationDeg(here, t)).toBeGreaterThan(89.9);
    const anti: Observer = { latDeg: -p.latDeg, lonDeg: p.lonDeg + 180, altKm: 0 };
    expect(sunElevationDeg(anti, t)).toBeLessThan(-89.9);
  });

  it('is near 0° at the terminator, 90° of arc from the sub-solar point', () => {
    const t = Date.UTC(2026, 2, 20, 12, 0); // near the equinox: sub-solar point on the equator
    const p = subsolarPoint(new Date(t));
    const edge: Observer = { latDeg: 0, lonDeg: p.lonDeg + 90, altKm: 0 };
    expect(Math.abs(sunElevationDeg(edge, t))).toBeLessThan(1.5);
  });

  it('puts the midsummer noon Sun in Brussels about 62° up and midnight well below the horizon', () => {
    const brussels: Observer = { latDeg: 50.85, lonDeg: 4.35, altKm: 0.05 };
    const noon = Date.UTC(2026, 5, 21, 11, 0); // solar noon is ~11:00 UTC in Brussels in June (CEST 13:00ish)
    let best = -90;
    for (let m = -60; m <= 60; m += 5) best = Math.max(best, sunElevationDeg(brussels, noon + m * 60_000));
    expect(best).toBeGreaterThan(62);
    expect(best).toBeLessThan(63);
    expect(sunElevationDeg(brussels, Date.UTC(2026, 5, 21, 22, 0))).toBeLessThan(-5);
  });
});

describe('isSunlit (cylindrical shadow)', () => {
  const sun = { x: 1, y: 0, z: 0 };
  it('is lit on the day side', () => {
    expect(isSunlit({ x: 7000, y: 0, z: 0 }, sun)).toBe(true);
    expect(isSunlit({ x: 100, y: 0, z: 7000 }, sun)).toBe(true);
  });
  it('is dark directly behind the Earth', () => {
    expect(isSunlit({ x: -7000, y: 0, z: 0 }, sun)).toBe(false);
    expect(isSunlit({ x: -7000, y: R - 100, z: 0 }, sun)).toBe(false);
  });
  it('is lit behind the Earth but outside the shadow cylinder', () => {
    expect(isSunlit({ x: -7000, y: R + 100, z: 0 }, sun)).toBe(true);
  });
  it('is lit on the terminator plane above the surface', () => {
    expect(isSunlit({ x: 0, y: 6800, z: 0 }, sun)).toBe(true);
    expect(isSunlit({ x: -1, y: 6000, z: 0 }, sun)).toBe(false); // just past the plane, inside the cylinder
  });
});

describe('lookAngles', () => {
  const rec = json2satrec(ISS);

  it('puts a satellite directly overhead at 90° elevation', () => {
    const t = EPOCH + 3 * 60_000;
    const eci = satelliteEci(rec, t)!;
    const ecf = eciToEcf(eci, gstime(new Date(t)));
    const lat = Math.asin(ecf.z / Math.hypot(ecf.x, ecf.y, ecf.z));
    const lon = Math.atan2(ecf.y, ecf.x);
    // Geocentric vs geodetic latitude differ by a fraction of a degree, so test a point just below.
    const obs: Observer = { latDeg: (lat * 180) / Math.PI, lonDeg: (lon * 180) / Math.PI, altKm: 0 };
    const la = lookAngles(rec, obs, t)!;
    expect(la.elDeg).toBeGreaterThan(85);
    expect(la.rangeKm).toBeGreaterThan(380);
    expect(la.rangeKm).toBeLessThan(470);
  });

  it('is below the horizon on the far side of the Earth', () => {
    const t = EPOCH + 3 * 60_000;
    const eci = satelliteEci(rec, t)!;
    const ecf = eciToEcf(eci, gstime(new Date(t)));
    const lat = Math.asin(ecf.z / Math.hypot(ecf.x, ecf.y, ecf.z));
    const lon = Math.atan2(ecf.y, ecf.x);
    const far: Observer = { latDeg: (-lat * 180) / Math.PI, lonDeg: (lon * 180) / Math.PI + 180, altKm: 0 };
    expect(lookAngles(rec, far, t)!.elDeg).toBeLessThan(-60);
  });

  it('returns azimuth in 0..360', () => {
    const obs: Observer = { latDeg: 50.85, lonDeg: 4.35, altKm: 0.05 };
    for (let m = 0; m < 600; m += 7) {
      const a = lookAngles(rec, obs, EPOCH + m * 60_000)!;
      expect(a.azDeg).toBeGreaterThanOrEqual(0);
      expect(a.azDeg).toBeLessThan(360);
    }
  });

  it('returns null where SGP4 has no result', () => {
    const decayed = json2satrec({ ...ISS, MEAN_MOTION: 15.5, BSTAR: 0.5, MEAN_MOTION_DOT: 0.5 });
    expect(lookAngles(decayed, { latDeg: 0, lonDeg: 0, altKm: 0 }, EPOCH + 90 * 86_400_000)).toBeNull();
  });
});

describe('sun direction', () => {
  it('is a unit vector', () => {
    const s = sunPosition(new Date(EPOCH)).eci;
    expect(Math.hypot(s.x, s.y, s.z)).toBeCloseTo(1, 9);
  });
});
