/**
 * Pure text helpers for the quick-insert plugin.
 *
 * All operations append to the document through `replaceDocument`, so a single command is one
 * undo step. These helpers never touch the store themselves — that keeps them testable in Node.
 */

export function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** Local date, not UTC: a "today" heading must match the day the user sees. */
export function formatDate(now: Date): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function formatDateTime(now: Date): string {
  return `${formatDate(now)} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
}

/**
 * Append blocks after the existing text with exactly one blank line between them.
 *
 * Only trailing newlines are removed from the source: trailing spaces on the last written line
 * may be a deliberate Markdown hard break, so they survive.
 */
export function appendBlocks(source: string, blocks: readonly string[]): string {
  const payload = blocks.map((block) => block.replace(/\n+$/u, "")).join("\n\n");
  if (!payload) return source;
  const base = source.replace(/\n+$/u, "");
  return base ? `${base}\n\n${payload}\n` : `${payload}\n`;
}

export const TASKS_TEMPLATE = "- [ ] 待办 1\n- [ ] 待办 2";

export const TABLE_TEMPLATE = "| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |";

export function codeFence(lang = "ts"): string {
  const safeLang = lang.replace(/[`\n]/g, "");
  return `\`\`\`${safeLang}\n\n\`\`\``;
}

export function journalHeading(now: Date): string {
  return `## ${formatDate(now)}`;
}
