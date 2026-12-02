import type { Catalog, CatalogObject } from '../data/catalog';
import { GROUPS } from '../data/groups';

export interface SearchBox {
  focus(): void;
  clear(): void;
  dispose(): void;
}

const MAX_RESULTS = 8;
const COLOR = new Map<string, string>(GROUPS.map((g) => [g.id, g.color]));

/** Name / NORAD id / designator search with a keyboard-driven result list. */
export function createSearchBox(root: HTMLElement, catalog: Catalog, onPick: (obj: CatalogObject) => void): SearchBox {
  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'search-input';
  input.placeholder = 'Search name or NORAD id   ( / )';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-label', 'Search satellites');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', 'search-results');

  const list = document.createElement('ul');
  list.id = 'search-results';
  list.className = 'search-results';
  list.setAttribute('role', 'listbox');
  list.hidden = true;

  root.replaceChildren(input, list);

  let results: CatalogObject[] = [];
  let active = -1;

  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  };

  const highlight = (index: number) => {
    active = index;
    [...list.children].forEach((li, i) => {
      li.classList.toggle('active', i === index);
      li.setAttribute('aria-selected', String(i === index));
      if (i === index) {
        input.setAttribute('aria-activedescendant', li.id);
        (li as HTMLElement).scrollIntoView({ block: 'nearest' });
      }
    });
  };

  const choose = (obj: CatalogObject) => {
    input.value = '';
    close();
    input.blur();
    onPick(obj);
  };

  const render = () => {
    results = catalog.search(input.value, MAX_RESULTS);
    list.replaceChildren();
    if (!input.value.trim()) return close();
    if (results.length === 0) {
      const li = document.createElement('li');
      li.className = 'search-empty';
      li.textContent = 'No match';
      list.append(li);
    }
    results.forEach((obj, i) => {
      const li = document.createElement('li');
      li.id = `search-opt-${i}`;
      li.setAttribute('role', 'option');
      li.className = 'search-item';
      const dot = document.createElement('span');
      dot.className = 'search-dot';
      dot.style.background = COLOR.get(obj.category) ?? '#888';
      const name = document.createElement('span');
      name.className = 'search-name';
      name.textContent = obj.name;
      const id = document.createElement('span');
      id.className = 'search-id';
      id.textContent = String(obj.id);
      li.append(dot, name, id);
      // mousedown rather than click: the input loses focus (and the list closes) before a click lands.
      li.addEventListener('mousedown', (e) => {
        e.preventDefault();
        choose(obj);
      });
      list.append(li);
    });
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    highlight(results.length ? 0 : -1);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!results.length) return;
      e.preventDefault();
      const next = (active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
      highlight(next);
    } else if (e.key === 'Enter') {
      const pick = results[active];
      if (pick) {
        e.preventDefault();
        choose(pick);
      }
    } else if (e.key === 'Escape') {
      input.value = '';
      close();
      input.blur();
    }
  };

  input.addEventListener('input', render);
  input.addEventListener('keydown', onKey);
  input.addEventListener('blur', close);
  input.addEventListener('focus', () => {
    if (input.value.trim()) render();
  });

  return {
    focus: () => input.focus(),
    clear() {
      input.value = '';
      close();
    },
    dispose() {
      input.removeEventListener('input', render);
      input.removeEventListener('keydown', onKey);
      root.replaceChildren();
    },
  };
}
