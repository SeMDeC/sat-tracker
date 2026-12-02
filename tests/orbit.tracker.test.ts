import { describe, it, expect } from 'vitest';
import type { OMMJsonObject } from 'satellite.js';
import { buildSatrecs, propagateAll } from '../src/orbit/core';
import { gridMs, MAX_GRID_MS, MIN_GRID_MS, SatelliteTracker } from '../src/orbit/tracker';
import { EARTH_RADIUS_KM } from '../src/globe/coords';
import { FakeWorker, flush } from './helpers/fakeWorker';
import { makeSyntheticOmms } from './helpers/synthetic';

const EPOCH = 1_800_000_000_000;
const KM = 1 / EARTH_RADIUS_KM;

async function setup(count = 120, extra: OMMJsonObject[] = []) {
  const omms = [...makeSyntheticOmms(count, EPOCH, 3), ...extra];
  const worker = new FakeWorker();
  const tracker = new SatelliteTracker(worker);
  const info = await tracker.init(omms);
  const set = buildSatrecs(omms);
  /** Largest distance in km between tracker.positions and exact SGP4 at t. */
  const errorKm = (t: number) => {
    const exact = propagateAll(set, t);
    let worst = 0;
    for (let i = 0; i < exact.valid.length; i++) {
      const d = Math.hypot(
        tracker.positions[i * 3] - exact.positions[i * 3],
        tracker.positions[i * 3 + 1] - exact.positions[i * 3 + 1],
        tracker.positions[i * 3 + 2] - exact.positions[i * 3 + 2],
      );
      worst = Math.max(worst, d / KM);
    }
    return worst;
  };
  return { omms, worker, tracker, info, errorKm };
}

describe('gridMs', () => {
  it('is one second at normal speed, rate/4 s when fast, and capped', () => {
    expect(gridMs(1)).toBe(MIN_GRID_MS);
    expect(gridMs(0)).toBe(MIN_GRID_MS);
    expect(gridMs(60)).toBe(15_000);
    expect(gridMs(-60)).toBe(15_000);
    expect(gridMs(1800)).toBe(450_000);
    expect(gridMs(1e6)).toBe(MAX_GRID_MS);
  });
});

