import { describe, expect, it } from "vitest";
import {
  CAS_CONFLICT_PREFIX,
  createFileWorkspaceBackend,
  createSingleFileBackend,
  ExternalConflictError,
  slugifyTitle,
  type FileBackendDeps,
  type FileEntry,
} from "./workspace-fs";

const ROOT = "/docs";

/** In-memory "disk" whose interface mirrors the Tauri commands, so tests run in node. */
function fakeDisk(initial: Record<string, { content: string; modified: number }> = {}) {
  const store = new Map(Object.entries(initial));
  const trashed: Array<{ path: string; dir: string }> = [];
  const trashedFolders: Array<{ path: string; dir: string }> = [];
  let clock = 2000;

  const deps: FileBackendDeps = {
    async list(root) {
      return [...store.entries()]
        .filter(([path]) => path.startsWith(`${root}/`))
        .map<FileEntry>(([path, file]) => ({
          path,
          name: path.split("/").pop() ?? "",
          size: file.content.length,
          modified: file.modified,
        }))
        .sort((a, b) => b.modified - a.modified);
    },
    async read(path) {
      const file = store.get(path);
      if (!file) throw new Error(`no such file: ${path}`);
      return file.content;
    },
    async write(path, contents, expected) {
      // Mirror the native layer: an `expected` snapshot must still match disk, or the write is
      // refused with the CAS marker. This lets tests exercise the frontend's TOCTOU handling.
      if (expected !== undefined) {
        const current = store.get(path)?.content ?? "";
        if (current !== expected) throw new Error(`${CAS_CONFLICT_PREFIX}: ${path}`);
      }
      clock += 1;
      const file = { content: contents, modified: clock };
      store.set(path, file);
      return {
        path,
        name: path.split("/").pop() ?? "",
        size: contents.length,
        modified: file.modified,
      };
    },
    async trash(path, dir) {
      trashed.push({ path, dir });
      store.delete(path);
      return `${dir}/trashed.md`;
    },
    async trashFolder(path, dir) {
      trashedFolders.push({ path, dir });
      for (const key of [...store.keys()]) {
        if (key.startsWith(`${path}/`)) store.delete(key);
      }
      return `${dir}/trashed-folder`;
    },
    async rename(from, to) {
      const file = store.get(from);
      if (!file) throw new Error(`no such file: ${from}`);
      if (store.has(to)) throw new Error(`target file already exists: ${to}`);
      clock += 1;
      store.delete(from);
      store.set(to, { content: file.content, modified: clock });
      return {
        path: to,
        name: to.split("/").pop() ?? "",
        size: file.content.length,
        modified: clock,
      };
    },
  };

  return { deps, store, trashed, trashedFolders };
}

describe("slugifyTitle", () => {
  it("preserves CJK characters, replaces filesystem-illegal characters", () => {
    expect(slugifyTitle("如何建立自己的知识体系")).toBe("如何建立自己的知识体系");
    expect(slugifyTitle('a/b:c*d?e"f<g>h|i')).toBe("a-b-c-d-e-f-g-h-i");
  });

  it("collapses spaces into hyphens and strips leading/trailing dots and hyphens", () => {
    expect(slugifyTitle("  Hello   World  ")).toBe("Hello-World");
    expect(slugifyTitle("..hidden..")).toBe("hidden");
  });

  it("falls back for empty titles and truncates long ones", () => {
    expect(slugifyTitle("   ")).toBe("untitled");
    expect(slugifyTitle("x".repeat(200)).length).toBeLessThanOrEqual(60);
  });
});

