import { describe, it, expect } from 'vitest';
import type { OMMJsonObject } from 'satellite.js';
import { formatAge, formatDuration, formatKm, formatLatLon } from '../src/ui/format';
import { buildCatalog } from '../src/data/catalog';
import type { LoadedGroup } from '../src/data/loader';
import stations from './fixtures/stations.json';

describe('formatKm', () => {
  it('rounds and groups thousands', () => {
    expect(formatKm(417.4)).toBe('417 km');
    expect(formatKm(35786.2)).toBe('35,786 km');
    expect(formatKm(-3.2)).toBe('-3 km');
  });
});

describe('formatDuration', () => {
  it('uses minutes below two hours and hours above', () => {
    expect(formatDuration(92.92)).toBe('92.9 min');
    expect(formatDuration(119.9)).toBe('119.9 min');
    expect(formatDuration(718.4)).toBe('11 h 58 min');
    expect(formatDuration(1436.07)).toBe('23 h 56 min');
  });
  it('rolls 59.6 minutes into the next hour instead of printing 60', () => {
    expect(formatDuration(179.6)).toBe('3 h 00 min');
  });
});

describe('formatAge', () => {
  it('says how old an element set is', () => {
    expect(formatAge(20_000)).toBe('just now');
    expect(formatAge(25 * 60_000)).toBe('25 min');
    expect(formatAge(3.2 * 3_600_000)).toBe('3.2 h');
    expect(formatAge(5 * 86_400_000)).toBe('5.0 d');
  });
  it('shows future epochs (time travelled backwards) as ahead of the data', () => {
    expect(formatAge(-3 * 3_600_000)).toBe('in 3.0 h');
  });
});

describe('formatLatLon', () => {
  it('prints hemispheres', () => {
    expect(formatLatLon(-22.14, -150.2)).toBe('22.1°S 150.2°W');
    expect(formatLatLon(48.86, 2.36)).toBe('48.9°N 2.4°E');
  });
});

describe('Catalog.visibilityMask', () => {
  const rec = (id: number, name: string): OMMJsonObject => ({ ...(stations[0] as OMMJsonObject), NORAD_CAT_ID: id, OBJECT_NAME: name });
  const lg = (group: LoadedGroup['group'], records: OMMJsonObject[]): LoadedGroup => ({
    group,
    records,
    fetchedAt: 0,
    source: 'network',
    dropped: 0,
  });

  it('shows an object when its category is enabled', () => {
    const a = rec(1, 'A');
    const b = rec(2, 'B');
    const cat = buildCatalog([lg('stations', [a]), lg('starlink', [b]), lg('active', [a, b, rec(3, 'C')])]);
    // A is category stations, B starlink, C active only.
    const names = cat.objects.map((o) => o.name);
    expect(names).toEqual(['A', 'B', 'C']);
    expect([...cat.visibilityMask(new Set(['stations', 'active']))]).toEqual([1, 0, 1]);
    expect([...cat.visibilityMask(new Set())]).toEqual([0, 0, 0]);
  });

  it('counts objects per category', () => {
    const cat = buildCatalog([lg('stations', [rec(1, 'A')]), lg('active', [rec(1, 'A'), rec(2, 'B'), rec(3, 'C')])]);
    expect(cat.categoryCounts()).toEqual({ stations: 1, active: 2 });
  });
});
