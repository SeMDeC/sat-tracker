import { describe, it, expect } from 'vitest';
import { formatOffset, formatRate, formatUtc } from '../src/ui/format';

describe('formatUtc', () => {
  it('prints ISO date and time with a UTC suffix', () => {
    expect(formatUtc(Date.UTC(2026, 11, 2, 13, 5, 9))).toBe('2026-12-02 13:05:09 UTC');
  });
});

describe('formatOffset', () => {
  it('says "now" within 30 seconds', () => {
    expect(formatOffset(0)).toBe('now');
    expect(formatOffset(29_999)).toBe('now');
    expect(formatOffset(-29_999)).toBe('now');
  });

  it('formats hours and minutes with a sign', () => {
    expect(formatOffset(30_000)).toBe('+0h 01m');
    expect(formatOffset(2 * 3_600_000 + 5 * 60_000)).toBe('+2h 05m');
    expect(formatOffset(-(90 * 60_000))).toBe('-1h 30m');
  });

  it('switches to days from 24 hours', () => {
    expect(formatOffset(24 * 3_600_000)).toBe('+1d 00h');
    expect(formatOffset(-(51 * 3_600_000))).toBe('-2d 03h');
    expect(formatOffset(72 * 3_600_000)).toBe('+3d 00h');
  });
});

describe('formatRate', () => {
  it('labels paused, live and fast', () => {
    expect(formatRate(0, false)).toBe('paused');
    expect(formatRate(0, true)).toBe('paused');
    expect(formatRate(1, true)).toBe('LIVE');
    expect(formatRate(1, false)).toBe('1x');
    expect(formatRate(60, false)).toBe('60x');
    expect(formatRate(-60, false)).toBe('-60x');
    expect(formatRate(0.5, false)).toBe('0.5x');
  });
});
