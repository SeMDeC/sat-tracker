import { Matrix4, Vector3 } from 'three';
import { gstime, json2satrec, type SatRec } from 'satellite.js';
import type { Catalog, CatalogObject } from './data/catalog';
import type { GlobeScene } from './globe/scene';
import type { SatelliteLayer } from './globe/satellites';
import { pickSatellite } from './globe/picking';
import { AlertEngine, type FiredAlert } from './alerts/engine';
import { notificationPermission, requestNotificationPermission } from './alerts/notify';
import { ObserverMarker } from './globe/observer';
import { SelectionOverlay } from './globe/selection';
import { stateAt, summarizeOrbit, type OrbitSummary } from './orbit/elements';
import type { SatelliteTracker } from './orbit/tracker';
import type { Observer } from './passes/geometry';
import { findPasses } from './passes/predictor';
import { passTrack } from './passes/track';
import type { SimClock } from './sim/clock';
import { createGroupFilters, type GroupFilters } from './ui/groupFilters';
import { createInfoPanel, type InfoPanel } from './ui/infoPanel';
import { loadLocation, saveLocation } from './ui/location';
import { createPassesPanel } from './ui/passesPanel';
import { createSearchBox, type SearchBox } from './ui/searchBox';

export interface InteractionDeps {
  globe: GlobeScene;
  catalog: Catalog;
  tracker: SatelliteTracker;
  layer: SatelliteLayer;
  searchRoot: HTMLElement;
  filtersRoot: HTMLElement;
  /** Outer card; holds the details and the passes list. */
  infoRoot: HTMLElement;
  clock: SimClock;
  /** Called when a watched satellite is about to pass. */
  onAlert(alert: FiredAlert): void;
}

export interface Interaction {
  /** Select by NORAD id; returns false when it is not in the catalogue. */
  selectById(id: number, fly?: boolean): boolean;
  deselect(): void;
  /** Call every frame after the tracker has updated, with the simulated time. */
  frame(simMs: number): void;
  /** Call about once a second: refreshes the live numbers in the panel. */
  tick(simMs: number): void;
  dispose(): void;
}

/** A tap or click, as opposed to a drag of the globe. */
const MAX_CLICK_MOVE_PX = 5;
const MAX_CLICK_MS = 600;
const PICK_RADIUS_MOUSE = 12;
const PICK_RADIUS_TOUCH = 22;
const PASS_SPAN_DAYS = 7;

