/**
 * Build a folder tree from flat document items (desktop file backend).
 *
 * Doc ids are absolute file paths; the tree is derived from the path relative to the
 * workspace root, so folders exist implicitly (a folder vanishes when it holds no docs).
 * Pure logic — the FileDrawer owns rendering, collapse state and move operations.
 */

export interface TreeDoc {
  id: string;
  uid: string;
  title: string;
  dirty: boolean;
  fileName?: string;
}

export interface TreeFolder {
  type: "folder";
  /** Folder name (last path segment). */
  name: string;
  /** Path relative to the workspace root; "" is the root itself. */
  rel: string;
  children: TreeNode[];
}

export interface TreeDocNode {
  type: "doc";
  name: string;
  doc: TreeDoc;
  /** Folder path relative to the workspace root that holds this doc ("" = root). */
  rel: string;
}

export type TreeNode = TreeFolder | TreeDocNode;

/** Strip the workspace root prefix from an absolute path; "" means the root itself. */
export function relDirOf(id: string, rootDir: string | null): string {
  if (!rootDir) return "";
  const normRoot = rootDir.replace(/[\\/]+$/, "");
  if (id === normRoot) return "";
  const prefix = `${normRoot}/`;
  if (!id.startsWith(prefix)) return "";
  const rel = id.slice(prefix.length);
  const slash = rel.lastIndexOf("/");
  return slash === -1 ? "" : rel.slice(0, slash);
}

function nameOf(id: string, doc: TreeDoc): string {
  const base = id.split(/[\\/]/).filter(Boolean).pop() ?? "";
  return base || doc.title;
}

/** Locale-aware name compare, digits sorted naturally (notes2 before notes10). */
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/**
 * Build the tree. Folders sort before docs, each alphabetically.
 * `rootDir === null` (browser backend) yields a single flat list of doc nodes at the root.
 */
export function buildFileTree(items: TreeDoc[], rootDir: string | null): TreeNode[] {
  const root: TreeFolder = { type: "folder", name: "", rel: "", children: [] };
  for (const doc of items) {
    const rel = relDirOf(doc.id, rootDir);
    const segments = rel ? rel.split("/") : [];
    let cursor = root;
    for (const segment of segments) {
      const relSoFar = cursor.rel ? `${cursor.rel}/${segment}` : segment;
      let next = cursor.children.find(
        (child): child is TreeFolder => child.type === "folder" && child.name === segment,
      );
      if (!next) {
        next = { type: "folder", name: segment, rel: relSoFar, children: [] };
        cursor.children.push(next);
      }
      cursor = next;
    }
    cursor.children.push({
      type: "doc",
      name: nameOf(doc.id, doc),
      doc,
      rel: cursor.rel,
    });
  }

  const sort = (node: TreeFolder) => {
    const folders = node.children
      .filter((c): c is TreeFolder => c.type === "folder")
      .sort((a, b) => byName(a.name, b.name));
    const docs = node.children
      .filter((c): c is TreeDocNode => c.type === "doc")
      .sort((a, b) => byName(a.name, b.name));
    node.children = [...folders, ...docs];
    for (const folder of folders) sort(folder);
  };
  sort(root);
  return root.children;
}
