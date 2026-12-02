import { describe, it, expect } from 'vitest';
import { json2satrec, propagate, type OMMJsonObject } from 'satellite.js';
import { buildSatrecs, createSample, propagateAll } from '../src/orbit/core';
import { extrapolate, hermiteInterpolate } from '../src/orbit/interp';
import { EARTH_RADIUS_KM } from '../src/globe/coords';
import stations from './fixtures/stations.json';
import { makeSyntheticOmms } from './helpers/synthetic';

const OMMS = stations as unknown as OMMJsonObject[];
const epochMs = Date.parse(OMMS[0].EPOCH + 'Z');

/** Scene axes (x, z, -y) back to ECI km. */
const sceneToEciKm = (p: Float32Array, i: number) => ({
  x: p[i * 3] * EARTH_RADIUS_KM,
  y: -p[i * 3 + 2] * EARTH_RADIUS_KM,
  z: p[i * 3 + 1] * EARTH_RADIUS_KM,
});

describe('propagateAll', () => {
  it('matches satellite.js propagate() in position and velocity (km, km/s)', () => {
    const set = buildSatrecs(OMMS);
    expect(set.failedInit).toBe(0);
    for (const offsetMin of [0, 7, 93, 600, 3000]) {
      const t = epochMs + offsetMin * 60_000;
      const sample = propagateAll(set, t);
      OMMS.forEach((omm, i) => {
        const ref = propagate(json2satrec(omm), new Date(t))!;
        const pos = sceneToEciKm(sample.positions, i);
        const vel = sceneToEciKm(sample.velocities, i);
        // Float32 storage limits precision to well under a metre.
        expect(Math.abs(pos.x - ref.position.x), `${omm.OBJECT_NAME} x @${offsetMin}`).toBeLessThan(0.002);
        expect(Math.abs(pos.y - ref.position.y)).toBeLessThan(0.002);
        expect(Math.abs(pos.z - ref.position.z)).toBeLessThan(0.002);
        expect(Math.abs(vel.x - ref.velocity.x)).toBeLessThan(1e-5);
        expect(Math.abs(vel.y - ref.velocity.y)).toBeLessThan(1e-5);
        expect(Math.abs(vel.z - ref.velocity.z)).toBeLessThan(1e-5);
        expect(sample.valid[i]).toBe(1);
      });
    }
  });

  it('puts every station at a plausible altitude in scene units', () => {
    const sample = propagateAll(buildSatrecs(OMMS), epochMs + 3_600_000);
    for (let i = 0; i < OMMS.length; i++) {
      const r = Math.hypot(sample.positions[i * 3], sample.positions[i * 3 + 1], sample.positions[i * 3 + 2]);
      expect(r).toBeGreaterThan(1.03);
      expect(r).toBeLessThan(1.1);
    }
  });

  it('marks objects that cannot be initialised as invalid and leaves them at the origin', () => {
    const bad = { ...OMMS[0], ECCENTRICITY: 1.5 } as OMMJsonObject;
    const set = buildSatrecs([OMMS[0], bad, OMMS[1]]);
    expect(set.failedInit).toBe(1);
    expect(set.satrecs[1]).toBeNull();
    const sample = propagateAll(set, epochMs);
    expect(Array.from(sample.valid)).toEqual([1, 0, 1]);
    expect(Array.from(sample.positions.slice(3, 6))).toEqual([0, 0, 0]);
    expect(Array.from(sample.velocities.slice(3, 6))).toEqual([0, 0, 0]);
  });

  it('never writes NaN or Infinity, even decades from the epoch', () => {
    const set = buildSatrecs(makeSyntheticOmms(300, epochMs, 7));
    for (const years of [1, 5, 30]) {
      const s = propagateAll(set, epochMs + years * 365.25 * 86_400_000);
      expect(Array.from(s.positions).every(Number.isFinite)).toBe(true);
      expect(Array.from(s.velocities).every(Number.isFinite)).toBe(true);
      for (let i = 0; i < s.valid.length; i++) {
        if (s.valid[i] === 0) expect(s.positions[i * 3] + s.positions[i * 3 + 1] + s.positions[i * 3 + 2]).toBe(0);
      }
    }
  });

  it('reuses the output buffers when given a matching sample', () => {
    const set = buildSatrecs(OMMS);
    const out = createSample(OMMS.length);
    const res = propagateAll(set, epochMs + 1000, out);
    expect(res).toBe(out);
    expect(res.timeMs).toBe(epochMs + 1000);
  });
});

