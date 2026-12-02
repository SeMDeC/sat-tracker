import type { Sample } from './core';

/**
 * Cubic Hermite interpolation of every position between two samples, using the
 * positions and velocities at both ends. Much more accurate than a straight line
 * for orbits: error grows with the fourth power of the angle covered between
 * samples (about 1 km for 450 s gaps in low orbit).
 *
 * `out` receives x,y,z per object; invalid objects are written as 0,0,0.
 */
export function hermiteInterpolate(a: Sample, b: Sample, timeMs: number, out: Float32Array): void {
  const span = b.timeMs - a.timeMs;
  const s = span === 0 ? 0 : (timeMs - a.timeMs) / span;
  const h = span / 1000; // seconds, to scale the velocity terms
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = (s3 - 2 * s2 + s) * h;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = (s3 - s2) * h;

  const n = a.valid.length;
  const pa = a.positions;
  const pb = b.positions;
  const va = a.velocities;
  const vb = b.velocities;
  for (let i = 0; i < n; i++) {
    const j = i * 3;
    if (a.valid[i] === 0 || b.valid[i] === 0) {
      out[j] = out[j + 1] = out[j + 2] = 0;
      continue;
    }
    out[j] = h00 * pa[j] + h10 * va[j] + h01 * pb[j] + h11 * vb[j];
    out[j + 1] = h00 * pa[j + 1] + h10 * va[j + 1] + h01 * pb[j + 1] + h11 * vb[j + 1];
    out[j + 2] = h00 * pa[j + 2] + h10 * va[j + 2] + h01 * pb[j + 2] + h11 * vb[j + 2];
  }
}

/** Straight-line estimate from one sample, used only briefly while a bracketing sample is on its way. */
export function extrapolate(sample: Sample, timeMs: number, out: Float32Array): void {
  const dt = (timeMs - sample.timeMs) / 1000;
  const n = sample.valid.length;
  const p = sample.positions;
  const v = sample.velocities;
  for (let i = 0; i < n; i++) {
    const j = i * 3;
    if (sample.valid[i] === 0) {
      out[j] = out[j + 1] = out[j + 2] = 0;
      continue;
    }
    out[j] = p[j] + v[j] * dt;
    out[j + 1] = p[j + 1] + v[j + 1] * dt;
    out[j + 2] = p[j + 2] + v[j + 2] * dt;
  }
}