describe("File backend", () => {
  it("load: id is the absolute path, title comes from the first H1, content is the saved version", async () => {
    const disk = fakeDisk({
      [`${ROOT}/a.md`]: { content: "# Alpha\n\nBody text", modified: 100 },
      [`${ROOT}/notes/b.md`]: { content: "# Beta\n\nBody text", modified: 300 },
    });
    const backend = createFileWorkspaceBackend(ROOT, disk.deps);

    const docs = (await backend.load())!;

    expect(docs.map((doc) => doc.id)).toEqual([`${ROOT}/notes/b.md`, `${ROOT}/a.md`]);
    expect(docs[0].title).toBe("Beta");
    expect(docs[0].savedSource).toBe(docs[0].source);
    expect(docs[0].updatedAt).toBe(300);
  });

  it("load: one failed read doesn't affect other documents", async () => {
    const disk = fakeDisk({ [`${ROOT}/ok.md`]: { content: "# OK", modified: 1 } });
    const backend = createFileWorkspaceBackend(ROOT, {
      ...disk.deps,
      read: async (path) => {
        if (path.endsWith("broken.md")) throw new Error("permission denied");
        return disk.deps.read(path);
      },
      list: async () => [
        { path: `${ROOT}/ok.md`, name: "ok.md", size: 4, modified: 1 },
        { path: `${ROOT}/broken.md`, name: "broken.md", size: 0, modified: 2 },
      ],
    });

    const docs = (await backend.load())!;
    expect(docs.map((doc) => doc.id)).toEqual([`${ROOT}/ok.md`]);
  });

  it("newPath: avoids existing filenames in the directory, pathFor doesn't deduplicate", async () => {
    const disk = fakeDisk({
      [`${ROOT}/Untitled.md`]: { content: "# Untitled", modified: 1 },
    });
    const backend = createFileWorkspaceBackend(ROOT, disk.deps);

    expect(await backend.newPath("Untitled")).toBe(`${ROOT}/Untitled-2.md`);
    expect(await backend.newPath("Fresh")).toBe(`${ROOT}/Fresh.md`);
    expect(backend.pathFor("Untitled")).toBe(`${ROOT}/Untitled.md`);
  });

  it("two rapid creates don't get the same path", async () => {
    const disk = fakeDisk({});
    const backend = createFileWorkspaceBackend(ROOT, disk.deps);

    const [first, second] = await Promise.all([
      backend.newPath("Untitled"),
      backend.newPath("Untitled"),
    ]);

    expect(first).not.toBe(second);
    expect([first, second]).toEqual([`${ROOT}/Untitled.md`, `${ROOT}/Untitled-2.md`]);
  });

  it("save writes back to the same file, remove moves to trash instead of deleting", async () => {
    const disk = fakeDisk({ [`${ROOT}/a.md`]: { content: "# A", modified: 1 } });
    const backend = createFileWorkspaceBackend(ROOT, disk.deps);
    const [doc] = (await backend.load())!;

    await backend.save({ ...doc, source: "# A\n\nEdited" });
    expect(disk.store.get(`${ROOT}/a.md`)?.content).toBe("# A\n\nEdited");

    await backend.remove(doc.id);
    expect(disk.trashed).toEqual([{ path: `${ROOT}/a.md`, dir: `${ROOT}/.vellink-trash` }]);
    expect(backend.trashDir).toBe(`${ROOT}/.vellink-trash`);
  });

  it("refuses to overwrite a file changed by an outside editor, keeping the user's edit in a hidden copy", async () => {
    const disk = fakeDisk({ [`${ROOT}/note.md`]: { content: "# Original", modified: 1 } });
    const backend = createFileWorkspaceBackend(ROOT, disk.deps);
    // VS Code / git pull / sync drive changed the file after our last read.
    disk.store.get(`${ROOT}/note.md`)!.content = "# Changed outside";
    const doc = {
      id: `${ROOT}/note.md`,
      title: "note",
      source: "# My unsaved work",
      savedSource: "# Original",
      createdAt: 0,
      updatedAt: 0,
    };

    await expect(backend.save(doc)).rejects.toBeInstanceOf(ExternalConflictError);

    // The outside edit is untouched, and our work is preserved outside the note tree.
    expect(disk.store.get(`${ROOT}/note.md`)!.content).toBe("# Changed outside");
    const copies = [...disk.store.entries()].filter(([path]) =>
      path.includes("/.vellink-conflicts/"),
    );
    expect(copies).toHaveLength(1);
    expect(copies[0][1].content).toBe("# My unsaved work");
    expect(copies[0][0].endsWith(".md")).toBe(true);
  });

  it("refreshes one side copy across repeated refused saves instead of piling up files", async () => {
    const disk = fakeDisk({ [`${ROOT}/note.md`]: { content: "# Original", modified: 1 } });
    const backend = createFileWorkspaceBackend(ROOT, disk.deps);
    disk.store.get(`${ROOT}/note.md`)!.content = "# Changed outside";
    const doc = {
      id: `${ROOT}/note.md`,
      title: "note",
      source: "# Work v1",
      savedSource: "# Original",
      createdAt: 0,
      updatedAt: 0,
    };

    await expect(backend.save(doc)).rejects.toBeInstanceOf(ExternalConflictError);
    doc.source = "# Work v2";
    await expect(backend.save(doc)).rejects.toBeInstanceOf(ExternalConflictError);

    const copies = [...disk.store.entries()].filter(([path]) =>
      path.includes("/.vellink-conflicts/"),
    );
    expect(copies).toHaveLength(1);
    expect(copies[0][1].content).toBe("# Work v2");
  });

  it("carries the conflicting disk text so the resolution panel can show both versions", async () => {
    const disk = fakeDisk({ [`${ROOT}/note.md`]: { content: "# Original", modified: 1 } });
    const backend = createFileWorkspaceBackend(ROOT, disk.deps);
    disk.store.get(`${ROOT}/note.md`)!.content = "# Changed outside";
    const doc = {
      id: `${ROOT}/note.md`,
      title: "note",
      source: "# Mine",
      savedSource: "# Original",
      createdAt: 0,
      updatedAt: 0,
    };

    const error = await backend.save(doc).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ExternalConflictError);
    expect((error as ExternalConflictError).diskSource).toBe("# Changed outside");
  });

  it("catches an IPC-level CAS refusal (outside edit between read and rename) without overwriting", async () => {
    const disk = fakeDisk({ [`${ROOT}/note.md`]: { content: "# Original", modified: 1 } });
    // An outside edit lands exactly between the frontend's read and the native write.
    const originalRead = disk.deps.read.bind(disk.deps);
    let reads = 0;
    disk.deps.read = async (path) => {
      reads += 1;
      // First read (frontend CAS check) returns the old snapshot; the next one (after the IPC
      // refusal, used to capture diskSource) sees the outside edit.
      if (reads === 1) return "# Original";
      return originalRead(path);
    };
    disk.deps.write = async (path, contents, expected) => {
      // At rename time the disk already holds the outside edit, regardless of `expected`.
      if (path === `${ROOT}/note.md` && expected !== undefined && expected !== "# Outside") {
        throw new Error(`${CAS_CONFLICT_PREFIX}: ${path}`);
      }
      const file = { content: contents, modified: 3000 };
      disk.store.set(path, file);
      return {
        path,
        name: path.split("/").pop() ?? "",
        size: contents.length,
        modified: 3000,
      };
    };
    disk.store.get(`${ROOT}/note.md`)!.content = "# Outside";

    const backend = createFileWorkspaceBackend(ROOT, disk.deps);
    const doc = {
      id: `${ROOT}/note.md`,
      title: "note",
      source: "# Mine",
      savedSource: "# Original",
      createdAt: 0,
      updatedAt: 0,
    };

    const error = await backend.save(doc).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ExternalConflictError);
    expect((error as ExternalConflictError).diskSource).toBe("# Outside");
    // Nothing overwritten, user work preserved.
    expect(disk.store.get(`${ROOT}/note.md`)!.content).toBe("# Outside");
    const copies = [...disk.store.entries()].filter(([p]) => p.includes("/.vellink-conflicts/"));
    expect(copies).toHaveLength(1);
    expect(copies[0][1].content).toBe("# Mine");
  });

  it("allows the first save of a document that has no file on disk yet", async () => {
    const disk = fakeDisk();
    const backend = createFileWorkspaceBackend(ROOT, disk.deps);
    const doc = {
      id: `${ROOT}/fresh.md`,
      title: "fresh",
      source: "# Brand new",
      savedSource: "",
      createdAt: 0,
      updatedAt: 0,
    };

    await backend.save(doc);
    expect(disk.store.get(`${ROOT}/fresh.md`)!.content).toBe("# Brand new");
  });

  it("trashFolder moves the whole subfolder into the workspace trash directory", async () => {
    const disk = fakeDisk({
      [`${ROOT}/notes/a.md`]: { content: "# A", modified: 1 },
      [`${ROOT}/notes/deep/b.md`]: { content: "# B", modified: 2 },
      [`${ROOT}/keep.md`]: { content: "# Keep", modified: 3 },
    });
    const backend = createFileWorkspaceBackend(ROOT, disk.deps);

    await backend.trashFolder(`${ROOT}/notes`);

    expect(disk.trashedFolders).toEqual([{ path: `${ROOT}/notes`, dir: `${ROOT}/.vellink-trash` }]);
    // Files under the trashed folder are gone; siblings stay untouched
    expect(disk.store.has(`${ROOT}/notes/a.md`)).toBe(false);
    expect(disk.store.has(`${ROOT}/notes/deep/b.md`)).toBe(false);
    expect(disk.store.has(`${ROOT}/keep.md`)).toBe(true);
  });

  it("listMeta lists metadata only, for incremental polling diffs", async () => {
    const disk = fakeDisk({ [`${ROOT}/a.md`]: { content: "# A", modified: 7 } });
    const backend = createFileWorkspaceBackend(ROOT, disk.deps);

    const entries = await backend.listMeta();
    expect(entries).toHaveLength(1);
    expect(entries[0].modified).toBe(7);
    expect(await backend.read(entries[0].path)).toBe("# A");
  });

  it("pathForTitle: returns itself when the title is unchanged, otherwise picks a non-conflicting name in the same directory", async () => {
    const disk = fakeDisk({
      [`${ROOT}/notes/a.md`]: { content: "# A", modified: 1 },
      [`${ROOT}/notes/NewTitle.md`]: { content: "# Someone else took this name", modified: 2 },
    });
    const backend = createFileWorkspaceBackend(ROOT, disk.deps);

    // Title is still A: the filename already matches, no rename needed
    expect(await backend.pathForTitle("A", `${ROOT}/notes/a.md`)).toBe(`${ROOT}/notes/a.md`);
    // Switch to "NewTitle": already taken in this directory, so append a number
    expect(await backend.pathForTitle("NewTitle", `${ROOT}/notes/a.md`)).toBe(
      `${ROOT}/notes/NewTitle-2.md`,
    );
    // Keep the original subdirectory; don't move the file to the root
    expect(await backend.pathForTitle("Elsewhere", `${ROOT}/notes/a.md`)).toBe(
      `${ROOT}/notes/Elsewhere.md`,
    );
  });

  it("rename: the new path becomes the id, content unchanged", async () => {
    const disk = fakeDisk({ [`${ROOT}/a.md`]: { content: "# Old", modified: 1 } });
    const backend = createFileWorkspaceBackend(ROOT, disk.deps);

    await backend.rename(`${ROOT}/a.md`, `${ROOT}/NewName.md`);

    expect(disk.store.has(`${ROOT}/a.md`)).toBe(false);
    expect(disk.store.get(`${ROOT}/NewName.md`)?.content).toBe("# Old");
    const listed = await backend.listMeta();
    expect(listed.map((entry) => entry.path)).toEqual([`${ROOT}/NewName.md`]);
  });

  it("after rename, the new name can be created again immediately (no reservation leak)", async () => {
    const disk = fakeDisk({ [`${ROOT}/a.md`]: { content: "# A", modified: 1 } });
    const backend = createFileWorkspaceBackend(ROOT, disk.deps);

    const target = await backend.pathForTitle("B", `${ROOT}/a.md`);
    await backend.rename(`${ROOT}/a.md`, target);

    expect(await backend.newPath("B")).toBe(`${ROOT}/B-2.md`);
  });
});

