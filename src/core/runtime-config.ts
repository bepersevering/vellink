/**
 * Explicit run context for one app/editor instance (A7).
 *
 * The older design hid three pieces of state in module-level variables: the plugin command
 * registry, the smart-punctuation switch and the PlantUML server address. That made two editor
 * instances impossible to configure independently, and made it unclear which part of the app
 * owned each service. A RuntimeConfig is created once at the composition root and handed to
 * every consumer; nothing reaches for a global singleton as a fallback.
 *
 * The settings panel flips the two scalar flags on the *same* object, so toggling a switch does
 * not rebuild the editor (and therefore never loses the caret) — the reference is stable while
 * the values it reads at rule/render time are live.
 */

import { createRegistry, type CommandRegistry } from "./command/registry";
import { EventBus } from "./event/bus";
import { globalContributions, type ContributionRegistry } from "./plugin/contributions";
import type { DocumentStore } from "./store";
import { createLocalCredentialStore, type CredentialStore } from "./vfs/credentials";
import { normalizePlantUmlServer } from "./view/plantuml-view";

export interface RuntimeConfig {
  readonly commandRegistry: CommandRegistry;
  readonly eventBus: EventBus;
  readonly contributions: ContributionRegistry;
  readonly getStore: () => DocumentStore | null;
  readonly notify: (message: string) => void;
  readonly credentialStore: CredentialStore;
  /** Live flag: input rules read it when the user types, not when the plugin is created. */
  smartPunctuation: boolean;
  /** Live address: renderers read it when an image is produced, not when they are registered. */
  plantUmlServer: string;
}

export type RuntimeConfigInit = Pick<
  RuntimeConfig,
  "commandRegistry" | "eventBus" | "contributions" | "getStore" | "notify" | "credentialStore"
> &
  Partial<Pick<RuntimeConfig, "smartPunctuation" | "plantUmlServer">>;

export function createRuntimeConfig(init: RuntimeConfigInit): RuntimeConfig {
  return {
    ...init,
    smartPunctuation: init.smartPunctuation ?? false,
    plantUmlServer: normalizePlantUmlServer(init.plantUmlServer ?? ""),
  };
}

/**
 * Export-only and test paths that do not own an editor can use this stable instance.
 *
 * It is deliberately not updated by the settings panel: an exported document must keep the
 * neutral defaults, and a headless test must not inherit state from another test's editor.
 */
export const defaultRuntimeConfig: RuntimeConfig = createRuntimeConfig({
  commandRegistry: createRegistry(),
  eventBus: new EventBus(),
  contributions: globalContributions,
  getStore: () => null,
  notify: () => undefined,
  credentialStore: createLocalCredentialStore(),
});

/** A missing config is a wiring bug, not a condition to silently paper over. */
export function requireRuntimeConfig(
  config: RuntimeConfig | null | undefined,
  owner: string,
): RuntimeConfig {
  if (!config) throw new Error(`RuntimeConfig was not injected into ${owner}`);
  return config;
}
