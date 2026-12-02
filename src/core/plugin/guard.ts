/**
 * Plugin guardrails: deadlines, circuit breakers and an audit seam.
 *
 * A timeout only helps when the callee yields to the event loop. A synchronous `while (true)` in
 * the main realm cannot be interrupted by any JS timer — `renderers` therefore run third-party
 * code in a terminable Worker (see worker-sandbox.ts). The deadline here covers async hangs:
 * never-settling promises, forgotten fetches, and activation that waits forever.
 *
 * The breaker is deliberately simple and deterministic: three failures open the circuit for a
 * cooldown, then one probe is allowed through. A plugin that fails repeatedly is stopped *before*
 * it is invoked again, which is what keeps a bad renderer from pegging the CPU on every keystroke.
 */

import { diagnostics } from "../diagnostics";

export class PluginTimeoutError extends Error {
  constructor(
    readonly pluginId: string,
    readonly operation: string,
    readonly ms: number,
  ) {
    super(`${pluginId}: ${operation} timed out after ${ms}ms`);
    this.name = "PluginTimeoutError";
  }
}

/** Race a plugin callback against a deadline; the timer is always cleared. */
export async function withDeadline<T>(
  pluginId: string,
  operation: string,
  ms: number,
  run: () => T | Promise<T>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(run),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new PluginTimeoutError(pluginId, operation, ms)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export type BreakerState = "closed" | "open" | "half-open";

/** Per-key breaker with a half-open probe after the cooldown. `now` is injectable for tests. */
export class CircuitBreaker {
  private failures = 0;
  private openUntil = 0;
  private probing = false;

  constructor(
    readonly threshold = 3,
    readonly cooldownMs = 30_000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get state(): BreakerState {
    if (this.failures < this.threshold) return "closed";
    if (this.now() >= this.openUntil) return this.probing ? "closed" : "half-open";
    return "open";
  }

  /** Whether one call may go through. The first call after cooldown is the probe. */
  allow(): boolean {
    const state = this.state;
    if (state === "open") return false;
    if (state === "half-open") this.probing = true;
    return true;
  }

  recordSuccess(): void {
    this.failures = 0;
    this.probing = false;
    this.openUntil = 0;
  }

  recordFailure(): void {
    this.failures = Math.max(this.failures + 1, 1);
    this.probing = false;
    if (this.failures >= this.threshold) this.openUntil = this.now() + this.cooldownMs;
  }
}

/** Keyed breakers, created on demand; `get` never throws for a missing key. */
export class BreakerSet {
  private readonly breakers = new Map<string, CircuitBreaker>();

  constructor(
    private readonly threshold = 3,
    private readonly cooldownMs = 30_000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get(key: string): CircuitBreaker {
    let breaker = this.breakers.get(key);
    if (!breaker) {
      breaker = new CircuitBreaker(this.threshold, this.cooldownMs, this.now);
      this.breakers.set(key, breaker);
    }
    return breaker;
  }

  keys(): string[] {
    return [...this.breakers.keys()];
  }
}

/**
 * Linux-audit-style breadcrumb: every successful permission check is counted and recorded, so a
 * plugin that touches credentials/network can be identified after the fact without a debugger.
 */
export function auditPermission(pluginId: string, permission: string): void {
  diagnostics.count("plugin.audit");
  diagnostics.count(`plugin.audit:${permission}`);
  diagnostics.record("debug", `plugin:${pluginId}`, `permission used: ${permission}`);
}

/** A breaker opening is a real failure, not a debug breadcrumb. */
export function auditBreaker(key: string, state: BreakerState, reason: string): void {
  diagnostics.count("plugin.breaker");
  if (state === "open") diagnostics.count("plugin.breaker.open");
  diagnostics.record("warn", `plugin:${key}`, `circuit ${state}: ${reason}`);
}
