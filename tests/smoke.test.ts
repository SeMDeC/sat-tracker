import { describe, it, expect } from 'vitest';
import { twoline2satrec, propagate } from 'satellite.js';

describe('toolchain smoke test', () => {
  it('propagates the ISS with satellite.js', () => {
    const l1 = '1 25544U 98067A   24001.50000000  .00016717  00000-0  10270-3 0  9005';
    const l2 = '2 25544  51.6400 208.9163 0006317  69.9862  25.2906 15.50000000    10';
    const rec = twoline2satrec(l1, l2);
    const pv = propagate(rec, new Date(Date.UTC(2024, 0, 1, 12, 0, 0)));
    expect(pv).not.toBeNull();
    if (!pv) return;
    const p = pv.position;
    const r = Math.hypot(p.x, p.y, p.z);
    expect(r).toBeGreaterThan(6600);
    expect(r).toBeLessThan(6900);
  });
});
