import { afterEach, describe, expect, it } from "vitest";
import {
  getLocale,
  listLocales,
  setLocale,
  t,
  toggleLocale,
  type Locale,
} from "./index";
import { en } from "./en";
import { zhCN } from "./zh-CN";
import { ja } from "./ja";
import { ko } from "./ko";
import { fr } from "./fr";
import { es } from "./es";
import { de } from "./de";
import { it as itPack } from "./it";
import { th } from "./th";
import { vi } from "./vi";
import { id } from "./id";
import { ms } from "./ms";
import { fil } from "./fil";

const ALL_PACKS: Record<Locale, Record<string, string>> = {
  en,
  "zh-CN": zhCN,
  ja,
  ko,
  fr,
  es,
  de,
  it: itPack,
  th,
  vi,
  id,
  ms,
  fil,
};

/** Placeholder tokens in a value, e.g. "{count}" — must match the English source. */
function placeholders(value: string): string[] {
  return [...value.matchAll(/\{[a-zA-Z][\w]*\}/g)].map((m) => m[0]).sort();
}

describe("i18n", () => {
  afterEach(() => setLocale("en"));

  it("every locale pack has exactly the English keys", () => {
    const enKeys = Object.keys(en).sort();
    for (const [locale, pack] of Object.entries(ALL_PACKS)) {
      expect(Object.keys(pack).sort(), `locale ${locale} keys`).toEqual(enKeys);
    }
  });

  it("every translation keeps the English placeholders", () => {
    for (const [locale, pack] of Object.entries(ALL_PACKS)) {
      for (const [key, source] of Object.entries(en)) {
        expect(placeholders(pack[key]), `${locale}:${key}`).toEqual(
          placeholders(source),
        );
      }
    }
  });

  it("locale picker lists all 13 languages with unique ids", () => {
    const locales = listLocales();
    expect(locales).toHaveLength(13);
    expect(new Set(locales.map((l) => l.id)).size).toBe(13);
    for (const l of locales) expect(l.label.length).toBeGreaterThan(0);
  });

  it("t() resolves the active locale and interpolates params", () => {
    setLocale("en");
    expect(t("status.pluginsEnabled", { count: 3 })).toBe("3 plugins enabled");
    setLocale("zh-CN");
    expect(t("status.pluginsEnabled", { count: 3 })).toBe("3 个插件已启用");
    setLocale("ja");
    expect(t("status.pluginsEnabled", { count: 3 })).toContain("3");
  });

  it("returns unknown keys verbatim without throwing", () => {
    expect(t("no.such.key")).toBe("no.such.key");
  });

  it("persists locale switches and round-trips correctly", () => {
    setLocale("zh-CN");
    expect(getLocale()).toBe("zh-CN");
    // The test environment may be node (no localStorage): verify persistence when available, otherwise skip
    if (typeof localStorage !== "undefined") {
      expect(localStorage.getItem("vellink-locale")).toBe("zh-CN");
    }
    toggleLocale();
    expect(getLocale()).toBe("ja");
    if (typeof localStorage !== "undefined") {
      expect(localStorage.getItem("vellink-locale")).toBe("ja");
    }
  });
});
