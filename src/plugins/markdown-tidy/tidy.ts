/**
 * Markdown whitespace cleanup, kept pure so it can be exercised on arbitrary text in Node.
 *
 * Fenced code is skipped: trailing spaces inside a fence can carry meaning, and a "cleanup"
 * command that silently rewrites code is worse than one that leaves a few spaces alone.
 */

export interface TidyResult {
  source: string;
  trimmedLines: number;
  collapsedBlanks: number;
  changed: boolean;
}

const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})/;
/** One blank line is enough between blocks; more is noise in a text document. */
const MAX_BLANKS = 1;

export function tidyMarkdown(input: string): TidyResult {
  const eol = input.includes("\r\n") ? "\r\n" : "\n";
  const lines = input.split(/\r?\n/);
  // The last element produced by a trailing newline is not an extra blank line.
  if (lines[lines.length - 1] === "") lines.pop();
  const out: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let blankRun = 0;
  let trimmedLines = 0;
  let collapsedBlanks = 0;

  for (const line of lines) {
    const fence = FENCE.exec(line);
    if (fence) {
      const char = fence[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = char;
      } else if (char === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
    }

    if (inFence) {
      // Fence opener and everything inside it are preserved byte for byte.
      blankRun = 0;
      out.push(line);
      continue;
    }

    if (line.trim() === "") {
      blankRun += 1;
      if (blankRun <= MAX_BLANKS) out.push("");
      else collapsedBlanks += 1;
      continue;
    }

    blankRun = 0;
    const clean = line.replace(/[ \t]+$/u, "");
    if (clean !== line) trimmedLines += 1;
    out.push(clean);
  }

  while (out.length && out[out.length - 1] === "") {
    out.pop();
    collapsedBlanks += 1;
  }

  const source = out.length ? `${out.join(eol)}${eol}` : "";
  return {
    source,
    trimmedLines,
    collapsedBlanks,
    changed: source !== input,
  };
}
