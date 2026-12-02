/**
 * Theme-only plugin. The pack is declared in manifest.json so validation happens at install
 * time, and the host can list it without running any code. Enable/disable merely controls
 * whether the host is allowed to apply the pack.
 */
import type { PluginModule } from "../../core/plugin/runtime";

const plugin: PluginModule = {};

export default plugin;
