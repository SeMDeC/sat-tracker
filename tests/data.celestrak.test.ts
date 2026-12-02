import { describe, it, expect } from 'vitest';
import { json2satrec, propagate } from 'satellite.js';
import { fetchGroup, groupUrl, isValidOmm, parseGroup } from '../src/data/celestrak';
import stations from './fixtures/stations.json';

const jsonResponse = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init);

describe('groupUrl', () => {
  it('builds the GP JSON url', () => {
    expect(groupUrl('gps-ops')).toBe('https://celestrak.org/NORAD/elements/gp.php?GROUP=gps-ops&FORMAT=json');
  });
});

describe('parseGroup', () => {
  it('accepts every record of the real stations fixture', () => {
    const { records, dropped } = parseGroup(stations);
    expect(records).toHaveLength(stations.length);
    expect(dropped).toBe(0);
  });

  it('drops records with missing or unusable fields but keeps the rest', () => {
    const good = stations[0];
    const bad = [
      { ...good, MEAN_MOTION: undefined },
      { ...good, INCLINATION: 'abc' },
      { ...good, MEAN_MOTION: 0 },
      { ...good, EPOCH: 'not a date' },
      { ...good, OBJECT_NAME: '' },
      { ...good, BSTAR: null },
      null,
      'text',
    ];
    const { records, dropped } = parseGroup([good, ...bad]);
    expect(records).toEqual([good]);
    expect(dropped).toBe(bad.length);
  });

  it('accepts numbers sent as strings (Space-Track style)', () => {
    expect(isValidOmm({ ...stations[0], MEAN_MOTION: '15.5', NORAD_CAT_ID: '25544' })).toBe(true);
  });

  it('rejects a response that is not an array', () => {
    expect(() => parseGroup({ error: 'nope' })).toThrow(/not a JSON array/);
  });
});

describe('fetchGroup', () => {
  it('returns parsed records on success', async () => {
    const res = await fetchGroup('stations', async () => jsonResponse(stations));
    expect(res.records).toHaveLength(stations.length);
  });

  it('throws on HTTP errors', async () => {
    await expect(fetchGroup('stations', async () => new Response('', { status: 503 }))).rejects.toThrow('HTTP 503');
  });

  it('includes the explanation CelesTrak sends with a rate-limit 403', async () => {
    const body = 'GP data has not updated since your last successful\ndownload of GROUP=starlink.';
    const fn = async () => new Response(body, { status: 403 });
    await expect(fetchGroup('starlink', fn)).rejects.toThrow(/HTTP 403 - GP data has not updated since your last/);
  });

  it('turns a plain-text 200 reply into a readable error', async () => {
    const fn = async () => new Response('No GP data found', { status: 200 });
    await expect(fetchGroup('stations', fn)).rejects.toThrow('No GP data found');
  });
});

describe('integration with satellite.js', () => {
  it('every fixture record builds a satrec and propagates to a sane LEO position', () => {
    for (const omm of parseGroup(stations).records) {
      const rec = json2satrec(omm);
      const epoch = new Date(omm.EPOCH + 'Z');
      const pv = propagate(rec, new Date(epoch.getTime() + 30 * 60_000));
      expect(pv, omm.OBJECT_NAME).not.toBeNull();
      if (!pv) continue;
      const r = Math.hypot(pv.position.x, pv.position.y, pv.position.z);
      // Earth radius 6371 km; station modules orbit roughly 250-450 km up.
      expect(r, omm.OBJECT_NAME).toBeGreaterThan(6371 + 200);
      expect(r, omm.OBJECT_NAME).toBeLessThan(6371 + 600);
    }
  });
});
