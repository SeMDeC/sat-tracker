import type { OMMJsonObject } from 'satellite.js';

/** Messages between the render thread and the propagation worker. */
export type ToWorker =
  | { type: 'init'; omms: OMMJsonObject[] }
  | {
      type: 'propagate';
      /** Request generation; replies for an older generation are ignored. */
      gen: number;
      timeMs: number;
    };

export type FromWorker =
  | { type: 'ready'; count: number; failedInit: number; initMs: number }
  | {
      type: 'sample';
      gen: number;
      timeMs: number;
      positions: Float32Array;
      velocities: Float32Array;
      valid: Uint8Array;
      computeMs: number;
    }
  | { type: 'error'; message: string };

/** The part of a Worker the tracker uses; lets tests supply an in-process fake. */
export interface WorkerLike {
  postMessage(message: ToWorker): void;
  onmessage: ((event: { data: FromWorker }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
  terminate(): void;
}
