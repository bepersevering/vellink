import { describe, expect, it } from "vitest";
import { asConflict, keepBothTitle } from "./conflict-resolution";
import { ExternalConflictError } from "./workspace-fs";

describe("asConflict", () => {
  it("extracts both versions from a real ExternalConflictError", () => {
    const error = new ExternalConflictError(
      "/docs/note.md",
      "/docs/.vellink-conflicts/x.md",
      "# disk",
    );
    expect(asConflict(error)).toEqual({
      diskSource: "# disk",
      copyPath: "/docs/.vellink-conflicts/x.md",
    });
  });

  it("ignores unrelated errors and malformed payloads", () => {
    expect(asConflict(new Error("boom"))).toBeNull();
    expect(asConflict("not an error")).toBeNull();
    expect(asConflict(null)).toBeNull();
    // Right name, missing fields: must not feed garbage into the panel.
    const fake = Object.assign(new Error("fake"), { name: "ExternalConflictError" });
    expect(asConflict(fake)).toBeNull();
  });
});

describe("keepBothTitle", () => {
  it("appends the localized suffix and falls back for blank titles", () => {
    expect(keepBothTitle("Weekly Notes", "(conflict copy)")).toBe("Weekly Notes (conflict copy)");
    expect(keepBothTitle("   ", "（冲突副本）")).toBe("Untitled （冲突副本）");
  });
});
