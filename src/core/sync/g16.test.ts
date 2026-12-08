/** G16 contracts: library sync planning, conflict choices, and the Git VFS port. */
import { describe, expect, it, vi } from "vitest";
import { hashContent } from "./engine";
import { emptyCounts, planLibrarySync, resolveConflict, type LibraryDoc } from "./library";
import { canUseGit, GitVfs, type GitCommandPort } from "../vfs/git";
import { VfsError, normalizePath } from "../vfs/types";

const now = new Date(2026, 11, 2, 14, 5);
const local = (
  path: string,
  content: string,
  baseEtag?: string,
  baseHash?: string,
): LibraryDoc => ({
  path: normalizePath(path),
  content,
  ...(baseEtag ? { baseEtag } : {}),
  ...(baseHash ? { baseHash } : {}),
});

describe("library sync planning", () => {
  it("uploads new local docs and downloads remote-only docs", () => {
    const plan = planLibrarySync(
      [local("/new.md", "brand new")],
      [{ path: "/remote.md", etag: "r1", hash: hashContent("remote text") }],
    );
    expect(plan.actions.map((a) => `${a.type}:${a.path}`)).toEqual([
      "upload:/new.md",
      "download:/remote.md",
    ]);
    expect(plan.counts.upload).toBe(1);
    expect(plan.counts.download).toBe(1);
  });

  it("auto-resolves unchanged and one-sided edits", () => {
    const base = hashContent("base");
    const plan = planLibrarySync(
      [
        local("/same.md", "remote text", "r2", base),
        local("/ours.md", "local edit", "r1", base),
        local("/theirs.md", "base", "r1", base),
      ],
      [
        { path: "/same.md", etag: "r3", hash: hashContent("remote text") },
        { path: "/ours.md", etag: "r1", hash: base },
        { path: "/theirs.md", etag: "r4", hash: hashContent("remote edit") },
      ],
    );
    expect(plan.actions.find((a) => a.path === "/same.md")?.type).toBe("unchanged");
    expect(plan.actions.find((a) => a.path === "/ours.md")?.type).toBe("upload");
    expect(plan.actions.find((a) => a.path === "/theirs.md")?.type).toBe("download");
    expect(emptyCounts().conflict).toBe(0);
  });

  it("auto-merges disjoint edits when base and remote text are available", () => {
    const base = "a\nb\nc\nd\n";
    const plan = planLibrarySync(
      [{ ...local("/doc.md", "A\nb\nc\nd\n", "r1", hashContent(base)), baseContent: base }],
      [{ path: "/doc.md", etag: "r2", hash: hashContent("a\nb\nc\nD\n"), content: "a\nb\nc\nD\n" }],
    );
    const action = plan.actions[0];
    expect(action.type).toBe("merge");
    expect(action.merged).toBe("A\nb\nc\nD\n");
    expect(plan.counts.merge).toBe(1);
  });

  it("keeps real remote text on an overlapping conflict", () => {
    const base = "a\nb\nc\n";
    const plan = planLibrarySync(
      [
        {
          ...local("/doc.md", "a\nLOCAL\nc\n", "r1", hashContent(base)),
          baseContent: base,
        },
      ],
      [
        {
          path: "/doc.md",
          etag: "r2",
          hash: hashContent("a\nREMOTE\nc\n"),
          content: "a\nREMOTE\nc\n",
        },
      ],
    );
    const action = plan.actions[0];
    expect(action.type).toBe("conflict");
    expect(action.conflict?.remote).toBe("a\nREMOTE\nc\n");
    expect(action.conflict?.base).toBe(base);
    expect(resolveConflict(action, "merge").type).toBe("conflict");
  });

  it("never silently overwrites a two-sided conflict", () => {
    const plan = planLibrarySync(
      [local("/doc.md", "my edit", "r1", hashContent("base"))],
      [{ path: "/doc.md", etag: "r9", hash: hashContent("their edit") }],
    );
    const action = plan.actions[0];
    expect(action.type).toBe("conflict");
    expect(action.conflict?.local).toBe("my edit");

    expect(resolveConflict(action, "local")).toEqual({ type: "upload", path: "/doc.md" });
    expect(resolveConflict(action, "remote")).toEqual({ type: "download", path: "/doc.md" });
    const both = resolveConflict(action, "keep-both", now);
    expect(both.type).toBe("conflict");
    expect(both.copyPath).toMatch(/^\/doc\.conflict-20261202-1405\.md$/);
  });
});

describe("Git VFS port", () => {
  const port = (): GitCommandPort => ({
    status: vi.fn(async () => [{ path: "a.md", state: "M" }]),
    read: vi.fn(async () => "# A\n\ntext"),
    write: vi.fn(async () => undefined),
    list: vi.fn(async () => [{ path: "a.md", hash: "abc123" }]),
    remove: vi.fn(async () => undefined),
    commit: vi.fn(async () => "deadbeef"),
    push: vi.fn(async () => undefined),
    pull: vi.fn(async () => undefined),
  });

  it("rejects a missing port and maps git hashes to ETags", async () => {
    expect(canUseGit(null)).toBe(false);
    expect(canUseGit(port())).toBe(true);
    expect(() => new GitVfs({ root: "/repo", commands: null as never })).toThrow(VfsError);
    const vfs = new GitVfs({ root: "/repo", commands: port() });
    expect((await vfs.stat("/a.md")).etag).toBe("abc123");
    expect((await vfs.read("/a.md")).content).toContain("# A");
    expect((await vfs.list("/")).entries).toHaveLength(1);
  });

  it("guards writes to non-Markdown paths and supports commit/push", async () => {
    const commands = port();
    const vfs = new GitVfs({ root: "/repo", commands });
    await expect(vfs.write("/notes.txt", "x")).rejects.toThrow(/Markdown/);
    await vfs.write("/b.md", "# B");
    expect(commands.write).toHaveBeenCalledWith("/repo", "b.md", "# B");
    expect(await vfs.commit("sync")).toBe("deadbeef");
    await vfs.push();
    expect(commands.push).toHaveBeenCalledWith("/repo");
  });
});
