/// Runs SGP4 for the whole catalogue off the main thread.
import { buildSatrecs, createSample, propagateAll, type PropagationSet } from './core';
import type { FromWorker, ToWorker } from './protocol';

// The project's TS lib is DOM-only, so describe the worker scope by hand.
const ctx = self as unknown as {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};

let set: PropagationSet | undefined;

ctx.onmessage = (event) => {
  const msg = event.data;
  try {
    if (msg.type === 'init') {
      const t0 = performance.now();
      set = buildSatrecs(msg.omms);
      ctx.postMessage({
        type: 'ready',
        count: set.satrecs.length,
        failedInit: set.failedInit,
        initMs: performance.now() - t0,
      });
    } else if (msg.type === 'propagate') {
      if (!set) return;
      const t0 = performance.now();
      // A fresh sample every time: its buffers are transferred, not copied.
      const sample = propagateAll(set, msg.timeMs, createSample(set.satrecs.length));
      ctx.postMessage(
        {
          type: 'sample',
          gen: msg.gen,
          timeMs: msg.timeMs,
          positions: sample.positions,
          velocities: sample.velocities,
          valid: sample.valid,
          computeMs: performance.now() - t0,
        },
        [sample.positions.buffer, sample.velocities.buffer, sample.valid.buffer],
      );
    }
  } catch (err) {
    ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
