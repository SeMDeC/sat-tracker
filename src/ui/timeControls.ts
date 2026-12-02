import type { SimClock } from '../sim/clock';
import { formatOffset, formatRate } from './format';

export const SPEEDS = [1, 10, 60, 300, 1800] as const;
/** Scrub slider range in minutes relative to the real time. */
export const SCRUB_MIN = -24 * 60;
export const SCRUB_MAX = 72 * 60;

export interface TimeControls {
  /** Refresh button states, label and slider position. Cheap; call every frame or so. */
  update(): void;
  dispose(): void;
}

export function createTimeControls(root: HTMLElement, clock: SimClock): TimeControls {
  root.innerHTML = `
    <div class="tc-row">
      <button type="button" class="tc-btn tc-live" data-act="live" title="Back to the real time (L)">LIVE</button>
      <button type="button" class="tc-btn tc-play" data-act="play" title="Pause or resume (Space)"></button>
      <div class="tc-speeds" role="group" aria-label="Time speed">
        ${SPEEDS.map((r) => `<button type="button" class="tc-btn tc-speed" data-rate="${r}">${r}x</button>`).join('')}
      </div>
      <span class="tc-rate" aria-live="off"></span>
    </div>
    <div class="tc-row">
      <input class="tc-scrub" type="range" min="${SCRUB_MIN}" max="${SCRUB_MAX}" step="1" value="0"
             aria-label="Time relative to now (minutes)" />
      <span class="tc-offset"></span>
    </div>`;

  const liveBtn = root.querySelector<HTMLButtonElement>('[data-act="live"]')!;
  const playBtn = root.querySelector<HTMLButtonElement>('[data-act="play"]')!;
  const speedBtns = [...root.querySelectorAll<HTMLButtonElement>('[data-rate]')];
  const rateEl = root.querySelector<HTMLSpanElement>('.tc-rate')!;
  const scrub = root.querySelector<HTMLInputElement>('.tc-scrub')!;
  const offsetEl = root.querySelector<HTMLSpanElement>('.tc-offset')!;

  const onClick = (e: Event) => {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!target) return;
    if (target.dataset.act === 'live') clock.goLive();
    else if (target.dataset.act === 'play') clock.togglePause();
    else if (target.dataset.rate) clock.setRate(Number(target.dataset.rate));
    update();
  };
  const onScrub = () => {
    clock.setTime(Date.now() + Number(scrub.value) * 60_000);
    update();
  };
  const onKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'BUTTON' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space') {
      e.preventDefault();
      clock.togglePause();
      update();
    } else if (e.key === 'l' || e.key === 'L') {
      clock.goLive();
      update();
    }
  };

  root.addEventListener('click', onClick);
  scrub.addEventListener('input', onScrub);
  document.addEventListener('keydown', onKey);

  function update(): void {
    const live = clock.isLive;
    const paused = clock.paused;
    liveBtn.classList.toggle('active', live);
    liveBtn.setAttribute('aria-pressed', String(live));
    playBtn.textContent = paused ? '▶' : '⏸';
    playBtn.setAttribute('aria-label', paused ? 'Resume' : 'Pause');
    for (const b of speedBtns) {
      const on = !paused && clock.rate === Number(b.dataset.rate);
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    rateEl.textContent = formatRate(clock.rate, live);
    const offset = clock.offsetMs;
    offsetEl.textContent = formatOffset(offset);
    // Leave the slider alone while it is being dragged or has keyboard focus.
    if (document.activeElement !== scrub) {
      scrub.value = String(Math.max(SCRUB_MIN, Math.min(SCRUB_MAX, Math.round(offset / 60_000))));
    }
  }

  update();
  return {
    update,
    dispose() {
      root.removeEventListener('click', onClick);
      scrub.removeEventListener('input', onScrub);
      document.removeEventListener('keydown', onKey);
      root.innerHTML = '';
    },
  };
}
