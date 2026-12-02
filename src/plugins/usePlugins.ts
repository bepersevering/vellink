/**
 * Plugin runtime startup, summaries and palette contributions.
 *
 * Extracted by A4 from the old 2150-line App: this hook owns the state it mutates through the
 * shared model, and nothing outside its return object should reach into its effects.
 */

import { useEffect, useMemo } from "react";
import { t } from "../i18n";
import { globalContributions } from "../core/plugin/contributions";
import type { PluginRuntime } from "../core/plugin/runtime";
import type { ThemePack } from "../core/theme-pack";
import { createPluginRuntime, persistPluginEnabled } from "./loader";
import { createLocalCredentialStore } from "../core/vfs/credentials";
import { commands as commandItems, type PluginInfo } from "../ui/data";
import { loadRecents, type AppModel } from "../ui/app/model";

/**
 * A theme contribution stays registered while a plugin is disabled (so a selection can return
 * when it is enabled again), but only enabled plugins are allowed to change the screen.
 */
export function enabledPluginThemes(runtime: PluginRuntime): ThemePack[] {
  const enabled = new Set(
    runtime
      .list()
      .filter((plugin) => plugin.enabled)
      .map((plugin) => plugin.id),
  );
  return runtime
    .listContributions<ThemePack>("themes")
    .filter((contribution) => enabled.has(contribution.pluginId))
    .map((contribution) => contribution.value);
}

export function usePlugins(app: AppModel) {
  const { pluginSummaries, setPluginSummaries, setPluginErrors, setPluginPacks } = app;
  const { locale, activeStoreRef, runtimeRef, setRuntimeReady, showToast } = app;

  /* ------------------------------ Plugins ------------------------------ */

  useEffect(() => {
    let disposed = false;
    void createPluginRuntime({
      contributions: globalContributions,
      getStore: () => activeStoreRef.current,
      notify: showToast,
      credentialStore: createLocalCredentialStore(),
    }).then(({ runtime, errors }) => {
      // The runtime is an app-level singleton: don't dispose it in StrictMode's first cleanup,
      // or the second mount would get an already-disposed instance.
      if (disposed) return;
      runtimeRef.current = runtime;
      setRuntimeReady(runtime);
      setPluginSummaries(runtime.list());
      setPluginPacks(enabledPluginThemes(runtime));
      setPluginErrors(errors.map((error) => `${error.path}: ${error.message}`));
    });
    return () => {
      disposed = true;
    };
  }, [showToast]);

  const plugins = useMemo<PluginInfo[]>(
    () =>
      pluginSummaries.map((plugin, index) => ({
        id: plugin.id,
        name: plugin.name,
        desc:
          plugin.error ??
          plugin.description ??
          (plugin.active ? t("plugins.activated") : t("plugins.installedInactive")),
        tag: t("plugins.tagLine", {
          version: plugin.version,
          commands: plugin.commands.length,
          views: plugin.views.length,
        }),
        icon: (["folder", "ai", "chart"] as const)[index % 3],
        tone: (["i1", "i2", "i3"] as const)[index % 3],
        enabled: plugin.enabled,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-resolve copy when the locale changes
    [pluginSummaries, locale],
  );

  const paletteCommands = useMemo(
    () => [
      ...commandItems,
      ...loadRecents().map((entry) => ({
        id: `recent:${entry.path}`,
        label: entry.name,
        icon: entry.kind === "file" ? ("file" as const) : ("folder" as const),
        group: t("group.recents"),
        action: `open-recent:${entry.kind}:${entry.path}`,
      })),
      ...pluginSummaries.flatMap((plugin) =>
        plugin.commands.map((command) => ({
          id: command.command,
          label: command.title,
          icon: "edit" as const,
          group: t("group.plugins", { name: plugin.name }),
          action: `plugin:${command.command}`,
        })),
      ),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-resolve copy when the locale changes
    [pluginSummaries, locale],
  );

  const togglePlugin = async (id: string) => {
    const runtime = runtimeRef.current;
    const plugin = runtime?.get(id);
    if (!runtime || !plugin) return;
    const next = !plugin.enabled;
    await runtime.setEnabled(id, next);
    persistPluginEnabled(id, next);
    setPluginSummaries(runtime.list());
    setPluginPacks(enabledPluginThemes(runtime));
    showToast(t(next ? "toast.pluginEnabled" : "toast.pluginDisabled", { name: plugin.name }));
  };

  return { plugins, paletteCommands, togglePlugin };
}
