/**
 * Minimal promise-based IndexedDB wrapper.
 * Local-first architecture: reports, processed data, analyses, prices and
 * calendar versions all live in browser-managed storage — never on the server.
 */

const DB_NAME = "nse-seller-intelligence";
const DB_VERSION = 1;

export type StoreName = "reports" | "processed" | "analyses" | "prices" | "calendar" | "meta";

const STORES: { name: StoreName; options: IDBObjectStoreParameters }[] = [
  { name: "reports", options: { keyPath: "hash" } },
  { name: "processed", options: { keyPath: "key" } },
  { name: "analyses", options: { keyPath: "id" } },
  { name: "prices", options: { keyPath: "date" } },
  { name: "calendar", options: { keyPath: "year" } },
  { name: "meta", options: { keyPath: "key" } },
];

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) {
        if (!db.objectStoreNames.contains(s.name)) db.createObjectStore(s.name, s.options);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

export const idb = {
  put: <T>(store: StoreName, value: T) => tx(store, "readwrite", (s) => s.put(value as never)),
  get: <T>(store: StoreName, key: IDBValidKey) => tx<T | undefined>(store, "readonly", (s) => s.get(key)),
  del: (store: StoreName, key: IDBValidKey) => tx(store, "readwrite", (s) => s.delete(key)),
  clear: (store: StoreName) => tx(store, "readwrite", (s) => s.clear()),
  all: <T>(store: StoreName) => tx<T[]>(store, "readonly", (s) => s.getAll() as IDBRequest<T[]>),
  keys: (store: StoreName) => tx(store, "readonly", (s) => s.getAllKeys()),
};

// ---------------------------------------------------------------------------
// Integrity hashing (SHA-256 via WebCrypto)
// ---------------------------------------------------------------------------

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------
// Storage quota / persistence
// ---------------------------------------------------------------------------

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    /* not supported */
  }
  return false;
}

export async function storageEstimate(): Promise<{ usage: number; quota: number | null }> {
  try {
    if (navigator.storage?.estimate) {
      const e = await navigator.storage.estimate();
      return { usage: e.usage ?? 0, quota: e.quota ?? null };
    }
  } catch {
    /* ignore */
  }
  return { usage: 0, quota: null };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
