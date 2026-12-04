/**
 * Settings side effects, theme packs and renderer configuration.
 *
 * Extracted by A4 from the old 2150-line App: this hook owns the state it mutates through the
 * shared model, and nothing outside its return object should reach into its effects.
 */

import { useCallback, useEffect, useLayoutEffect } from "react";
import { applySettings, saveSettings } from "../../core/settings";
import { applyCustomCss } from "../../core/custom-css";
import { themeCssFor, composeStyles } from "../../core/theme-pack";
import { removeThemePack, saveThemePacks, upsertThemePack } from "../../core/theme-pack-store";
import type { ThemePack } from "../../core/theme-pack";
import { normalizePlantUmlServer } from "../../core/view/plantuml-view";
import { setMathOptions } from "../../core/view/math-view";
import type { AppModel } from "./model";

export function useThemeSettings(app: AppModel) {
  const {
    mode,
    settings,
    setSettings,
    setRendererVersion,
    settingsRef,
    setSystemDark,
    theme,
    setUserPacks,
    activePack,
    autosaveRef,
    runtimeConfig,
  } = app;

  // Both flags live on the injected run context: the editor keeps the same plugin instance
  // and reads the current value when a rule fires or a diagram is rendered.
  // Depend on the stable config object, never on `app`: useAppModel returns a fresh object
  // each render, so `[app, ...]` made this effect fire every frame and bump rendererVersion
  // forever — the editor reset every diagram to `pending` before it could become `ready`.
  useEffect(() => {
    runtimeConfig.plantUmlServer = normalizePlantUmlServer(settings.plantUmlServer);
    setRendererVersion((version) => version + 1);
  }, [runtimeConfig, settings.plantUmlServer, setRendererVersion]);

  useEffect(() => {
    runtimeConfig.smartPunctuation = settings.smartPunctuation;
  }, [runtimeConfig, settings.smartPunctuation]);

  useEffect(() => {
    setMathOptions({
      displaylines: settings.mathDisplaylines,
      physics: settings.mathPhysics,
      physicsDiv: settings.mathPhysicsDiv,
    });
  }, [settings.mathDisplaylines, settings.mathPhysics, settings.mathPhysicsDiv]);

  const importThemePack = useCallback((pack: ThemePack) => {
    setUserPacks((previous) => {
      const next = upsertThemePack(previous, pack);
      saveThemePacks(next);
      return next;
    });
    // Importing is also "I want to try this": select it, rather than making the user hunt for it
    setSettings((previous) => ({ ...previous, themePack: pack.id }));
  }, []);

  const deleteThemePack = useCallback((id: string) => {
    setUserPacks((previous) => {
      const next = removeThemePack(previous, id);
      saveThemePacks(next);
      return next;
    });
  }, []);

  /* ------------------------------ Settings · theme and shortcuts ------------------------------ */

  /**
   * Settings take effect and are saved immediately.
   *
   * Writing CSS variables and calling Autosave.setDelay both live here: the settings dialog
   * only updates state. Keeping side effects in one place avoids drift such as changing the
   * font size in the dialog while the export preview stays unchanged.
   */
  useLayoutEffect(() => {
    settingsRef.current = settings;
    // Write CSS variables during the layout phase: a frame later, a user with a saved 20px font would briefly see 16px
    applySettings(settings);
    // Theme pack first, custom CSS second: the user's own tweaks win over a pack's colours
    applyCustomCss(document, composeStyles(themeCssFor(activePack, theme), settings.customCss));
    document.body.classList.toggle("number-headings", settings.headingNumbers);
    document.body.classList.toggle("number-math", settings.mathNumbering);
    saveSettings(settings);
    autosaveRef.current?.setDelay(settings.autosaveMs);
  }, [settings, activePack, theme]);

  useEffect(() => {
    // When following the system, track appearance changes; with a fixed light/dark theme this listener does nothing
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!media) return;
    const sync = () => setSystemDark(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    // Both elements carry the mode: `body` because the stylesheet keys its own dark rules off it,
    // `html` because theme packs set their variables there (so any rule a user writes on body
    // still overrides them — see themeCssFor).
    document.documentElement.dataset.t = theme;
    document.body.dataset.t = theme;
  }, [theme]);

  useEffect(() => {
    document.body.classList.toggle("focus-mode", mode === "focus");
  }, [mode]);

  return { importThemePack, deleteThemePack };
}
