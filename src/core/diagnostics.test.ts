import { afterEach, describe, expect, it } from "vitest";
import {
  CRASH_ANY,
  Diagnostics,
  armCrash,
  armAndTrigger,
  attachLogSink,
  clearCrash,
  describeDetail,
  installGlobalCapture,
  messageOf,
  percentiles,
  reportBoundary,
  shouldCrash,
  trimStack,
  type CaptureTarget,
} from "./diagnostics";
import { log, setLogSink } from "./log";

/** Deterministic clock so `startedAt`/`uptime` assertions do not race the wall clock. */
function clockAt(start = 1_000): { now: () => number; advance: (ms: number) => void } {
  let current = start;
  return { now: () => current, advance: (ms) => (current += ms) };
}

/** Minimal event target: the capture path only needs add/remove/dispatch. */
function fakeWindow() {
  const handlers = new Map<string, Set<(event: Event) => void>>();
  const target: CaptureTarget & { fire: (type: string, event: object) => void } = {
    addEventListener: (type, handler) => {
      let set = handlers.get(type);
      if (!set) handlers.set(type, (set = new Set()));
      set.add(handler);
    },
    removeEventListener: (type, handler) => {
      handlers.get(type)?.delete(handler);
    },
    fire: (type, event) => {
      for (const handler of handlers.get(type) ?? []) handler(event as Event);
    },
  };
  return target;
}

afterEach(() => setLogSink(null));

describe("ring buffer", () => {
  it("drops the oldest entry once capacity is reached", () => {
    const diag = new Diagnostics({ capacity: 3, now: clockAt().now });
    for (const message of ["one", "two", "three", "four"]) diag.record("info", "test", message);
    expect(diag.entries().map((entry) => entry.message)).toEqual(["two", "three", "four"]);
  });

  it("numbers entries monotonically so duplicates stay distinguishable", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    diag.record("info", "test", "same");
    diag.record("info", "test", "same");
    const [first, second] = diag.entries();
    expect(second.seq).toBe(first.seq + 1);
  });

  it("flattens details to text and keeps the entry JSON-safe", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    const failure = new Error("boom");
    diag.record("error", "test", "failed", failure);
    const entry = diag.entries()[0];
    expect(typeof entry.detail).toBe("string");
    expect(entry.detail).toContain("Error: boom");
    expect(JSON.parse(JSON.stringify(entry))).toEqual(entry);
  });

  it("survives a detail that cannot be serialised", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    const cyclic: Record<string, unknown> = { name: "loop" };
    cyclic.self = cyclic;
    expect(() => diag.record("warn", "test", "cyclic", cyclic)).not.toThrow();
    expect(diag.entries()[0].detail).toContain("[circular]");

    const hostile = {
      get evil(): string {
        throw new Error("getter exploded");
      },
    };
    expect(() => diag.record("warn", "test", "hostile", hostile)).not.toThrow();
    expect(diag.entries()).toHaveLength(2);
  });

  it("truncates long messages and scopes instead of storing them whole", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    diag.record("info", "s".repeat(400), "m".repeat(5_000));
    const entry = diag.entries()[0];
    expect(entry.scope.length).toBeLessThanOrEqual(120);
    expect(entry.message.length).toBeLessThan(500);
    expect(entry.message).toContain("more)");
  });
});

describe("counters", () => {
  it("accumulates and ignores nonsense increments", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    diag.count("parse.runs");
    diag.count("parse.runs", 4);
    diag.count("parse.runs", Number.NaN);
    diag.count("parse.runs", 0);
    expect(diag.counter("parse.runs")).toBe(5);
    expect(diag.counter("never.seen")).toBe(0);
  });

  it("sorts counters by name so two snapshots diff cleanly", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    diag.count("zebra");
    diag.count("alpha");
    expect(Object.keys(diag.snapshot().counters)).toEqual(["alpha", "zebra"]);
  });
});

