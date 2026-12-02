import type { TrackPoint } from '../passes/track';
import { formatCompass } from './format';

/**
 * Position in a polar sky chart: zenith at the centre, horizon on the circle of radius `radius`.
 * North is up and east is on the left, as on a star chart held overhead.
 */
export function polarXY(azDeg: number, elDeg: number, radius: number): { x: number; y: number } {
  const r = ((90 - Math.max(0, Math.min(90, elDeg))) / 90) * radius;
  const az = (azDeg * Math.PI) / 180;
  return { x: -r * Math.sin(az), y: -r * Math.cos(az) };
}

const NS = 'http://www.w3.org/2000/svg';
const SIZE = 220;
const MID = SIZE / 2;
const RADIUS = 86;

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

const at = (p: TrackPoint) => polarXY(p.azDeg, p.elDeg, RADIUS);
const polyline = (points: TrackPoint[]) =>
  points
    .map((p) => {
      const q = at(p);
      return `${(MID + q.x).toFixed(1)},${(MID + q.y).toFixed(1)}`;
    })
    .join(' ');

function describe(track: TrackPoint[]): string {
  if (track.length === 0) return 'Sky chart';
  const a = track[0];
  const b = track[track.length - 1];
  const top = track.reduce((x, y) => (y.elDeg > x.elDeg ? y : x));
  return `Sky chart: rises in the ${formatCompass(a.azDeg)}, peaks at ${Math.round(top.elDeg)} degrees in the ${formatCompass(top.azDeg)}, sets in the ${formatCompass(b.azDeg)}`;
}

/**
 * Sky chart for one pass: rings at 30° and 60°, compass letters, the path with its visible stretch
 * highlighted, and markers for rise (open dot), highest point (filled dot) and set (square).
 */
export function renderSkyChart(track: TrackPoint[]): SVGSVGElement {
  const root = svg('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, class: 'sky-chart', role: 'img', 'aria-label': describe(track) });

  root.append(svg('circle', { cx: MID, cy: MID, r: RADIUS, class: 'sky-horizon' }));
  for (const el of [30, 60]) root.append(svg('circle', { cx: MID, cy: MID, r: ((90 - el) / 90) * RADIUS, class: 'sky-ring' }));
  root.append(svg('line', { x1: MID - RADIUS, y1: MID, x2: MID + RADIUS, y2: MID, class: 'sky-ring' }));
  root.append(svg('line', { x1: MID, y1: MID - RADIUS, x2: MID, y2: MID + RADIUS, class: 'sky-ring' }));

  for (const [label, az] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]] as const) {
    const p = polarXY(az, 0, RADIUS + 11);
    const t = svg('text', { x: MID + p.x, y: MID + p.y + 4, class: 'sky-label', 'text-anchor': 'middle' });
    t.textContent = label;
    root.append(t);
  }
  for (const el of [30, 60]) {
    const t = svg('text', { x: MID + 3, y: MID - ((90 - el) / 90) * RADIUS - 2, class: 'sky-elabel' });
    t.textContent = `${el}°`;
    root.append(t);
  }

  if (track.length === 0) return root;
  root.append(svg('polyline', { points: polyline(track), class: 'sky-path' }));

  // The visible stretch is drawn again on top, brighter.
  let run: TrackPoint[] = [];
  const flush = () => {
    if (run.length > 1) root.append(svg('polyline', { points: polyline(run), class: 'sky-path visible' }));
    run = [];
  };
  for (const p of track) {
    if (p.visible) run.push(p);
    else flush();
  }
  flush();

  const first = at(track[0]);
  const last = at(track[track.length - 1]);
  const top = at(track.reduce((a, b) => (b.elDeg > a.elDeg ? b : a)));
  root.append(
    svg('circle', { cx: MID + first.x, cy: MID + first.y, r: 3.5, class: 'sky-rise' }),
    svg('circle', { cx: MID + top.x, cy: MID + top.y, r: 3.5, class: 'sky-peak' }),
    svg('rect', { x: MID + last.x - 3, y: MID + last.y - 3, width: 6, height: 6, class: 'sky-set' }),
  );
  return root;
}
