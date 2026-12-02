import { json2satrec, sgp4, type OMMJsonObject, type SatRec } from 'satellite.js';
import { julianDate } from '../astro/sun';
import { EARTH_RADIUS_KM } from '../globe/coords';

const MINUTES_PER_DAY = 1440;

/** Satellite positions and velocities at one instant, in scene axes and units. */
export interface Sample {
  /** Simulated time this sample is for, Unix ms. */
  timeMs: number;
  /** x,y,z per object in Earth radii (scene axes, see globe/coords). */
  positions: Float32Array;
  /** Earth radii per second, same axes. */
  velocities: Float32Array;
  /** 1 when SGP4 produced a usable state for this object, else 0 (its position is left at 0,0,0). */
  valid: Uint8Array;
}

export interface PropagationSet {
  /** One entry per input record; null where the record could not be initialised. */
  satrecs: (SatRec | null)[];
  /** Records that failed to initialise. */
  failedInit: number;
}

export function buildSatrecs(omms: readonly OMMJsonObject[]): PropagationSet {
  let failedInit = 0;
  const satrecs = omms.map((omm) => {
    try {
      const rec = json2satrec(omm);
      // Non-zero error after init means SGP4 rejected the element set.
      if (rec.error !== 0) {
        failedInit++;
        return null;
      }
      return rec;
    } catch {
      failedInit++;
      return null;
    }
  });
  return { satrecs, failedInit };
}

export function createSample(count: number, timeMs = 0): Sample {
  return {
    timeMs,
    positions: new Float32Array(count * 3),
    velocities: new Float32Array(count * 3),
    valid: new Uint8Array(count),
  };
}

/**
 * Propagates every satellite to `timeMs`. ECI (TEME) km and km/s are remapped to
 * scene axes (x, z, -y) and divided by the Earth radius, so the render thread can
 * use the numbers as they are.
 */
export function propagateAll(set: PropagationSet, timeMs: number, out?: Sample): Sample {
  const n = set.satrecs.length;
  const sample = out && out.valid.length === n ? out : createSample(n);
  sample.timeMs = timeMs;
  const jd = julianDate(new Date(timeMs));
  const inv = 1 / EARTH_RADIUS_KM;
  const { positions: p, velocities: v, valid } = sample;

  for (let i = 0; i < n; i++) {
    const rec = set.satrecs[i];
    const j = i * 3;
    const state = rec ? sgp4(rec, (jd - rec.jdsatepoch) * MINUTES_PER_DAY) : null;
    if (!state) {
      p[j] = p[j + 1] = p[j + 2] = 0;
      v[j] = v[j + 1] = v[j + 2] = 0;
      valid[i] = 0;
      continue;
    }
    const pos = state.position;
    const vel = state.velocity;
    // Guard against NaN/Infinity from degenerate element sets.
    if (!Number.isFinite(pos.x + pos.y + pos.z + vel.x + vel.y + vel.z)) {
      p[j] = p[j + 1] = p[j + 2] = 0;
      v[j] = v[j + 1] = v[j + 2] = 0;
      valid[i] = 0;
      continue;
    }
    p[j] = pos.x * inv;
    p[j + 1] = pos.z * inv;
    p[j + 2] = -pos.y * inv;
    v[j] = vel.x * inv;
    v[j + 1] = vel.z * inv;
    v[j + 2] = -vel.y * inv;
    valid[i] = 1;
  }
  return sample;
}
