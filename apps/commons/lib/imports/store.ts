import { IMPORT_RESUME_HOURS } from "../enterprise/limits";
import type { ImportPlan } from "./types";

// A running import's batches, kept in this browser until it ends (H7 FRD,
// FR-53), so Resume goes on without the file. Plans older than an import can
// be resumed are removed. Where the browser has no IndexedDB (private
// windows, tests), nothing is kept and Resume asks for the file again.

const DATABASE = "commons-imports";
const STORE = "plans";
type Stored = { jobId: string; savedAt: number; plan: ImportPlan };

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") { resolve(null); return; }
    try {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: "jobId" }); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const database = await open();
  if (!database) return null;
  try {
    return await new Promise<T | null>((resolve) => {
      const transaction = database.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => resolve(null);
      transaction.onabort = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    database.close();
  }
}

export async function savePlan(jobId: string, plan: ImportPlan): Promise<void> {
  await run("readwrite", (store) => store.put({ jobId, savedAt: Date.now(), plan } satisfies Stored));
}

export async function loadPlan(jobId: string): Promise<ImportPlan | null> {
  const stored = await run<Stored | undefined>("readonly", (store) => store.get(jobId) as IDBRequest<Stored | undefined>);
  return stored?.plan ?? null;
}

export async function dropPlan(jobId: string): Promise<void> {
  await run("readwrite", (store) => store.delete(jobId));
}

export async function dropOldPlans(now = Date.now()): Promise<void> {
  const all = await run<Stored[]>("readonly", (store) => store.getAll() as IDBRequest<Stored[]>);
  for (const stored of all ?? []) if (now - stored.savedAt > IMPORT_RESUME_HOURS * 60 * 60 * 1000) await dropPlan(stored.jobId);
}
