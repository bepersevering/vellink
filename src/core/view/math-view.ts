/**
 * Math rendering in the WYSIWYG view.
 *
 * The schema's toDOM only emits placeholders `<span data-math>` / `<div data-math-block>`;
 * here we replace those placeholders with KaTeX output after PM updates the DOM. Reasons:
 * 1. The schema stays pure data, so node unit tests need no DOM;
 * 2. KaTeX's HTML output contains many inline nodes, which don't belong in a PM document
 *    (they would be serialized);
 * 3. The source view still shows the original `$...$`, so cursor mapping is unaffected.
 *
 * We use htmlAndMathml: the HTML layer handles visual layout, the MathML layer handles
 * accessibility and copy/paste.
 */

import katex from "katex";
import { prepareMath, type MathRenderOptions } from "../math-options";

const RENDERED = "data-math-rendered";
const OPTIONS_VERSION = "data-math-options-version";

/**
 * Presentation options are injected by the settings layer instead of passed through the editor,
 * which is already at its line-count ceiling. Each rendered element records the version it used,
 * so switching a setting re-renders on the next PM transaction without an editor change.
 */
let currentOptions: MathRenderOptions = {
  displaylines: false,
  physics: false,
  physicsDiv: false,
};
let optionsVersion = 0;

export function setMathOptions(options: MathRenderOptions): void {
  if (
    options.displaylines === currentOptions.displaylines &&
    options.physics === currentOptions.physics &&
    options.physicsDiv === currentOptions.physicsDiv
  )
    return;
  currentOptions = { ...options };
  optionsVersion += 1;
}

/** Render all unprocessed math placeholders in a container. Idempotent. */
export function renderMath(host: HTMLElement): void {
  const options = currentOptions;
  for (const el of host.querySelectorAll<HTMLElement>("[" + RENDERED + "]")) {
    if (Number(el.getAttribute(OPTIONS_VERSION)) !== optionsVersion) el.removeAttribute(RENDERED);
  }
  const inline = host.querySelectorAll<HTMLElement>("span[data-math]:not([" + RENDERED + "])");
  for (const el of Array.from(inline)) {
    const value = el.getAttribute("data-math") ?? "";
    el.setAttribute(RENDERED, "1");
    el.setAttribute(OPTIONS_VERSION, String(optionsVersion));
    try {
      const prepared = prepareMath(value, false, options);
      katex.render(prepared.source, el, {
        throwOnError: false,
        output: "htmlAndMathml",
        strict: "ignore",
        macros: prepared.macros,
      });
    } catch {
      el.textContent = `$${value}$`;
      el.classList.add("math-error");
    }
  }

  const blocks = host.querySelectorAll<HTMLElement>("div[data-math-block]:not([" + RENDERED + "])");
  let blockIndex = 0;
  for (const el of Array.from(blocks)) {
    const value = el.getAttribute("data-math-block") ?? "";
    el.setAttribute(RENDERED, "1");
    el.setAttribute(OPTIONS_VERSION, String(optionsVersion));
    try {
      const prepared = prepareMath(value, true, options);
      katex.render(prepared.source, el, {
        throwOnError: false,
        displayMode: true,
        output: "htmlAndMathml",
        strict: "ignore",
        macros: prepared.macros,
      });
      // Numbering is a render-layer concern: the label lives in a span the source view never sees.
      // Visibility is toggled by `body.number-math` so switching the setting needs no PM transaction.
      el.classList.add("math-block");
      const label = document.createElement("span");
      label.className = "math-num";
      label.textContent = `(${++blockIndex})`;
      el.appendChild(label);
    } catch {
      el.textContent = `$$${value}$$`;
      el.classList.add("math-error");
    }
  }
}
