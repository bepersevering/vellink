import { describe, expect, it } from "vitest";
import {
  dateKey,
  interpolate,
  isoWeek,
  periodTitle,
  periodicDoc,
  periodicSource,
  shiftDays,
  shiftPeriod,
} from "./periodic";

const ctx = (title?: string) => ({ now: new Date(2026, 11, 2, 9, 5), title });

describe("template variables", () => {
  it("expands all built-in variables from the supplied clock", () => {
    const out = interpolate(
      "{{date}} {{time}} {{year}}-{{month}}-{{day}} {{weekday}} W{{week}} Q{{quarter}} {{yesterday}} → {{tomorrow}} · {{title}}",
      ctx("Project Plan"),
    );
    expect(out).toContain("2026-12-02 09:05 2026-12-02");
    expect(out).toContain("W49");
    expect(out).toContain("Q4");
    expect(out).toContain("2026-12-01 → 2026-12-03");
    expect(out).toContain("Project Plan");
  });

  it("keeps unknown variables verbatim and strips injection from titles", () => {
    expect(interpolate("{{future}} {{title}}", ctx("A }} {{date}} B"))).toBe("{{future}} A date B");
    expect(interpolate("{{title}}", ctx("line1\nline2 [x] {y}"))).toBe("line1 line2 x y");
  });

  it("uses injected labels and never reads the real clock", () => {
    expect(
      interpolate("{{weekday}} {{monthName}}", {
        now: new Date(2026, 0, 1),
        labels: { "weekday.4": "周四", "month.0": "一月" },
      }),
    ).toBe("周四 一月");
  });
});

describe("periodic notes", () => {
  it("derives stable zero-padded titles for every period", () => {
    const date = new Date(2026, 11, 2);
    expect(periodTitle("daily", date)).toBe("2026-12-02");
    expect(periodTitle("weekly", date)).toBe("2026-W49");
    expect(periodTitle("monthly", date)).toBe("2026-12");
    expect(periodTitle("quarterly", date)).toBe("2026-Q4");
    expect(periodTitle("yearly", date)).toBe("2026");
    expect(periodicDoc("daily", date)).toEqual({ id: "2026-12-02", title: "2026-12-02" });
  });

  it("handles ISO week boundaries across years", () => {
    expect(isoWeek(new Date(2026, 0, 1))).toEqual({ year: 2026, week: 1 });
    expect(periodTitle("weekly", new Date(2024, 11, 30))).toBe("2025-W01");
  });

  it("shifts periods without overflowing month ends", () => {
    expect(dateKey(shiftDays(new Date(2026, 0, 1), -1))).toBe("2025-12-31");
    expect(periodTitle("monthly", shiftPeriod("monthly", new Date(2026, 0, 31), -1))).toBe(
      "2025-12",
    );
    expect(periodTitle("quarterly", shiftPeriod("quarterly", new Date(2026, 0, 1), -1))).toBe(
      "2025-Q4",
    );
    expect(periodTitle("yearly", shiftPeriod("yearly", new Date(2026, 0, 1), 1))).toBe("2027");
  });

  it("generates a note with real navigation links and interpolates variables", () => {
    const source = periodicSource("daily", new Date(2026, 11, 2), ctx());
    expect(source).toMatch(/^# 2026-12-02/);
    expect(source).toContain("[[2026-12-01]] · [[2026-12-03]] →");
    expect(source).toContain("- [ ]");
    expect(periodicSource("weekly", new Date(2026, 11, 2), ctx())).toContain("[[2026-W48]]");
  });
});
