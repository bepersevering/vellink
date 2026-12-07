import { describe, expect, it } from "vitest";
import { registerLifecycleFlush } from "./lifecycle-flush";

function fakeTarget() {
  const listeners = new Map<string, Array<() => void>>();
  return {
    listeners,
    addEventListener(type: string, listener: () => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((fn) => fn !== listener),
      );
    },
    fire(type: string) {
      for (const fn of listeners.get(type) ?? []) fn();
    },
  };
}

describe("lifecycle flush", () => {
  it("flushes on pagehide", () => {
    const target = fakeTarget();
    let calls = 0;
    registerLifecycleFlush({
      target,
      flush: () => {
        calls++;
      },
      hidden: () => false,
    });
    target.fire("pagehide");
    expect(calls).toBe(1);
  });

  it("flushes when the document becomes hidden", () => {
    const target = fakeTarget();
    let calls = 0;
    registerLifecycleFlush({
      target,
      flush: () => {
        calls++;
      },
      hidden: () => true,
    });
    target.fire("visibilitychange");
    expect(calls).toBe(1);
  });

  it("does not flush when the document is visible", () => {
    const target = fakeTarget();
    let calls = 0;
    registerLifecycleFlush({
      target,
      flush: () => {
        calls++;
      },
      hidden: () => false,
    });
    target.fire("visibilitychange");
    expect(calls).toBe(0);
  });

  it("flushes once on dispose and detaches listeners", () => {
    const target = fakeTarget();
    let calls = 0;
    const dispose = registerLifecycleFlush({
      target,
      flush: () => {
        calls++;
      },
      hidden: () => false,
    });
    dispose();
    expect(calls).toBe(1);
    target.fire("pagehide");
    expect(calls).toBe(1);
  });
});
