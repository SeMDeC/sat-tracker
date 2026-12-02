import { describe, it, expect, vi } from 'vitest';
import { json2satrec, type OMMJsonObject } from 'satellite.js';
import stations from './fixtures/stations.json';
import {
  AlertEngine,
  alertKey,
  alertMessage,
  dueAlerts,
  loadFired,
  loadWatch,
  saveFired,
  saveWatch,
  type AlertCandidate,
  type AlertDeps,
} from '../src/alerts/engine';
import type { Pass } from '../src/passes/predictor';
import type { Observer } from '../src/passes/geometry';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 2, 16, 0, 0);

function pass(riseMin: number, peakMin: number, setMin: number, over: Partial<Pass> = {}): Pass {
  const at = (m: number, az = 250, el = 10) => ({ timeMs: T0 + m * MIN, azDeg: az, elDeg: el });
  return {
    rise: at(riseMin),
    culmination: at(peakMin, 225, 13),
    set: at(setMin, 180),
    durationMs: (setMin - riseMin) * MIN,
    visible: true,
    visibleStartMs: T0 + riseMin * MIN,
    visibleEndMs: T0 + setMin * MIN,
    sunlitAtCulmination: true,
    sunElAtCulmination: -20,
    ...over,
  };
}

const cand = (id: number, p: Pass): AlertCandidate => ({ key: alertKey(id, p.rise.timeMs), satId: id, name: `SAT ${id}`, pass: p });

describe('dueAlerts', () => {
  const lead = 10 * MIN;
  const c = cand(1, pass(60, 62, 64));

  it('is quiet before the lead time and fires from lead minutes ahead', () => {
    expect(dueAlerts([c], T0 + 49 * MIN, lead, new Set())).toEqual([]);
    expect(dueAlerts([c], T0 + 50 * MIN, lead, new Set())).toEqual([c]);
    expect(dueAlerts([c], T0 + 59 * MIN, lead, new Set())).toEqual([c]);
  });

  it('still fires while the pass is rising, but not once its highest point has gone by', () => {
    expect(dueAlerts([c], T0 + 61 * MIN, lead, new Set())).toEqual([c]);
    expect(dueAlerts([c], T0 + 62.5 * MIN, lead, new Set())).toEqual([]);
    expect(dueAlerts([c], T0 + 70 * MIN, lead, new Set())).toEqual([]);
  });

  it('skips alerts already sent', () => {
    expect(dueAlerts([c], T0 + 55 * MIN, lead, new Set([c.key]))).toEqual([]);
  });

  it('returns every due pass, soonest first', () => {
    const later = cand(2, pass(65, 67, 69));
    const sooner = cand(3, pass(58, 60, 62));
    const out = dueAlerts([later, sooner], T0 + 55 * MIN, lead, new Set());
    expect(out.map((x) => x.satId)).toEqual([3, 2]);
  });
});

describe('alertKey', () => {
  it('is stable for the same pass even if the rise time shifts by seconds between refreshes', () => {
    expect(alertKey(25544, T0 + 1000)).toBe(alertKey(25544, T0 + 20_000));
    expect(alertKey(25544, T0)).not.toBe(alertKey(25544, T0 + 5 * MIN));
    expect(alertKey(25544, T0)).not.toBe(alertKey(25545, T0));
  });
});

describe('alertMessage', () => {
  const fmt = (ms: number) => `t${Math.round((ms - T0) / MIN)}`;
  it('says how long until the pass and where to look', () => {
    const m = alertMessage('ISS (ZARYA)', pass(60, 62, 64), T0 + 51 * MIN, fmt);
    expect(m.title).toBe('ISS (ZARYA): visible pass in 9 min');
    expect(m.body).toBe('Rises in the WSW at t60, peaks at 13° in the SW at t62, visible until t64.');
  });
  it('says it is starting when the rise is under a minute away or has passed', () => {
    expect(alertMessage('X', pass(60, 62, 64), T0 + 60 * MIN, fmt).title).toBe('X: visible pass starting now');
    expect(alertMessage('X', pass(60, 62, 64), T0 + 60.4 * MIN, fmt).title).toBe('X: visible pass starting now');
  });
  it('uses singular for one minute', () => {
    expect(alertMessage('X', pass(60, 62, 64), T0 + 59 * MIN, fmt).title).toBe('X: visible pass in 1 min');
  });
});

describe('settings storage', () => {
  const mem = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };

  it('round-trips the watch list and lead time', () => {
    const s = mem();
    expect(loadWatch(s)).toEqual({ ids: [], leadMin: 10 });
    saveWatch({ ids: [25544, 48274], leadMin: 15 }, s);
    expect(loadWatch(s)).toEqual({ ids: [25544, 48274], leadMin: 15 });
  });

  it('ignores junk in storage', () => {
    const s = mem();
    s.setItem('sat-tracker.watch', '{"ids":["a",3,null,-1,2.5],"leadMin":-4}');
    expect(loadWatch(s)).toEqual({ ids: [3], leadMin: 10 });
    s.setItem('sat-tracker.watch', 'not json');
    expect(loadWatch(s)).toEqual({ ids: [], leadMin: 10 });
  });

  it('survives storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {},
    };
    expect(loadWatch(broken)).toEqual({ ids: [], leadMin: 10 });
    expect(() => saveWatch({ ids: [1], leadMin: 5 }, broken)).not.toThrow();
    expect(loadFired(broken)).toEqual([]);
  });

  it('keeps only recent fired keys', () => {
    const s = mem();
    saveFired(Array.from({ length: 300 }, (_, i) => `k${i}`), s);
    const back = loadFired(s);
    expect(back).toHaveLength(200);
    expect(back[back.length - 1]).toBe('k299');
  });
});

