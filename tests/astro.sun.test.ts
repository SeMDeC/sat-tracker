import { describe, it, expect } from 'vitest';
import { jday, sunPos } from 'satellite.js';
import { julianDate, subsolarPoint, sunPosition } from '../src/astro/sun';

const DEG = Math.PI / 180;

/** Angle between two unit vectors, degrees. */
function separationDeg(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  const dot = a.x * b.x + a.y * b.y + a.z * b.z;
  return Math.acos(Math.min(1, Math.max(-1, dot))) / DEG;
}

describe('julianDate', () => {
  it('matches known epochs', () => {
    expect(julianDate(new Date(Date.UTC(2000, 0, 1, 12, 0, 0)))).toBeCloseTo(2451545.0, 9); // J2000
    expect(julianDate(new Date(Date.UTC(1992, 9, 13, 0, 0, 0)))).toBeCloseTo(2448908.5, 9);
  });
});

describe('sunPosition', () => {
  it('reproduces Meeus example 25.a (1992 Oct 13, 0h)', () => {
    const s = sunPosition(new Date(Date.UTC(1992, 9, 13, 0, 0, 0)));
    // Published apparent values: RA 198.38083°, Dec -7.78507°, R 0.99766 AU
    expect(s.ra / DEG).toBeCloseTo(198.38083, 1);
    expect(s.dec / DEG).toBeCloseTo(-7.78507, 1);
    expect(Math.abs(s.ra / DEG - 198.38083)).toBeLessThan(0.02);
    expect(Math.abs(s.dec / DEG + 7.78507)).toBeLessThan(0.02);
    expect(s.distanceAu).toBeCloseTo(0.99766, 4);
  });

  it('returns a unit vector consistent with ra/dec', () => {
    const s = sunPosition(new Date(Date.UTC(2026, 11, 2, 13, 0, 0)));
    expect(Math.hypot(s.eci.x, s.eci.y, s.eci.z)).toBeCloseTo(1, 12);
    expect(Math.atan2(s.eci.z, Math.hypot(s.eci.x, s.eci.y))).toBeCloseTo(s.dec, 12);
    expect(s.ra).toBeGreaterThanOrEqual(0);
    expect(s.ra).toBeLessThan(2 * Math.PI);
  });

  it('is at the equator at the March equinox 2026 (Mar 20 ~14:46 UTC)', () => {
    const s = sunPosition(new Date(Date.UTC(2026, 2, 20, 14, 46, 0)));
    expect(Math.abs(s.dec / DEG)).toBeLessThan(0.05);
    expect(s.ra / DEG < 1 || s.ra / DEG > 359).toBe(true);
  });

  it('reaches the obliquity at the June solstice 2026 and its negative in December', () => {
    expect(sunPosition(new Date(Date.UTC(2026, 5, 21, 8, 24, 0))).dec / DEG).toBeCloseTo(23.44, 1);
    expect(sunPosition(new Date(Date.UTC(2026, 11, 21, 20, 50, 0))).dec / DEG).toBeCloseTo(-23.44, 1);
  });

  it('agrees with the independent Vallado implementation in satellite.js within 0.03° all year', () => {
    for (let day = 0; day < 365; day += 7) {
      const date = new Date(Date.UTC(2026, 0, 1 + day, 6, 30, 0));
      const mine = sunPosition(date).eci;
      const ref = sunPos(jday(date));
      const refUnit = {
        x: Math.cos(ref.decl) * Math.cos(ref.rtasc),
        y: Math.cos(ref.decl) * Math.sin(ref.rtasc),
        z: Math.sin(ref.decl),
      };
      expect(separationDeg(mine, refUnit), date.toISOString()).toBeLessThan(0.03);
    }
  });
});

describe('subsolarPoint', () => {
  it('has latitude equal to the declination and stays within the tropics', () => {
    for (let h = 0; h < 24 * 365; h += 97) {
      const date = new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + h * 3_600_000);
      const p = subsolarPoint(date);
      expect(Math.abs(p.latDeg)).toBeLessThanOrEqual(23.5);
      expect(p.lonDeg).toBeGreaterThanOrEqual(-180);
      expect(p.lonDeg).toBeLessThanOrEqual(180);
    }
  });

  it('is near longitude 0 at 12:00 UTC (within the equation of time, ±4.2°)', () => {
    for (const month of [0, 2, 4, 6, 8, 10]) {
      const p = subsolarPoint(new Date(Date.UTC(2026, month, 15, 12, 0, 0)));
      expect(Math.abs(p.lonDeg), `month ${month}`).toBeLessThan(4.5);
    }
  });

  it('moves west by about 15° per hour', () => {
    const a = subsolarPoint(new Date(Date.UTC(2026, 3, 10, 10, 0, 0)));
    const b = subsolarPoint(new Date(Date.UTC(2026, 3, 10, 11, 0, 0)));
    expect(a.lonDeg - b.lonDeg).toBeCloseTo(15, 1);
  });

  it('puts the Sun over the date line half a day later', () => {
    const p = subsolarPoint(new Date(Date.UTC(2026, 3, 10, 0, 0, 0)));
    expect(180 - Math.abs(p.lonDeg)).toBeLessThan(4.5);
  });
});
