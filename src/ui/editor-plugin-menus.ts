/** Plugin commands declared for the editor right-click menu. */

import { t } from "../i18n";
import type { ContextMenuGroup } from "./ContextMenu";

interface MenuValue {
  location: string;
  commands: string[];
}

interface CommandValue {
  command: string;
  title: string;
}

interface ContributionLike<T> {
  pluginId: string;
  value: T;
}

interface RegistryLike {
  list<T>(kind: "menus" | "commands"): Array<ContributionLike<T>>;
}

export function pluginContextGroups(registry: RegistryLike): ContextMenuGroup[] {
  const titles = new Map(
    registry
      .list<CommandValue>("commands")
      .map((entry) => [entry.value.command, entry.value.title]),
  );
  const groups: ContextMenuGroup[] = [];
  for (const menu of registry.list<MenuValue>("menus")) {
    if (menu.value.location !== "editorContext" || menu.value.commands.length === 0) continue;
    groups.push({
      label: t("group.plugins", { name: menu.pluginId }),
      items: menu.value.commands.map((id) => ({
        id: `plugin:${id}`,
        label: titles.get(id) ?? id,
      })),
    });
  }
  return groups;
}
