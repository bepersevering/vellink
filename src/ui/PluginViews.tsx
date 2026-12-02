/** Host-rendered plugin views: declared layouts filled with plain text from plugin modules. */

import { useEffect, useState } from "react";
import { t } from "../i18n";
import type { PluginRuntime, PluginViewContent } from "../core/plugin/runtime";

interface Props {
  runtime: PluginRuntime | null;
  /** Bump to re-render views after settings or document changes. */
  version: number;
  onRunCommand: (id: string) => void;
}

export function PluginViews({ runtime, version, onRunCommand }: Props) {
  const [contents, setContents] = useState<Record<string, PluginViewContent>>({});
  const views = (runtime?.listViews() ?? []).filter((view) => view.location === "rightDrawer");

  useEffect(() => {
    let disposed = false;
    if (!runtime) return;
    for (const view of views) {
      void runtime.renderView(view.id).then((content) => {
        if (!disposed) setContents((prev) => ({ ...prev, [view.id]: content }));
      });
    }
    return () => {
      disposed = true;
    };
    // `views` is derived from the same runtime state; `version` is the explicit refresh signal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runtime, version, views.map((v) => v.id).join("|")]);

  if (views.length === 0) return null;
  void onRunCommand;
  return (
    <div className="plugin-views">
      {views.map((view) => {
        const content = contents[view.id];
        return (
          <section className="plugin-view" key={view.id} data-plugin-view={view.id}>
            <div className="link-section-head">{content?.title ?? view.title}</div>
            {!content && <div className="panel-empty">{t("plugins.viewLoading")}</div>}
            {content?.lines.map((line, index) => (
              <div className="plugin-view-line" key={`${view.id}-${index}`}>
                {line}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
