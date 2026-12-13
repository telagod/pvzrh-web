import type { AbyssRunState, GardenSaveState, SaveProfile, SaveStore, TravelRunState } from '../types/game';

export type SaveAction =
  | { kind: 'select' | 'delete' | 'reset' }
  | { kind: 'update' | 'import'; patch: Partial<SaveProfile> }
  | { kind: 'garden'; patch: Partial<GardenSaveState> }
  | { kind: 'travel'; patch: Partial<TravelRunState> }
  | { kind: 'abyss'; patch: Partial<AbyssRunState> }
  | { kind: 'coins'; delta: number }
  | { kind: 'fusion' | 'explore'; id: number }
  | { kind: 'adventure'; id: number; goals?: number }
  | { kind: 'win'; list: 'starMainCleared' | 'starSubCleared' | 'clearedChallenges' | 'clearedIz'; id: string }
  | { kind: 'travelWin'; id: string }
  | { kind: 'survivalFlags'; scene: number; count: number }
  | { kind: 'survivalRound'; level: string; count: number };

export interface SaveChange {
  name: string;
  at: number;
  action: SaveAction;
}

interface Checkpoint extends Partial<SaveStore> {
  revision?: number;
  included?: string[];
}

const KEY = 'pvz_web_save_v1';
const PREFIX = KEY + '.pending.';

// A readwrite transaction also serializes checkpoints on HTTP origins without Web Locks.
async function withDatabaseLock(work: () => void): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(KEY + '.lock', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('checkpoint');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('checkpoint', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.objectStore('checkpoint').get(0).onsuccess = () => {
        try { work(); } catch { tx.abort(); }
      };
    });
  } finally {
    db.close();
  }
}

/** Each write is durable before returning, including when two tabs save at the same time. */
export class SaveJournal {
  private readonly writer = crypto.getRandomValues(new Uint32Array(4)).join('-');
  private compacting = false;
  private lastRevision = 0;

  constructor(
    private readonly normalize: (data: Partial<SaveStore> | null, at: number) => SaveStore,
    private readonly apply: (store: SaveStore, change: SaveChange) => void,
  ) {}

  ownsKey(key: string | null): boolean {
    return key === null || key === KEY || key.startsWith(PREFIX);
  }

  read(now = Date.now()) {
    let raw: string | null;
    const pending = new Map<string, string>();
    // A concurrent checkpoint can move pending records into the snapshot during a read.
    do {
      raw = localStorage.getItem(KEY);
      pending.clear();
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(PREFIX)) continue;
        const value = localStorage.getItem(key);
        if (value !== null) pending.set(key, value);
      }
    } while (localStorage.getItem(KEY) !== raw);

    let checkpoint: Checkpoint | null = null;
    if (raw) {
      try { checkpoint = JSON.parse(raw); } catch { /* Recover from the remaining records. */ }
    }
    const keys = [...pending.keys()].sort();
    const included = new Set(Array.isArray(checkpoint?.included) ? checkpoint.included : []);
    const changes: SaveChange[] = [];
    const savedRevision = checkpoint?.revision ?? 0;
    let revision = Number.isSafeInteger(savedRevision) ? savedRevision : 0;
    for (const key of keys) {
      const sequence = Number(key.slice(PREFIX.length, PREFIX.length + 16));
      if (!Number.isSafeInteger(sequence)) continue;
      revision = Math.max(revision, sequence);
      if (included.has(key)) continue;
      try {
        const batch: SaveChange[] = JSON.parse(pending.get(key)!);
        if (Array.isArray(batch)) {
          for (const edit of batch) {
            if (typeof edit?.name === 'string' && edit.action) changes.push(edit);
          }
        }
      } catch { /* A damaged record must not hide other profiles or their edits. */ }
    }
    const store = this.normalize(checkpoint, changes[0]?.at ?? now);
    for (const change of changes) this.apply(store, change);
    const migrate = Boolean(checkpoint && checkpoint.version !== store.version);
    return { store, revision, keys, migrate };
  }

  append(revision: number, changes: SaveChange[]): void {
    this.lastRevision = Math.max(this.lastRevision, revision) + 1;
    const sequence = String(this.lastRevision).padStart(16, '0');
    localStorage.setItem(PREFIX + sequence + '.' + this.writer, JSON.stringify(changes));
  }

  compact(): void {
    if (this.compacting) return;
    const writeSnapshot = () => {
      const { store, revision, keys, migrate } = this.read();
      if (!keys.length && !migrate) return;
      // Remember exactly which records are in the snapshot before removing them.
      // A reload between these two steps must not award a coin or a win twice.
      localStorage.setItem(KEY, JSON.stringify({ ...store, revision, included: keys }));
      for (const key of keys) localStorage.removeItem(key);
    };
    if (typeof window === 'undefined') {
      try { writeSnapshot(); } catch { /* A durable pending record can be replayed on restart. */ }
      return;
    }
    this.compacting = true;
    const task = navigator.locks ? navigator.locks.request(KEY, writeSnapshot) : withDatabaseLock(writeSnapshot);
    void task
      .catch(() => { /* Pending records remain available after a failed checkpoint. */ })
      .finally(() => { this.compacting = false; });
  }
}
