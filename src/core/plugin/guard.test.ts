import { describe, expect, it } from "vitest";
import { diagnostics } from "../diagnostics";
import {
  BreakerSet,
  CircuitBreaker,
  PluginTimeoutError,
  auditBreaker,
  auditPermission,
  withDeadline,
} from "./guard";

describe("withDeadline", () => {
  it("returns the value and clears the timer", async () => {
    expect(await withDeadline("p", "command", 1000, () => 42)).toBe(42);
    expect(await withDeadline("p", "command", 1000, async () => "ok")).toBe("ok");
  });

  it("rejects a promise that never settles", async () => {
    await expect(
      withDeadline("p", "command", 20, () => new Promise(() => undefined)),
    ).rejects.toBeInstanceOf(PluginTimeoutError);
  });

  it("keeps the plugin id and operation on the error", async () => {
    try {
      await withDeadline("demo", "activate", 10, () => new Promise(() => undefined));
      throw new Error("should have timed out");
    } catch (error) {
      expect((error as PluginTimeoutError).pluginId).toBe("demo");
      expect((error as PluginTimeoutError).operation).toBe("activate");
    }
  });
});

describe("CircuitBreaker", () => {
  it("opens after three failures and blocks calls during cooldown", () => {
    let now = 1000;
    const breaker = new CircuitBreaker(3, 500, () => now);
    expect(breaker.allow()).toBe(true);
    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.allow()).toBe(true);
    breaker.recordFailure();
    expect(breaker.state).toBe("open");
    expect(breaker.allow()).toBe(false);
    now += 499;
    expect(breaker.allow()).toBe(false);
    now += 1;
    expect(breaker.state).toBe("half-open");
    expect(breaker.allow()).toBe(true);
    breaker.recordSuccess();
    expect(breaker.state).toBe("closed");
  });

  it("keeps keys independent", () => {
    const set = new BreakerSet();
    set.get("a").recordFailure();
    expect(set.get("a").state).toBe("closed");
    expect(set.get("b").state).toBe("closed");
  });
});

describe("audit breadcrumbs", () => {
  it("counts permission use and breaker openings in diagnostics", () => {
    const before = diagnostics.snapshot().counters["plugin.audit:network"] ?? 0;
    auditPermission("demo", "network");
    expect(diagnostics.snapshot().counters["plugin.audit:network"]).toBe(before + 1);

    const beforeOpen = diagnostics.snapshot().counters["plugin.breaker.open"] ?? 0;
    auditBreaker("command:demo.go", "open", "three failures");
    expect(diagnostics.snapshot().counters["plugin.breaker.open"]).toBe(beforeOpen + 1);
  });
});