describe("latency samples", () => {
  it("reports nearest-rank percentiles", () => {
    const values = Array.from({ length: 100 }, (_, index) => index + 1);
    expect(percentiles(values)).toEqual({ count: 100, p50: 50, p95: 95, p99: 99, max: 100 });
  });

  it("returns zeroed stats rather than NaN for an empty series", () => {
    expect(percentiles([])).toEqual({ count: 0, p50: 0, p95: 0, p99: 0, max: 0 });
  });

  it("keeps only the last N samples, so a long session does not drift", () => {
    const diag = new Diagnostics({ samples: 4, now: clockAt().now });
    for (const ms of [100, 1, 2, 3, 4]) diag.observe("input", ms);
    expect(diag.latency("input")).toEqual({ count: 4, p50: 2, p95: 4, p99: 4, max: 4 });
  });

  it("ignores non-finite and negative samples", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    diag.observe("input", Number.NaN);
    diag.observe("input", -5);
    diag.observe("input", Infinity);
    expect(diag.latency("input").count).toBe(0);
  });
});

describe("snapshot", () => {
  it("carries version, platform, uptime and the last entries", () => {
    const clock = clockAt();
    const diag = new Diagnostics({ now: clock.now, app: "vellink" });
    clock.advance(1500);
    diag.record("warn", "fs", "watch unavailable");
    const snapshot = diag.snapshot({ version: "9.9.9", platform: "test-os" });
    expect(snapshot.version).toBe("9.9.9");
    expect(snapshot.platform).toBe("test-os");
    expect(snapshot.uptimeMs).toBe(1500);
    expect(snapshot.entries).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
  });

  it("clear() empties the buffer but keeps the session start", () => {
    const clock = clockAt();
    const diag = new Diagnostics({ now: clock.now });
    diag.record("error", "test", "gone");
    diag.count("x");
    diag.observe("input", 5);
    const startedAt = diag.startedAt;
    diag.clear();
    clock.advance(10);
    const snapshot = diag.snapshot();
    expect(snapshot.entries).toEqual([]);
    expect(snapshot.counters).toEqual({});
    expect(snapshot.latencies).toEqual({});
    expect(snapshot.startedAt).toBe(startedAt);
    expect(snapshot.uptimeMs).toBe(10);
  });
});

describe("detail formatting", () => {
  it("keeps the first frames of a stack and drops the rest", () => {
    const stack = ["Error: x", "  at a", "  at b", "  at c", "  at d", "  at e", "  at f"].join(
      "\n",
    );
    expect(trimStack(stack, 3)).toBe("Error: x\n  at a\n  at b");
    expect(trimStack(undefined)).toBe("");
  });

  it("describes values it cannot stringify without throwing", () => {
    expect(describeDetail(undefined)).toBeUndefined();
    expect(describeDetail(null)).toBe("null");
    expect(describeDetail(42)).toBe("42");
    expect(describeDetail(() => 1)).toContain("[function");
    expect(messageOf("plain")).toBe("plain");
    expect(messageOf(null)).toBe("null");
  });
});

