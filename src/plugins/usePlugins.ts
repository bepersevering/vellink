/**
 * Plugin runtime startup, summaries and palette contributions.
 *
 * Extracted by A4 from the old 2150-line App: this hook owns the state it mutates through the
 * shared model, and nothing outside its return object should reach into its effects.
 */

import { useEffect, useMemo, useState } from "react";
import { t } from "../i18n";
import type { PluginPackage } from "../core/plugin/package";
import type { PluginRuntime, PluginSettingField } from "../core/plugin/runtime";
import type { ThemePack } from "../core/theme-pack";
import { loadInstalled } from "../core/plugin/installed";
import { persistPluginEnabled } from "../core/plugin/enabled";
import { createPluginRuntime } from "./loader";
import { installPluginPackage, uninstallPlugin } from "./install";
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
  const { locale, runtimeRef, setRuntimeReady, showToast } = app;
  const [installOpen, setInstallOpen] = useState(false);
  const [installedIds, setInstalledIds] = useState<string[]>(() =>
    loadInstalled().map((item) => item.id),
  );
  const [settingFields, setSettingFields] = useState<PluginSettingField[]>([]);
  const [viewsVersion, setViewsVersion] = useState(0);

  /* ------------------------------ Plugins ------------------------------ */

  useEffect(() => {
    let disposed = false;
    void createPluginRuntime(app.runtimeConfig).then(({ runtime, errors }) => {
      // The runtime is an app-level singleton: don't dispose it in StrictMode's first cleanup,
      // or the second mount would get an already-disposed instance.
      if (disposed) return;
      runtimeRef.current = runtime;
      setRuntimeReady(runtime);
      setPluginSummaries(runtime.list());
      setPluginPacks(enabledPluginThemes(runtime));
      setPluginErrors(errors.map((error) => `${error.path}: ${error.message}`));
      setSettingFields(runtime.listSettingFields());
      setViewsVersion((version) => version + 1);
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
      ...pluginSummaries.flatMap((plugin) => {
        // A plugin that declares menus opts into explicit placement: only commands listed under
        // commandPalette appear here. Without a declaration, every command stays visible for
        // backwards compatibility with plugins written before menus existed.
        const declared = plugin.menus.find((menu) => menu.location === "commandPalette");
        const allowed = declared ? new Set(declared.commands) : undefined;
        return plugin.commands
          .filter((command) => !allowed || allowed.has(command.command))
          .map((command) => ({
            id: command.command,
            label: command.title,
            icon: "edit" as const,
            group: t("group.plugins", { name: plugin.name }),
            action: `plugin:${command.command}`,
          }));
      }),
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
    setViewsVersion((version) => version + 1);
    showToast(t(next ? "toast.pluginEnabled" : "toast.pluginDisabled", { name: plugin.name }));
  };

  const install = async (pkg: PluginPackage) => {
    const runtime = runtimeRef.current;
    if (!runtime) throw new Error(t("toast.pluginNotReady"));
    await installPluginPackage(runtime, pkg.archive);
    setPluginSummaries(runtime.list());
    setSettingFields(runtime.listSettingFields());
    setInstalledIds(loadInstalled().map((item) => item.id));
    setViewsVersion((version) => version + 1);
  };

  const remove = async (id: string) => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    await uninstallPlugin(runtime, id);
    setPluginSummaries(runtime.list());
    setSettingFields(runtime.listSettingFields());
    setInstalledIds(loadInstalled().map((item) => item.id));
    setViewsVersion((version) => version + 1);
    showToast(t("toast.pluginUninstalled", { name: id }));
  };

  const changeSetting = (pluginId: string, key: string, value: boolean | string | number) => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    runtime.setSetting(pluginId, key, value);
    setSettingFields(runtime.listSettingFields());
    setViewsVersion((version) => version + 1);
  };

  return {
    plugins,
    paletteCommands,
    togglePlugin,
    installOpen,
    setInstallOpen,
    installedIds,
    install,
    remove,
    settingFields,
    changeSetting,
    viewsVersion,
  };
}
