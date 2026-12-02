import { gstime } from 'satellite.js';

const DEG = Math.PI / 180;
const TWO_PI = 2 * Math.PI;

/** Julian date (UT) of a JavaScript Date. */
export function julianDate(date: Date): number {
  return date.getTime() / 86_400_000 + 2_440_587.5;
}

export interface SunPosition {
  /** Apparent right ascension in radians, 0..2π. */
  ra: number;
  /** Apparent declination in radians. */
  dec: number;
  distanceAu: number;
  /** Unit vector from Earth's centre towards the Sun in the equatorial (ECI) frame. */
  eci: { x: number; y: number; z: number };
}

/**
 * Apparent position of the Sun, low-accuracy formulas from Meeus,
 * "Astronomical Algorithms" ch. 25 (about 0.01° for years 1950-2050).
 * Good enough for a day/night terminator and for judging whether a
 * satellite's observer is in darkness.
 */
export function sunPosition(date: Date): SunPosition {
  const T = (julianDate(date) - 2_451_545.0) / 36_525;

  // Mean longitude and mean anomaly, degrees / radians.
  const L0 = 280.46646 + 36_000.76983 * T + 0.0003032 * T * T;
  const M = (357.52911 + 35_999.05029 * T - 0.0001537 * T * T) * DEG;
  const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T;

  // Equation of the centre (degrees) gives the true longitude.
  const C =
    (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M) +
    (0.019993 - 0.000101 * T) * Math.sin(2 * M) +
    0.000289 * Math.sin(3 * M);
  const trueLongitude = L0 + C;
  const trueAnomaly = M + C * DEG;
  const distanceAu = (1.000001018 * (1 - e * e)) / (1 + e * Math.cos(trueAnomaly));

  // Correct for nutation and aberration to get the apparent longitude.
  const omega = (125.04 - 1934.136 * T) * DEG;
  const lambda = (trueLongitude - 0.00569 - 0.00478 * Math.sin(omega)) * DEG;
  const epsilon = (23.439291 - 0.0130042 * T + 0.00256 * Math.cos(omega)) * DEG;

  const eci = {
    x: Math.cos(lambda),
    y: Math.cos(epsilon) * Math.sin(lambda),
    z: Math.sin(epsilon) * Math.sin(lambda),
  };
  let ra = Math.atan2(eci.y, eci.x);
  if (ra < 0) ra += TWO_PI;
  return { ra, dec: Math.asin(eci.z), distanceAu, eci };
}

/** The point on Earth where the Sun is directly overhead, in degrees (east-positive longitude). */
export function subsolarPoint(date: Date): { latDeg: number; lonDeg: number } {
  const { ra, dec } = sunPosition(date);
  const lon = ra - gstime(date);
  const wrapped = ((((lon + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
  return { latDeg: dec / DEG, lonDeg: wrapped / DEG };
}
