import { describe, expect, it } from "vitest";
import { absoluteDir, buildFileTree, relDirOf, type TreeDoc } from "./file-tree";

const doc = (id: string, title = id): TreeDoc => ({ id, uid: id, title, dirty: false });

const ROOT = "/Users/me/Documents/Vellink";

describe("relDirOf", () => {
  it("returns the folder path relative to the root", () => {
    expect(relDirOf(`${ROOT}/a.md`, ROOT)).toBe("");
    expect(relDirOf(`${ROOT}/sub/a.md`, ROOT)).toBe("sub");
    expect(relDirOf(`${ROOT}/sub/deep/a.md`, ROOT)).toBe("sub/deep");
  });
  it("tolerates a trailing slash on the root and rejects foreign paths", () => {
    expect(relDirOf(`${ROOT}/a.md`, `${ROOT}/`)).toBe("");
    expect(relDirOf("/elsewhere/a.md", ROOT)).toBe("");
  });
  it("browser backend (no root) always reports the root", () => {
    expect(relDirOf("doc-1", null)).toBe("");
  });
});

describe("relDirOf with native Windows paths", () => {
  const WIN = "C:\\Users\\me\\Documents\\Vellink";

  it("understands backslash roots and mixed separators", () => {
    expect(relDirOf(`${WIN}\\a.md`, WIN)).toBe("");
    expect(relDirOf(`${WIN}\\sub\\a.md`, WIN)).toBe("sub");
    expect(relDirOf(`${WIN}\\sub\\deep\\a.md`, WIN)).toBe("sub/deep");
    expect(relDirOf(`${WIN}/sub/a.md`, `${WIN}\\`)).toBe("sub");
    expect(relDirOf("D:\\elsewhere\\a.md", WIN)).toBe("");
  });

  it("compares drive letters case-insensitively", () => {
    expect(relDirOf("c:\\users\\me\\documents\\vellink\\sub\\a.md", WIN)).toBe("sub");
  });

  it("builds a nested tree instead of flattening Windows documents", () => {
    const tree = buildFileTree(
      [doc(`${WIN}\\work\\plan.md`), doc(`${WIN}\\work\\deep\\note.md`), doc(`${WIN}\\alpha.md`)],
      WIN,
    );
    expect(tree.map((n) => n.type)).toEqual(["folder", "doc"]);
    const work = tree[0];
    expect(work.type === "folder" && work.name).toBe("work");
    expect(work.type === "folder" && work.rel).toBe("work");
    expect(work.type === "folder" && work.children.map((n) => n.type)).toEqual(["folder", "doc"]);
  });

  it("maps a tree folder back to a native path (no mixed separators)", () => {
    expect(absoluteDir(WIN, "work/deep")).toBe(`${WIN}\\work\\deep`);
    expect(absoluteDir(`${WIN}\\`, "work")).toBe(`${WIN}\\work`);
    expect(absoluteDir("/srv/notes", "work/deep")).toBe("/srv/notes/work/deep");
  });
});

describe("buildFileTree", () => {
  it("nests docs under their folders and sorts folders before docs", () => {
    const tree = buildFileTree(
      [
        doc(`${ROOT}/zebra.md`),
        doc(`${ROOT}/work/plan.md`),
        doc(`${ROOT}/alpha.md`),
        doc(`${ROOT}/work/notes.md`),
      ],
      ROOT,
    );
    expect(tree.map((n) => n.type)).toEqual(["folder", "doc", "doc"]);
    const folder = tree[0];
    expect(folder.type === "folder" && folder.name).toBe("work");
    expect(folder.type === "folder" && folder.children.map((c) => c.name).join(",")).toBe(
      "notes.md,plan.md",
    );
    expect(tree[1].type === "doc" && tree[1].name).toBe("alpha.md");
  });

  it("sorts naturally within folders (notes2 before notes10)", () => {
    const tree = buildFileTree([doc(`${ROOT}/s/notes10.md`), doc(`${ROOT}/s/notes2.md`)], ROOT);
    const folder = tree[0];
    expect(folder.type === "folder" && folder.children.map((c) => c.name).join(",")).toBe(
      "notes2.md,notes10.md",
    );
  });

  it("sorts sibling folders alphabetically and keeps doc nodes at the right depth", () => {
    const tree = buildFileTree(
      [doc(`${ROOT}/b/x.md`), doc(`${ROOT}/a/y.md`), doc(`${ROOT}/a/deep/z.md`)],
      ROOT,
    );
    expect(tree.map((n) => (n.type === "folder" ? n.name : n.name))).toEqual(["a", "b"]);
    const a = tree[0];
    expect(a.type === "folder" && a.children.map((n) => n.type)).toEqual(["folder", "doc"]);
    expect(a.type === "folder" && a.rel).toBe("a");
  });

  it("browser mode (root null) yields a flat doc list", () => {
    const tree = buildFileTree([doc("doc-1", "One"), doc("doc-2", "Two")], null);
    expect(tree.every((n) => n.type === "doc")).toBe(true);
    expect(tree.length).toBe(2);
  });

  it("empty input yields an empty tree", () => {
    expect(buildFileTree([], ROOT)).toEqual([]);
  });
});