describe('SatelliteTracker', () => {
  it('reports the catalogue size and ignores update() before it is ready', async () => {
    const worker = new FakeWorker();
    const tracker = new SatelliteTracker(worker);
    expect(tracker.update(EPOCH, 1)).toBe(false);
    const omms = makeSyntheticOmms(10, EPOCH);
    const info = await tracker.init(omms);
    expect(info.count).toBe(10);
    expect(info.failedInit).toBe(0);
    expect(tracker.positions.length).toBe(30);
  });

  it('counts records the worker could not initialise', async () => {
    const bad = { ...makeSyntheticOmms(1, EPOCH)[0], ECCENTRICITY: 3 } as OMMJsonObject;
    const { info, tracker } = await setup(5, [bad]);
    expect(info.count).toBe(6);
    expect(info.failedInit).toBe(1);
    expect(tracker.stats.failedInit).toBe(1);
  });

  it('shows nothing until samples arrive, then matches exact SGP4 at 1x', async () => {
    const { tracker, errorKm } = await setup();
    const t = EPOCH + 5 * 60_000 + 321;
    expect(tracker.update(t, 1)).toBe(false);
    expect(tracker.lastMode).toBe('none');
    await flush();
    expect(tracker.update(t, 1)).toBe(true);
    expect(tracker.lastMode).toBe('interpolated');
    expect(errorKm(t)).toBeLessThan(0.002);
  });

  for (const rate of [1, 60, 600, 1800, -60, 3600]) {
    it(`stays accurate while time runs at ${rate}x`, async () => {
      const { tracker, errorKm } = await setup();
      let t = EPOCH + 20 * 60_000;
      tracker.update(t, rate);
      await flush();
      let worst = 0;
      let nonInterpolated = 0;
      const FRAMES = 240; // about four seconds of 60 fps
      for (let f = 0; f < FRAMES; f++) {
        t += rate * (1000 / 60);
        tracker.update(t, rate);
        await flush();
        if (tracker.lastMode !== 'interpolated' && tracker.lastMode !== 'unchanged') nonInterpolated++;
        if (f % 20 === 0) worst = Math.max(worst, errorKm(t));
      }
      // Theory: error ~ r*theta^4/384 for the sample gap of this rate (see orbit.core.test).
      const limit = rate === 3600 ? 40 : rate === 1800 ? 5 : 0.1;
      expect(worst).toBeLessThan(limit);
      // Samples are always ahead of the clock, so extrapolation should be rare.
      expect(nonInterpolated).toBeLessThanOrEqual(2);
    });
  }

  it('does not ask the worker again while paused on a cached time', async () => {
    const { tracker, worker } = await setup();
    const t = EPOCH + 600_000;
    tracker.update(t, 0);
    await flush();
    tracker.update(t, 0);
    await flush();
    const asked = worker.requests.length;
    for (let i = 0; i < 100; i++) {
      tracker.update(t, 0);
      await flush();
    }
    expect(worker.requests.length).toBe(asked);
    expect(tracker.update(t, 0)).toBe(false); // nothing changed, nothing to redraw
    expect(tracker.lastMode).toBe('unchanged');
  });

  it('never has more than three requests in flight', async () => {
    const { tracker, worker } = await setup();
    worker.hold();
    for (let i = 0; i < 20; i++) tracker.update(EPOCH + i * 1000, 1);
    expect(tracker.stats.inflight).toBeLessThanOrEqual(3);
    expect(worker.requests.length).toBe(0); // held, none processed yet
    worker.release();
    await flush();
    expect(worker.requests.length).toBeLessThanOrEqual(3);
  });

  it('scrubbing far away keeps the old frame until new samples land, then jumps to the exact state', async () => {
    const { tracker, errorKm } = await setup();
    const t1 = EPOCH + 10 * 60_000;
    tracker.update(t1, 1);
    await flush();
    tracker.update(t1, 1);
    const before = Array.from(tracker.positions.slice(0, 6));

    const t2 = t1 + 10 * 3_600_000; // ten hours later
    expect(tracker.update(t2, 1)).toBe(false); // nothing near t2 is cached
    expect(tracker.lastMode).toBe('none');
    expect(Array.from(tracker.positions.slice(0, 6))).toEqual(before);

    await flush();
    expect(tracker.update(t2, 1)).toBe(true);
    expect(errorKm(t2)).toBeLessThan(0.002);
  });

  it('scrubbing within the cached window renders immediately, in both directions', async () => {
    const { tracker, errorKm } = await setup();
    const t1 = EPOCH + 10 * 60_000;
    tracker.update(t1, 0);
    await flush();
    tracker.update(t1, 0);
    // Samples for k, k+1 and k+2 are cached: moving a little forward or back needs no wait.
    for (const t of [t1 + 1500, t1 + 700, t1 + 100]) {
      expect(tracker.update(t, 0), `t=+${t - t1}`).toBe(true);
      expect(tracker.lastMode).toBe('interpolated');
      expect(errorKm(t)).toBeLessThan(0.002);
    }
  });

  it('evicts samples far from the current time, so scrubbing far and back refetches', async () => {
    const { tracker, worker } = await setup();
    const t1 = EPOCH + 10 * 60_000;
    tracker.update(t1, 0);
    await flush();
    tracker.update(t1 + 5 * 3_600_000, 0);
    await flush();
    const asked = worker.requests.length;
    tracker.update(t1, 0);
    expect(tracker.lastMode).toBe('none'); // old frame stays up this one frame
    await flush();
    expect(worker.requests.length).toBeGreaterThan(asked);
    expect(tracker.update(t1, 0)).toBe(true);
  });

  it('a rate change moves to a new grid and ignores replies from the old one', async () => {
    const { tracker, worker, errorKm } = await setup();
    const t = EPOCH + 30 * 60_000;
    worker.hold();
    tracker.update(t, 1); // requests on the 1 s grid, held
    tracker.update(t, 600); // grid is now 150 s; generation bumps
    worker.release();
    await flush();
    // Old replies carry the previous generation and must be dropped, so the cache holds only new-grid samples.
    expect(tracker.stats.cachedSamples).toBeLessThanOrEqual(3);
    expect(worker.requests.some((r) => r.gen === 0)).toBe(true);
    tracker.update(t, 600);
    await flush();
    expect(tracker.update(t, 600) || tracker.lastMode === 'unchanged').toBe(true);
    expect(errorKm(t)).toBeLessThan(0.1);
    expect(tracker.lastMode).not.toBe('none');
  });

  it('keeps invalid objects at the origin while valid ones move', async () => {
    const bad = { ...makeSyntheticOmms(1, EPOCH)[0], OBJECT_NAME: 'BAD', ECCENTRICITY: 3 } as OMMJsonObject;
    const { tracker } = await setup(4, [bad]);
    const t = EPOCH + 60_000;
    tracker.update(t, 1);
    await flush();
    tracker.update(t, 1);
    expect(Array.from(tracker.positions.slice(12, 15))).toEqual([0, 0, 0]);
    expect(Math.hypot(tracker.positions[0], tracker.positions[1], tracker.positions[2])).toBeGreaterThan(1);
  });

  it('keeps a bounded cache while time runs on', async () => {
    const { tracker } = await setup(30);
    let t = EPOCH;
    for (let f = 0; f < 600; f++) {
      t += 60 * (1000 / 60) * 4;
      tracker.update(t, 240);
      await flush();
    }
    expect(tracker.stats.cachedSamples).toBeLessThanOrEqual(8);
  });

  it('dispose terminates the worker', async () => {
    const { tracker, worker } = await setup(3);
    tracker.dispose();
    expect(worker.terminated).toBe(true);
    expect(tracker.update(EPOCH, 1)).toBe(false);
  });

  it('forwards worker errors and rejects init', async () => {
    const worker = new FakeWorker();
    const tracker = new SatelliteTracker(worker);
    const seen: string[] = [];
    tracker.onError = (m) => seen.push(m);
    const p = tracker.init([]);
    worker.onmessage?.({ data: { type: 'error', message: 'boom' } });
    await expect(p).rejects.toThrow('boom');
    expect(seen).toEqual(['boom']);
  });
});
