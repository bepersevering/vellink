/**
 * Template variables and periodic notes (G14).
 *
 * Pure functions over a supplied `now`: no clock reads inside the replacement logic, so tests
 * are deterministic and the UI can show tomorrow's title without creating anything.
 *
 * Design decisions:
 * - one placeholder syntax `{{name}}`, resolved in a single pass with an explicit registry;
 *   unknown names are preserved verbatim so a future version's template is not silently lost;
 * - variables are escaped before insertion: a document title containing `}}` must not be able
 *   to inject a second placeholder or Markdown structure into the generated source;
 * - period titles are zero-padded and derive from the local calendar, matching `dayKey`.
 */

export type Period = "daily" | "weekly" | "monthly" | "quarterly" | "yearly";

export const PERIODS: readonly Period[] = ["daily", "weekly", "monthly", "quarterly", "yearly"];

const pad = (value: number) => String(value).padStart(2, "0");

/** Local-calendar day key, identical to the writing-goal key. */
export function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** ISO week number and its year (week 1 contains the year's first Thursday). */
export function isoWeek(date: Date): { year: number; week: number } {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const target = new Date(day);
  target.setDate(target.getDate() + 3 - ((day.getDay() + 6) % 7));
  const year = target.getFullYear();
  const jan4 = new Date(year, 0, 4);
  const firstMonday = new Date(jan4);
  firstMonday.setDate(jan4.getDate() - ((jan4.getDay() + 6) % 7));
  const week = 1 + Math.round((target.getTime() - firstMonday.getTime()) / 604_800_000);
  return { year, week };
}

export function shiftDays(date: Date, days: number): Date {
  const out = new Date(date);
  out.setDate(out.getDate() + days);
  return out;
}

export function periodTitle(period: Period, date: Date): string {
  switch (period) {
    case "daily":
      return dateKey(date);
    case "weekly": {
      const { year, week } = isoWeek(date);
      return `${year}-W${pad(week)}`;
    }
    case "monthly":
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
    case "quarterly":
      return `${date.getFullYear()}-Q${Math.floor(date.getMonth() / 3) + 1}`;
    case "yearly":
      return `${date.getFullYear()}`;
  }
}

/** Period anchored at the start of its range — used for "previous/next period" links. */
export function shiftPeriod(period: Period, date: Date, delta: number): Date {
  const out = new Date(date);
  switch (period) {
    case "daily":
      out.setDate(out.getDate() + delta);
      break;
    case "weekly":
      out.setDate(out.getDate() + delta * 7);
      break;
    case "monthly":
      out.setMonth(out.getMonth() + delta);
      break;
    case "quarterly":
      out.setMonth(out.getMonth() + delta * 3);
      break;
    case "yearly":
      out.setFullYear(out.getFullYear() + delta);
      break;
  }
  return out;
}

/** Strip Markdown decorations so an interpolated title cannot break a heading. */
export function safeInline(text: string): string {
  return text
    .replace(/\r?\n/g, " ")
    .replace(/[\[\]{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export interface TemplateContext {
  now: Date;
  /** Current document title, when a template is applied to an existing file. */
  title?: string;
  /** Localisation hooks; the core does not import i18n. */
  labels?: Record<string, string>;
}

/** One registry entry per variable. Values are computed lazily so tests can freeze the clock. */
function values(ctx: TemplateContext): Record<string, string> {
  const now = ctx.now;
  const label = (key: string, fallback: string) => ctx.labels?.[key] ?? fallback;
  const weekdays = [
    label("weekday.0", "Sunday"),
    label("weekday.1", "Monday"),
    label("weekday.2", "Tuesday"),
    label("weekday.3", "Wednesday"),
    label("weekday.4", "Thursday"),
    label("weekday.5", "Friday"),
    label("weekday.6", "Saturday"),
  ];
  const months = Array.from({ length: 12 }, (_, index) =>
    label(`month.${index}`, new Date(2000, index, 1).toLocaleString("en", { month: "long" })),
  );
  const { year, week } = isoWeek(now);
  return {
    date: dateKey(now),
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    datetime: `${dateKey(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
    year: String(now.getFullYear()),
    month: pad(now.getMonth() + 1),
    monthName: months[now.getMonth()],
    day: pad(now.getDate()),
    weekday: weekdays[now.getDay()],
    week: String(week),
    isoWeekYear: String(year),
    quarter: String(Math.floor(now.getMonth() / 3) + 1),
    yesterday: dateKey(shiftDays(now, -1)),
    tomorrow: dateKey(shiftDays(now, 1)),
    title: safeInline(ctx.title ?? ""),
  };
}

/**
 * Expand `{{name}}` placeholders. Unknown variables stay untouched; a value may not contain a
 * closing brace pair because `safeInline` strips it, so a title cannot feed a second expansion.
 */
export function interpolate(source: string, ctx: TemplateContext): string {
  const vars = values(ctx);
  return source.replace(/\{\{([a-zA-Z][\w]*)\}\}/g, (whole, name: string) => {
    const value = vars[name];
    return value === undefined ? whole : safeInline(value);
  });
}

/** A periodic note's initial source: real heading + navigation to adjacent periods. */
export function periodicSource(period: Period, date: Date, ctx: TemplateContext): string {
  const title = periodTitle(period, date);
  const prev = periodTitle(period, shiftPeriod(period, date, -1));
  const next = periodTitle(period, shiftPeriod(period, date, 1));
  const body = [
    `# ${title}`,
    "",
    `← [[${prev}]] · [[${next}]] →`,
    "",
    period === "daily" ? "## 今日计划\n\n- [ ] \n\n## 记录\n\n" : "## 回顾\n\n",
  ].join("\n");
  return interpolate(body, ctx);
}

/** Ids of periodic notes are their titles, which makes links and file names align. */
export function periodicDoc(period: Period, date: Date): { id: string; title: string } {
  const title = periodTitle(period, date);
  return { id: title, title };
}
