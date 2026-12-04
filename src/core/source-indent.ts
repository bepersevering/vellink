/**
 * Fence detection for the CodeMirror source view's indent service.
 *
 * The markdown grammar does not embed a parser per fence language, so CodeMirror has no
 * language-specific indent rule inside a fence. We scan the fence markers (cheap, at most one
 * pass over the lines above the caret) and reuse the same indentation engine as the WYSIWYG
 * view. Closing markers and text outside fences return null so CodeMirror keeps its own rules.
 */

export interface FenceContext {
  /** Fence info string of the enclosing block (first token used for the language). */
  lang: string;
  /** Line index of the fence opener. */
  opener: number;
}

const FENCE = /^[\t ]{0,3}(`{3,}|~{3,})(.*)$/;

/** Find the fence enclosing `lineIndex`, if any. Fence lines themselves are not inside. */
export function fenceAtLine(lines: readonly string[], lineIndex: number): FenceContext | null {
  let open: FenceContext | null = null;
  for (let index = 0; index < lineIndex; index += 1) {
    const match = FENCE.exec(lines[index]);
    if (!match) continue;
    if (!open) {
      // Tilde fences cannot contain a tilde in the info string; backtick fences cannot
      // contain a backtick. A closer must match the opener's character and length.
      open = { lang: match[2].trim(), opener: index };
      continue;
    }
    const closer = /^[\t ]{0,3}(`{3,}|~{3,})[\t ]*$/.exec(lines[index]);
    if (!closer) continue;
    if (closer[1][0] === lines[open.opener].trimStart()[0]) open = null;
  }
  // The target line itself may be the closer (the loop only scans lines *above* it).
  if (open && /^[\t ]{0,3}(`{3,}|~{3,})[\t ]*$/.test(lines[lineIndex] ?? "")) return null;
  return open;
}
