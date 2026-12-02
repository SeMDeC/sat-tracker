import type { OMMJsonObject } from 'satellite.js';

/** Small deterministic PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** CelesTrak style EPOCH: ISO without the trailing Z. */
export function epochString(ms: number): string {
  return new Date(ms).toISOString().slice(0, -1);
}

/**
 * Random but valid low-Earth-orbit element sets, for tests and load checks.
 * Mean motion 11-16 rev/day, eccentricity up to 0.02, any inclination.
 */
export function makeSyntheticOmms(count: number, epochMs: number, seed = 1): OMMJsonObject[] {
  const rand = mulberry32(seed);
  const out: OMMJsonObject[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      OBJECT_NAME: `SYNTH-${i}`,
      OBJECT_ID: `2000-${String(i % 999).padStart(3, '0')}A`,
      EPOCH: epochString(epochMs),
      MEAN_MOTION: 11 + rand() * 5,
      ECCENTRICITY: rand() * 0.02,
      INCLINATION: rand() * 98,
      RA_OF_ASC_NODE: rand() * 360,
      ARG_OF_PERICENTER: rand() * 360,
      MEAN_ANOMALY: rand() * 360,
      EPHEMERIS_TYPE: 0,
      CLASSIFICATION_TYPE: 'U',
      NORAD_CAT_ID: 100000 + i,
      ELEMENT_SET_NO: 999,
      REV_AT_EPOCH: 1000,
      BSTAR: 0.0001,
      MEAN_MOTION_DOT: 0.00001,
      MEAN_MOTION_DDOT: 0,
    } as OMMJsonObject);
  }
  return out;
}
