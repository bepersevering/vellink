import { describe, expect, it } from "vitest";
import {
  MAX_PACK_BYTES,
  builtinThemePacks,
  composeStyles,
  coversMode,
  findThemePack,
  isSafeThemeValue,
  normalizeThemePack,
  normalizeVars,
  packSlug,
  parseThemePack,
  serializeThemePack,
  themeCssFor,
  type ThemePack,
} from "./theme-pack";

const manifest = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    name: "Test pack",
    vars: { light: { "--bg": "#fafafa" }, dark: { "--bg": "#101010" } },
    ...extra,
  });

describe("theme variable values", () => {
  it("accepts colours, rgb(), color-mix() and font stacks", () => {
    for (const value of [
      "#1e1e20",
      "rgb(30 30 34 / 88%)",
      "color-mix(in srgb, var(--bg) 60%, transparent)",
      'Georgia, "Songti SC", serif',
      "0 8px 32px rgba(0, 0, 0, 0.4), 0 2px 8px rgba(0, 0, 0, 0.25)",
      "var(--accent)",
    ]) {
      expect(isSafeThemeValue(value), value).toBe(true);
    }
  });

  it("rejects values that could escape the declaration or fetch a resource", () => {
    for (const value of [
      "#fff; background: url(https://evil.test/x.png)",
      "red }",
      "red !important",
      "url(//evil.test/a.png)",
      "@import url(x.css)",
      "expression(alert(1))",
      "",
      "x".repeat(300),
    ]) {
      expect(isSafeThemeValue(value), value).toBe(false);
    }
  });

  it("keeps known variables and drops everything else", () => {
    const vars = normalizeVars({
      "--bg": " #fff ",
      "--doc-width": "1200px",
      "--made-up": "red",
      "--text": 42,
    });
    expect(vars).toEqual({ "--bg": "#fff" });
  });
});

