/** Modal surface of the composition root: settings and plugin installation. */

import { SettingsDialog } from "./SettingsDialog";
import type { Settings } from "../core/settings";
import type { ResolvedTheme, ThemePack } from "../core/theme-pack";
import type { PluginPackage } from "../core/plugin/package";
import type { PluginSettingField } from "../core/plugin/runtime";
import { PluginInstallHost } from "./PluginInstallHost";

interface Props {
  settingsOpen: boolean;
  settings: Settings;
  onSettings: (next: Settings) => void;
  onCloseSettings: () => void;
  themePacks: readonly ThemePack[];
  theme: ResolvedTheme;
  onImportThemePack: (pack: ThemePack) => void;
  onDeleteThemePack: (id: string) => void;
  onNotify: (message: string) => void;
  pluginFields: readonly PluginSettingField[];
  onPluginSetting: (pluginId: string, key: string, value: boolean | string | number) => void;
  installOpen: boolean;
  installedIds: readonly string[];
  onCloseInstall: () => void;
  onInstall: (pkg: PluginPackage) => Promise<void>;
}

export function AppDialogs(props: Props) {
  return (
    <>
      <SettingsDialog
        open={props.settingsOpen}
        settings={props.settings}
        onChange={props.onSettings}
        onClose={props.onCloseSettings}
        themePacks={props.themePacks}
        resolvedTheme={props.theme}
        onImportThemePack={props.onImportThemePack}
        onRemoveThemePack={props.onDeleteThemePack}
        onNotify={props.onNotify}
        pluginFields={props.pluginFields}
        onPluginSetting={props.onPluginSetting}
      />
      <PluginInstallHost
        open={props.installOpen}
        installedIds={props.installedIds}
        onClose={props.onCloseInstall}
        onInstall={props.onInstall}
        onNotify={props.onNotify}
      />
    </>
  );
}
