import type { SatRec } from 'satellite.js';
import { lookAngles, type Observer } from './geometry';
import type { Pass } from './predictor';

export interface TrackPoint {
  timeMs: number;
  azDeg: number;
  elDeg: number;
  /** Inside the pass's visible window: sunlit satellite, dark sky. */
  visible: boolean;
}

/** Sky positions along a pass, from rise to set at most `stepMs` apart, for drawing a sky chart. */
export function passTrack(rec: SatRec, obs: Observer, pass: Pass, stepMs = 5000): TrackPoint[] {
  const out: TrackPoint[] = [];
  const a = pass.rise.timeMs;
  const b = pass.set.timeMs;
  const n = Math.max(1, Math.ceil((b - a) / stepMs));
  for (let i = 0; i <= n; i++) {
    const t = i === n ? b : a + ((b - a) * i) / n;
    const la = lookAngles(rec, obs, t);
    if (!la) continue;
    out.push({
      timeMs: t,
      azDeg: la.azDeg,
      elDeg: la.elDeg,
      visible: pass.visibleStartMs !== null && t >= pass.visibleStartMs && t <= pass.visibleEndMs!,
    });
  }
  return out;
}