export function createInteraction(deps: InteractionDeps): Interaction {
  const { globe, catalog, tracker, layer } = deps;
  const canvas = globe.renderer.domElement;

  const overlay = new SelectionOverlay(globe.renderer.getPixelRatio());
  globe.scene.add(overlay.object);

  let observer: Observer | null = loadLocation();
  const marker = new ObserverMarker(globe.renderer.getPixelRatio());
  marker.set(observer);
  globe.scene.add(marker.object);

  let selected = -1;
  let rec: SatRec | null = null;
  let summary: OrbitSummary | null = null;
  let focusing = false;
  let lastSimMs = Date.now();

  const writeUrl = (id: number | null) => {
    const url = new URL(location.href);
    if (id === null) url.searchParams.delete('sat');
    else url.searchParams.set('sat', String(id));
    history.replaceState(null, '', url);
  };

  const infoMain = deps.infoRoot.querySelector<HTMLElement>('#info-main')!;
  const passesRoot = deps.infoRoot.querySelector<HTMLElement>('#passes')!;
  const panel: InfoPanel = createInfoPanel(infoMain, () => deselect());

  let computeToken = 0;
  /** Looks for passes over the observer; runs after the panel has drawn "Calculating" so the click feels instant. */
  function computePasses(): void {
    const token = ++computeToken;
    if (!observer || !rec) {
      passes.render({ kind: 'no-location' });
      return;
    }
    passes.render({ kind: 'computing' });
    const r = rec;
    const o = observer;
    const from = lastSimMs;
    setTimeout(() => {
      if (token !== computeToken) return;
      const found = findPasses(r, o, from, from + PASS_SPAN_DAYS * 86_400_000, { minElevationDeg: 10 });
      passes.render({ kind: 'ready', passes: found, spanDays: PASS_SPAN_DAYS });
    }, 0);
  }

  const satrecs = new Map<number, SatRec>();
  const engine = new AlertEngine({
    getObserver: () => observer,
    resolve(id) {
      const obj = catalog.get(id);
      if (!obj) return null;
      let r = satrecs.get(id);
      if (!r) satrecs.set(id, (r = json2satrec(obj.omm)));
      return { name: obj.name, rec: r };
    },
    notify: (a) => deps.onAlert(a),
    now: Date.now,
  });
  const alertTimer = setInterval(() => engine.tick(), 10_000);
  engine.tick();

  const selectedId = (): number | null => (selected >= 0 ? catalog.objects[selected].id : null);
  /** Pushes the alert toggle's current state into the panel. */
  function syncWatch(): void {
    const id = selectedId();
    if (id === null) return;
    passes.setWatch({
      watching: engine.isWatched(id),
      leadMin: engine.leadMin,
      permission: notificationPermission(),
      next: engine.upcoming().find((c) => c.satId === id)?.pass ?? null,
    });
  }

  const passes = createPassesPanel(passesRoot, {
    async onWatchChange(on) {
      const id = selectedId();
      if (id === null) return;
      if (on && notificationPermission() === 'default') await requestNotificationPermission();
      engine.setWatched(id, on);
      syncWatch();
    },
    onLeadChange(min) {
      engine.setLeadMin(min);
      syncWatch();
    },
    onSetLocation(o) {
      observer = o;
      saveLocation(o);
      marker.set(o);
      passes.setObserver(o);
      engine.refresh();
      syncWatch();
      computePasses();
    },
    onClearLocation() {
      observer = null;
      saveLocation(null);
      marker.set(null);
      computeToken++;
      engine.refresh();
      passes.setObserver(null);
    },
    onShowPass(pass) {
      // Jump to the highest point of the pass and hold there; the camera turns to the satellite.
      deps.clock.setTime(pass.culmination.timeMs);
      deps.clock.pause();
      lastSimMs = pass.culmination.timeMs;
      focusing = true;
    },
    getTrack: (pass) => passTrack(rec!, observer!, pass),
  });
  passes.setObserver(observer);

  const filters: GroupFilters = createGroupFilters(deps.filtersRoot, catalog.categoryCounts(), (enabled) => {
    layer.setVisibleGroups(enabled);
  });

  const indexOf = (obj: CatalogObject) => catalog.objects.indexOf(obj);

  function select(index: number, fly: boolean): void {
    const obj = catalog.objects[index];
    selected = index;
    rec = json2satrec(obj.omm);
    summary = summarizeOrbit(obj.omm);
    // Picking something from a hidden category should show it.
    filters.enable(obj.category);
    overlay.select(rec, summary.periodMin);
    panel.show(obj, summary, lastSimMs);
    deps.infoRoot.hidden = false;
    syncWatch();
    computePasses();
    panel.updateLive(stateAt(rec, lastSimMs), lastSimMs);
    focusing = fly;
    writeUrl(obj.id);
  }

  function deselect(): void {
    if (selected < 0) return;
    selected = -1;
    rec = null;
    summary = null;
    focusing = false;
    overlay.select(null, 0);
    panel.hide();
    deps.infoRoot.hidden = true;
    computeToken++;
    writeUrl(null);
  }

  const search: SearchBox = createSearchBox(deps.searchRoot, catalog, (obj) => select(indexOf(obj), true));

  // --- clicking on the globe ---
  let down: { x: number; y: number; t: number; id: number } | null = null;
  const onDown = (e: PointerEvent) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
  };
  const onUp = (e: PointerEvent) => {
    const d = down;
    down = null;
    if (!d || d.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > MAX_CLICK_MOVE_PX || performance.now() - d.t > MAX_CLICK_MS) return;

    const rect = canvas.getBoundingClientRect();
    const cam = globe.camera;
    const view = new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const hit = pickSatellite({
      positions: tracker.positions,
      visible: layer.visible,
      viewProjection: view.elements,
      cameraPosition: [cam.position.x, cam.position.y, cam.position.z],
      width: rect.width,
      height: rect.height,
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      radiusPx: e.pointerType === 'touch' ? PICK_RADIUS_TOUCH : PICK_RADIUS_MOUSE,
    });
    if (hit >= 0) select(hit, false);
    else deselect();
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  // Dragging the globe means the user wants to steer, so stop the automatic turn toward the satellite.
  const stopFocus = () => {
    focusing = false;
  };
  globe.controls.addEventListener('start', stopFocus);

  const onKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') deselect();
    else if (e.key === '/') {
      e.preventDefault();
      search.focus();
    }
  };
  document.addEventListener('keydown', onKey);

  const target = new Vector3();

  return {
    selectById(id, fly = true) {
      const obj = catalog.get(id);
      if (!obj) return false;
      select(indexOf(obj), fly);
      return true;
    },
    deselect,
    frame(simMs) {
      lastSimMs = simMs;
      marker.update(gstime(new Date(simMs)));
      if (selected < 0) return;
      const p = tracker.positions;
      target.set(p[selected * 3], p[selected * 3 + 1], p[selected * 3 + 2]);
      overlay.update(simMs, gstime(new Date(simMs)), target);
      if (focusing && target.lengthSq() > 0.25) {
        if (globe.nudgeToward(target, 0.12) < 0.003) focusing = false;
      }
    },
    tick(simMs) {
      if (rec) panel.updateLive(stateAt(rec, simMs), simMs);
    },
    dispose() {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      globe.controls.removeEventListener('start', stopFocus);
      document.removeEventListener('keydown', onKey);
      clearInterval(alertTimer);
      search.dispose();
      filters.dispose();
      panel.dispose();
      globe.scene.remove(overlay.object, marker.object);
      overlay.dispose();
      marker.dispose();
      passes.dispose();
    },
  };
}
