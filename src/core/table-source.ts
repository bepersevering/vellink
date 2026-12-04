/**
 * Find and format Markdown tables directly in the source text.
 *
 * The IR writer emits compact rows (`| a | b |`); "beautify" is a source-level
 * formatting command, so it pads columns to the same width without changing any
 * cell content or alignment marker. Both helpers are pure and unit-testable.
 */

export interface SourceRange {
  from: number;
  to: number;
}

function isTableLine(line: string): boolean {
  return /^\s*\|/.test(line);
}

/** Split one GFM row into cells, keeping `\|` as a literal pipe inside a cell. */
function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\\" && text[i + 1] === "|") {
      current += "\\|";
      i += 1;
      continue;
    }
    if (text[i] === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += text[i];
  }
  cells.push(current.trim());
  return cells;
}

/** Visual width: CJK glyphs take two columns so padded pipes line up on screen. */
function cellWidth(cell: string): number {
  let width = 0;
  for (const ch of cell) width += /[⺀-鿿豈-﫿]/.test(ch) ? 2 : 1;
  return width;
}

function pad(cell: string, width: number, align: "left" | "center" | "right" | null): string {
  const gap = Math.max(0, width - cellWidth(cell));
  if (align === "right") return " ".repeat(gap) + cell;
  if (align === "center") {
    const left = Math.floor(gap / 2);
    return " ".repeat(left) + cell + " ".repeat(gap - left);
  }
  return cell + " ".repeat(gap);
}

function isDelimiter(cell: string): boolean {
  return /^:?-+:?$/.test(cell.trim());
}

/** Align every column of one contiguous table block. Non-table text is untouched. */
export function beautifyTableBlock(block: string): string {
  const lines = block.split("\n");
  if (lines.length < 2 || !lines.every(isTableLine)) return block;
  const rows = lines.map(splitRow);
  const delimiterIndex = rows.findIndex((row) => row.length > 0 && row.every(isDelimiter));
  if (delimiterIndex < 0) return block;

  const columns = Math.max(...rows.map((row) => row.length));
  const aligns: Array<"left" | "center" | "right" | null> = [];
  for (let i = 0; i < columns; i += 1) {
    const cell = rows[delimiterIndex][i] ?? "---";
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    aligns.push(left && right ? "center" : left ? "left" : right ? "right" : null);
  }

  const widths: number[] = [];
  for (let i = 0; i < columns; i += 1) {
    let width = 3;
    for (let row = 0; row < rows.length; row += 1) {
      if (row === delimiterIndex) continue;
      width = Math.max(width, cellWidth(rows[row][i] ?? ""));
    }
    widths.push(width);
  }

  return rows
    .map((row, index) => {
      if (index === delimiterIndex) {
        const cells = aligns.map((align, i) => {
          const width = widths[i];
          if (align === "center") return `:${"-".repeat(Math.max(1, width - 2))}:`;
          if (align === "left") return `:${"-".repeat(Math.max(1, width - 1))}`;
          if (align === "right") return `${"-".repeat(Math.max(1, width - 1))}:`;
          return "-".repeat(width);
        });
        return `| ${cells.join(" | ")} |`;
      }
      const cells = Array.from({ length: columns }, (_, i) =>
        pad(row[i] ?? "", widths[i], aligns[i]),
      );
      return `| ${cells.join(" | ")} |`;
    })
    .join("\n");
}

/** Table block containing `offset`, or null when the caret is outside a table. */
export function findTableRange(source: string, offset: number): SourceRange | null {
  const lines = source.split("\n");
  let cursor = 0;
  const starts: number[] = [];
  for (const line of lines) {
    starts.push(cursor);
    cursor += line.length + 1;
  }
  let lineIndex = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (offset >= starts[i] && offset <= starts[i] + lines[i].length) lineIndex = i;
  }
  if (lineIndex < 0 || !isTableLine(lines[lineIndex])) return null;
  let first = lineIndex;
  while (first > 0 && isTableLine(lines[first - 1])) first -= 1;
  let last = lineIndex;
  while (last < lines.length - 1 && isTableLine(lines[last + 1])) last += 1;
  return { from: starts[first], to: starts[last] + lines[last].length };
}

/** Beautify every table in the document, preserving everything around them. */
export function beautifyTableSource(source: string): string {
  const lines = source.split("\n");
  const output: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (isTableLine(lines[i]) && (i === 0 || !isTableLine(lines[i - 1]))) {
      let last = i;
      while (last + 1 < lines.length && isTableLine(lines[last + 1])) last += 1;
      output.push(beautifyTableBlock(lines.slice(i, last + 1).join("\n")));
      i = last + 1;
    } else {
      output.push(lines[i]);
      i += 1;
    }
  }
  return output.join("\n");
}
