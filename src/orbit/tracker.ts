import type { OMMJsonObject } from 'satellite.js';
import type { Sample } from './core';
import { extrapolate, hermiteInterpolate } from './interp';
import type { FromWorker, WorkerLike } from './protocol';

export const MIN_GRID_MS = 1000;
export const MAX_GRID_MS = 900_000;
const MAX_INFLIGHT = 3;
/** Samples further than this many grid steps from the target are not worth extrapolating from. */
const MAX_EXTRAPOLATE_STEPS = 2;

/**
 * Spacing, in simulated ms, between worker samples. About four samples per real
 * second when running fast, one per second at normal speed. Smaller gaps cost
 * more worker time; larger ones cost accuracy (see hermiteInterpolate).
 */
export function gridMs(rate: number): number {
  return Math.min(MAX_GRID_MS, Math.max(MIN_GRID_MS, Math.abs(rate) * 250));
}

export type UpdateMode = 'none' | 'unchanged' | 'interpolated' | 'extrapolated';

export interface TrackerStats {
  /** Worker time for the most recent sample, ms. */
  lastComputeMs: number;
  samplesReceived: number;
  cachedSamples: number;
  inflight: number;
  failedInit: number;
}

export interface InitInfo {
  count: number;
  failedInit: number;
  initMs: number;
}

/**
 * Keeps `positions` (Earth radii, scene axes) up to date for a catalogue of
 * satellites. A worker computes exact SGP4 samples on a grid of simulated time;
 * every frame the tracker interpolates between the two samples around "now".
 */
export class SatelliteTracker {
  /** x,y,z per object, indexed like the catalogue passed to init(). */
  positions = new Float32Array(0);
  count = 0;
  lastMode: UpdateMode = 'none';
  onError: ((message: string) => void) | null = null;

  private readonly worker: WorkerLike;
  private gen = 0;
  private grid = MIN_GRID_MS;
  private readonly cache = new Map<number, Sample>();
  private readonly inflight = new Set<number>();
  private version = 0;
  private renderedVersion = -1;
  private renderedTime = Number.NaN;
  private renderedGen = -1;
  private ready = false;
  private samplesReceived = 0;
  private lastComputeMs = 0;
  private failedInit = 0;
  private resolveInit: ((info: InitInfo) => void) | null = null;
  private rejectInit: ((err: Error) => void) | null = null;

  constructor(worker: WorkerLike) {
    this.worker = worker;
    worker.onmessage = (event) => this.handle(event.data);
    worker.onerror = (event) => this.fail(event.message ?? 'Worker error');
  }

  init(omms: OMMJsonObject[]): Promise<InitInfo> {
    return new Promise((resolve, reject) => {
      this.resolveInit = resolve;
      this.rejectInit = reject;
      this.worker.postMessage({ type: 'init', omms });
    });
  }

  get stats(): TrackerStats {
    return {
      lastComputeMs: this.lastComputeMs,
      samplesReceived: this.samplesReceived,
      cachedSamples: this.cache.size,
      inflight: this.inflight.size,
      failedInit: this.failedInit,
    };
  }

  /**
   * Call once per frame. Requests any samples that will be needed, then fills
   * `positions` for `simMs`. Returns true when `positions` changed.
   */
  update(simMs: number, rate: number): boolean {
    if (!this.ready) return false;

    const grid = gridMs(rate);
    if (grid !== this.grid) {
      // New spacing: old samples sit on a different grid and cannot be reused.
      this.grid = grid;
      this.gen++;
      this.cache.clear();
      this.inflight.clear();
    }

    const k = Math.floor(simMs / grid);
    const ahead = rate < 0 ? k - 1 : k + 2;
    for (const key of [k, k + 1, ahead]) this.request(key);
    for (const key of this.cache.keys()) {
      if (key < k - 3 || key > k + 4) this.cache.delete(key);
    }

    if (
      this.renderedVersion === this.version &&
      this.renderedTime === simMs &&
      this.renderedGen === this.gen
    ) {
      this.lastMode = 'unchanged';
      return false;
    }

    const a = this.cache.get(k);
    const b = this.cache.get(k + 1);
    if (a && b) {
      hermiteInterpolate(a, b, simMs, this.positions);
      this.lastMode = 'interpolated';
    } else {
      const near = this.nearestSample(k, simMs, grid);
      if (!near) {
        // Nothing usable yet (just scrubbed far away): keep showing the last frame.
        this.lastMode = 'none';
        return false;
      }
      extrapolate(near, simMs, this.positions);
      this.lastMode = 'extrapolated';
    }
    this.renderedVersion = this.version;
    this.renderedTime = simMs;
    this.renderedGen = this.gen;
    return true;
  }

  dispose(): void {
    this.worker.onmessage = null;
    this.worker.onerror = null;
    this.worker.terminate();
    this.ready = false;
  }

  private request(key: number): void {
    if (this.cache.has(key) || this.inflight.has(key) || this.inflight.size >= MAX_INFLIGHT) return;
    this.inflight.add(key);
    this.worker.postMessage({ type: 'propagate', gen: this.gen, timeMs: key * this.grid });
  }

  private nearestSample(k: number, simMs: number, grid: number): Sample | undefined {
    let best: Sample | undefined;
    let bestDist = MAX_EXTRAPOLATE_STEPS * grid;
    for (const key of [k, k + 1, k - 1, k + 2]) {
      const s = this.cache.get(key);
      if (!s) continue;
      const dist = Math.abs(s.timeMs - simMs);
      if (dist <= bestDist) {
        bestDist = dist;
        best = s;
      }
    }
    return best;
  }

  private handle(msg: FromWorker): void {
    if (msg.type === 'ready') {
      this.count = msg.count;
      this.failedInit = msg.failedInit;
      this.positions = new Float32Array(msg.count * 3);
      this.ready = true;
      this.resolveInit?.({ count: msg.count, failedInit: msg.failedInit, initMs: msg.initMs });
      this.resolveInit = this.rejectInit = null;
    } else if (msg.type === 'sample') {
      if (msg.gen !== this.gen) return; // reply to a request from before the grid changed
      const key = Math.round(msg.timeMs / this.grid);
      this.inflight.delete(key);
      this.cache.set(key, {
        timeMs: msg.timeMs,
        positions: msg.positions,
        velocities: msg.velocities,
        valid: msg.valid,
      });
      this.samplesReceived++;
      this.lastComputeMs = msg.computeMs;
      this.version++;
    } else if (msg.type === 'error') {
      this.fail(msg.message);
    }
  }

  private fail(message: string): void {
    this.rejectInit?.(new Error(message));
    this.resolveInit = this.rejectInit = null;
    this.onError?.(message);
  }
}
