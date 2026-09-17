const DB_NAME = "voice-interview";
const DB_VERSION = 1;
const STORE = "kv";
const CURRENT_KEY = "current";

export type InterviewPhase = "idle" | "active" | "ended";

export type StoredJudgement = { score: number; verdict: string };

export type StoredInterview = {
  id: string;
  remaining: number;
  phase: InterviewPhase;
  lines: string[];
  judgement: StoredJudgement | null;
  judgementError: string | null;
  drawing: unknown | null;
  updatedAt: number;
};

export const DEFAULT_REMAINING = 35 * 60;

export function newInterviewId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 8);
}

export function emptyInterview(): StoredInterview {
  return {
    id: newInterviewId(),
    remaining: DEFAULT_REMAINING,
    phase: "idle",
    lines: [],
    judgement: null,
    judgementError: null,
    drawing: null,
    updatedAt: Date.now(),
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexedDB open failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("indexedDB tx failed"));
    tx.onabort = () => reject(tx.error ?? new Error("indexedDB tx aborted"));
  });
}

function isStored(value: unknown): value is StoredInterview {
  if (!value || typeof value !== "object") return false;
  const rec = value as Partial<StoredInterview>;
  return typeof rec.id === "string" && rec.id.length > 0 && Array.isArray(rec.lines);
}

export async function loadInterview(): Promise<StoredInterview> {
  try {
    const db = await openDb();
    const value = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(CURRENT_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (isStored(value)) return value;
    const fresh = emptyInterview();
    await saveInterview(fresh);
    return fresh;
  } catch {
    return emptyInterview();
  }
}

export async function saveInterview(record: StoredInterview): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put({ ...record, updatedAt: Date.now() }, CURRENT_KEY);
    await txDone(tx);
    db.close();
  } catch {
    /* private mode / quota — keep going in memory */
  }
}

export async function resetInterview(): Promise<StoredInterview> {
  try {
    sessionStorage.removeItem("voice-interview-room");
  } catch {
    /* ignore */
  }
  const fresh = emptyInterview();
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).clear();
    tx.objectStore(STORE).put({ ...fresh, updatedAt: Date.now() }, CURRENT_KEY);
    await txDone(tx);
    db.close();
  } catch {
    /* ignore */
  }
  return fresh;
}

export function cloneJson<T>(value: T): T | null {
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return null;
  }
}
