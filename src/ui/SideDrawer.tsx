import { useState } from "react";
import { Icon, type IconName } from "./Icon";
import { ServicePanel } from "./ServicePanel";
import { ErrorBoundary } from "./ErrorBoundary";
import { FaultProbe } from "./FaultProbe";
import { t } from "../i18n";
import type { PluginRuntime } from "../core/plugin/runtime";
import type { OutlineEntry } from "../core/outline";
import type { PluginInfo } from "./data";
import type { LinkOccurrence, LinkIndex } from "../core/links";
import type { DocSummary } from "../core/workspace";
import { GraphView } from "./GraphView";
import { DrawerGrip } from "./DrawerGrip";
import { PluginViews } from "./PluginViews";
import { ServiceGuide } from "./ServiceGuide";

export type PanelTab = "outline" | "plugins" | "ai" | "graph";

interface Props {
  tab: PanelTab;
  collapsed: boolean;
  onTabChange: (t: PanelTab) => void;
  outline: OutlineEntry[];
  onJump: (offset: number) => void;
  onReorderOutline?: (fromId: string, toId: string) => boolean;
  /** Real wiki-link data for the graph tab. */
  linkIndex: LinkIndex;
  docSummaries: readonly DocSummary[];
  backlinks: LinkOccurrence[];
  outgoing: LinkOccurrence[];
  unresolved: string[];
  /** Open a document by id, optionally at a source offset. */
  onOpenDoc: (id: string, offset?: number) => void;
  activeDocId: string | null;
  plugins: PluginInfo[];
  pluginErrors?: string[];
  onTogglePlugin: (id: string) => void;
  runtime: PluginRuntime | null;
  notify: (message: string) => void;
  /** Ids of user-installed bundles (built-ins cannot be uninstalled). */
  installedIds: readonly string[];
  onInstallPlugin: () => void;
  onUninstallPlugin: (id: string) => void;
  onRunCommand: (id: string) => void;
  viewsVersion: number;
  getLibraryDocs?: () => Array<{ id: string; title: string; source: string }>;
  onOpenMatch?: (docId: string, offset: number, length: number) => void;
}

const TABS: { id: PanelTab; labelKey: string }[] = [
  { id: "outline", labelKey: "tab.outline" },
  { id: "plugins", labelKey: "tab.plugins" },
  { id: "ai", labelKey: "tab.ai" },
  { id: "graph", labelKey: "tab.graph" },
];