describe('interpolation accuracy', () => {
  // Hermite error is about r * theta^4 / 384, theta = angle covered between samples.
  // These are the sample gaps the tracker uses at 1x, 60x, 1800x and 3600x.
  const cases: { gapS: number; maxKm: number }[] = [
    { gapS: 1, maxKm: 0.001 },
    { gapS: 15, maxKm: 0.005 },
    { gapS: 450, maxKm: 5 },
    { gapS: 900, maxKm: 40 },
  ];

  for (const { gapS, maxKm } of cases) {
    it(`gap ${gapS} s: Hermite stays within ${maxKm} km of exact SGP4`, () => {
      const set = buildSatrecs(makeSyntheticOmms(400, epochMs, 11));
      const t0 = epochMs + 10 * 60_000;
      const a = propagateAll(set, t0);
      const b = propagateAll(set, t0 + gapS * 1000);
      const out = new Float32Array(a.positions.length);
      let worst = 0;
      for (const frac of [0.1, 0.25, 0.5, 0.9]) {
        const t = t0 + gapS * 1000 * frac;
        hermiteInterpolate(a, b, t, out);
        const exact = propagateAll(set, t);
        for (let i = 0; i < a.valid.length; i++) {
          if (!a.valid[i] || !b.valid[i]) continue;
          const d = Math.hypot(
            out[i * 3] - exact.positions[i * 3],
            out[i * 3 + 1] - exact.positions[i * 3 + 1],
            out[i * 3 + 2] - exact.positions[i * 3 + 2],
          );
          worst = Math.max(worst, d * EARTH_RADIUS_KM);
        }
      }
      expect(worst).toBeLessThan(maxKm);
    });
  }

  it('returns the end samples exactly at s = 0 and s = 1', () => {
    const set = buildSatrecs(OMMS);
    const a = propagateAll(set, epochMs);
    const b = propagateAll(set, epochMs + 30_000);
    const out = new Float32Array(a.positions.length);
    hermiteInterpolate(a, b, a.timeMs, out);
    expect(Array.from(out)).toEqual(Array.from(a.positions));
    hermiteInterpolate(a, b, b.timeMs, out);
    for (let i = 0; i < out.length; i++) expect(out[i]).toBeCloseTo(b.positions[i], 6);
  });

  it('writes the origin for objects invalid in either sample', () => {
    const set = buildSatrecs([OMMS[0], { ...OMMS[0], ECCENTRICITY: 2 } as OMMJsonObject]);
    const a = propagateAll(set, epochMs);
    const b = propagateAll(set, epochMs + 1000);
    const out = new Float32Array([9, 9, 9, 9, 9, 9]);
    hermiteInterpolate(a, b, epochMs + 500, out);
    expect(Array.from(out.slice(3))).toEqual([0, 0, 0]);
    out.fill(9);
    extrapolate(a, epochMs + 500, out);
    expect(Array.from(out.slice(3))).toEqual([0, 0, 0]);
  });

  it('linear extrapolation is accurate over about a second', () => {
    const set = buildSatrecs(OMMS);
    const a = propagateAll(set, epochMs);
    const exact = propagateAll(set, epochMs + 1000);
    const out = new Float32Array(a.positions.length);
    extrapolate(a, exact.timeMs, out);
    for (let i = 0; i < OMMS.length; i++) {
      const d = Math.hypot(
        out[i * 3] - exact.positions[i * 3],
        out[i * 3 + 1] - exact.positions[i * 3 + 1],
        out[i * 3 + 2] - exact.positions[i * 3 + 2],
      );
      expect(d * EARTH_RADIUS_KM).toBeLessThan(0.01);
    }
  });
});
