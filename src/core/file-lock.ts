/**
 * File-lock decisions and two backend implementations.
 *
 * The desktop backend talks to the Rust advisory lock (flock / LockFileEx). The browser backend
 * is a localStorage-equivalent seam used by the dev/CI bundle: two tabs sharing one origin contend
 * for the same key with an expiring lease, so the same UI can be exercised in E2E without Tauri.
 * Neither backend is a substitute for content-level CAS — external editors never take our lock.
 */

import { storage, type StorageBackend } from "./persist";
import { desktopFs, isDesktop, type DesktopLockInfo } from "./desktop/bridge";

/** Machine-readable prefix returned when another window owns the lock. */
export const LOCK_HELD_PREFIX = "VELLINK_LOCK_HELD";
/** Machine-readable prefix returned when the OS/filesystem cannot lock at all. */
export const LOCK_UNAVAILABLE_PREFIX = "VELLINK_LOCK_UNAVAILABLE";

export interface LockInfo {
  path: string;
  owner: string;
  host: string;
  pid: number;
  since: number;
  renewed: number;
}

export type LockState = "idle" | "owned" | "held" | "unavailable";

export interface LockView {
  state: LockState;
  info?: LockInfo;
  message?: string;
}

export type LockOutcome =
  | { kind: "owned"; info: LockInfo }
  | { kind: "held"; info: LockInfo }
  | { kind: "unavailable"; message: string };

export interface LockBackend {
  acquire(root: string, path: string, owner: string): Promise<LockOutcome>;
  release(root: string, path: string, owner: string): Promise<void>;
  renew(root: string, path: string, owner: string): Promise<void>;
  releaseAll(owner: string): Promise<void>;
}

/**
 * FNV-1a 64-bit over UTF-8 bytes — byte-for-byte identical to `lock.rs::fnv1a`.
 *
 * Using UTF-16 code units (the old JS behavior) made CJK file names hash differently from the
 * desktop side. The key spaces never overlapped in practice because desktop and browser backends
 * are never active for the same workspace, but aligning them removes the footgun and lets a
 * cross-runtime test lock the invariant. BigInt keeps the 64-bit multiply exact; collisions only
 * cause false contention, never a shared write.
 */
export function fnv1a(value: string): bigint {
  let hash = 0xcbf29ce484222325n;
  const bytes = new TextEncoder().encode(value);
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash;
}

export function asLockInfo(raw: unknown): LockInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<LockInfo>;
  if (
    typeof value.path !== "string" ||
    typeof value.owner !== "string" ||
    typeof value.host !== "string" ||
    typeof value.pid !== "number" ||
    typeof value.since !== "number" ||
    typeof value.renewed !== "number"
  ) {
    return null;
  }
  return {
    path: value.path,
    owner: value.owner,
    host: value.host,
    pid: value.pid,
    since: value.since,
    renewed: value.renewed,
  };
}

export function parseLockError(error: unknown): LockOutcome | null {
  const message = error instanceof Error ? error.message : String(error);
  if (message.startsWith(LOCK_HELD_PREFIX)) {
    const payload = message.slice(LOCK_HELD_PREFIX.length).replace(/^:/, "");
    try {
      const info = asLockInfo(JSON.parse(payload));
      if (info) return { kind: "held", info };
    } catch {
      // Fall through: a malformed payload is still a held lock, just without owner details.
    }
    return {
      kind: "held",
      info: { path: "", owner: "unknown", host: "unknown", pid: 0, since: 0, renewed: 0 },
    };
  }
  if (message.startsWith(LOCK_UNAVAILABLE_PREFIX)) {
    return {
      kind: "unavailable",
      message: message.slice(LOCK_UNAVAILABLE_PREFIX.length).replace(/^:/, "").trim(),
    };
  }
  return null;
}

/** Autosave and manual save share this gate; "unavailable" deliberately stays writable (CAS still guards). */
export function canWriteLock(view: LockView | undefined): boolean {
  return view?.state !== "held";
}

export function isReadOnlyLock(view: LockView | undefined): boolean {
  return view?.state === "held";
}

export function retryDelayMs(attempt: number): number {
  return Math.min(8000, 1000 * 2 ** Math.max(0, Math.min(3, attempt)));
}

