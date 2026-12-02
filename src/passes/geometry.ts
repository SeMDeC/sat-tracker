import { ecfToEci, ecfToLookAngles, eciToEcf, gstime, sgp4, type SatRec } from 'satellite.js';
import { julianDate, sunPosition } from '../astro/sun';
import { EARTH_RADIUS_KM, type Vec3 } from '../globe/coords';

const DEG = Math.PI / 180;
const MINUTES_PER_DAY = 1440;

/** Where the viewer stands. Latitude north-positive, longitude east-positive, height above sea level. */
export interface Observer {
  latDeg: number;
  lonDeg: number;
  altKm: number;
}

export interface LookAngles {
  /** Compass bearing, 0 = north, 90 = east, 0..360. */
  azDeg: number;
  /** Height above the horizon; negative when below it. */
  elDeg: number;
  rangeKm: number;
}

/** Satellite position in the ECI (TEME) frame, km; null where SGP4 gives no usable result. */
export function satelliteEci(rec: SatRec, ms: number): Vec3 | null {
  const jd = julianDate(new Date(ms));
  const s = sgp4(rec, (jd - rec.jdsatepoch) * MINUTES_PER_DAY);
  if (!s) return null;
  const p = s.position;
  return Number.isFinite(p.x + p.y + p.z) ? { x: p.x, y: p.y, z: p.z } : null;
}

/** Azimuth, elevation and range of a satellite as seen by an observer. */
export function lookAngles(rec: SatRec, obs: Observer, ms: number): LookAngles | null {
  const eci = satelliteEci(rec, ms);
  if (!eci) return null;
  const ecf = eciToEcf(eci, gstime(new Date(ms)));
  const la = ecfToLookAngles({ latitude: obs.latDeg * DEG, longitude: obs.lonDeg * DEG, height: obs.altKm }, ecf);
  let az = la.azimuth / DEG;
  az = ((az % 360) + 360) % 360;
  return { azDeg: az, elDeg: la.elevation / DEG, rangeKm: la.rangeSat };
}

/** Height of the Sun above the observer's horizon, degrees (no refraction). */
export function sunElevationDeg(obs: Observer, ms: number): number {
  const date = new Date(ms);
  const lat = obs.latDeg * DEG;
  const lon = obs.lonDeg * DEG;
  const zenithEcf = { x: Math.cos(lat) * Math.cos(lon), y: Math.cos(lat) * Math.sin(lon), z: Math.sin(lat) };
  const zenith = ecfToEci(zenithEcf, gstime(date));
  const sun = sunPosition(date).eci;
  const dot = zenith.x * sun.x + zenith.y * sun.y + zenith.z * sun.z;
  return Math.asin(Math.max(-1, Math.min(1, dot))) / DEG;
}

/**
 * Cylindrical Earth-shadow model: a satellite is dark when it is on the night side and
 * closer to the Earth-Sun axis than one Earth radius. Ignores the penumbra (a few seconds
 * of error at the edge of a LEO eclipse). `sunDir` is a unit vector.
 */
export function isSunlit(satEci: Vec3, sunDir: Vec3): boolean {
  const along = satEci.x * sunDir.x + satEci.y * sunDir.y + satEci.z * sunDir.z;
  if (along >= 0) return true;
  const r2 = satEci.x * satEci.x + satEci.y * satEci.y + satEci.z * satEci.z;
  return r2 - along * along > EARTH_RADIUS_KM * EARTH_RADIUS_KM;
}
