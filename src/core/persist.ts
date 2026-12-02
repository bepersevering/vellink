/**
 * Persistence port — the VFS of key/value storage.
 *
 * Before this module, twenty modules knew about `localStorage` and four of them carried their
 * own copy of "try/catch, fall back to memory". That is not resilience, it is four subtly
 * different policies: one returned null, one returned an empty array, one kept a private memory
 * array, one wrote to a different key. A privacy-mode failure could therefore lose data in one
 * subsystem and silently work in another, with no single place to fix.
 *
 * Now only this file knows the browser API exists. Callers get a `StorageBackend` (three verbs:
 * get/set/remove), either injected or resolved once at the composition root. Same shape as a
 * filesystem: the VFS does not care whether the page cache, a disk or a network mount is behind
 * it, and a failed mount degrades to a tmpfs for this session rather than killing the process.
 *
 * Three policies, defined once:
 *
 * 1. **Private mode / quota / disabled storage is silent.** `get` returns null, `set`/`remove`
 *    are no-ops. The session keeps working; a restart loses the data, which is the honest best
 *    case when the browser refuses to persist.
 * 2. **Hostile payloads are the caller's job.** This module parses the envelope and runs the
 *    explicit migration chain, then hands the raw value to `normalize` — the module that owns
 *    the schema decides what is valid.
 * 3. **Migrations are explicit and versioned.** Version 1 is plain JSON (all existing keys);
 *    version ≥ 2 wraps `{v, data}` and steps through `migrate(raw, fromVersion)` until current.
 *    A missing step drops the payload instead of guessing. A `legacy` key is a one-shot source
 *    migrated into the main key on first read.
 *
 * No imports from `ui`, `plugins` or `App` — this is a leaf, so any layer may use it.
 */

export interface StorageBackend {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/** Accept either the browser's Storage (tests inject those) or an already-adapted backend. */
export type BackendInput = Storage | StorageBackend | null | undefined;

function isBrowserStorage(value: object): value is Storage {
  return "getItem" in value && typeof (value as Storage).getItem === "function";
}

/** Wrap an injected `Storage` so a throwing method degrades instead of escaping. */
export function fromStorage(storage: Storage): StorageBackend {
  /**
   * A failed write still has to survive *this session* — that was the promise of the four old
   * `safeStorage` copies, and privacy mode is precisely where it matters. The shadow is per
   * wrapper: browser storage is one shared wrapper, injected test storages get their own.
   */
  const shadow = new Map<string, string>();
  return {
    get(key) {
      const pending = shadow.get(key);
      if (pending !== undefined) return pending;
      try {
        return storage.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        storage.setItem(key, value);
        shadow.delete(key);
      } catch {
        shadow.set(key, value);
      }
    },
    remove(key) {
      shadow.delete(key);
      try {
        storage.removeItem(key);
      } catch {
        /* nothing we can do, and nothing the caller can do either */
      }
    },
  };
}

/** A plain map behind the same interface; also the private-mode fallback. */
export function memoryBackend(): StorageBackend {
  const map = new Map<string, string>();
  return {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => {
      map.set(key, value);
    },
    remove: (key) => {
      map.delete(key);
    },
  };
}

let browser: StorageBackend | null = null;
let memory: StorageBackend | null = null;

/**
 * Browser storage, discovered lazily — importing this module in Node (or a Worker) must never
 * touch `globalThis.localStorage`, and obtaining the object may itself throw in private mode.
 */
function browserBackend(): StorageBackend | null {
  if (browser) return browser;
  try {
    const candidate = globalThis.localStorage;
    if (!candidate) return null;
    browser = fromStorage(candidate);
    return browser;
  } catch {
    return null;
  }
}

/** Every module's answer to "where do I persist?". Always returns something usable. */
export function resolveBackend(input?: BackendInput): StorageBackend {
  if (input)
    return isBrowserStorage(input as object)
      ? fromStorage(input as Storage)
      : (input as StorageBackend);
  return browserBackend() ?? (memory ??= memoryBackend());
}

export interface StoreOptions<T> {
  /** Storage key, projected into whichever backend is resolved. */
  key: string;
  /** Current schema version. 1 = plain JSON; ≥2 = `{v, data}` envelope. */
  version?: number;
  /** Value when there is nothing stored, the payload is corrupt, or a migration step is missing. */
  fallback: T;
  /** Validate/coerce the final payload. Never throws on hostile input. */
  normalize: (raw: unknown) => T;
  /** Step from version N to N+1. Returning undefined drops the payload. */
  migrate?: (raw: unknown, fromVersion: number) => T | undefined;
  /** One-shot migration from an older, separately stored value. */
  legacy?: { key: string; parse: (raw: string) => T | undefined };
  /** Inject a backend (tests); omitted means browser storage with a memory fallback. */
  backend?: BackendInput;
}

export interface Store<T> {
  get(): T;
  set(value: T): void;
  clear(): void;
}

interface Envelope {
  v?: unknown;
  data?: unknown;
}

/**
 * Typed store with an explicit migration chain.
 *
 * The chain is not clever: it reads the version, applies `migrate` once per missing version,
 * normalizes at the end, and writes the current version on the next `set`. That is exactly what
 * makes it auditable — a broken migration stops at the step that broke instead of producing a
 * half-converted object that passes validation.
 */
export function createStore<T>(options: StoreOptions<T>): Store<T> {
  const backend = resolveBackend(options.backend);
  const version = Math.max(1, options.version ?? 1);

  const decode = (raw: string | null): { data: unknown; from: number } | null => {
    if (raw === null) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (parsed && typeof parsed === "object" && "v" in (parsed as Envelope)) {
      const envelope = parsed as Envelope;
      if (typeof envelope.v !== "number" || !Number.isFinite(envelope.v)) return null;
      return { data: envelope.data, from: envelope.v };
    }
    // Version 1 format: the payload itself. Every key already in the wild uses this.
    return { data: parsed, from: 1 };
  };

  const upgrade = (data: unknown, from: number): T | undefined => {
    let current = data;
    let step = from;
    if (step > version) return undefined; // written by a newer build: don't guess
    while (step < version) {
      const next = options.migrate?.(current, step);
      if (next === undefined) return undefined;
      current = next;
      step += 1;
    }
    return options.normalize(current);
  };

  return {
    get(): T {
      const decoded = decode(backend.get(options.key));
      if (decoded) {
        const value = upgrade(decoded.data, decoded.from);
        if (value !== undefined) return value;
        return options.fallback;
      }
      if (options.legacy) {
        const old = backend.get(options.legacy.key);
        if (old !== null && old !== "") {
          const migrated = options.legacy.parse(old);
          if (migrated !== undefined) {
            backend.set(options.key, JSON.stringify(migrated));
            backend.remove(options.legacy.key);
            return migrated;
          }
        }
      }
      return options.fallback;
    },
    set(value: T): void {
      const payload = version === 1 ? value : { v: version, data: value };
      try {
        backend.set(options.key, JSON.stringify(payload));
      } catch {
        /* JSON.stringify can throw on a hostile object; keep the session alive */
      }
    },
    clear(): void {
      backend.remove(options.key);
    },
  };
}

/**
 * The raw port for simple string values (flags, ids, paths).
 *
 * These do not need schemas or versions — a versioned store around `"0"`/`"1"` would be ceremony.
 * Everything that stores structured data should use `createStore` instead.
 */
export const storage: StorageBackend = resolveBackend();