describe("parsing a theme pack", () => {
  it("reads one variable set per mode", () => {
    const result = parseThemePack(manifest());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pack.vars.light["--bg"]).toBe("#fafafa");
    expect(result.pack.vars.dark["--bg"]).toBe("#101010");
    expect(result.pack.builtin).toBe(false);
    expect(result.pack.id.startsWith("user:")).toBe(true);
  });

  it("puts a flat variable set into both modes", () => {
    const result = parseThemePack(
      JSON.stringify({ name: "Flat", vars: { "--accent": "#b07a33" } }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pack.vars.light["--accent"]).toBe("#b07a33");
    expect(result.pack.vars.dark["--accent"]).toBe("#b07a33");
  });

  it("honours `base` for a flat set that only makes sense in one mode", () => {
    const result = parseThemePack(
      JSON.stringify({ name: "Night only", base: "dark", vars: { "--bg": "#000" } }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pack.vars.light).toEqual({});
    expect(result.pack.vars.dark["--bg"]).toBe("#000");
  });

  it("sanitises the extra CSS instead of trusting it", () => {
    const result = parseThemePack(
      manifest({
        css: "@import url(https://evil.test/t.css); .doc-body { background: url(//evil.test/a.png) }",
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pack.css).not.toContain("@import");
    expect(result.pack.css).not.toContain("//evil.test");
    expect(result.pack.css).toContain("url(#)");
  });

  it("gives the same id to the same name so re-importing replaces rather than duplicates", () => {
    const first = parseThemePack(manifest({ version: "1.0.0" }));
    const second = parseThemePack(manifest({ version: "2.0.0" }));
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.pack.id).toBe(second.pack.id);
    expect(second.pack.version).toBe("2.0.0");
  });

  it("slugs CJK names to a stable hash rather than an empty id", () => {
    expect(packSlug("墨 Ink")).toBe("ink");
    const a = packSlug("墨色");
    const b = packSlug("墨色");
    expect(a).toBe(b);
    expect(a).toMatch(/^t[0-9a-z]+$/);
    expect(packSlug("另一个")).not.toBe(a);
  });

  it("reports why a file was rejected", () => {
    expect(parseThemePack("{not json")).toEqual({ ok: false, error: "json" });
    expect(parseThemePack("[]")).toEqual({ ok: false, error: "shape" });
    expect(parseThemePack(JSON.stringify({ vars: { "--bg": "#fff" } }))).toEqual({
      ok: false,
      error: "name",
    });
    // Known nothing: no usable variables, no CSS
    expect(parseThemePack(JSON.stringify({ name: "Empty", vars: { "--nope": "1" } }))).toEqual({
      ok: false,
      error: "empty",
    });
    expect(parseThemePack("{}")).toEqual({ ok: false, error: "name" });
  });

  it("refuses oversized files before parsing them", () => {
    const huge = `{"name":"x","css":"${"a".repeat(MAX_PACK_BYTES)}"}`;
    expect(parseThemePack(huge)).toEqual({ ok: false, error: "size" });
  });
});

describe("serialising a theme pack", () => {
  it("writes a flat set when both modes are identical and nested otherwise", () => {
    const flat = parseThemePack(JSON.stringify({ name: "Flat", vars: { "--bg": "#fff" } }));
    expect(flat.ok).toBe(true);
    if (!flat.ok) return;
    const text = serializeThemePack(flat.pack);
    expect(JSON.parse(text).vars).toEqual({ "--bg": "#fff" });

    const nested = parseThemePack(manifest());
    expect(nested.ok).toBe(true);
    if (!nested.ok) return;
    const parsed = JSON.parse(serializeThemePack(nested.pack));
    expect(parsed.vars.light["--bg"]).toBe("#fafafa");
    expect(parsed.vars.dark["--bg"]).toBe("#101010");
  });

  it("survives a round trip", () => {
    const first = parseThemePack(manifest({ css: ".doc-body p { margin-bottom: 24px; }" }));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const again = parseThemePack(serializeThemePack(first.pack));
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.pack.id).toBe(first.pack.id);
    expect(again.pack.vars).toEqual(first.pack.vars);
    expect(again.pack.css).toBe(first.pack.css);
  });
});

describe("applying a theme pack", () => {
  const pack = (overrides: Partial<ThemePack> = {}): ThemePack => ({
    id: "user:x",
    name: "X",
    author: "",
    description: "",
    version: "1.0.0",
    builtin: false,
    css: "",
    vars: { light: { "--bg": "#fff" }, dark: { "--bg": "#000" } },
    ...overrides,
  });

  it("scopes declarations to the mode in effect", () => {
    expect(themeCssFor(pack(), "light")).toBe('html[data-t="light"] { --bg: #fff; }');
    expect(themeCssFor(pack(), "dark")).toBe('html[data-t="dark"] { --bg: #000; }');
  });

  it("emits nothing for a mode the pack does not cover", () => {
    const lightOnly = pack({ vars: { light: { "--bg": "#fff" }, dark: {} } });
    expect(coversMode(lightOnly, "light")).toBe(true);
    expect(coversMode(lightOnly, "dark")).toBe(false);
    expect(themeCssFor(lightOnly, "dark")).toBe("");
  });

  it("appends extra CSS unscoped so the author can target whatever they wrote", () => {
    const css = themeCssFor(pack({ css: ".doc-body { letter-spacing: 0.01em; }" }), "light");
    expect(css).toContain('html[data-t="light"]');
    expect(css).toContain(".doc-body { letter-spacing: 0.01em; }");
  });

  it("returns nothing when no pack is active", () => {
    expect(themeCssFor(null, "dark")).toBe("");
  });

  it("puts the theme before the user's own CSS so overrides win", () => {
    const composed = composeStyles(
      'html[data-t="light"] { --bg: #fff; }',
      ".doc-body { --bg: #eee; }",
    );
    expect(composed.indexOf("--bg: #fff")).toBeLessThan(composed.indexOf("--bg: #eee"));
    expect(composeStyles("", ".doc-body { }")).toBe(".doc-body { }");
  });
});

describe("built-in packs", () => {
  const packs = builtinThemePacks();

  it("ships several and covers both modes in each", () => {
    expect(packs.length).toBeGreaterThanOrEqual(4);
    for (const pack of packs) {
      expect(coversMode(pack, "light"), pack.id).toBe(true);
      expect(coversMode(pack, "dark"), pack.id).toBe(true);
      expect(pack.builtin).toBe(true);
    }
  });

  it("uses only allowed variables with safe values", () => {
    for (const pack of packs) {
      for (const mode of ["light", "dark"] as const) {
        for (const [key, value] of Object.entries(pack.vars[mode])) {
          expect(isSafeThemeValue(value), `${pack.id} ${key}`).toBe(true);
        }
      }
    }
  });

  it("keeps ids unique and findable", () => {
    const ids = packs.map((pack) => pack.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(findThemePack(packs, "builtin:ink")?.name).toContain("Ink");
    expect(findThemePack(packs, "builtin:none")).toBeNull();
  });

  it("ships the two refined themes with full design tokens in both modes", () => {
    for (const id of ["builtin:pearl", "builtin:studio"]) {
      const pack = findThemePack(packs, id);
      expect(pack, id).not.toBeNull();
      for (const mode of ["light", "dark"] as const) {
        for (const token of [
          "--radius-sm",
          "--radius-md",
          "--radius-lg",
          "--shadow-sm",
          "--shadow-lg",
          "--surface-blur",
        ]) {
          expect(pack!.vars[mode][token], `${id} ${mode} ${token}`).toBeTruthy();
        }
      }
    }
  });

  it("hands out copies, so one caller cannot edit the table", () => {
    const first = builtinThemePacks();
    first[0].vars.light["--bg"] = "#ff0000";
    expect(builtinThemePacks()[0].vars.light["--bg"]).not.toBe("#ff0000");
  });
});

describe("rehydrating stored packs", () => {
  it("drops entries that no longer make sense", () => {
    expect(normalizeThemePack(null)).toBeNull();
    expect(normalizeThemePack({ name: "" })).toBeNull();
    expect(normalizeThemePack({ name: "x", vars: {} })).toBeNull();
  });

  it("rebuilds a usable pack from stored JSON", () => {
    const pack = normalizeThemePack({
      id: "user:stored",
      name: "Stored",
      vars: { light: { "--bg": "#fff", "--doc-width": "1px" } },
      base: "nonsense",
    });
    expect(pack?.id).toBe("user:stored");
    expect(pack?.vars.light).toEqual({ "--bg": "#fff" });
  });
});
