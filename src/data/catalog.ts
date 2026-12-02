import type { OMMJsonObject } from 'satellite.js';
import { GROUP_IDS, type GroupId } from './groups';
import type { LoadedGroup } from './loader';

export interface CatalogObject {
  /** NORAD catalog number. */
  id: number;
  name: string;
  /** International designator, e.g. "1998-067A". */
  designator: string;
  /** Every loaded group this object appears in. */
  groups: GroupId[];
  /** Group used for colour and filtering: the first in GROUPS order. */
  category: GroupId;
  omm: OMMJsonObject;
}

export class Catalog {
  readonly objects: CatalogObject[];
  private byId = new Map<number, CatalogObject>();

  constructor(objects: CatalogObject[]) {
    this.objects = objects;
    for (const o of objects) this.byId.set(o.id, o);
  }

  get(id: number): CatalogObject | undefined {
    return this.byId.get(id);
  }

  inGroup(group: GroupId): CatalogObject[] {
    return this.objects.filter((o) => o.groups.includes(group));
  }

  /** Matches a NORAD id exactly, or name / designator by case-insensitive substring. */
  search(query: string, limit = 50): CatalogObject[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    if (/^\d+$/.test(q)) {
      const exact = this.byId.get(Number(q));
      if (exact) return [exact];
    }
    const starts: CatalogObject[] = [];
    const contains: CatalogObject[] = [];
    for (const o of this.objects) {
      const name = o.name.toLowerCase();
      if (name.startsWith(q)) starts.push(o);
      else if (name.includes(q) || o.designator.toLowerCase().includes(q)) contains.push(o);
    }
    return [...starts, ...contains].slice(0, limit);
  }
}

function epochMs(omm: OMMJsonObject): number {
  return Date.parse(omm.EPOCH + 'Z');
}

/** Merges loaded groups into one catalog, one entry per NORAD id. */
export function buildCatalog(loaded: readonly LoadedGroup[]): Catalog {
  const order = (g: GroupId) => GROUP_IDS.indexOf(g);
  const map = new Map<number, CatalogObject>();

  for (const lg of [...loaded].sort((a, b) => order(a.group) - order(b.group))) {
    for (const omm of lg.records) {
      const id = Number(omm.NORAD_CAT_ID);
      const existing = map.get(id);
      if (existing) {
        if (!existing.groups.includes(lg.group)) existing.groups.push(lg.group);
        // Keep the element set with the newest epoch.
        if (epochMs(omm) > epochMs(existing.omm)) existing.omm = omm;
      } else {
        map.set(id, {
          id,
          name: omm.OBJECT_NAME,
          designator: omm.OBJECT_ID,
          groups: [lg.group],
          category: lg.group,
          omm,
        });
      }
    }
  }
  return new Catalog([...map.values()]);
}
