import type { WorkerLike } from './protocol';

/** Starts the propagation worker. Vite bundles the worker from the `new URL` pattern. */
export function createPropagationWorker(): WorkerLike {
  const worker = new Worker(new URL('./propagate.worker.ts', import.meta.url), { type: 'module' });
  return worker as unknown as WorkerLike;
}
