import { describe, expect, it, vi } from "vitest";
import { memoryBackend } from "./persist";
import {
  LOCK_HELD_PREFIX,
  LOCK_UNAVAILABLE_PREFIX,
  canWriteLock,
  createBrowserLockBackend,
  createDesktopLockBackend,
  fnv1a,
  isReadOnlyLock,
  parseLockError,
  retryDelayMs,
  type DesktopLockPort,
  type LockInfo,
} from "./file-lock";

const info = (owner: string): LockInfo => ({
  path: "/ws/note.md",
  owner,
  host: "test-host",
  pid: 42,
  since: 1000,
  renewed: 1000,
});

describe("FNV-1a cross-runtime agreement", () => {
  // Golden values produced by `lock.rs::fnv1a` (64-bit FNV-1a over UTF-8 bytes). Keeping them
  // here locks the JS/Rust key spaces together so a CJK path hashes identically on both sides.
  it("matches the Rust implementation byte for byte, including non-ASCII paths", () => {
    expect(fnv1a("/ws/note.md").toString(16)).toBe("b434dfe858d978b8");
    expect(fnv1a("/ws/a.md").toString(16)).toBe("55da509c8d967c8f");
    expect(fnv1a("/ws/中文笔记.md").toString(16)).toBe("fd865c85f5a33d9f");
  });
});

describe("file lock error parsing", () => {
  it("reads holder metadata out of a native held error", () => {
    const outcome = parseLockError(`${LOCK_HELD_PREFIX}:${JSON.stringify(info("window-a"))}`);
    expect(outcome?.kind).toBe("held");
    if (outcome?.kind === "held") expect(outcome.info.owner).toBe("window-a");
  });

  it("falls back to an unknown holder for a corrupt payload", () => {
    const outcome = parseLockError(`${LOCK_HELD_PREFIX}:{broken`);
    expect(outcome?.kind).toBe("held");
    if (outcome?.kind === "held") expect(outcome.info.owner).toBe("unknown");
  });

  it("keeps the message for an unavailable filesystem", () => {
    const outcome = parseLockError(`${LOCK_UNAVAILABLE_PREFIX}: permission denied`);
    expect(outcome).toEqual({ kind: "unavailable", message: "permission denied" });
    expect(parseLockError("disk full")).toBeNull();
  });
});

describe("lock write gate", () => {
  it("allows writing except when the lock is held elsewhere", () => {
    expect(canWriteLock(undefined)).toBe(true);
    expect(canWriteLock({ state: "owned" })).toBe(true);
    expect(canWriteLock({ state: "unavailable" })).toBe(true);
    expect(canWriteLock({ state: "held", info: info("other") })).toBe(false);
    expect(isReadOnlyLock({ state: "held", info: info("other") })).toBe(true);
    expect(isReadOnlyLock({ state: "unavailable" })).toBe(false);
  });

  it("backs off without growing without bound", () => {
    expect(retryDelayMs(-1)).toBe(1000);
    expect(retryDelayMs(0)).toBe(1000);
    expect(retryDelayMs(2)).toBe(4000);
    expect(retryDelayMs(9)).toBe(8000);
  });
});

