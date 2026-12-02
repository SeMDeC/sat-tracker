import { describe, it, expect } from 'vitest';
import { json2satrec, type OMMJsonObject } from 'satellite.js';
import stations from './fixtures/stations.json';
import { parseCoordinate, parseLocation, formatLocationLabel } from '../src/ui/location';
import { formatCompass, formatShortDuration } from '../src/ui/format';
import { polarXY } from '../src/ui/skyChart';
import { passTrack } from '../src/passes/track';
import { findPasses } from '../src/passes/predictor';
import type { Observer } from '../src/passes/geometry';

describe('parseCoordinate', () => {
  it('reads plain decimals, with or without a sign and spaces', () => {
    expect(parseCoordinate('50.85', 90)).toBeCloseTo(50.85);
    expect(parseCoordinate(' -4.35 ', 180)).toBeCloseTo(-4.35);
    expect(parseCoordinate('+12', 90)).toBe(12);
  });
  it('reads a trailing hemisphere letter and a decimal comma', () => {
    expect(parseCoordinate('50,85 N', 90)).toBeCloseTo(50.85);
    expect(parseCoordinate('33.9 S', 90)).toBeCloseTo(-33.9);
    expect(parseCoordinate('4.35E', 180)).toBeCloseTo(4.35);
    expect(parseCoordinate('74w', 180)).toBe(-74);
    expect(parseCoordinate('12 °N', 90)).toBe(12);
  });
  it('rejects empty, out-of-range and non-numeric input', () => {
    for (const bad of ['', '  ', 'abc', '91', '-91', '12..3', '1e2', 'N', '--5', '5 5']) expect(parseCoordinate(bad, 90), bad).toBeNull();
    expect(parseCoordinate('181', 180)).toBeNull();
    expect(parseCoordinate('180', 180)).toBe(180);
    expect(parseCoordinate('51 W', 90)).toBeNull(); // W is not a latitude hemisphere
    expect(parseCoordinate('51 N', 180)).toBeNull(); // N is not a longitude hemisphere
  });
});

describe('parseLocation', () => {
  it('builds an observer from two fields', () => {
    expect(parseLocation('50.85', '4.35')).toEqual({ latDeg: 50.85, lonDeg: 4.35, altKm: 0 });
  });
  it('returns null when either field is bad', () => {
    expect(parseLocation('50.85', '')).toBeNull();
    expect(parseLocation('95', '4')).toBeNull();
  });
});

describe('formatLocationLabel', () => {
  it('prints hemispheres', () => {
    expect(formatLocationLabel({ latDeg: 50.85, lonDeg: -4.35, altKm: 0 })).toBe('50.85°N 4.35°W');
    expect(formatLocationLabel({ latDeg: -33.9, lonDeg: 151.2, altKm: 0 })).toBe('33.90°S 151.20°E');
  });
});

describe('format helpers', () => {
  it('names the nearest of 16 compass points', () => {
    expect(formatCompass(0)).toBe('N');
    expect(formatCompass(359)).toBe('N');
    expect(formatCompass(90)).toBe('E');
    expect(formatCompass(225)).toBe('SW');
    expect(formatCompass(247.4)).toBe('WSW');
  });
  it('prints short durations', () => {
    expect(formatShortDuration(42_000)).toBe('42 s');
    expect(formatShortDuration(102_000)).toBe('1 min 42 s');
    expect(formatShortDuration(600_000)).toBe('10 min 00 s');
  });
});

describe('polarXY', () => {
  const R = 100;
  const near = (p: { x: number; y: number }, x: number, y: number) => {
    expect(p.x).toBeCloseTo(x, 6);
    expect(p.y).toBeCloseTo(y, 6);
  };
  it('puts the zenith in the centre', () => near(polarXY(123, 90, R), 0, 0));
  it('puts north at the top, south at the bottom', () => {
    near(polarXY(0, 0, R), 0, -R);
    near(polarXY(180, 0, R), 0, R);
  });
  it('puts east on the left and west on the right, like a map of the sky seen from below', () => {
    near(polarXY(90, 0, R), -R, 0);
    near(polarXY(270, 0, R), R, 0);
  });
  it('scales elevation linearly toward the centre', () => near(polarXY(0, 45, R), 0, -R / 2));
});

describe('passTrack', () => {
  const ISS = (stations as unknown as OMMJsonObject[])[0];
  const rec = json2satrec(ISS);
  const obs: Observer = { latDeg: 50.85, lonDeg: 4.35, altKm: 0.05 };
  const start = Date.parse(ISS.EPOCH + 'Z');
  const passes = findPasses(rec, obs, start, start + 10 * 86_400_000, { minElevationDeg: 10 });
  const pass = passes.find((p) => p.visible)!;
  const track = passTrack(rec, obs, pass, 5000);

  it('runs from rise to set, ending exactly on both', () => {
    expect(track[0].timeMs).toBe(pass.rise.timeMs);
    expect(track[track.length - 1].timeMs).toBe(pass.set.timeMs);
    for (let i = 1; i < track.length; i++) {
      expect(track[i].timeMs).toBeGreaterThan(track[i - 1].timeMs);
      expect(track[i].timeMs - track[i - 1].timeMs).toBeLessThanOrEqual(5000);
    }
  });

  it('stays above the threshold and reaches the pass peak', () => {
    const maxEl = Math.max(...track.map((p) => p.elDeg));
    expect(Math.min(...track.map((p) => p.elDeg))).toBeGreaterThan(9.9);
    expect(maxEl).toBeLessThanOrEqual(pass.culmination.elDeg + 1e-6);
    expect(maxEl).toBeGreaterThan(pass.culmination.elDeg - 0.5);
  });

  it('flags the points inside the visible window, and only those', () => {
    const flagged = track.filter((p) => p.visible);
    expect(flagged.length).toBeGreaterThan(0);
    for (const p of track) {
      const inside = p.timeMs >= pass.visibleStartMs! && p.timeMs <= pass.visibleEndMs!;
      expect(p.visible).toBe(inside);
    }
  });

  it('flags nothing for a pass that is not visible', () => {
    const hidden = passes.find((p) => !p.visible)!;
    expect(passTrack(rec, obs, hidden, 5000).some((p) => p.visible)).toBe(false);
  });
});
