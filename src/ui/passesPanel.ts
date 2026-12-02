import type { Observer } from '../passes/geometry';
import type { Pass } from '../passes/predictor';
import type { TrackPoint } from '../passes/track';
import { formatCompass, formatShortDuration } from './format';
import { formatLocationLabel, parseLocation } from './location';
import { renderSkyChart } from './skyChart';

export type PassesState =
  | { kind: 'no-location' }
  | { kind: 'computing' }
  | { kind: 'ready'; passes: Pass[]; spanDays: number };

export type NotifyPermission = NotificationPermission | 'unsupported';

export interface WatchState {
  watching: boolean;
  leadMin: number;
  permission: NotifyPermission;
  /** The next visible pass that will alert, if known. */
  next: Pass | null;
}

export const LEAD_OPTIONS = [5, 10, 15, 30] as const;

export interface PassesPanelHandlers {
  onWatchChange(watching: boolean): void;
  onLeadChange(leadMin: number): void;
  onSetLocation(observer: Observer): void;
  onClearLocation(): void;
  onShowPass(pass: Pass): void;
  /** Sky positions for the chart of one pass. */
  getTrack(pass: Pass): TrackPoint[];
}

export interface PassesPanel {
  setObserver(observer: Observer | null): void;
  setWatch(state: WatchState): void;
  render(state: PassesState): void;
  dispose(): void;
}

