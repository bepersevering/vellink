/** Per-plugin enable flags. Kept in core so both the loader and the installer share one key. */

import { storage } from "../persist";

const enabledKey = (id: string) => `vellink:plugin:${id}:enabled`;

export function readPluginEnabled(id: string): boolean {
  return storage.get(enabledKey(id)) !== "0";
}

export function persistPluginEnabled(id: string, enabled: boolean): void {
  // Private mode degrades to a session-only store; the flag still works until restart.
  storage.set(enabledKey(id), enabled ? "1" : "0");
}

export function forgetPluginEnabled(id: string): void {
  storage.remove(enabledKey(id));
}
