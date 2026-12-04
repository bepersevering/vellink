/**
 * Action handlers behind the editor's selection context menu.
 *
 * Kept outside Editor.tsx so the component stays a composition surface: every action here
 * delegates to one of the editor's existing commands (format, table, clipboard, insert),
 * so a context click and a menu click can never drift apart.
 */
import { useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import type { EditorView } from "prosemirror-view";
import { copyHtmlText, copyText } from "../core/copy-source";
import { parseMarkdown } from "../core/parser/markdown";
import { renderBody } from "../core/export/html";
import { runFormatCommand } from "../core/view/format-commands";
import { vellinkSchema } from "../core/view/schema";
import type { TableAction } from "../core/view/table-edit";
import type { ContextTarget } from "./ContextMenu";
import { beautifyTableBlock, findTableRange } from "../core/table-source";

export interface ContextDeps {
  view(): EditorView | null;
  source(): string;
  selection(): { from: number; to: number } | null;
  insertText(text: string, options?: { block?: boolean }): boolean;
  commitSource(next: string, caret: number): void;
  pastePlain(): Promise<boolean>;
  notify(message: string): void;
  table(action: TableAction): void;
  openImage(): void;
  uploadImage(): void;
}

/** Detect which optional groups the menu should show, and remember the right-clicked image. */
export function detectContextTarget(
  event: { clientX: number; clientY: number; target: EventTarget | null },
  getView: () => EditorView | null,
): { target: ContextTarget; image: HTMLImageElement | null } {
  const image =
    event.target instanceof Element
      ? (event.target.closest("img") as HTMLImageElement | null)
      : null;
  const target: ContextTarget = {
    table: false,
    code: false,
    image: Boolean(image),
    selection: false,
  };
  const view = getView();
  if (view) {
    const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
    if (typeof pos === "number") {
      const $ = view.state.doc.resolve(pos);
      for (let depth = $.depth; depth > 0; depth--) {
        const node = $.node(depth);
        if (node.type === vellinkSchema.nodes.table) target.table = true;
        if (node.type === vellinkSchema.nodes.codeBlock) target.code = true;
      }
    }
    target.selection = !view.state.selection.empty;
  }
  return { target, image };
}

export async function runContextAction(id: string, deps: ContextDeps): Promise<void> {
  const view = deps.view();
  if (!view) return;

  if (id.startsWith("format:")) {
    const command = runFormatCommand(id.slice("format:".length));
    if (command) command(view.state, view.dispatch, view);
    return;
  }
  if (id.startsWith("table:")) {
    const action = id.slice("table:".length);
    if (action === "copy" || action === "beautify") {
      const source = deps.source();
      const range = findTableRange(source, deps.selection()?.from ?? 0);
      if (!range) {
        deps.notify("toast.formatNotApplicable");
        return;
      }
      const block = source.slice(range.from, range.to);
      if (action === "copy") {
        deps.notify((await copyText(block)) ? "toast.copiedTable" : "toast.copyFailed");
      } else {
        const formatted = beautifyTableBlock(block);
        deps.commitSource(
          source.slice(0, range.from) + formatted + source.slice(range.to),
          range.from + formatted.length,
        );
        deps.notify("toast.tableBeautified");
      }
      return;
    }
    deps.table(action as TableAction);
    return;
  }
  if (id === "code:copy") {
    const $ = view.state.selection.$from;
    for (let depth = $.depth; depth > 0; depth--) {
      if ($.node(depth).type === vellinkSchema.nodes.codeBlock) {
        const ok = await copyText($.node(depth).textContent);
        deps.notify(ok ? "toast.copiedSource" : "toast.copyFailed");
        return;
      }
    }
    return;
  }
  if (id === "code:indent") {
    view.dispatch(view.state.tr.insertText("  "));
    view.focus();
    return;
  }
  if (id === "image:open") {
    deps.openImage();
    return;
  }
  if (id === "image:upload") {
    deps.uploadImage();
    return;
  }

  const source = deps.source();
  const range = deps.selection();
  const selected = range && range.to > range.from ? source.slice(range.from, range.to) : "";
  const copyTextOf = selected || source;

  if (id.startsWith("clip:")) {
    const kind = id.slice("clip:".length);
    if (kind === "paste") {
      await deps.pastePlain();
      return;
    }
    if (kind === "copy-html") {
      const html = renderBody(parseMarkdown({ source: copyTextOf }).ir);
      const ok = await copyHtmlText(html, copyTextOf);
      deps.notify(ok ? "toast.copiedHtml" : "toast.copyFailed");
      return;
    }
    const ok = await copyText(copyTextOf);
    deps.notify(ok ? "toast.copiedSource" : "toast.copyFailed");
    if (ok && kind === "cut" && range && range.to > range.from) {
      deps.commitSource(source.slice(0, range.from) + source.slice(range.to), range.from);
    }
    return;
  }

  if (id.startsWith("insert:")) {
    switch (id) {
      case "insert:link": {
        const url = window.prompt("toast.setName", "https://");
        if (url) deps.insertText(`[${selected || "link"}](${url})`);
        break;
      }
      case "insert:image": {
        const url = window.prompt("toast.setName", "https://");
        if (url) deps.insertText(`![${selected || "image"}](${url})`);
        break;
      }
      case "insert:table":
        deps.insertText("| 列 1 | 列 2 |\n| --- | --- |\n|  |  |", { block: true });
        break;
      case "insert:footnote": {
        const next = (source.match(/\[\^\d+\]/g) ?? []).length + 1;
        deps.insertText(`[^${next}]\n\n[^${next}]: `, { block: true });
        break;
      }
    }
  }
}

/** Owns the menu's transient state so the Editor component stays a composition surface. */
export function useEditorContextMenu(deps: ContextDeps & { sourceMode(): boolean }) {
  const [menu, setMenu] = useState<{ x: number; y: number; target: ContextTarget } | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  const onContextMenu = (event: ReactMouseEvent) => {
    if (deps.sourceMode()) return;
    event.preventDefault();
    const detected = detectContextTarget(event, deps.view);
    imageRef.current = detected.image;
    setMenu({ x: event.clientX, y: event.clientY, target: detected.target });
  };

  const run = (id: string) => {
    setMenu(null);
    void runContextAction(id, {
      ...deps,
      openImage: () => imageRef.current?.click(),
      uploadImage: () => uploadRef.current?.click(),
    });
  };

  return { menu, setMenu, imageRef, uploadRef, onContextMenu, run };
}
