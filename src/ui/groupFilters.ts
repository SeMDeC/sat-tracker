import { GROUPS, GROUP_IDS, type GroupId } from '../data/groups';

export interface GroupFilters {
  /** Turns a category on (used when the user searches for something that is hidden). */
  enable(group: GroupId): void;
  isEnabled(group: GroupId): boolean;
  dispose(): void;
}

/** One toggle chip per category, coloured like its dots on the globe. Categories with no objects are left out. */
export function createGroupFilters(
  root: HTMLElement,
  counts: Partial<Record<GroupId, number>>,
  onChange: (enabled: ReadonlySet<GroupId>) => void,
): GroupFilters {
  const enabled = new Set<GroupId>(GROUP_IDS);
  const buttons = new Map<GroupId, HTMLButtonElement>();

  for (const g of GROUPS) {
    const count = counts[g.id] ?? 0;
    if (count === 0) {
      enabled.delete(g.id);
      continue;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip on';
    b.dataset.group = g.id;
    b.setAttribute('aria-pressed', 'true');
    const dot = document.createElement('span');
    dot.className = 'chip-dot';
    dot.style.background = g.color;
    const label = document.createElement('span');
    label.textContent = g.label;
    const n = document.createElement('span');
    n.className = 'chip-count';
    n.textContent = count.toLocaleString('en-US');
    b.append(dot, label, n);
    buttons.set(g.id, b);
  }
  root.replaceChildren(...buttons.values());

  const sync = (group: GroupId) => {
    const b = buttons.get(group)!;
    const on = enabled.has(group);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  };

  const onClick = (e: Event) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-group]');
    if (!b) return;
    const group = b.dataset.group as GroupId;
    if (enabled.has(group)) enabled.delete(group);
    else enabled.add(group);
    sync(group);
    onChange(new Set(enabled));
  };
  root.addEventListener('click', onClick);

  return {
    enable(group) {
      if (!buttons.has(group) || enabled.has(group)) return;
      enabled.add(group);
      sync(group);
      onChange(new Set(enabled));
    },
    isEnabled: (group) => enabled.has(group),
    dispose() {
      root.removeEventListener('click', onClick);
      root.replaceChildren();
    },
  };
}
