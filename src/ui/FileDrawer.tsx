import { useEffect, useMemo, useRef, useState } from "react";
import { storage } from "../core/persist";
import { Icon } from "./Icon";
import { t } from "../i18n";
import { buildFileTree, type TreeNode } from "../core/file-tree";
import { DrawerGrip } from "./DrawerGrip";
import type { TagNode } from "../core/tags";

export interface FileItem {
  id: string;
  /** 稳定标识：改名后 id（路径）会变，uid 不变，用它做 React key。 */
  uid: string;
  title: string;
  dirty: boolean;
  /** 磁盘上的文件名（文件后端才有）：改标题会跟着重命名，摆在 tooltip 里可核对。 */
  fileName?: string;
}

interface Props {
  docs: FileItem[];
  activeId: string | null;
  collapsed: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onImport: () => void;
  onImportRich: () => void;
  onDelete: (id: string) => void | Promise<void>;
  /** 拖拽重排；不传时行不可拖（桌面端文件树顺序由磁盘决定）。 */
  onReorder?: (ids: string[]) => void;
  /** 桌面端的工作区目录；浏览器版为 null（不显示目录条，列表平铺）。 */
  workspaceDir?: string | null;
  onOpenFolder?: () => void;
  onRevealFolder?: () => void;
  /** 在某个文件夹里新建文档（绝对目录路径）；仅桌面树模式有值。 */
  onNewInFolder?: (dir: string) => void;
  /** 把文档移动到目标文件夹（绝对目录路径）；仅桌面树模式有值。 */
  onMoveDoc?: (id: string, targetDir: string) => void;
  /** 删除整个文件夹（移入回收站）；仅桌面树模式有值。 */
  onDeleteFolder?: (dir: string) => void;
  /** 层级标签树（按文档数排序）。 */
  tags?: TagNode[];
  /** 当前生效的标签筛选；null 表示不筛选。 */
  activeTag?: string | null;
  onPickTag?: (tag: string | null) => void;
}

function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/**
 * 左抽屉：真实文档列表。
 *
 * 删除做二次确认（第一次点击变成红色对勾，3 秒内再点才真删），
 * 避免误触把唯一一份没同步的稿子删掉。
 *
 * 桌面端多一条目录栏：点目录名换工作区，右侧按钮在文件管理器里定位，
 * 让「文档到底存在哪」这件事始终可见。
 */
