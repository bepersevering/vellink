/**
 * Read-only document checks for the doc-health plugin.
 *
 * Deliberately source-level: the plugin has `documents:read` but no write permission, and the
 * same numbers must be available before the editor is mounted (e.g. from another plugin).
 */

export interface DocHealth {
  lines: number;
  chars: number;
  headings: number;
  byLevel: Record<string, number>;
  links: number;
  images: number;
  tasksOpen: number;
  tasksDone: number;
  longLines: number;
  duplicateHeadings: string[];
}

const HEADING = /^ {0,3}(#{1,6})\s+(.+?)\s*#*$/;
const TASK = /^\s*[-*+]\s+\[([ xX])\]\s*/;
const IMAGE = /!\[[^\]]*\]\([^)]*\)/g;
const LINK = /(?<!!)\[[^\]]+\]\([^)]+\)/g;
const LONG_LINE = 200;

function countMatches(source: string, pattern: RegExp): number {
  return source.match(pattern)?.length ?? 0;
}

export function analyzeDocument(source: string): DocHealth {
  const lines = source.split(/\r?\n/);
  const byLevel: Record<string, number> = {};
  const seen = new Map<string, number>();
  let headings = 0;
  let tasksOpen = 0;
  let tasksDone = 0;
  let longLines = 0;
  let inFence = false;
  let fenceChar = "";

  for (const line of lines) {
    if (line.length > LONG_LINE) longLines += 1;
    const fence = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line);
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
    if (inFence) continue;

    const heading = HEADING.exec(line);
    if (heading) {
      headings += 1;
      const level = String(heading[1].length);
      byLevel[level] = (byLevel[level] ?? 0) + 1;
      const title = heading[2].trim().toLowerCase();
      seen.set(title, (seen.get(title) ?? 0) + 1);
    }
    const task = TASK.exec(line);
    if (task) {
      if (task[1].toLowerCase() === "x") tasksDone += 1;
      else tasksOpen += 1;
    }
  }

  const duplicateHeadings = [...seen.entries()]
    .filter(([, count]) => count > 1)
    .map(([title]) => title)
    .sort();

  return {
    lines: lines.length,
    chars: source.replace(/\s/gu, "").length,
    headings,
    byLevel,
    links: countMatches(source, LINK),
    images: countMatches(source, IMAGE),
    tasksOpen,
    tasksDone,
    longLines,
    duplicateHeadings,
  };
}

export function summarizeHealth(health: DocHealth): string {
  const duplicates = health.duplicateHeadings.length
    ? ` · 重复标题 ${health.duplicateHeadings.length}`
    : "";
  return `${health.chars} 字 · ${health.lines} 行 · ${health.headings} 标题 · 待办 ${health.tasksOpen}/${health.tasksDone} · ${health.links} 链接 · ${health.images} 图片${duplicates}`;
}