export function SideDrawer({
  tab,
  collapsed,
  onTabChange,
  outline,
  onJump,
  onReorderOutline,
  backlinks,
  outgoing,
  unresolved,
  onOpenDoc,
  activeDocId,
  linkIndex,
  docSummaries,
  plugins,
  pluginErrors = [],
  onTogglePlugin,
  runtime,
  notify,
  installedIds,
  onInstallPlugin,
  onUninstallPlugin,
  onRunCommand,
  viewsVersion,
  getLibraryDocs,
  onOpenMatch,
}: Props) {
  const [dragOutlineId, setDragOutlineId] = useState<string | null>(null);
  const [graphDepth, setGraphDepth] = useState<1 | 2>(1);
  const [hideUnresolved, setHideUnresolved] = useState(false);
  return (
    <aside
      className={`drawer right ${collapsed ? "closed" : ""}`}
      aria-label={t("drawer.sidePanel")}
      aria-hidden={collapsed}
    >
      {!collapsed && <DrawerGrip side="right" label={t("drawer.sidePanel")} />}
      <div className="tabs" role="tablist">
        {TABS.map((item) => (
          <button
            key={item.id}
            className={`tab ${tab === item.id ? "on" : ""}`}
            onClick={() => onTabChange(item.id)}
            role="tab"
            aria-selected={tab === item.id}
          >
            {t(item.labelKey)}
          </button>
        ))}
      </div>

      <div className={`panel ${tab === "outline" ? "on" : ""}`}>
        {outline.length === 0 && <div className="panel-empty">{t("outline.empty")}</div>}
        {outline.map((item) => (
          <button
            key={item.id}
            className={`outline-item lv${item.level}`}
            draggable={Boolean(onReorderOutline)}
            onDragStart={() => setDragOutlineId(item.id)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              if (dragOutlineId) onReorderOutline?.(dragOutlineId, item.id);
              setDragOutlineId(null);
            }}
            onDragEnd={() => setDragOutlineId(null)}
            onClick={() => onJump(item.offset)}
            title={item.label}
          >
            <span className="bar" />
            {item.label}
          </button>
        ))}
      </div>

      <div className={`panel ${tab === "plugins" ? "on" : ""}`}>
        <ServiceGuide kind="plugin" />
        {pluginErrors.map((error) => (
          <div key={error} className="plugin-error" title={error}>
            ⚠ {error}
          </div>
        ))}
        {plugins.length === 0 && pluginErrors.length === 0 && (
          <div className="plugin-empty">{t("plugins.loading")}</div>
        )}
        {plugins.map((p) => (
          // One boundary per plugin card: a broken plugin panel degrades to its own card and the
          // other plugins (and the rest of the drawer) keep working. Wildcard-aware, so the
          // diagnostics self-check can crash "whichever panel renders first".
          <ErrorBoundary key={p.id} name={`plugin:${p.id}`} title={p.name} variant="inline">
            <FaultProbe slot={`plugin:${p.id}`} any />
            <div className="plugin-card">
              <div className="plugin-top">
                <div className={`plugin-ico ${p.tone}`}>
                  <Icon name={p.icon as IconName} />
                </div>
                <span className="plugin-name">{p.name}</span>
                <button
                  className={`toggle ${p.enabled ? "on" : ""}`}
                  onClick={() => onTogglePlugin(p.id)}
                  aria-label={t(p.enabled ? "plugins.disable" : "plugins.enable", { name: p.name })}
                  aria-pressed={p.enabled}
                />
              </div>
              <div className="plugin-desc">{p.desc}</div>
              <span className="plugin-tag">{p.tag}</span>
            </div>
            {installedIds.includes(p.id) && (
              <button
                className="plugin-uninstall"
                onClick={() => onUninstallPlugin(p.id)}
                aria-label={t("plugins.uninstall", { name: p.name })}
              >
                <Icon name="trash" /> {t("plugins.uninstallShort")}
              </button>
            )}
          </ErrorBoundary>
        ))}
        <button className="plugin-install" onClick={onInstallPlugin}>
          <Icon name="plus" /> {t("plugins.installHint")}
        </button>
        <PluginViews runtime={runtime} version={viewsVersion} onRunCommand={onRunCommand} />
      </div>

      <div className={`panel ${tab === "ai" ? "on" : ""}`}>
        <ErrorBoundary name="plugin:services" title={t("tab.ai")} variant="block">
          <ServicePanel
            runtime={runtime}
            notify={notify}
            getLibraryDocs={getLibraryDocs}
            onOpenMatch={onOpenMatch}
          />
        </ErrorBoundary>
      </div>

      <div className={`panel ${tab === "graph" ? "on" : ""}`}>
        <div className="graph-controls">
          <span className="link-section-head">{t("graph.localTitle")}</span>
          <button
            className={`btn ${graphDepth === 1 ? "primary" : ""}`}
            onClick={() => setGraphDepth(1)}
          >
            {t("graph.depth1")}
          </button>
          <button
            className={`btn ${graphDepth === 2 ? "primary" : ""}`}
            onClick={() => setGraphDepth(2)}
          >
            {t("graph.depth2")}
          </button>
          <label className="graph-toggle">
            <input
              type="checkbox"
              checked={hideUnresolved}
              onChange={(e) => setHideUnresolved(e.target.checked)}
            />
            {t("graph.hideUnresolved")}
          </label>
        </div>
        <GraphView
          index={linkIndex}
          focusId={activeDocId ?? ""}
          docs={docSummaries.map((doc) => ({ id: doc.id, title: doc.title }))}
          depth={graphDepth}
          hideUnresolved={hideUnresolved}
          onOpen={onOpenDoc}
        />
        <div className="link-section">
          <div className="link-section-head">
            {t("graph.backlinks")} <span className="link-count">{backlinks.length}</span>
          </div>
          {backlinks.length === 0 && <div className="panel-empty">{t("graph.noBacklinks")}</div>}
          {backlinks.map((link, index) => (
            <button
              key={`${link.fromId}-${link.offset}-${index}`}
              className="link-item"
              onClick={() => onOpenDoc(link.fromId, link.offset)}
              title={`${link.fromTitle} → [[${link.target}]]`}
            >
              <Icon name="left" />
              <span className="link-item-text">{link.fromTitle}</span>
              {link.anchor && <span className="link-anchor">#{link.anchor}</span>}
              {link.embed && <span className="link-anchor">!</span>}
            </button>
          ))}
        </div>

        <div className="link-section">
          <div className="link-section-head">
            {t("graph.outgoing")} <span className="link-count">{outgoing.length}</span>
          </div>
          {outgoing.length === 0 && <div className="panel-empty">{t("graph.noOutgoing")}</div>}
          {outgoing.map((link, index) => (
            <button
              key={`${link.target}-${link.offset}-${index}`}
              className="link-item"
              onClick={() => onOpenDoc(link.target)}
              title={`[[${link.target}]]`}
            >
              <Icon name="right" />
              <span className="link-item-text">{link.target}</span>
              {link.anchor && <span className="link-anchor">#{link.anchor}</span>}
            </button>
          ))}
        </div>

        {unresolved.length > 0 && (
          <div className="link-section">
            <div className="link-section-head">
              {t("graph.unresolved")} <span className="link-count">{unresolved.length}</span>
            </div>
            {unresolved.map((target) => (
              <div key={target} className="link-item link-unresolved" title={target}>
                <Icon name="right" />
                <span className="link-item-text">{target}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
