/**
 * Session diagnostics — the ring buffer, counters and latency samples behind the crash
 * fallbacks and the diagnostics panel.
 *
 * The model is `dmesg`, not a debugger: the program keeps the last N lines and lets you dump
 * them, instead of asking the user to reproduce a fault. Two rules fall out of that and both are
 * load-bearing:
 *
 * 1. **Recording never throws.** A diagnostic that throws while handling a failure turns one
 *    broken panel into a broken window, so `record`/`count`/`observe` swallow their own errors
 *    and every value is flattened to bounded text *before* it is stored (`describeDetail`).
 *    Anything that can hold a DOM node, a proxy or a 40 MB string is reduced to a string here.
 * 2. **The buffer is fixed size and in memory.** 200 entries covers "what led up to this"; the
 *    cost of keeping them is nil and nothing is written to disk, so there is no storage quota,
 *    no permission question and no private text sitting in a log file.
 *
 * Latency is sampled, not averaged: an average hides exactly the case users complain about
 * (p95 in the hundreds of ms while the mean stays fine). Each metric keeps its last 512 samples
 * and reports p50/p95/p99. 512 × a handful of metrics is a rounding error next to the document.
 *
 * What this module deliberately does not do: decide anything. Boundaries, the panel and the
 * status bar read from here; nothing here knows React, the editor or the filesystem.
 */

import { setLogSink } from "./log";

/** Log levels, matched to `core/log.ts` so the sink can forward without a mapping table. */
export type DiagLevel = "debug" | "info" | "warn" | "error";

export interface DiagEntry {
  /** Monotonic counter, so the panel can tell two identical messages apart. */
  seq: number;
  /** Epoch milliseconds. */
  at: number;
  level: DiagLevel;
  scope: string;
  message: string;
  /** Flattened, truncated rendering of the detail argument; absent when there was none. */
  detail?: string;
}

export interface LatencyStats {
  count: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

export interface DiagSnapshot {
  app: string;
  version: string;
  platform: string;
  startedAt: number;
  capturedAt: number;
  uptimeMs: number;
  counters: Record<string, number>;
  latencies: Record<string, LatencyStats>;
  entries: DiagEntry[];
}

export interface DiagnosticsOptions {
  /** Entries kept before the oldest is dropped. */
  capacity?: number;
  /** Samples kept per latency metric. */
  samples?: number;
  /** Clock seam; tests pin it. */
  now?: () => number;
  /** Build channel, shown in the snapshot so a report says which build it came from. */
  app?: string;
}

const DEFAULT_CAPACITY = 200;
const DEFAULT_SAMPLES = 512;
const MESSAGE_LIMIT = 400;
const DETAIL_LIMIT = 900;
const SCOPE_LIMIT = 80;
const STACK_FRAMES = 6;

/** Nearest-rank percentile over an already sorted array. */
function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.ceil(q * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, index))];
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Percentiles for one metric. Pure and exported so the arithmetic is testable on its own. */
export function percentiles(values: readonly number[]): LatencyStats {
  if (values.length === 0) return { count: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50: round2(quantile(sorted, 0.5)),
    p95: round2(quantile(sorted, 0.95)),
    p99: round2(quantile(sorted, 0.99)),
    max: round2(sorted[sorted.length - 1]),
  };
}