describe("browser lock backend", () => {
  it("gives the lock to one owner at a time and releases it cleanly", async () => {
    const backend = createBrowserLockBackend(memoryBackend(), () => 1000);
    const first = await backend.acquire("/ws", "/ws/a.md", "owner-a");
    expect(first.kind).toBe("owned");
    const second = await backend.acquire("/ws", "/ws/a.md", "owner-b");
    expect(second.kind).toBe("held");
    if (second.kind === "held") expect(second.info.owner).toBe("owner-a");

    await backend.release("/ws", "/ws/a.md", "owner-a");
    const third = await backend.acquire("/ws", "/ws/a.md", "owner-b");
    expect(third.kind).toBe("owned");
  });

  it("takes over an expired lease", async () => {
    let now = 1000;
    const backend = createBrowserLockBackend(memoryBackend(), () => now);
    expect((await backend.acquire("/ws", "/ws/a.md", "owner-a")).kind).toBe("owned");
    now += 46_000;
    const result = await backend.acquire("/ws", "/ws/a.md", "owner-b");
    expect(result.kind).toBe("owned");
  });

  it("serialises concurrent acquires through the injected mutex", async () => {
    // A promise-chain mutex models navigator.locks: every critical section runs to completion
    // before the next one starts, so two simultaneous claims cannot both read "unheld".
    let tail: Promise<void> = Promise.resolve();
    let inCritical = false;
    const serialMutex = <T>(_name: string, fn: () => T | Promise<T>): Promise<T> => {
      const run = tail.then(async () => {
        if (inCritical) throw new Error("critical sections overlapped");
        inCritical = true;
        try {
          return await fn();
        } finally {
          inCritical = false;
        }
      });
      tail = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    };
    const backend = createBrowserLockBackend(memoryBackend(), () => 1000, serialMutex);
    const results = await Promise.all([
      backend.acquire("/ws", "/ws/a.md", "owner-a"),
      backend.acquire("/ws", "/ws/a.md", "owner-b"),
    ]);
    expect(results.filter((r) => r.kind === "owned")).toHaveLength(1);
    expect(results.filter((r) => r.kind === "held")).toHaveLength(1);
  });

  it("renews only its own lock and releaseAll leaves other owners alone", async () => {
    let now = 1000;
    const backend = createBrowserLockBackend(memoryBackend(), () => now);
    await backend.acquire("/ws", "/ws/a.md", "owner-a");
    await backend.acquire("/ws", "/ws/b.md", "owner-b");
    now += 40_000;
    await backend.renew("/ws", "/ws/a.md", "owner-a");
    now += 10_000;
    // a.md was renewed at 41s, so its 45s lease is still alive; b.md has expired.
    expect((await backend.acquire("/ws", "/ws/a.md", "owner-c")).kind).toBe("held");

    await backend.releaseAll("owner-a");
    expect((await backend.acquire("/ws", "/ws/a.md", "owner-c")).kind).toBe("owned");
  });
});

describe("desktop lock backend", () => {
  it("maps native success and structured refusals into the shared contract", async () => {
    const port: DesktopLockPort = {
      lock: vi.fn().mockResolvedValue(info("window-a")),
      unlock: vi.fn().mockResolvedValue(undefined),
      renewLock: vi.fn().mockResolvedValue(info("window-a")),
      unlockAll: vi.fn().mockResolvedValue(undefined),
    };
    const backend = createDesktopLockBackend(port);
    expect((await backend.acquire("/ws", "/ws/a.md", "window-a")).kind).toBe("owned");

    vi.mocked(port.lock).mockRejectedValueOnce(
      `${LOCK_HELD_PREFIX}:${JSON.stringify(info("window-a"))}`,
    );
    const held = await backend.acquire("/ws", "/ws/a.md", "window-b");
    expect(held.kind).toBe("held");

    vi.mocked(port.lock).mockRejectedValueOnce(`${LOCK_UNAVAILABLE_PREFIX}: read-only volume`);
    expect(await backend.acquire("/ws", "/ws/a.md", "window-b")).toEqual({
      kind: "unavailable",
      message: "read-only volume",
    });

    await backend.release("/ws", "/ws/a.md", "window-a");
    await backend.renew("/ws", "/ws/a.md", "window-a");
    await backend.releaseAll("window-a");
    expect(port.unlock).toHaveBeenCalledWith("/ws", "/ws/a.md", "window-a");
    expect(port.unlockAll).toHaveBeenCalledWith("window-a");
  });

  it("swallows cleanup failures so page unload never throws", async () => {
    const port: DesktopLockPort = {
      lock: vi.fn().mockResolvedValue(info("window-a")),
      unlock: vi.fn().mockRejectedValue("gone"),
      renewLock: vi.fn().mockRejectedValue("gone"),
      unlockAll: vi.fn().mockRejectedValue("gone"),
    };
    const backend = createDesktopLockBackend(port);
    await expect(backend.release("/ws", "/ws/a.md", "window-a")).resolves.toBeUndefined();
    await expect(backend.renew("/ws", "/ws/a.md", "window-a")).resolves.toBeUndefined();
    await expect(backend.releaseAll("window-a")).resolves.toBeUndefined();
  });
});