describe('AlertEngine with the ISS over Brussels', () => {
  const ISS = (stations as unknown as OMMJsonObject[])[0];
  const rec = json2satrec(ISS);
  const BRUSSELS: Observer = { latDeg: 50.85, lonDeg: 4.35, altKm: 0.05 };
  // The one visible pass on 2 Dec starts 16:53:33 UTC (see passes.predictor.test).
  const RISE = Date.UTC(2026, 11, 2, 16, 53, 33);

  function setup(over: Partial<AlertDeps> = {}) {
    let now = Date.UTC(2026, 11, 2, 12, 0, 0);
    const notify = vi.fn();
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    const deps: AlertDeps = {
      getObserver: () => BRUSSELS,
      resolve: (id) => (id === 25544 ? { name: 'ISS (ZARYA)', rec } : null),
      notify,
      now: () => now,
      storage,
      ...over,
    };
    const engine = new AlertEngine(deps);
    return { engine, notify, storage, setNow: (t: number) => (now = t), deps };
  }

  it('does nothing until a satellite is watched', () => {
    const { engine, notify, setNow } = setup();
    engine.refresh();
    setNow(RISE - 5 * MIN);
    engine.tick();
    expect(notify).not.toHaveBeenCalled();
    expect(engine.upcoming()).toEqual([]);
  });

  it('alerts once, lead minutes before the visible pass', () => {
    const { engine, notify, setNow } = setup();
    engine.setWatched(25544, true);
    expect(engine.upcoming()).toHaveLength(1);

    setNow(RISE - 11 * MIN);
    engine.tick();
    expect(notify).not.toHaveBeenCalled();

    setNow(RISE - 9 * MIN);
    engine.tick();
    expect(notify).toHaveBeenCalledTimes(1);
    const a = notify.mock.calls[0][0];
    expect(a.title).toMatch(/^ISS \(ZARYA\): visible pass in (9|10) min$/);
    expect(a.satId).toBe(25544);

    setNow(RISE - 8 * MIN);
    engine.tick();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('does not repeat an alert after a reload', () => {
    const first = setup();
    first.engine.setWatched(25544, true);
    first.setNow(RISE - 5 * MIN);
    first.engine.tick();
    expect(first.notify).toHaveBeenCalledTimes(1);

    const second = setup({ storage: first.storage });
    second.setNow(RISE - 4 * MIN);
    second.engine.refresh();
    second.engine.tick();
    expect(second.notify).not.toHaveBeenCalled();
  });

  it('honours the lead time setting', () => {
    const { engine, notify, setNow } = setup();
    engine.setWatched(25544, true);
    engine.setLeadMin(30);
    setNow(RISE - 25 * MIN);
    engine.tick();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('stops alerting when the satellite is unwatched', () => {
    const { engine, notify, setNow } = setup();
    engine.setWatched(25544, true);
    engine.setWatched(25544, false);
    setNow(RISE - 5 * MIN);
    engine.tick();
    expect(notify).not.toHaveBeenCalled();
    expect(engine.isWatched(25544)).toBe(false);
  });

  it('needs a location, and picks the pass list up once there is one', () => {
    let observer: Observer | null = null;
    const { engine, notify, setNow } = setup({ getObserver: () => observer });
    engine.setWatched(25544, true);
    expect(engine.upcoming()).toEqual([]);
    observer = BRUSSELS;
    engine.refresh();
    setNow(RISE - 5 * MIN);
    engine.tick();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('skips satellites that are no longer in the catalogue', () => {
    const { engine, notify, setNow } = setup({ resolve: () => null });
    engine.setWatched(99999, true);
    setNow(RISE - 5 * MIN);
    expect(() => engine.tick()).not.toThrow();
    expect(notify).not.toHaveBeenCalled();
  });

  it('refreshes its pass list on its own every half hour', () => {
    const { engine, setNow, deps } = setup();
    const spy = vi.spyOn(deps, 'getObserver');
    engine.setWatched(25544, true);
    const calls = spy.mock.calls.length;
    setNow(Date.UTC(2026, 11, 2, 12, 10, 0));
    engine.tick();
    expect(spy.mock.calls.length).toBe(calls);
    setNow(Date.UTC(2026, 11, 2, 12, 40, 0));
    engine.tick();
    expect(spy.mock.calls.length).toBeGreaterThan(calls);
  });

  it('exposes the watch state for the UI and persists it', () => {
    const { engine, storage } = setup();
    engine.setWatched(25544, true);
    engine.setLeadMin(15);
    expect(engine.leadMin).toBe(15);
    expect(loadWatch(storage)).toEqual({ ids: [25544], leadMin: 15 });
  });
});