/** One owner id per page load; desktop uses the WebView label instead. */
export function randomLockOwner(): string {
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface DesktopLockPort {
  lock(root: string, path: string, owner: string): Promise<DesktopLockInfo>;
  unlock(root: string, path: string, owner: string): Promise<void>;
  renewLock(root: string, path: string, owner: string): Promise<DesktopLockInfo | null>;
  unlockAll(owner: string): Promise<void>;
}

/** Tauri backend: the kernel owns the lock; metadata is only for the UI message. */
export function createDesktopLockBackend(port: DesktopLockPort): LockBackend {
  return {
    async acquire(root, path, owner) {
      try {
        const info = await port.lock(root, path, owner);
        return { kind: "owned", info };
      } catch (error) {
        return (
          parseLockError(error) ?? {
            kind: "unavailable",
            message: error instanceof Error ? error.message : String(error),
          }
        );
      }
    },
    async release(root, path, owner) {
      try {
        await port.unlock(root, path, owner);
      } catch {
        // Page unload / window destroy: a stale native lock is released by the OS when the handle closes.
      }
    },
    async renew(root, path, owner) {
      try {
        await port.renewLock(root, path, owner);
      } catch {
        // Renewal is advisory; CAS remains the last line of defence.
      }
    },
    async releaseAll(owner) {
      try {
        await port.unlockAll(owner);
      } catch {
        // Same as above: the kernel releases the handle when the process exits.
      }
    },
  };
}

interface BrowserStoredLock extends LockInfo {
  expiresAt: number;
}

const LEASE_MS = 45_000;
const browserOwned = new Map<string, Set<string>>();
const lockKey = (path: string) => `vellink:file-lock:${fnv1a(path).toString(16)}`;

function readStored(backend: StorageBackend, key: string): BrowserStoredLock | null {
  const raw = backend.get(key);
  if (!raw) return null;
  try {
    const info = asLockInfo(JSON.parse(raw));
    const parsed = JSON.parse(raw) as { expiresAt?: unknown };
    if (!info || typeof parsed.expiresAt !== "number") return null;
    return { ...info, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

/**
 * Mutual-exclusion primitive for the read→check→write lease sequence.
 *
 * `acquire` is a compare-and-set over shared storage. Within one JS thread the sequence is
 * synchronous and therefore atomic, but two tabs share the same origin and can interleave across
 * microtasks. `navigator.locks` serialises them by name so only one tab can claim a key at a time.
 * Hosts without Web Locks (Node tests, older browsers) get a direct-call fallback; correctness
 * there still holds because the critical section has no `await` of its own.
 */
export type LockMutex = <T>(name: string, fn: () => T | Promise<T>) => Promise<T>;

interface WebLocks {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

export const navigatorLockMutex: LockMutex = <T>(name: string, fn: () => T | Promise<T>) => {
  const locks = (globalThis as { navigator?: { locks?: WebLocks } }).navigator?.locks;
  if (!locks) return Promise.resolve(fn());
  return locks.request(`vellink-lock-mutex:${name}`, async () => fn());
};

/**
 * Browser/dev backend. Entries expire so a killed tab cannot block the library forever; an owner
 * that is still alive refreshes `expiresAt` every 15 seconds from the React hook.
 */
export function createBrowserLockBackend(
  backend: StorageBackend = storage,
  clock: () => number = Date.now,
  mutex: LockMutex = navigatorLockMutex,
): LockBackend {
  const remember = (owner: string, key: string) => {
    const set = browserOwned.get(owner) ?? new Set<string>();
    set.add(key);
    browserOwned.set(owner, set);
  };
  const forget = (owner: string, key: string) => {
    browserOwned.get(owner)?.delete(key);
  };

  return {
    acquire(_root, path, owner) {
      const key = lockKey(path);
      return mutex(key, () => {
        const now = clock();
        const existing = readStored(backend, key);
        if (existing && existing.expiresAt > now && existing.owner !== owner) {
          return { kind: "held" as const, info: existing };
        }
        const info: BrowserStoredLock = {
          path,
          owner,
          host: "browser",
          pid: 0,
          since: now,
          renewed: now,
          expiresAt: now + LEASE_MS,
        };
        backend.set(key, JSON.stringify(info));
        remember(owner, key);
        return { kind: "owned" as const, info };
      });
    },
    async release(_root, path, owner) {
      const key = lockKey(path);
      await mutex(key, () => {
        const existing = readStored(backend, key);
        if (existing?.owner === owner) backend.remove(key);
      });
      forget(owner, key);
    },
    async renew(_root, path, owner) {
      const key = lockKey(path);
      await mutex(key, () => {
        const existing = readStored(backend, key);
        if (!existing || existing.owner !== owner) return;
        const now = clock();
        backend.set(key, JSON.stringify({ ...existing, renewed: now, expiresAt: now + LEASE_MS }));
        remember(owner, key);
      });
    },
    async releaseAll(owner) {
      for (const key of browserOwned.get(owner) ?? []) {
        const existing = readStored(backend, key);
        if (existing?.owner === owner) backend.remove(key);
      }
      browserOwned.delete(owner);
    },
  };
}

/** Desktop uses the OS lock; browser/storage mode gets the same contract for dev and E2E. */
export function createLockBackend(): LockBackend {
  return isDesktop() ? createDesktopLockBackend(desktopFs) : createBrowserLockBackend();
}
