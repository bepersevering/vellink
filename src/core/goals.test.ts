import { describe, expect, it } from "vitest";
import {
  dayKey,
  goalProgress,
  MAX_DAY_CHARS,
  normalizeLog,
  pruneLog,
  recordProgress,
  streakOf,
  writtenInLastDays,
} from "./goals";

describe("dayKey", () => {
  it("uses the local calendar, zero-padded", () => {
    expect(dayKey(new Date(2026, 10, 30, 15, 6))).toBe("2026-11-30");
    expect(dayKey(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

describe("recordProgress", () => {
  it("counts positive deltas only", () => {
    let log = recordProgress({}, null, 100, "2026-11-30");
    expect(log).toEqual({}); // first sighting never counts (unknown baseline)
    log = recordProgress(log, 100, 140, "2026-11-30");
    expect(log["2026-11-30"]).toBe(40);
    log = recordProgress(log, 140, 90, "2026-11-30"); // deletion
    expect(log["2026-11-30"]).toBe(40);
  });

  it("accumulates across documents and days", () => {
    let log = recordProgress({}, 0, 50, "2026-11-30");
    log = recordProgress(log, 50, 120, "2026-11-30"); // another doc
    log = recordProgress(log, null, 300, "2026-12-01");
    log = recordProgress(log, 300, 360, "2026-12-01");
    expect(log["2026-11-30"]).toBe(120);
    expect(log["2026-12-01"]).toBe(60);
  });

  it("clamps absurd jumps (giant paste) at MAX_DAY_CHARS", () => {
    const log = recordProgress({ "2026-11-30": MAX_DAY_CHARS - 10 }, 0, 999_999, "2026-11-30");
    expect(log["2026-11-30"]).toBe(MAX_DAY_CHARS);
  });
});

describe("goalProgress", () => {
  it("computes percent and done", () => {
    expect(goalProgress(250, 500)).toEqual({ written: 250, goal: 500, percent: 50, done: false });
    expect(goalProgress(500, 500)).toEqual({ written: 500, goal: 500, percent: 100, done: true });
    expect(goalProgress(900, 500)).toEqual({ written: 900, goal: 500, percent: 100, done: true });
  });
  it("is off when goal is 0", () => {
    expect(goalProgress(999, 0)).toEqual({ written: 999, goal: 0, percent: 0, done: false });
  });
});

describe("streakOf", () => {
  it("counts consecutive days ending today", () => {
    const today = new Date(2026, 10, 30);
    const log = { "2026-11-28": 10, "2026-11-29": 10, "2026-11-30": 10 };
    expect(streakOf(log, today)).toBe(3);
  });
  it("accepts a streak that ended yesterday (today not written yet)", () => {
    const today = new Date(2026, 10, 30);
    const log = { "2026-11-28": 10, "2026-11-29": 10 };
    expect(streakOf(log, today)).toBe(2);
  });
  it("breaks on a gap and on zero entries", () => {
    const today = new Date(2026, 10, 30);
    expect(streakOf({ "2026-11-27": 10 }, today)).toBe(0);
    expect(streakOf({}, today)).toBe(0);
  });
});

describe("writtenInLastDays / pruneLog / normalizeLog", () => {
  it("sums the trailing window inclusive of today", () => {
    const today = new Date(2026, 10, 30);
    const log = { "2026-11-29": 100, "2026-11-30": 50, "2026-11-20": 999 };
    expect(writtenInLastDays(log, today, 7)).toBe(150);
  });
  it("prunes entries older than the window and drops zeros", () => {
    const today = new Date(2026, 10, 30);
    const pruned = pruneLog({ "2026-08-01": 5, "2026-11-29": 100, "2026-11-30": 0 }, today, 30);
    expect(pruned).toEqual({ "2026-11-29": 100 });
  });
  it("normalizeLog drops malformed keys and values", () => {
    expect(normalizeLog({ bad: 1, "2026-13-40": 5, "2026-11-30": -3, "2026-11-29": 12.7 })).toEqual(
      {
        "2026-11-29": 13,
      },
    );
    expect(normalizeLog("junk")).toEqual({});
  });
});
