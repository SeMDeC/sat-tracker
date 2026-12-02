/**
 * Simulation clock: maps real time to simulated time with an adjustable rate.
 * All times are Unix milliseconds. `realNow` is injectable so tests control it.
 */
export class SimClock {
  private simAtAnchor: number;
  private realAtAnchor: number;
  private currentRate = 1;
  private rateBeforePause = 1;
  private readonly realNow: () => number;

  constructor(realNow: () => number = Date.now) {
    this.realNow = realNow;
    this.realAtAnchor = realNow();
    this.simAtAnchor = this.realAtAnchor;
  }

  /** Current simulated time in ms. */
  now(): number {
    return this.simAtAnchor + (this.realNow() - this.realAtAnchor) * this.currentRate;
  }

  get rate(): number {
    return this.currentRate;
  }

  get paused(): boolean {
    return this.currentRate === 0;
  }

  /** True when running at 1x and within two seconds of the wall clock. */
  get isLive(): boolean {
    return this.currentRate === 1 && Math.abs(this.now() - this.realNow()) < 2000;
  }

  /** Simulated time minus real time, in ms. */
  get offsetMs(): number {
    return this.now() - this.realNow();
  }

  setTime(simMs: number): void {
    this.realAtAnchor = this.realNow();
    this.simAtAnchor = simMs;
  }

  setRate(rate: number): void {
    if (!Number.isFinite(rate)) return;
    // Re-anchor so the current simulated time does not jump.
    this.setTime(this.now());
    this.currentRate = rate;
    if (rate !== 0) this.rateBeforePause = rate;
  }

  pause(): void {
    this.setRate(0);
  }

  resume(): void {
    if (this.currentRate === 0) this.setRate(this.rateBeforePause);
  }

  togglePause(): void {
    if (this.paused) this.resume();
    else this.pause();
  }

  /** Back to the wall clock at 1x. */
  goLive(): void {
    this.currentRate = 1;
    this.rateBeforePause = 1;
    this.setTime(this.realNow());
  }
}
