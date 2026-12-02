/** Composition helper: keeps the install dialog's wiring out of the 400-line App root. */

import type { PluginPackage } from "../core/plugin/package";
import { PluginInstallDialog } from "./PluginInstallDialog";
import type { SaveState } from "../core/workspace-storage";
import type { AppModel } from "./app/model";

/** Save-state derivation used to be a seven-line IIFE in the composition root. */
export function saveStateOf(app: AppModel, activeId: string | null): SaveState | "dirty" {
  if (!activeId) return "idle";
  if (app.saveStates[activeId] === "saving") return "saving";
  if (app.saveStates[activeId] === "error") return "error";
  const doc = app.workspaceRef.current?.get(activeId);
  return doc && doc.source !== doc.savedSource ? "dirty" : "idle";
}

interface Props {
  open: boolean;
  installedIds: readonly string[];
  onClose: () => void;
  onInstall: (pkg: PluginPackage) => Promise<void>;
  onNotify: (message: string) => void;
}

export function PluginInstallHost(props: Props) {
  return <PluginInstallDialog {...props} />;
}
