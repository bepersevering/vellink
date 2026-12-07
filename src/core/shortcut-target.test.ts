import { describe, expect, it } from "vitest";
import { isTextEntry, shouldIgnoreGlobalShortcut } from "./shortcut-target";

describe("shortcut target filtering", () => {
  it("detects text inputs, textareas and selects", () => {
    expect(isTextEntry({ tagName: "INPUT" })).toBe(true);
    expect(isTextEntry({ tagName: "textarea" })).toBe(true);
    expect(isTextEntry({ tagName: "SELECT" })).toBe(true);
  });

  it("detects contenteditable elements", () => {
    expect(isTextEntry({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTextEntry({ tagName: "DIV", getAttribute: () => "true" })).toBe(true);
  });

  it("ignores ordinary elements and null", () => {
    expect(isTextEntry({ tagName: "DIV" })).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });

  it("ignores global shortcuts while typing", () => {
    expect(shouldIgnoreGlobalShortcut({ key: "z", target: { tagName: "INPUT" } })).toBe(true);
  });

  it("still lets Escape close dialogs from an input", () => {
    expect(shouldIgnoreGlobalShortcut({ key: "Escape", target: { tagName: "INPUT" } })).toBe(false);
  });

  it("does not ignore shortcuts from the editor surface", () => {
    expect(shouldIgnoreGlobalShortcut({ key: "p", target: { tagName: "DIV" } })).toBe(false);
  });

  it("keeps shortcuts alive inside the contenteditable editor", () => {
    const editor = {
      tagName: "DIV",
      isContentEditable: true,
      getAttribute: (name: string) => (name === "data-editor-host" ? "Notes" : null),
      classList: { contains: () => false },
    };
    expect(shouldIgnoreGlobalShortcut({ key: "p", target: editor })).toBe(false);
  });

  it("recognises nested nodes inside the editor", () => {
    const child = {
      tagName: "STRONG",
      parentElement: {
        tagName: "P",
        classList: { contains: (name: string) => name === "ProseMirror" },
      },
    };
    expect(shouldIgnoreGlobalShortcut({ key: "b", target: child })).toBe(false);
  });
});
