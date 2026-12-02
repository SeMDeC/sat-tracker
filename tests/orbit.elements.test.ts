import { describe, it, expect } from 'vitest';
import { json2satrec, gstime, type OMMJsonObject } from 'satellite.js';
import stations from './fixtures/stations.json';
import {
  groundTrackScene,
  latLonToScene,
  orbitPathScene,
  stateAt,
  summarizeOrbit,
} from '../src/orbit/elements';
import { eciKmToScene } from '../src/globe/coords';
import { propagateAll, buildSatrecs } from '../src/orbit/core';

const ISS = (stations as unknown as OMMJsonObject[])[0];
const T0 = Date.parse(ISS.EPOCH + 'Z');
const rec = json2satrec(ISS);
const len = (a: Float32Array, i: number) => Math.hypot(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]);

describe('summarizeOrbit', () => {
  it('derives period, altitudes and shape from the mean elements (ISS)', () => {
    const s = summarizeOrbit(ISS);
    expect(s.periodMin).toBeCloseTo(92.92, 1);
    expect(s.inclinationDeg).toBeCloseTo(51.63, 2);
    expect(s.eccentricity).toBeCloseTo(0.000738, 5);
    expect(s.revsPerDay).toBeCloseTo(15.4968, 3);
    expect(s.perigeeKm).toBeGreaterThan(400);
    expect(s.apogeeKm).toBeLessThan(440);
    expect(s.apogeeKm).toBeGreaterThan(s.perigeeKm);
    expect(s.epochMs).toBe(T0);
  });

  it('gives a 24 h period and ~35,786 km altitude for a geostationary orbit', () => {
    const geo = { ...ISS, MEAN_MOTION: 1.00273791, ECCENTRICITY: 0, INCLINATION: 0 };
    const s = summarizeOrbit(geo);
    expect(s.periodMin).toBeCloseTo(1436.07, 0);
    expect(s.perigeeKm).toBeCloseTo(35786, -1);
  });
});

describe('stateAt', () => {
  it('returns altitude, speed and sub-point that match the propagator', () => {
    const st = stateAt(rec, T0)!;
    expect(st.altKm).toBeGreaterThan(400);
    expect(st.altKm).toBeLessThan(440);
    expect(st.speedKmS).toBeCloseTo(7.66, 1);
    expect(Math.abs(st.latDeg)).toBeLessThanOrEqual(51.7);
    expect(st.lonDeg).toBeGreaterThanOrEqual(-180);
    expect(st.lonDeg).toBeLessThanOrEqual(180);
  });

  it('agrees with the worker-side propagation in scene units', () => {
    const set = buildSatrecs([ISS]);
    const sample = propagateAll(set, T0 + 600_000);
    const st = stateAt(rec, T0 + 600_000)!;
    const r = Math.hypot(sample.positions[0], sample.positions[1], sample.positions[2]);
    // Scene radius is geocentric on a sphere, altitude is above the ellipsoid: within ~25 km.
    expect(Math.abs((r - 1) * 6378.137 - st.altKm)).toBeLessThan(25);
    expect(st.speedKmS).toBeCloseTo(
      Math.hypot(sample.velocities[0], sample.velocities[1], sample.velocities[2]) * 6378.137,
      3,
    );
  });
});

describe('orbitPathScene', () => {
  const period = summarizeOrbit(ISS).periodMin * 60_000;

  it('samples n+1 points, starting at the satellite and closing after one period', () => {
    const n = 120;
    const path = orbitPathScene(rec, T0, period, n);
    expect(path).toHaveLength((n + 1) * 3);
    const now = propagateAll(buildSatrecs([ISS]), T0).positions;
    for (let k = 0; k < 3; k++) expect(path[k]).toBeCloseTo(now[k], 5);
    const dx = path[n * 3] - path[0];
    const dy = path[n * 3 + 1] - path[1];
    const dz = path[n * 3 + 2] - path[2];
    expect(Math.hypot(dx, dy, dz) * 6378.137).toBeLessThan(60);
    for (let i = 0; i <= n; i++) {
      expect(len(path, i)).toBeGreaterThan(1.05);
      expect(len(path, i)).toBeLessThan(1.08);
    }
  });

  it('never returns NaN, even for a decayed element set', () => {
    const decayed = { ...ISS, MEAN_MOTION: 15.5, BSTAR: 0.5, MEAN_MOTION_DOT: 0.5 };
    const path = orbitPathScene(json2satrec(decayed), T0 + 40 * 86_400_000, period, 30);
    expect([...path].every(Number.isFinite)).toBe(true);
  });
});

describe('ground track', () => {
  it('lies on the globe surface and starts under the satellite', () => {
    const n = 90;
    const period = summarizeOrbit(ISS).periodMin * 60_000;
    const gt = groundTrackScene(rec, T0, period, n, 1.003);
    expect(gt).toHaveLength((n + 1) * 3);
    for (let i = 0; i <= n; i++) expect(len(gt, i)).toBeCloseTo(1.003, 5);

    // The Earth-fixed point, turned by GMST about Y (what the globe does), must lie under the satellite.
    const sat = propagateAll(buildSatrecs([ISS]), T0).positions;
    const g = gstime(new Date(T0));
    const x = gt[0] * Math.cos(g) + gt[2] * Math.sin(g);
    const z = -gt[0] * Math.sin(g) + gt[2] * Math.cos(g);
    const y = gt[1];
    const dot = (x * sat[0] + y * sat[1] + z * sat[2]) / (1.003 * Math.hypot(sat[0], sat[1], sat[2]));
    expect(dot).toBeGreaterThan(0.999);
  });
});

describe('latLonToScene', () => {
  it('uses the texture convention: lon 0 on +X, north on +Y, east toward -Z', () => {
    const o = { x: 0, y: 0, z: 0 };
    const p0 = latLonToScene(0, 0, 1, o);
    expect(p0.x).toBeCloseTo(1);
    expect(latLonToScene(90, 0, 2, o).y).toBeCloseTo(2);
    const east = latLonToScene(0, 90, 1, o);
    expect(east.z).toBeCloseTo(-1);
    expect(east.x).toBeCloseTo(0);
  });

  it('agrees with the ECI mapping when GMST is zero', () => {
    const eci = eciKmToScene({ x: 0, y: 6378.137, z: 0 });
    const p = latLonToScene(0, 90, 1, { x: 0, y: 0, z: 0 });
    expect(p.x).toBeCloseTo(eci.x);
    expect(p.y).toBeCloseTo(eci.y);
    expect(p.z).toBeCloseTo(eci.z);
  });
});
