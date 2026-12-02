import type { CatalogObject } from '../data/catalog';
import { GROUPS } from '../data/groups';
import type { LiveState, OrbitSummary } from '../orbit/elements';
import { formatAge, formatDuration, formatKm, formatLatLon } from './format';

export interface InfoPanel {
  /** Shows the panel for an object. `summary` is its orbit shape; `nowMs` is the simulated time. */
  show(obj: CatalogObject, summary: OrbitSummary, nowMs: number): void;
  /** Refreshes the values that change as the satellite moves. */
  updateLive(state: LiveState | null, nowMs: number): void;
  hide(): void;
  dispose(): void;
}

interface Row {
  label: string;
  value: HTMLElement;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Name and key numbers for the selected satellite. Built with textContent only: names come from a third party. */
export function createInfoPanel(root: HTMLElement, onClose: () => void): InfoPanel {
  const head = el('div', 'info-head');
  const dot = el('span', 'info-dot');
  const title = el('h2', 'info-title');
  const close = el('button', 'info-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close satellite details');
  close.addEventListener('click', onClose);
  head.append(dot, title, close);

  const sub = el('div', 'info-sub');
  const list = el('dl', 'info-grid');

  const rows = new Map<string, Row>();
  const addRow = (key: string, label: string): void => {
    const value = el('dd', 'info-value', '–');
    list.append(el('dt', 'info-label', label), value);
    rows.set(key, { label, value });
  };
  addRow('alt', 'Altitude');
  addRow('speed', 'Speed');
  addRow('over', 'Over');
  addRow('period', 'Period');
  addRow('inc', 'Inclination');
  addRow('peri', 'Perigee');
  addRow('apo', 'Apogee');
  addRow('ecc', 'Eccentricity');
  addRow('age', 'Element age');
  const set = (key: string, text: string) => {
    rows.get(key)!.value.textContent = text;
  };

  root.replaceChildren(head, sub, list);
  root.hidden = true;

  let epochMs = 0;

  return {
    show(obj, summary, nowMs) {
      const group = GROUPS.find((g) => g.id === obj.category)!;
      dot.style.background = group.color;
      title.textContent = obj.name;
      sub.textContent = `NORAD ${obj.id} · ${obj.designator} · ${group.label}`;
      epochMs = summary.epochMs;
      set('period', formatDuration(summary.periodMin));
      set('inc', `${summary.inclinationDeg.toFixed(2)}°`);
      set('peri', formatKm(summary.perigeeKm));
      set('apo', formatKm(summary.apogeeKm));
      set('ecc', summary.eccentricity.toFixed(5));
      set('age', formatAge(nowMs - epochMs));
      for (const k of ['alt', 'speed', 'over']) set(k, '–');
      root.hidden = false;
    },
    updateLive(state, nowMs) {
      set('age', formatAge(nowMs - epochMs));
      if (!state) {
        for (const k of ['alt', 'speed', 'over']) set(k, 'no position');
        return;
      }
      set('alt', formatKm(state.altKm));
      set('speed', `${state.speedKmS.toFixed(2)} km/s`);
      set('over', formatLatLon(state.latDeg, state.lonDeg));
    },
    hide() {
      root.hidden = true;
    },
    dispose() {
      close.removeEventListener('click', onClose);
      root.replaceChildren();
    },
  };
}