function clip(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}… (${text.length - limit} more)`;
}

/** `name: message` for an Error, or the value itself when it is not one. */
export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "string") return error;
  if (error === null) return "null";
  if (error === undefined) return "undefined";
  try {
    return describeDetail(error, MESSAGE_LIMIT) ?? String(error);
  } catch {
    return "(unreadable failure)";
  }
}

/** First few frames of a stack — enough to locate the failure, short enough to read inline. */
export function trimStack(stack: string | undefined, frames = STACK_FRAMES): string {
  if (!stack) return "";
  return stack.trim().split("\n").slice(0, frames).join("\n");
}

/**
 * Flatten anything into bounded text.
 *
 * This is the only place a captured value is touched, which is why it can promise that the
 * buffer holds nothing but strings: a thrown object with a cycle, a DOM node or a getter that
 * throws all end up as text (or as a placeholder) rather than as a reference kept alive.
 */
export function describeDetail(value: unknown, limit = DETAIL_LIMIT): string | undefined {
  if (value === undefined) return undefined;
  if (value === null) return "null";
  if (typeof value === "string") return clip(value, limit);
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint")
    return String(value);
  if (value instanceof Error) {
    const head = `${value.name}: ${value.message}`;
    const frames = trimStack(value.stack);
    return clip(frames ? `${head}\n${frames}` : head, limit);
  }
  if (typeof value === "function") return `[function ${value.name || "anonymous"}]`;
  const seen = new WeakSet<object>();
  try {
    const json = JSON.stringify(value, (_key, nested: unknown) => {
      if (typeof nested === "object" && nested !== null) {
        if (seen.has(nested)) return "[circular]";
        seen.add(nested);
      }
      if (typeof nested === "function") return "[function]";
      return nested;
    });
    return clip(json ?? String(value), limit);
  } catch {
    return clip(Object.prototype.toString.call(value), limit);
  }
}

export class Diagnostics {
  readonly app: string;
  readonly startedAt: number;
  private readonly capacity: number;
  private readonly sampleCap: number;
  private readonly clock: () => number;
  private readonly buffer: DiagEntry[] = [];
  private readonly counters = new Map<string, number>();
  private readonly samples = new Map<string, number[]>();
  private seq = 0;

  constructor(options: DiagnosticsOptions = {}) {
    this.app = options.app ?? "vellink";
    this.capacity = Math.max(1, options.capacity ?? DEFAULT_CAPACITY);
    this.sampleCap = Math.max(1, options.samples ?? DEFAULT_SAMPLES);
    this.clock = options.now ?? (() => Date.now());
    this.startedAt = this.clock();
  }

  /** Append one line to the ring buffer. Never throws, never grows unbounded. */
  record(level: DiagLevel, scope: string, message: string, detail?: unknown): void {
    try {
      const entry: DiagEntry = {
        seq: ++this.seq,
        at: this.clock(),
        level,
        scope: clip(scope, SCOPE_LIMIT),
        message: clip(message, MESSAGE_LIMIT),
      };
      const flat = describeDetail(detail);
      if (flat !== undefined) entry.detail = flat;
      this.buffer.push(entry);
      if (this.buffer.length > this.capacity)
        this.buffer.splice(0, this.buffer.length - this.capacity);
    } catch {
      /* Recording is best-effort by contract: losing a line beats losing the app. */
    }
  }

  /** Bump a named counter. Counters are cheap; use them for events, not for values. */
  count(name: string, by = 1): void {
    if (!Number.isFinite(by) || by === 0) return;
    this.counters.set(name, (this.counters.get(name) ?? 0) + by);
  }

  /** Record one latency sample (milliseconds) for a named metric. */
  observe(name: string, ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    let ring = this.samples.get(name);
    if (!ring) {
      ring = [];
      this.samples.set(name, ring);
    }
    ring.push(ms);
    if (ring.length > this.sampleCap) ring.splice(0, ring.length - this.sampleCap);
  }

  latency(name: string): LatencyStats {
    return percentiles(this.samples.get(name) ?? []);
  }

  /** Every metric that has at least one sample. */
  latencies(): Record<string, LatencyStats> {
    const out: Record<string, LatencyStats> = {};
    for (const name of this.samples.keys()) out[name] = this.latency(name);
    return out;
  }

  /** Oldest first, so the panel can render newest-last and read like a log. */
  entries(): readonly DiagEntry[] {
    return this.buffer;
  }

  counter(name: string): number {
    return this.counters.get(name) ?? 0;
  }

  /** Everything a bug report needs, as plain JSON-safe data. */
  snapshot(extra: { version?: string; platform?: string } = {}): DiagSnapshot {
    const capturedAt = this.clock();
    const counters: Record<string, number> = {};
    for (const [name, value] of [...this.counters].sort(([a], [b]) => a.localeCompare(b)))
      counters[name] = value;
    return {
      app: this.app,
      version: extra.version ?? buildVersion(),
      platform: extra.platform ?? platformName(),
      startedAt: this.startedAt,
      capturedAt,
      uptimeMs: Math.max(0, capturedAt - this.startedAt),
      counters,
      latencies: this.latencies(),
      entries: [...this.buffer],
    };
  }

  /** Forget everything except when the session started. */
  clear(): void {
    this.buffer.length = 0;
    this.counters.clear();
    this.samples.clear();
  }
}

/** Version string injected at build time; falls back to "dev" under `tsx`/test runners. */
export function buildVersion(): string {
  return typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? __APP_VERSION__ : "dev";
}

function platformName(): string {
  if (typeof navigator === "undefined") return "node";
  return navigator.userAgent;
}

/** Process-wide instance: the crash fallbacks have no props to thread it through. */
export const diagnostics = new Diagnostics({ app: "vellink" });

/** Pretty JSON for the clipboard. Kept here so the panel and the crash panel agree. */
export function snapshotJson(snapshot: DiagSnapshot): string {
  return JSON.stringify(snapshot, null, 2);
}

/* ----------------------------- panel entry point ----------------------------- */

/** Window event the settings dialog fires; the panel host listens, so no prop drilling. */
export const OPEN_DIAGNOSTICS_EVENT = "vellink:open-diagnostics";

/**
 * The panel lives *outside* `<App>` on purpose: if the app tree has crashed, the diagnostics
 * surface has to be the one thing that still opens. Same reason the kernel's debugger is not a
 * device driver.
 */
export function requestDiagnostics(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(OPEN_DIAGNOSTICS_EVENT));
}

/* ------------------------------ log seam plumbing ------------------------------ */

/**
 * Forward the log seam into the buffer. Called once from the composition root; separate from
 * the module body so a unit test importing `diagnostics` does not capture its own logs.
 */
export function attachLogSink(diag: Diagnostics = diagnostics): void {
  setLogSink((record) => diag.record(record.level, record.scope, record.message, record.detail));
}

/* --------------------------- uncaught error capture --------------------------- */

/** Structural subset of `window`, so the capture path is testable without a DOM. */
export interface CaptureTarget {
  addEventListener(type: string, handler: (event: Event) => void): void;
  removeEventListener(type: string, handler: (event: Event) => void): void;
}

interface ErrorishEvent {
  message?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
  error?: unknown;
  reason?: unknown;
  preventDefault?: () => void;
}

/**
 * Per-target disposers, so a second install returns the *same* handle instead of a dead one.
 *
 * StrictMode double-invokes effects (install → dispose → install), which this handles either way;
 * returning the existing handle matters for the other case, where two independent consumers both
 * ask to install and the first one's cleanup must not be swallowed.
 */
const installed = new WeakMap<object, () => void>();

/**
 * Route `window.onerror` and `unhandledrejection` into the buffer.
 *
 * Both are installed as listeners rather than by assigning `window.onerror = ...`: this app is
 * not the only thing in the WebView (plugins run in the same realm), and overwriting the
 * property silently breaks whoever installed theirs first.
 *
 * Idempotent per target — installing twice would double every entry — and the returned disposer
 * detaches both listeners.
 */
export function installGlobalCapture(
  target: CaptureTarget,
  diag: Diagnostics = diagnostics,
): () => void {
  const existing = installed.get(target);
  if (existing) return existing;

  const onError = (event: Event) => {
    const detail = event as unknown as ErrorishEvent;
    // Resource load failures also arrive here, with no message. They are not crashes, and the
    // image pipeline already reports them where it can act on them.
    if (!detail.message) return;
    const where = detail.filename
      ? `${detail.filename}:${detail.lineno ?? 0}:${detail.colno ?? 0}`
      : undefined;
    diag.count("errors.uncaught");
    diag.record("error", "window", detail.message, detail.error ?? where);
    if (where) diag.record("debug", "window", `at ${where}`);
  };

  const onRejection = (event: Event) => {
    const detail = event as unknown as ErrorishEvent;
    diag.count("errors.unhandled");
    diag.record("error", "promise", messageOf(detail.reason), detail.reason);
  };

  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  const dispose = () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
    installed.delete(target);
  };
  installed.set(target, dispose);
  return dispose;
}

/* ----------------------------- boundary reporting ----------------------------- */

/**
 * Called from every `<ErrorBoundary>`. Kept out of the component so the exact shape of a crash
 * entry is defined in one place: the panel, the buffer and the clipboard all agree.
 */
export function reportBoundary(
  name: string,
  error: unknown,
  componentStack?: string,
  diag: Diagnostics = diagnostics,
): void {
  diag.count("boundary.crashes");
  diag.count(`boundary.${name}`);
  const frames = trimStack(componentStack, 4);
  const message = frames
    ? `${messageOf(error)} — ${frames.split("\n").pop()?.trim()}`
    : messageOf(error);
  diag.record("error", `boundary:${name}`, message, error);
}

/* ------------------------------ fault injection ------------------------------ */

/**
 * Armed crashes for the boundary self-check.
 *
 * A boundary that has never fired is a hope, not a guarantee — especially the plugin-panel layer,
 * which otherwise has no code path that can throw on demand. The diagnostics panel arms a slot,
 * a `<FaultProbe>` burns it on the next render, and the rest of the window has to keep working.
 */
const armed = new Set<string>();
/** The one wildcard victim chosen by the current arm; keeps a wildcard to a single panel. */
let claimedSlot: string | null = null;

/** Slot name that arms every probe, for "crash one plugin panel, whichever renders first". */
export const CRASH_ANY = "*";

/** Window event a probe listens for, so arming re-renders it without remounting anything. */
export const CRASH_ARM_EVENT = "vellink:crash-armed";

export function armCrash(slot: string): void {
  claimedSlot = null;
  armed.add(slot);
}

export function isCrashArmed(slot: string): boolean {
  return armed.has(slot) || armed.has(CRASH_ANY);
}

/**
 * Should this probe throw right now?
 *
 * The slot stays armed until the boundary that catches it calls `clearCrash`. That is not
 * bookkeeping — it is what makes the injection visible. React 19 handles an error thrown during a
 * concurrent render by *recovering*: it discards the pass and re-renders the whole root
 * synchronously. A probe that burned its arm on the first throw would simply not throw on the
 * recovery pass, the root would render fine, and the fallback would never appear — the self-check
 * would report success while testing nothing. Throwing again on the recovery pass puts the error
 * on the synchronous path, which is where boundaries actually catch.
 *
 * `allowWildcard` is what keeps the wildcard honest: only plugin probes answer `*`, and the first
 * one to ask is remembered in `claimedSlot`, so "crash a plugin panel" takes out exactly one card
 * rather than every probe that already rendered.
 */
export function shouldCrash(slot: string, allowWildcard = false): boolean {
  if (armed.has(slot)) return true;
  if (!allowWildcard || !armed.has(CRASH_ANY)) return false;
  if (claimedSlot === null) claimedSlot = slot;
  return claimedSlot === slot;
}

/**
 * Called by a boundary once it has caught, and by the panel when a slot is disarmed.
 * Clearing the wildcard too is deliberate: after one card has crashed, the arm is spent.
 */
export function clearCrash(slot?: string): void {
  if (slot) armed.delete(slot);
  armed.delete(CRASH_ANY);
  claimedSlot = null;
}

/**
 * Arm a slot and poke the probes to re-render.
 *
 * The probe reads the armed set during render; nothing re-renders it on its own, so it subscribes
 * to this event. That keeps the injection out of every other component — no app-wide "epoch"
 * prop, no key changes, no remount of the editor.
 */
export function armAndTrigger(slot: string): void {
  armCrash(slot);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CRASH_ARM_EVENT));
}
