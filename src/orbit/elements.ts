import { eciToGeodetic, gstime, sgp4, type OMMJsonObject, type SatRec } from 'satellite.js';
import { julianDate } from '../astro/sun';
import { EARTH_RADIUS_KM, eciKmToScene, type Vec3 } from '../globe/coords';

/** Earth's gravitational parameter, km³/s². */
const MU = 398600.4418;
const MINUTES_PER_DAY = 1440;
const DEG = 180 / Math.PI;

export interface OrbitSummary {
  periodMin: number;
  revsPerDay: number;
  inclinationDeg: number;
  eccentricity: number;
  semiMajorKm: number;
  /** Lowest and highest altitude above the equatorial radius, km. */
  perigeeKm: number;
  apogeeKm: number;
  /** When the element set was measured, Unix ms. */
  epochMs: number;
}

/** Shape of the orbit from the mean elements. Mean motion (rev/day) gives the semi-major axis through Kepler's third law. */
export function summarizeOrbit(omm: OMMJsonObject): OrbitSummary {
  const revsPerDay = Number(omm.MEAN_MOTION);
  const e = Number(omm.ECCENTRICITY);
  const n = (revsPerDay * 2 * Math.PI) / 86_400; // rad/s
  const a = Math.cbrt(MU / (n * n));
  return {
    periodMin: MINUTES_PER_DAY / revsPerDay,
    revsPerDay,
    inclinationDeg: Number(omm.INCLINATION),
    eccentricity: e,
    semiMajorKm: a,
    perigeeKm: a * (1 - e) - EARTH_RADIUS_KM,
    apogeeKm: a * (1 + e) - EARTH_RADIUS_KM,
    epochMs: Date.parse(omm.EPOCH + 'Z'),
  };
}

export interface LiveState {
  altKm: number;
  speedKmS: number;
  latDeg: number;
  lonDeg: number;
}

function stateVector(rec: SatRec, ms: number) {
  const jd = julianDate(new Date(ms));
  const s = sgp4(rec, (jd - rec.jdsatepoch) * MINUTES_PER_DAY);
  if (!s) return null;
  const { position: p, velocity: v } = s;
  return Number.isFinite(p.x + p.y + p.z + v.x + v.y + v.z) ? s : null;
}

/** Altitude, speed and sub-satellite point at one instant; null where SGP4 gives no result. */
export function stateAt(rec: SatRec, ms: number): LiveState | null {
  const s = stateVector(rec, ms);
  if (!s) return null;
  const geo = eciToGeodetic(s.position, gstime(new Date(ms)));
  let lon = geo.longitude * DEG;
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  return {
    altKm: geo.height,
    speedKmS: Math.hypot(s.velocity.x, s.velocity.y, s.velocity.z),
    latDeg: geo.latitude * DEG,
    lonDeg: lon,
  };
}

/**
 * Orbit over [startMs, startMs + spanMs] as n+1 points (scene units, inertial frame,
 * the frame the satellites are drawn in). A failed point repeats the last good one.
 */
export function orbitPathScene(rec: SatRec, startMs: number, spanMs: number, n: number): Float32Array {
  const out = new Float32Array((n + 1) * 3);
  const tmp = { x: 0, y: 0, z: 0 };
  let last: Vec3 | null = null;
  for (let i = 0; i <= n; i++) {
    const s = stateVector(rec, startMs + (spanMs * i) / n);
    if (s) last = { ...eciKmToScene(s.position, tmp) };
    const p = last ?? tmp;
    out.set([p.x, p.y, p.z], i * 3);
  }
  return out;
}

/** Point on a sphere of radius r at a latitude / longitude, in the Earth-fixed scene frame (the texture's). */
export function latLonToScene(latDeg: number, lonDeg: number, r: number, out: Vec3): Vec3 {
  const lat = latDeg / DEG;
  const lon = lonDeg / DEG;
  out.x = r * Math.cos(lat) * Math.cos(lon);
  out.y = r * Math.sin(lat);
  out.z = -r * Math.cos(lat) * Math.sin(lon);
  return out;
}

/**
 * Points under the satellite over [startMs, startMs + spanMs], Earth-fixed, at radius r.
 * Add them to something that turns with the Earth (rotation.y = GMST).
 */
export function groundTrackScene(rec: SatRec, startMs: number, spanMs: number, n: number, r: number): Float32Array {
  const out = new Float32Array((n + 1) * 3);
  const tmp = { x: 0, y: 0, z: 0 };
  let last: Vec3 | null = null;
  for (let i = 0; i <= n; i++) {
    const st = stateAt(rec, startMs + (spanMs * i) / n);
    if (st) last = { ...latLonToScene(st.latDeg, st.lonDeg, r, tmp) };
    const p = last ?? latLonToScene(0, 0, r, tmp);
    out.set([p.x, p.y, p.z], i * 3);
  }
  return out;
}