describe("createSingleFileBackend", () => {
  it("exposes only the picked file to the workspace, writes pass through", async () => {
    const disk = fakeDisk();
    await disk.deps.write(`${ROOT}/keep.md`, "# Keep");
    await disk.deps.write(`${ROOT}/hidden.md`, "# Hidden");
    const backend = createSingleFileBackend(
      createFileWorkspaceBackend(ROOT, disk.deps),
      `${ROOT}/keep.md`,
    );

    const docs = await backend.load();
    expect(docs?.length).toBe(1);
    expect(docs?.[0].id).toBe(`${ROOT}/keep.md`);
    expect(docs?.[0].source).toBe("# Keep");
    expect((await backend.listMeta()).map((e) => e.path)).toEqual([`${ROOT}/keep.md`]);

    // Writes and renames go straight through by id.
    await backend.save({
      id: `${ROOT}/keep.md`,
      title: "Keep",
      source: "# Edited",
      // load() always sets savedSource to the on-disk content; a hand-written "" would make this
      // doc look externally modified even though nothing outside the app touched the file.
      savedSource: "# Keep",
      createdAt: 1,
      updatedAt: 1,
    });
    expect(disk.store.get(`${ROOT}/keep.md`)?.content).toBe("# Edited");
    await backend.rename(`${ROOT}/keep.md`, `${ROOT}/renamed.md`);
    expect(disk.store.has(`${ROOT}/hidden.md`)).toBe(true);
  });

  it("returns null when the picked file disappears (deleted externally)", async () => {
    const disk = fakeDisk();
    await disk.deps.write(`${ROOT}/gone.md`, "# Gone");
    const backend = createSingleFileBackend(
      createFileWorkspaceBackend(ROOT, disk.deps),
      `${ROOT}/gone.md`,
    );
    expect(await backend.load()).not.toBeNull();
    await disk.deps.trash(`${ROOT}/gone.md`, `${ROOT}/.vellink-trash`);
    expect(await backend.load()).toBeNull();
  });
});