const MAX_ROWS = 8;
const dateFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
const timeSecFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const zone = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? '';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(text: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** Observer location form plus the list of upcoming passes, each expandable to a sky chart. */
export function createPassesPanel(root: HTMLElement, handlers: PassesPanelHandlers): PassesPanel {
  let observer: Observer | null = null;
  let state: PassesState = { kind: 'no-location' };
  let visibleOnly = true;
  let editing = false;
  let expanded: Pass | null = null;
  let message = '';
  let watch: WatchState = { watching: false, leadMin: 10, permission: 'default', next: null };

  function locationForm(): HTMLElement {
    const form = el('form', 'loc-form');
    const lat = el('input', 'loc-input');
    lat.placeholder = 'Latitude, e.g. 50.85';
    lat.setAttribute('aria-label', 'Latitude');
    lat.inputMode = 'text';
    const lon = el('input', 'loc-input');
    lon.placeholder = 'Longitude, e.g. 4.35';
    lon.setAttribute('aria-label', 'Longitude');
    lon.inputMode = 'text';
    if (observer) {
      lat.value = observer.latDeg.toFixed(4);
      lon.value = observer.lonDeg.toFixed(4);
    }
    const set = el('button', 'tc-btn', 'Set');
    set.type = 'submit';
    const row = el('div', 'loc-row');
    row.append(lat, lon, set);
    form.append(row);

    const gps = button('Use my location', 'tc-btn loc-gps', () => {
      if (!('geolocation' in navigator)) {
        message = 'This browser cannot share a location. Enter coordinates instead.';
        draw();
        return;
      }
      gps.disabled = true;
      gps.textContent = 'Locating…';
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          editing = false;
          message = '';
          handlers.onSetLocation({
            latDeg: pos.coords.latitude,
            lonDeg: pos.coords.longitude,
            altKm: Number.isFinite(pos.coords.altitude) ? (pos.coords.altitude as number) / 1000 : 0,
          });
        },
        (err) => {
          message =
            err.code === err.PERMISSION_DENIED
              ? 'Location permission was denied. Enter coordinates instead.'
              : 'Could not get your location. Enter coordinates instead.';
          draw();
        },
        { enableHighAccuracy: false, timeout: 15_000, maximumAge: 600_000 },
      );
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const o = parseLocation(lat.value, lon.value);
      if (!o) {
        message = 'Enter latitude (-90 to 90) and longitude (-180 to 180), e.g. 50.85 and 4.35, or 33.9 S and 151.2 E.';
        draw();
        return;
      }
      editing = false;
      message = '';
      handlers.onSetLocation(o);
    });

    const wrap = el('div', 'loc');
    wrap.append(gps, el('div', 'loc-or', 'or enter coordinates'), form);
    if (message) wrap.append(el('div', 'loc-error', message));
    return wrap;
  }

  function passRow(p: Pass): HTMLElement {
    const open = expanded === p;
    const row = el('div', 'pass' + (open ? ' open' : ''));
    const head = el('button', 'pass-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(open));
    const when = el('span', 'pass-when');
    when.append(el('span', 'pass-date', dateFmt.format(p.rise.timeMs)), el('span', 'pass-time', `${timeFmt.format(p.rise.timeMs)}–${timeFmt.format(p.set.timeMs)}`));
    const peak = el('span', 'pass-peak', `${Math.round(p.culmination.elDeg)}° ${formatCompass(p.culmination.azDeg)}`);
    const tag = el('span', 'pass-tag' + (p.visible ? ' vis' : ''), p.visible ? 'visible' : 'not visible');
    head.append(when, peak, tag);
    head.addEventListener('click', () => {
      expanded = open ? null : p;
      draw();
    });
    row.append(head);
    if (!open) return row;

    const body = el('div', 'pass-body');
    body.append(renderSkyChart(handlers.getTrack(p)));
    const t = el('dl', 'pass-times');
    const add = (label: string, value: string) => t.append(el('dt', '', label), el('dd', '', value));
    add('Rises', `${timeSecFmt.format(p.rise.timeMs)} · ${formatCompass(p.rise.azDeg)}`);
    add('Highest', `${timeSecFmt.format(p.culmination.timeMs)} · ${Math.round(p.culmination.elDeg)}° ${formatCompass(p.culmination.azDeg)}`);
    add('Sets', `${timeSecFmt.format(p.set.timeMs)} · ${formatCompass(p.set.azDeg)}`);
    add('Duration', formatShortDuration(p.durationMs));
    if (p.visible) add('Visible', `${timeSecFmt.format(p.visibleStartMs!)}–${timeSecFmt.format(p.visibleEndMs!)}`);
    else add('Why not', p.sunElAtCulmination > -6 ? 'Sky is too bright' : 'Satellite is in Earth’s shadow');
    body.append(t, button('Show on globe', 'tc-btn show-pass', () => handlers.onShowPass(p)));
    const legend = el('div', 'pass-legend');
    legend.textContent = '○ rises  ● highest  ■ sets   N up, E left';
    body.append(legend);
    row.append(body);
    return row;
  }

  function watchRow(): HTMLElement {
    const wrap = el('div', 'watch');
    const label = el('label', 'watch-toggle');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = watch.watching;
    box.addEventListener('change', () => handlers.onWatchChange(box.checked));
    label.append(box, document.createTextNode(' Alert me before visible passes'));
    wrap.append(label);
    if (watch.watching) {
      const lead = el('label', 'watch-lead');
      lead.append(document.createTextNode('Notify '));
      const sel = el('select', 'watch-select');
      sel.setAttribute('aria-label', 'Minutes before the pass');
      for (const m of LEAD_OPTIONS) {
        const o = el('option', '', `${m} min`);
        o.value = String(m);
        o.selected = m === watch.leadMin;
        sel.append(o);
      }
      sel.addEventListener('change', () => handlers.onLeadChange(Number(sel.value)));
      lead.append(sel, document.createTextNode(' before'));
      wrap.append(lead);
      if (watch.next) {
        wrap.append(el('div', 'watch-note', `Next: ${dateFmt.format(watch.next.rise.timeMs)} ${timeFmt.format(watch.next.rise.timeMs)}`));
      } else {
        wrap.append(el('div', 'watch-note', 'No visible pass in the next 36 hours.'));
      }
      const limit =
        watch.permission === 'granted'
          ? 'Alerts arrive while this page is open, or the installed app is running. Closed apps cannot be woken without a server.'
          : watch.permission === 'denied'
            ? 'Notifications are blocked for this site, so alerts show inside the page only. Allow them in your browser settings to get pop-ups.'
            : watch.permission === 'unsupported'
              ? 'This browser has no notifications, so alerts show inside the page only.'
              : 'Your browser has not allowed notifications yet; alerts show inside the page until you do.';
      wrap.append(el('div', 'watch-note', limit));
    }
    return wrap;
  }

  function list(): HTMLElement {
    const wrap = el('div', 'pass-list');
    if (state.kind === 'computing') {
      wrap.append(el('div', 'pass-empty', 'Calculating passes…'));
      return wrap;
    }
    if (state.kind !== 'ready') return wrap;
    const passes = visibleOnly ? state.passes.filter((p) => p.visible) : state.passes;
    const filterRow = el('label', 'pass-filter');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = visibleOnly;
    box.addEventListener('change', () => {
      visibleOnly = box.checked;
      expanded = null;
      draw();
    });
    filterRow.append(box, document.createTextNode(' Visible passes only'));
    wrap.append(filterRow);
    if (passes.length === 0) {
      wrap.append(
        el(
          'div',
          'pass-empty',
          visibleOnly
            ? `No visible passes in the next ${state.spanDays} days. Untick the box to see passes that happen in daylight or shadow.`
            : `No passes above 10° in the next ${state.spanDays} days.`,
        ),
      );
      return wrap;
    }
    for (const p of passes.slice(0, MAX_ROWS)) wrap.append(passRow(p));
    if (passes.length > MAX_ROWS) wrap.append(el('div', 'pass-more', `+ ${passes.length - MAX_ROWS} more in the next ${state.spanDays} days`));
    wrap.append(el('div', 'pass-note', `Times in ${zone || 'your time zone'}. Passes count from 10° above the horizon.`));
    return wrap;
  }

  function draw(): void {
    const head = el('div', 'passes-head');
    head.append(el('h3', 'passes-title', 'Passes over you'));
    const section: HTMLElement[] = [head];

    if (!observer || editing) {
      if (!observer) section.push(el('div', 'passes-hint', 'Set your location to see when this satellite passes over you.'));
      section.push(locationForm());
      if (observer) section.push(button('Cancel', 'link-btn', () => ((editing = false), (message = ''), draw())));
    } else {
      const loc = el('div', 'loc-line');
      loc.append(el('span', '', formatLocationLabel(observer)));
      const change = button('Change', 'link-btn', () => ((editing = true), draw()));
      const clear = button('Remove', 'link-btn', () => handlers.onClearLocation());
      loc.append(change, clear);
      section.push(loc, watchRow(), list());
    }
    root.replaceChildren(...section);
  }

  draw();
  return {
    setObserver(o) {
      observer = o;
      editing = false;
      expanded = null;
      if (!o) state = { kind: 'no-location' };
      draw();
    },
    setWatch(w) {
      watch = w;
      draw();
    },
    render(s) {
      state = s;
      expanded = null;
      draw();
    },
    dispose() {
      root.replaceChildren();
    },
  };
}
