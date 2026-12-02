import './style.css';
import { GlobeScene } from './globe/scene';
import { createSatelliteLayer, type SatelliteLayer } from './globe/satellites';
import { subsolarPoint } from './astro/sun';
import { buildCatalog, type Catalog } from './data/catalog';
import { GROUP_IDS } from './data/groups';
import { loadGroups } from './data/loader';
import { RelaySource } from './data/relay';
import { IdbStore, MemoryStore } from './data/store';
import { createPropagationWorker } from './orbit/workerFactory';
import { SatelliteTracker } from './orbit/tracker';
import { SimClock } from './sim/clock';
import { createTimeControls } from './ui/timeControls';
import { formatLatLon, formatUtc } from './ui/format';
import { createInteraction, type Interaction } from './interaction';
import { showSystemNotification } from './alerts/notify';

const app = document.querySelector<HTMLDivElement>('#app')!;
const statusEl = document.querySelector<HTMLDivElement>('#status')!;
const noticeEl = document.querySelector<HTMLDivElement>('#notice')!;
const clockEl = document.querySelector<HTMLSpanElement>('#clock')!;
const sunEl = document.querySelector<HTMLSpanElement>('#sun')!;
const satsEl = document.querySelector<HTMLSpanElement>('#sats')!;
const controlsEl = document.querySelector<HTMLDivElement>('#controls')!;

/** `?t=2026-06-21T12:00:00Z` starts paused at that instant; handy for checking the terminator. */
function fixedTimeFromUrl(): Date | null {
  const raw = new URLSearchParams(location.search).get('t');
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function showNotice(text: string, kind: 'info' | 'warn' = 'info', hideAfterMs = 0): void {
  noticeEl.textContent = text;
  noticeEl.classList.toggle('warn', kind === 'warn');
  noticeEl.hidden = false;
  if (hideAfterMs > 0) {
    setTimeout(() => {
      if (noticeEl.textContent === text) noticeEl.hidden = true;
    }, hideAfterMs);
  }
}

function ageLabel(fetchedAt: number): string {
  const min = Math.max(0, Math.round((Date.now() - fetchedAt) / 60_000));
  return min < 90 ? `${min} min ago` : `${(min / 60).toFixed(1)} h ago`;
}

interface Satellites {
  catalog: Catalog;
  tracker: SatelliteTracker;
  layer: SatelliteLayer;
}

/** Downloads (or reads from cache) the orbit data and starts the propagation worker. */
async function loadSatellites(globe: GlobeScene): Promise<Satellites | null> {
  showNotice('Loading satellites…');
  const store = 'indexedDB' in window ? new IdbStore() : new MemoryStore();
  // Orbit data published next to the site by a scheduled job; CelesTrak directly is the fallback.
  const relay = new RelaySource(`${import.meta.env.BASE_URL}data/`);
  const { loaded, failed } = await loadGroups(GROUP_IDS, { store, relay });

  if (loaded.length === 0) {
    // A rate-limited CelesTrak reply has no CORS header, so the browser only says "Failed to fetch".
    for (const f of failed) console.error(f.error);
    showNotice(
      'No satellite data: CelesTrak could not be reached, or it is limiting repeat downloads. Try again in a while.',
      'warn',
    );
    return null;
  }

  const catalog = buildCatalog(loaded);
  const tracker = new SatelliteTracker(createPropagationWorker());
  tracker.onError = (message) => showNotice(`Propagation error: ${message}`, 'warn');
  const info = await tracker.init(catalog.objects.map((o) => o.omm));

  const layer = createSatelliteLayer(catalog, tracker.positions, globe.renderer.getPixelRatio());
  globe.scene.add(layer.object);

  const stale = loaded.filter((l) => l.source === 'stale-cache');
  const oldest = Math.min(...loaded.map((l) => l.fetchedAt));
  const warnings: string[] = [];
  if (failed.length) warnings.push(`${failed.map((f) => f.group).join(', ')} unavailable`);
  if (stale.length) {
    warnings.push(
      navigator.onLine ? 'showing older saved orbit data (no newer copy available)' : 'offline: showing the orbit data saved on this device',
    );
  }
  if (info.failedInit) warnings.push(`${info.failedInit} objects could not be calculated`);

  satsEl.textContent = `${(info.count - info.failedInit).toLocaleString('en-US')} satellites, data ${ageLabel(oldest)}`;
  if (warnings.length) showNotice(warnings.join('; '), 'warn', 12_000);
  else noticeEl.hidden = true;

  return { catalog, tracker, layer };
}

async function main(): Promise<void> {
  const clock = new SimClock();
  const fixed = fixedTimeFromUrl();
  if (fixed) {
    clock.setTime(fixed.getTime());
    clock.pause();
  }
  let frameMs = clock.now();
  const getTime = () => {
    frameMs = clock.now();
    return new Date(frameMs);
  };

  statusEl.textContent = 'Loading Earth…';
  const base = import.meta.env.BASE_URL;
  const globe = await GlobeScene.create(app, {
    dayMapUrl: `${base}textures/earth_day.jpg`,
    nightMapUrl: `${base}textures/earth_night.jpg`,
  });
  globe.frameInitialView(getTime());
  statusEl.hidden = true;

  const controls = createTimeControls(controlsEl, clock);
  let sats: Satellites | null = null;
  let interaction: Interaction | null = null;

  let lastSecond = -1;
  globe.start(getTime, {
    beforeRender: () => {
      if (sats && sats.tracker.update(frameMs, clock.rate)) sats.layer.markPositionsChanged();
      interaction?.frame(frameMs);
    },
    afterRender: (time) => {
      const second = Math.floor(time.getTime() / 1000);
      if (second === lastSecond) return;
      lastSecond = second;
      clockEl.textContent = formatUtc(time.getTime());
      const p = subsolarPoint(time);
      sunEl.textContent = `Sun overhead at ${formatLatLon(p.latDeg, p.lonDeg)}`;
      controls.update();
      interaction?.tick(time.getTime());
    },
  });

  try {
    sats = await loadSatellites(globe);
    if (sats) {
      interaction = createInteraction({
        globe,
        catalog: sats.catalog,
        tracker: sats.tracker,
        layer: sats.layer,
        searchRoot: document.querySelector<HTMLElement>('#search')!,
        filtersRoot: document.querySelector<HTMLElement>('#filters')!,
        infoRoot: document.querySelector<HTMLElement>('#info')!,
        clock,
        onAlert: (a) => {
          // Inside the page always; as a system notification too when the browser allows it.
          showNotice(`${a.title}. ${a.body}`, 'info', 20_000);
          void showSystemNotification(a);
        },
      });
      const wanted = Number(new URLSearchParams(location.search).get('sat'));
      if (wanted) interaction.selectById(wanted, true);
    }
  } catch (err) {
    console.error(err);
    showNotice('Could not start satellite tracking.', 'warn');
  }

  if (import.meta.env.DEV) {
    (window as unknown as { __sim: unknown }).__sim = { globe, clock, get sats() { return sats; }, get interaction() { return interaction; } };
    (window as unknown as { __globe: GlobeScene }).__globe = globe;
  }
}

// Offline support and notifications. Not in the dev server, where cached files would hide edits.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((err) => console.warn('Service worker not registered', err));
  });
}

main().catch((err) => {
  console.error(err);
  statusEl.hidden = false;
  statusEl.textContent =
    'Could not start the 3D view. Your browser may not support WebGL, or the Earth images failed to load.';
});