describe("global capture", () => {
  it("records uncaught errors with their location", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    const target = fakeWindow();
    installGlobalCapture(target, diag);
    target.fire("error", {
      message: "Uncaught TypeError",
      filename: "app.js",
      lineno: 12,
      colno: 4,
      error: new Error("Uncaught TypeError"),
    });
    expect(diag.counter("errors.uncaught")).toBe(1);
    const [entry, location] = diag.entries();
    expect(entry.message).toBe("Uncaught TypeError");
    expect(location.message).toContain("app.js:12:4");
  });

  it("records promise rejections, including non-Error reasons", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    const target = fakeWindow();
    installGlobalCapture(target, diag);
    target.fire("unhandledrejection", { reason: { code: "ECONNRESET" } });
    target.fire("unhandledrejection", { reason: "plain string" });
    expect(diag.counter("errors.unhandled")).toBe(2);
    expect(diag.entries()[1].message).toBe("plain string");
  });

  it("ignores resource load errors, which arrive without a message", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    const target = fakeWindow();
    installGlobalCapture(target, diag);
    target.fire("error", { target: { tagName: "IMG" } });
    expect(diag.entries()).toHaveLength(0);
  });

  it("is idempotent per target and detachable", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    const target = fakeWindow();
    const first = installGlobalCapture(target, diag);
    const second = installGlobalCapture(target, diag); // StrictMode double-invoke
    expect(second).toBe(first);
    target.fire("error", { message: "once" });
    expect(diag.counter("errors.uncaught")).toBe(1);
    second();
    target.fire("error", { message: "after dispose" });
    expect(diag.counter("errors.uncaught")).toBe(1);
  });

  it("detaches both handlers once its own disposer runs", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    const target = fakeWindow();
    const dispose = installGlobalCapture(target, diag);
    dispose();
    target.fire("error", { message: "after dispose" });
    target.fire("unhandledrejection", { reason: "after dispose" });
    expect(diag.entries()).toHaveLength(0);
  });
});

describe("boundary reporting", () => {
  it("records one entry and one counter per crash", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    reportBoundary("plugin:webdav", new Error("panel exploded"), " in SyncCard\n in Drawer", diag);
    expect(diag.counter("boundary.crashes")).toBe(1);
    expect(diag.counter("boundary.plugin:webdav")).toBe(1);
    const entry = diag.entries()[0];
    expect(entry.level).toBe("error");
    expect(entry.scope).toBe("boundary:plugin:webdav");
    expect(entry.message).toContain("panel exploded");
    expect(entry.detail).toContain("Error: panel exploded");
  });
});

describe("log sink", () => {
  it("mirrors the log seam into the buffer, with debug still filtered", () => {
    const diag = new Diagnostics({ now: clockAt().now });
    attachLogSink(diag);
    log.warn("fs", "watch unavailable", new Error("ENOENT"));
    log.debug("fs", "noisy detail");
    expect(diag.entries()).toHaveLength(1);
    expect(diag.entries()[0]).toMatchObject({ level: "warn", scope: "fs" });
  });

  it("does not let a throwing sink break the caller", () => {
    setLogSink(() => {
      throw new Error("sink exploded");
    });
    expect(() => log.error("test", "still fine")).not.toThrow();
  });
});

describe("fault injection", () => {
  afterEach(() => clearCrash());

  it("keeps the arm until a boundary clears it, so the crash survives React's recovery pass", () => {
    armCrash("editor");
    // The probe throws on the failed pass *and* on React's synchronous re-render; if the first
    // throw spent the arm, the second pass would render cleanly and hide the fallback.
    expect(shouldCrash("editor")).toBe(true);
    expect(shouldCrash("editor")).toBe(true);
    clearCrash("editor");
    expect(shouldCrash("editor")).toBe(false);
  });

  it("only lets wildcard-aware probes answer the shared arm, and takes one panel", () => {
    armCrash(CRASH_ANY);
    expect(shouldCrash("editor")).toBe(false);
    expect(shouldCrash("plugin:webdav", true)).toBe(true);
    expect(shouldCrash("plugin:ai-chat", true)).toBe(false);
    expect(shouldCrash("plugin:webdav", true)).toBe(true);
    clearCrash("plugin:webdav");
    expect(shouldCrash("plugin:ai-chat", true)).toBe(false);
  });

  it("claims a fresh victim for every new arm", () => {
    armCrash(CRASH_ANY);
    expect(shouldCrash("plugin:a", true)).toBe(true);
    clearCrash("plugin:a");
    armCrash(CRASH_ANY);
    expect(shouldCrash("plugin:b", true)).toBe(true);
  });

  it("dispatches the arm event without a window", () => {
    // The node test environment has no window: arming must not depend on one.
    expect(() => armAndTrigger("editor")).not.toThrow();
    expect(shouldCrash("editor")).toBe(true);
  });
});
