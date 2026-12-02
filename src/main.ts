import './style.css';
import { GlobeScene } from './globe/scene';
import { subsolarPoint } from './astro/sun';

const app = document.querySelector<HTMLDivElement>('#app')!;
const statusEl = document.querySelector<HTMLDivElement>('#status')!;
const clockEl = document.querySelector<HTMLSpanElement>('#clock')!;
const sunEl = document.querySelector<HTMLSpanElement>('#sun')!;

/** `?t=2026-06-21T12:00:00Z` freezes the simulated time; handy for checking the terminator. */
function fixedTimeFromUrl(): Date | null {
  const raw = new URLSearchParams(location.search).get('t');
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatLatLon(latDeg: number, lonDeg: number): string {
  const lat = `${Math.abs(latDeg).toFixed(1)}°${latDeg >= 0 ? 'N' : 'S'}`;
  const lon = `${Math.abs(lonDeg).toFixed(1)}°${lonDeg >= 0 ? 'E' : 'W'}`;
  return `${lat} ${lon}`;
}

async function main(): Promise<void> {
  const fixed = fixedTimeFromUrl();
  const getTime = () => fixed ?? new Date();

  statusEl.textContent = 'Loading Earth…';
  const base = import.meta.env.BASE_URL;
  const globe = await GlobeScene.create(app, {
    dayMapUrl: `${base}textures/earth_day.jpg`,
    nightMapUrl: `${base}textures/earth_night.jpg`,
  });
  globe.frameInitialView(getTime());
  statusEl.hidden = true;

  let lastSecond = -1;
  globe.start(getTime, (time) => {
    const second = Math.floor(time.getTime() / 1000);
    if (second === lastSecond) return;
    lastSecond = second;
    clockEl.textContent = `${time.toISOString().slice(0, 19).replace('T', ' ')} UTC`;
    const p = subsolarPoint(time);
    sunEl.textContent = `Sun overhead at ${formatLatLon(p.latDeg, p.lonDeg)}`;
  });

  if (import.meta.env.DEV) {
    (window as unknown as { __globe: GlobeScene }).__globe = globe;
  }
}

main().catch((err) => {
  console.error(err);
  statusEl.hidden = false;
  statusEl.textContent =
    'Could not start the 3D view. Your browser may not support WebGL, or the Earth images failed to load.';
});