export function FileDrawer({
  docs,
  activeId,
  collapsed,
  onSelect,
  onNew,
  onImport,
  onImportRich,
  onDelete,
  onReorder,
  workspaceDir = null,
  onOpenFolder,
  onRevealFolder,
  onNewInFolder,
  onMoveDoc,
  onDeleteFolder,
  tags = [],
  activeTag = null,
  onPickTag,
}: Props) {
  /** 左抽屉两种视图：文件树 / 标签面板。 */
  const [view, setView] = useState<"files" | "tags">("files");
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  /** 两步确认中的文件夹（rel 路径）：与文档删除同一套防误触机制。 */
  const [pendingDirDelete, setPendingDirDelete] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const dragIdRef = useRef<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  /** 折叠的文件夹（rel 路径集合），经持久化端口保存。 */
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => {
    try {
      const raw = JSON.parse(storage.get("vellink-tree-collapsed:v1") ?? "[]");
      return new Set(
        Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [],
      );
    } catch {
      return new Set();
    }
  });

  /**
   * 文件树结构。必须在组件顶层无条件调用：renderTree 只在桌面端（workspaceDir
   * 非空）才被调用，若把 useMemo 放在里面，桌面端首帧（workspaceDir 尚未解析，
   * 走 renderFlat）与第二帧的 Hook 数量不一致，触发 React error #310 直接崩掉
   * 整个窗口（浏览器版 workspaceDir 恒为 null，永远不会走到这条路径，故只在
   * 桌面安装版复现）。
   */
  const fileTree = useMemo(() => buildFileTree(docs, workspaceDir), [docs, workspaceDir]);

  const toggleDir = (rel: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(rel)) next.delete(rel);
      else next.add(rel);
      // Private mode / quota: the port keeps this session's tree state in memory.
      storage.set("vellink-tree-collapsed:v1", JSON.stringify([...next]));
      return next;
    });
  };

  const dropOn = (targetId: string) => {
    // 用 ref 而不是 state：dragstart 的 setDragId 是异步的，同一轮 drop
    // 读 state 会拿到旧值，导致拖拽静默失效。
    const source = dragIdRef.current;
    if (!source || source === targetId || !onReorder) return;
    const ids = docs.map((doc) => doc.id);
    const from = ids.indexOf(source);
    const to = ids.indexOf(targetId);
    if (from === -1 || to === -1) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    onReorder(ids);
    dragIdRef.current = null;
    setDragId(null);
    setOverId(null);
  };

  /** 树模式拖放：把拖起的文档移动到目标文件夹（绝对路径）。 */
  const moveTo = (targetDir: string) => {
    const source = dragIdRef.current;
    if (!source || !onMoveDoc) return;
    dragIdRef.current = null;
    setDragId(null);
    setOverId(null);
    onMoveDoc(source, targetDir);
  };

  useEffect(() => {
    if (!pendingDelete && !pendingDirDelete) return;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setPendingDelete(null);
      setPendingDirDelete(null);
    }, 3000);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [pendingDelete, pendingDirDelete]);

  const requestDelete = (id: string) => {
    if (pendingDelete === id) {
      setPendingDelete(null);
      onDelete(id);
      return;
    }
    setPendingDelete(id);
  };

  /** 文件夹删除的两步确认：第一次点变红，3 秒内再点才真删。 */
  const requestDirDelete = (rel: string, absDir: string) => {
    if (pendingDirDelete === rel) {
      setPendingDirDelete(null);
      onDeleteFolder?.(absDir);
      return;
    }
    setPendingDirDelete(rel);
  };

  return (
    <aside
      className={`drawer left ${collapsed ? "closed" : ""}`}
      aria-label={t("drawer.fileTree")}
      aria-hidden={collapsed}
    >
      {!collapsed && <DrawerGrip side="left" label={t("drawer.fileTree")} />}
      <div className="drawer-head">
        <span className="drawer-title">{t("drawer.files")}</span>
        <button
          className="icon-btn"
          title={t("drawer.importDocs")}
          aria-label={t("drawer.importDocs")}
          onClick={onImport}
        >
          <Icon name="up" />
        </button>
        <button
          className="icon-btn"
          title={t("drawer.importRich")}
          aria-label={t("drawer.importRich")}
          onClick={onImportRich}
        >
          <Icon name="file" />
        </button>
        <button
          className="icon-btn"
          title={t("drawer.newDoc")}
          aria-label={t("drawer.newDoc")}
          onClick={onNew}
        >
          <Icon name="plus" />
        </button>
      </div>
      <div className="drawer-seg" role="tablist">
        <button
          className={`seg ${view === "files" ? "on" : ""}`}
          role="tab"
          aria-selected={view === "files"}
          onClick={() => setView("files")}
        >
          {t("tags.files")}
        </button>
        <button
          className={`seg ${view === "tags" ? "on" : ""}`}
          role="tab"
          aria-selected={view === "tags"}
          onClick={() => setView("tags")}
        >
          {t("tags.tab")}
        </button>
      </div>
      {activeTag && view === "files" && (
        <div className="tag-filter">
          <span className="tag-filter-name">#{activeTag}</span>
          <button
            className="icon-btn"
            title={t("tags.clearFilter")}
            aria-label={t("tags.clearFilter")}
            onClick={() => onPickTag?.(null)}
          >
            <Icon name="close" />
          </button>
        </div>
      )}
      {workspaceDir && (
        <div className="workspace-bar">
          <button
            className="workspace-path"
            title={`${t("drawer.openFolder")}\n${workspaceDir}`}
            onClick={onOpenFolder}
          >
            <Icon name="folder" />
            <span className="workspace-name">{folderName(workspaceDir)}</span>
          </button>
          <button
            className="icon-btn"
            title={t("drawer.revealFolder")}
            aria-label={t("drawer.revealFolder")}
            onClick={onRevealFolder}
          >
            <Icon name="external" />
          </button>
        </div>
      )}
      {view === "tags" ? (
        <div className="tree tag-tree">{renderTags()}</div>
      ) : (
        <div
          className={`tree ${overId === ":root:" ? "drop-root" : ""}`}
          onDragOver={(e) => {
            // Only the free space between rows is a root-drop target; rows handle their own.
            if (!dragIdRef.current || !onMoveDoc) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setOverId(":root:");
          }}
          onDrop={(e) => {
            if (overId !== ":root:") return;
            e.preventDefault();
            moveTo(workspaceDir ?? "");
          }}
          onDragEnd={() => {
            dragIdRef.current = null;
            setDragId(null);
            setOverId(null);
          }}
        >
          {workspaceDir ? renderTree() : renderFlat()}
          {docs.length === 0 && <div className="tree-empty">{t("drawer.empty")}</div>}
        </div>
      )}
    </aside>
  );

  /** 标签面板：层级缩进 + 计数；点击即筛选文件树。 */
  function renderTags() {
    if (tags.length === 0) return <div className="tree-empty">{t("tags.empty")}</div>;
    return (
      <>
        <button
          className={`tag-row ${activeTag === null ? "on" : ""}`}
          onClick={() => {
            onPickTag?.(null);
            setView("files");
          }}
        >
          <span className="tag-name">{t("tags.all")}</span>
        </button>
        {tags.map((node) => renderTagNode(node))}
      </>
    );
  }

  function renderTagNode(node: TagNode) {
    return (
      <div key={node.tag}>
        <button
          className={`tag-row ${activeTag === node.tag ? "on" : ""}`}
          style={{ paddingLeft: `${10 + node.depth * 14}px` }}
          title={`#${node.tag}`}
          onClick={() => {
            const next = activeTag === node.tag ? null : node.tag;
            onPickTag?.(next);
            if (next) setView("files");
          }}
        >
          <span className="tag-hash">#</span>
          <span className="tag-name">{node.name}</span>
          <span className="tag-count">{node.count}</span>
        </button>
        {node.children.map((child) => renderTagNode(child))}
      </div>
    );
  }

  /** 桌面树模式：按工作区目录分层的真实文件夹树（树结构已在组件顶层 useMemo）。 */
  function renderTree() {
    const tree = fileTree;
    const hasFolders = tree.some((node) => node.type === "folder");
    return (
      <>
        {hasFolders && (
          <div
            className={`tree-row root-row ${overId === ":root:" ? "over" : ""}`}
            onDragOver={(e) => {
              if (!dragIdRef.current || !onMoveDoc) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = "move";
              setOverId(":root:");
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              moveTo(workspaceDir ?? "");
            }}
          >
            <Icon name="folder" />
            <span className="tree-label">{t("drawer.rootFolder")}</span>
          </div>
        )}
        {tree.map((node) => renderNode(node, 0))}
      </>
    );
  }

  function renderNode(node: TreeNode, depth: number) {
    if (node.type === "folder") {
      const absDir = `${(workspaceDir ?? "").replace(/[\\/]+$/, "")}/${node.rel}`;
      const isCollapsed = collapsedDirs.has(node.rel);
      const dropKey = `dir:${node.rel}`;
      const pending = pendingDirDelete === node.rel;
      return (
        <div key={`dir:${node.rel}`}>
          <div
            className={`tree-row dir-row ${overId === dropKey ? "over" : ""} ${pending ? "pending" : ""}`}
            style={{ paddingLeft: `${12 + depth * 14}px` }}
            role="button"
            tabIndex={0}
            onDragOver={(e) => {
              if (!dragIdRef.current || !onMoveDoc) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = "move";
              setOverId(dropKey);
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              moveTo(absDir);
            }}
            onClick={() => {
              // 确认状态下点击行等于取消确认，不切换折叠
              if (pendingDirDelete === node.rel) setPendingDirDelete(null);
              else toggleDir(node.rel);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                toggleDir(node.rel);
              }
            }}
          >
            <span className={`dir-chevron ${isCollapsed ? "" : "open"}`}>
              <Icon name="chevron" />
            </span>
            <Icon name="folder" />
            <span className="tree-label" title={node.rel}>
              {node.name}
            </span>
            {onNewInFolder && (
              <button
                className="doc-del dir-new"
                title={t("drawer.newInFolder", { folder: node.name })}
                aria-label={t("drawer.newInFolder", { folder: node.name })}
                onClick={(e) => {
                  e.stopPropagation();
                  onNewInFolder(absDir);
                }}
              >
                <Icon name="plus" />
              </button>
            )}
            {onDeleteFolder && (
              <button
                className={`doc-del dir-del ${pending ? "confirm" : ""}`}
                title={
                  pending
                    ? t("drawer.confirmDeleteFolder", { name: node.name })
                    : t("drawer.deleteFolder", { name: node.name })
                }
                aria-label={
                  pending
                    ? t("drawer.confirmDeleteFolder", { name: node.name })
                    : t("drawer.deleteFolder", { name: node.name })
                }
                onClick={(e) => {
                  e.stopPropagation();
                  requestDirDelete(node.rel, absDir);
                }}
              >
                <Icon name={pending ? "check" : "close"} />
              </button>
            )}
          </div>
          {!isCollapsed && node.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }
    return renderDocRow(node.doc, depth);
  }

  function renderDocRow(doc: FileItem, depth = 0) {
    const active = doc.id === activeId;
    const pending = pendingDelete === doc.id;
    const dropKey = `doc:${doc.uid}`;
    return (
      <div
        key={doc.uid || doc.id}
        className={`tree-row doc-row ${active ? "active" : ""} ${pending ? "pending" : ""} ${dragId === doc.id ? "dragging" : ""} ${overId === dropKey ? "over" : ""}`}
        style={workspaceDir ? { paddingLeft: `${12 + depth * 14}px` } : undefined}
        draggable
        onDragStart={(e) => {
          dragIdRef.current = doc.id;
          setDragId(doc.id);
          e.dataTransfer.effectAllowed = "move";
        }}
        onDragEnd={() => {
          dragIdRef.current = null;
          setDragId(null);
          setOverId(null);
        }}
        onDragOver={(e) => {
          if (!dragIdRef.current) return;
          if (onMoveDoc) {
            // Tree mode: dropping onto a doc row moves into that doc's folder.
            if (dragIdRef.current === doc.id) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = "move";
            setOverId(dropKey);
          } else {
            // Flat mode: original reorder semantics need the default-allowed drop.
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setOverId(dropKey);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (onMoveDoc) {
            moveTo(relOfDoc(doc));
            return;
          }
          dropOn(doc.id);
        }}
        onClick={() => onSelect(doc.id)}
        role="button"
        tabIndex={0}
        aria-current={active}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(doc.id);
          }
        }}
      >
        <span className="filedot" />
        <span
          className="tree-label"
          title={doc.fileName ? `${doc.title}\n${doc.fileName}` : doc.title}
        >
          {doc.title}
        </span>
        {doc.dirty && <span className="dirty-dot" title={t("drawer.unsaved")} />}
        <button
          className={`doc-del ${pending ? "confirm" : ""}`}
          title={pending ? t("drawer.confirmDelete") : t("drawer.deleteDoc", { name: doc.title })}
          aria-label={
            pending ? t("drawer.confirmDelete") : t("drawer.deleteDoc", { name: doc.title })
          }
          onClick={(e) => {
            e.stopPropagation();
            requestDelete(doc.id);
          }}
        >
          <Icon name={pending ? "check" : "close"} />
        </button>
      </div>
    );
  }

  function relOfDoc(doc: FileItem): string {
    if (!workspaceDir) return "";
    const normRoot = workspaceDir.replace(/[\\/]+$/, "");
    if (!doc.id.startsWith(normRoot)) return "";
    const rel = doc.id.slice(normRoot.length + 1);
    const slash = rel.lastIndexOf("/");
    return slash === -1 ? "" : rel.slice(0, slash);
  }

  /** 浏览器平铺模式：保持原有拖拽排序行为。 */
  function renderFlat() {
    return docs.map((doc) => renderDocRow(doc));
  }
}
