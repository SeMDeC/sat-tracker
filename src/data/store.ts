import type { OMMJsonObject } from 'satellite.js';
import type { GroupId } from './groups';

export interface CachedGroup {
  group: GroupId;
  /** Unix ms when the data was downloaded. */
  fetchedAt: number;
  records: OMMJsonObject[];
}

/** Where downloaded groups are kept between visits. */
export interface GroupStore {
  get(group: GroupId): Promise<CachedGroup | undefined>;
  put(entry: CachedGroup): Promise<void>;
}

export class MemoryStore implements GroupStore {
  private map = new Map<GroupId, CachedGroup>();
  async get(group: GroupId) {
    return this.map.get(group);
  }
  async put(entry: CachedGroup) {
    this.map.set(entry.group, entry);
  }
}

const DB_NAME = 'sat-tracker';
const STORE = 'groups';

export class IdbStore implements GroupStore {
  private dbPromise: Promise<IDBDatabase> | undefined;
  private readonly idb: IDBFactory;

  constructor(idb: IDBFactory = indexedDB) {
    this.idb = idb;
  }

  private db(): Promise<IDBDatabase> {
    this.dbPromise ??= new Promise((resolve, reject) => {
      const req = this.idb.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'group' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.dbPromise;
  }

  async get(group: GroupId): Promise<CachedGroup | undefined> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(group);
      req.onsuccess = () => resolve(req.result as CachedGroup | undefined);
      req.onerror = () => reject(req.error);
    });
  }

  async put(entry: CachedGroup): Promise<void> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
}
