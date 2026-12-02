import { describe, it, expect } from 'vitest';
import { SimClock } from '../src/sim/clock';

function makeClock(start = 1_800_000_000_000) {
  let real = start;
  const clock = new SimClock(() => real);
  return {
    clock,
    advance: (ms: number) => {
      real += ms;
    },
    real: () => real,
  };
}

describe('SimClock', () => {
  it('starts live at 1x', () => {
    const { clock, advance } = makeClock();
    expect(clock.isLive).toBe(true);
    const t0 = clock.now();
    advance(5000);
    expect(clock.now() - t0).toBe(5000);
  });

  it('runs faster or slower by the rate without jumping when the rate changes', () => {
    const { clock, advance } = makeClock();
    advance(1000);
    const before = clock.now();
    clock.setRate(60);
    expect(clock.now()).toBe(before);
    advance(1000);
    expect(clock.now() - before).toBe(60_000);
    clock.setRate(0.5);
    const mid = clock.now();
    advance(2000);
    expect(clock.now() - mid).toBe(1000);
  });

  it('supports negative rates (rewind)', () => {
    const { clock, advance } = makeClock();
    clock.setRate(-10);
    const t0 = clock.now();
    advance(3000);
    expect(clock.now() - t0).toBe(-30_000);
  });

  it('pauses, resumes at the previous rate, and toggles', () => {
    const { clock, advance } = makeClock();
    clock.setRate(60);
    clock.pause();
    const frozen = clock.now();
    advance(10_000);
    expect(clock.now()).toBe(frozen);
    expect(clock.paused).toBe(true);
    clock.resume();
    expect(clock.rate).toBe(60);
    clock.togglePause();
    expect(clock.paused).toBe(true);
    clock.togglePause();
    expect(clock.rate).toBe(60);
  });

  it('resume does nothing when already running', () => {
    const { clock } = makeClock();
    clock.setRate(10);
    clock.resume();
    expect(clock.rate).toBe(10);
  });

  it('setTime scrubs to an exact instant and keeps running from there', () => {
    const { clock, advance } = makeClock();
    const target = 1_900_000_000_000;
    clock.setTime(target);
    expect(clock.now()).toBe(target);
    advance(4000);
    expect(clock.now()).toBe(target + 4000);
    expect(clock.isLive).toBe(false);
    expect(clock.offsetMs).toBeGreaterThan(1e8);
  });

  it('goLive returns to the wall clock at 1x', () => {
    const { clock, advance, real } = makeClock();
    clock.setRate(600);
    advance(60_000);
    clock.pause();
    clock.goLive();
    expect(clock.rate).toBe(1);
    expect(clock.now()).toBe(real());
    expect(clock.isLive).toBe(true);
    // Resuming after goLive keeps 1x, not the old fast rate.
    clock.pause();
    clock.resume();
    expect(clock.rate).toBe(1);
  });

  it('ignores a non-finite rate', () => {
    const { clock } = makeClock();
    clock.setRate(Number.NaN);
    clock.setRate(Number.POSITIVE_INFINITY);
    expect(clock.rate).toBe(1);
  });

  it('is not live when fast-forwarded or offset by more than 2 s', () => {
    const { clock } = makeClock();
    clock.setTime(clock.now() + 5000);
    expect(clock.isLive).toBe(false);
    clock.goLive();
    clock.setRate(2);
    expect(clock.isLive).toBe(false);
  });
});
