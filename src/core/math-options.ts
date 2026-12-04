/**
 * KaTeX presentation options shared by the editor and every export format.
 *
 * Typora exposes two render-only switches: "auto apply the displaylines environment" and the
 * physics package (including its optional `\div` redefinition). Neither changes the Markdown
 * source — they only alter what is handed to KaTeX — so this module stays pure and testable.
 * KaTeX has no `displaylines` environment; `aligned` / `gathered` are its supported equivalents.
 */

export interface MathRenderOptions {
  /** Wrap source with `\\` in `\begin{aligned}` when no environment is already present. */
  displaylines: boolean;
  /** Inject the physics package's shortcut macros (\dv, \dd, \grad …). */
  physics: boolean;
  /** When physics is on, also redefine \div as the divergence operator. */
  physicsDiv: boolean;
}

export const DEFAULT_MATH_RENDER_OPTIONS: MathRenderOptions = {
  displaylines: false,
  physics: false,
  physicsDiv: false,
};

/** Macros defined by the physics package that KaTeX does not provide out of the box. */
const PHYSICS_MACROS: Record<string, string> = {
  "\\dd": "\\mathrm{d}",
  "\\dv": "\\frac{\\mathrm{d}#1}{\\mathrm{d}#2}",
  "\\pdv": "\\frac{\\partial#1}{\\partial#2}",
  "\\grad": "\\nabla",
  "\\curl": "\\nabla\\times",
  "\\vb": "\\mathbf{#1}",
  "\\vu": "\\hat{\\mathbf{#1}}",
  "\\va": "\\dot{\\mathbf{#1}}",
};

export interface PreparedMath {
  /** Formula source after the displaylines transform; the stored Markdown is untouched. */
  source: string;
  /** KaTeX `macros` option; empty when all presentation switches are off. */
  macros: Record<string, string>;
}

/** True for an explicit `\\` line break (two backslashes), not a single escaped character. */
function hasLineBreak(value: string): boolean {
  for (let i = 0; i < value.length - 1; i += 1) {
    if (value[i] === "\\" && value[i + 1] === "\\") return true;
  }
  return false;
}

/**
 * Apply the user's presentation switches to one formula.
 * Inline math is left alone: `\\` inside an inline formula is a hard break, not a display block.
 */
export function prepareMath(
  value: string,
  displayMode: boolean,
  options: MathRenderOptions = DEFAULT_MATH_RENDER_OPTIONS,
): PreparedMath {
  const macros: Record<string, string> = {};
  if (options.physics) {
    Object.assign(macros, PHYSICS_MACROS);
    if (options.physicsDiv) macros["\\div"] = "\\nabla\\cdot";
  }
  if (options.displaylines) macros["\\displaylines"] = "\\begin{gathered}#1\\end{gathered}";

  let source = value;
  if (
    options.displaylines &&
    displayMode &&
    hasLineBreak(value) &&
    !/\\begin\{/.test(value) &&
    !/\\displaylines/.test(value)
  ) {
    source = `\\begin{aligned}${value}\\end{aligned}`;
  }
  return { source, macros };
}
