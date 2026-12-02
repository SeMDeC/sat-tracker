import { describe, it, expect } from 'vitest';
import type { OMMJsonObject } from 'satellite.js';
import { buildCatalog } from '../src/data/catalog';
import type { LoadedGroup } from '../src/data/loader';
import stations from './fixtures/stations.json';

const rec = (over: Partial<OMMJsonObject> & { NORAD_CAT_ID: number; OBJECT_NAME: string }): OMMJsonObject =>
  ({ ...stations[0], OBJECT_ID: '2000-001A', ...over }) as OMMJsonObject;

const group = (g: LoadedGroup['group'], records: OMMJsonObject[]): LoadedGroup => ({
  group: g,
  records,
  fetchedAt: 0,
  source: 'network',
  dropped: 0,
});

describe('buildCatalog', () => {
  it('has one entry per NORAD id and unions the groups', () => {
    const iss = rec({ NORAD_CAT_ID: 25544, OBJECT_NAME: 'ISS (ZARYA)' });
    const other = rec({ NORAD_CAT_ID: 99999, OBJECT_NAME: 'SOMETHING' });
    // Deliberately passed out of GROUPS order.
    const cat = buildCatalog([group('active', [iss, other]), group('stations', [iss])]);
    expect(cat.objects).toHaveLength(2);
    expect(cat.get(25544)?.groups.sort()).toEqual(['active', 'stations']);
  });

  it('uses the first group in display order as the category', () => {
    const iss = rec({ NORAD_CAT_ID: 25544, OBJECT_NAME: 'ISS (ZARYA)' });
    const cat = buildCatalog([group('active', [iss]), group('visual', [iss]), group('stations', [iss])]);
    expect(cat.get(25544)?.category).toBe('stations');
  });

  it('keeps the element set with the newest epoch', () => {
    const older = rec({ NORAD_CAT_ID: 1, OBJECT_NAME: 'A', EPOCH: '2026-12-01T00:00:00' });
    const newer = rec({ NORAD_CAT_ID: 1, OBJECT_NAME: 'A', EPOCH: '2026-12-02T00:00:00' });
    expect(buildCatalog([group('stations', [newer]), group('active', [older])]).get(1)?.omm.EPOCH).toBe(
      '2026-12-02T00:00:00',
    );
    expect(buildCatalog([group('stations', [older]), group('active', [newer])]).get(1)?.omm.EPOCH).toBe(
      '2026-12-02T00:00:00',
    );
  });

  it('is empty for no input', () => {
    expect(buildCatalog([]).objects).toEqual([]);
  });
});

describe('Catalog.search / inGroup', () => {
  const cat = buildCatalog([
    group('stations', [
      rec({ NORAD_CAT_ID: 25544, OBJECT_NAME: 'ISS (ZARYA)', OBJECT_ID: '1998-067A' }),
      rec({ NORAD_CAT_ID: 48274, OBJECT_NAME: 'CSS (TIANHE)', OBJECT_ID: '2021-035A' }),
    ]),
    group('starlink', [rec({ NORAD_CAT_ID: 44713, OBJECT_NAME: 'STARLINK-1007', OBJECT_ID: '2019-074A' })]),
  ]);

  it('finds by exact NORAD id', () => {
    expect(cat.search('25544').map((o) => o.name)).toEqual(['ISS (ZARYA)']);
  });

  it('finds by name, case-insensitive, prefix matches first', () => {
    expect(cat.search('tianhe').map((o) => o.id)).toEqual([48274]);
    expect(cat.search('iss').map((o) => o.id)).toEqual([25544]);
    expect(cat.search('S').map((o) => o.name)[0]).toBe('STARLINK-1007');
  });

  it('finds by international designator', () => {
    expect(cat.search('1998-067').map((o) => o.id)).toEqual([25544]);
  });

  it('returns nothing for blank or unmatched queries and respects the limit', () => {
    expect(cat.search('   ')).toEqual([]);
    expect(cat.search('zzzz')).toEqual([]);
    expect(cat.search('s', 1)).toHaveLength(1);
  });

  it('lists objects of a group', () => {
    expect(cat.inGroup('starlink').map((o) => o.id)).toEqual([44713]);
  });
});
