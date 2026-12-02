/**
 * Daily writing-goal tracking.
 *
 * Pure logic only — persistence lives in the App (browser storage) and the UI reads a snapshot.
 *
 * Model: a daily log maps "YYYY-MM-DD" → characters **written** that day. Only positive
 * deltas count (deleting text is not negative progress), and each document's contribution
 * is tracked by comparing against the last-seen length for that document, so edits across
 * many documents accumulate correctly without double counting.
 */

/** Storage cap: never let one day's number grow unbounded (giant paste / import). */
export const MAX_DAY_CHARS = 200_000;

/** Local-calendar date key, e.g. "2026-11-30". Not UTC — the goal is "today" for the user. */
export function dayKey(now: Date): string {
  const y = now.getFullYear();
  const m = `${now.getMonth() + 1}`.padStart(2, "0");
  const d = `${now.getDate()}`.padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export type DailyLog = Record<string, number>;

/**
 * Record progress for one save event.
 *
 * @param log        current daily log (not mutated)
 * @param previous   last-seen char count for this document (null = first sighting)
 * @param current    char count after this save
 * @param key        today's day key
 * @returns a new log with today's number advanced by the positive delta
 */
export function recordProgress(
  log: DailyLog,
  previous: number | null,
  current: number,
  key: string,
): DailyLog {
  const delta = previous === null ? 0 : current - previous;
  if (delta <= 0) return log;
  const written = Math.min(MAX_DAY_CHARS, (log[key] ?? 0) + delta);
  return { ...log, [key]: written };
}

export interface GoalProgress {
  /** Characters written today. */
  written: number;
  /** Configured goal; 0 means the feature is off. */
  goal: number;
  /** 0–100, clamped. 0 when goal is off. */
  percent: number;
  /** Goal reached? Always false when goal is off. */
  done: boolean;
}

export function goalProgress(written: number, goal: number): GoalProgress {
  if (goal <= 0) return { written, goal: 0, percent: 0, done: false };
  const percent = Math.min(100, Math.round((written / goal) * 100));
  return { written, goal, percent, done: written >= goal };
}

/**
 * Consecutive-day streak ending today (or yesterday — today may not have started yet).
 * A day counts when more than zero characters were written.
 */
export function streakOf(log: DailyLog, today: Date): number {
  const day = new Date(today);
  // If today has no entry yet, the streak can still be alive from yesterday.
  if (!(log[dayKey(day)] > 0)) day.setDate(day.getDate() - 1);
  let streak = 0;
  for (;;) {
    if (!(log[dayKey(day)] > 0)) break;
    streak += 1;
    day.setDate(day.getDate() - 1);
  }
  return streak;
}

/** Characters written across the last `days` days ending today (inclusive). */
export function writtenInLastDays(log: DailyLog, today: Date, days: number): number {
  let sum = 0;
  const day = new Date(today);
  for (let i = 0; i < days; i += 1) {
    sum += log[dayKey(day)] ?? 0;
    day.setDate(day.getDate() - 1);
  }
  return sum;
}

/** Keep the log bounded: drop entries older than `keepDays` and clamp every value. */
export function pruneLog(log: DailyLog, today: Date, keepDays = 400): DailyLog {
  const out: DailyLog = {};
  const day = new Date(today);
  for (let i = 0; i < keepDays; i += 1) {
    const key = dayKey(day);
    const value = log[key] ?? 0;
    if (value > 0) out[key] = Math.min(MAX_DAY_CHARS, Math.round(value));
    day.setDate(day.getDate() - 1);
  }
  return out;
}

/** Any stored shape → valid log. Bad values are dropped, not trusted. */
export function normalizeLog(raw: unknown): DailyLog {
  if (!raw || typeof raw !== "object") return {};
  const out: DailyLog = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isRealDateKey(key)) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;
    out[key] = Math.min(MAX_DAY_CHARS, Math.round(value));
  }
  return out;
}

/** "YYYY-MM-DD" that parses to a real calendar date (rejects 2026-13-40). */
function isRealDateKey(key: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}
