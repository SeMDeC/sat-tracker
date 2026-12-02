import { buildSatrecs, createSample, propagateAll, type PropagationSet } from '../../src/orbit/core';
import type { FromWorker, ToWorker, WorkerLike } from '../../src/orbit/protocol';

/**
 * Runs the real propagation core in-process, replying asynchronously like a Worker.
 * `hold()` / `release()` simulate latency; `requests` records what was asked for.
 */
export class FakeWorker implements WorkerLike {
  onmessage: ((event: { data: FromWorker }) => void) | null = null;
  onerror: ((event: { message?: string }) => void) | null = null;
  requests: { gen: number; timeMs: number }[] = [];
  terminated = false;

  private set: PropagationSet | undefined;
  private held = false;
  private pending: (() => void)[] = [];

  postMessage(msg: ToWorker): void {
    const run = () => this.process(msg);
    if (this.held && msg.type === 'propagate') this.pending.push(run);
    else queueMicrotask(run);
  }

  hold(): void {
    this.held = true;
  }

  release(): void {
    this.held = false;
    const todo = this.pending;
    this.pending = [];
    for (const run of todo) queueMicrotask(run);
  }

  terminate(): void {
    this.terminated = true;
  }

  private process(msg: ToWorker): void {
    if (this.terminated) return;
    if (msg.type === 'init') {
      this.set = buildSatrecs(msg.omms);
      this.reply({ type: 'ready', count: this.set.satrecs.length, failedInit: this.set.failedInit, initMs: 0 });
    } else if (msg.type === 'propagate' && this.set) {
      this.requests.push({ gen: msg.gen, timeMs: msg.timeMs });
      const s = propagateAll(this.set, msg.timeMs, createSample(this.set.satrecs.length));
      this.reply({
        type: 'sample',
        gen: msg.gen,
        timeMs: msg.timeMs,
        positions: s.positions,
        velocities: s.velocities,
        valid: s.valid,
        computeMs: 0,
      });
    }
  }

  private reply(data: FromWorker): void {
    this.onmessage?.({ data });
  }
}

/** Lets queued microtasks (fake worker replies) run. */
export async function flush(times = 5): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
}
