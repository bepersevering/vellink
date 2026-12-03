import { describe, expect, it } from "vitest";
import {
  CODE_LANGS,
  canonicalLang,
  fenceLangFor,
  isPlainLang,
  langLabel,
  searchLangs,
} from "./code-lang";

describe("fence language catalog", () => {
  it("has no duplicate ids or spellings", () => {
    const seen = new Set<string>();
    for (const lang of CODE_LANGS) {
      for (const spelling of [lang.id, ...(lang.aliases ?? [])]) {
        expect(seen.has(spelling), `${spelling} claimed twice`).toBe(false);
        seen.add(spelling);
      }
    }
  });

  it("resolves aliases and casing to one canonical id", () => {
    expect(canonicalLang("js")).toBe("javascript");
    expect(canonicalLang("  JS ")).toBe("javascript");
    expect(canonicalLang("node")).toBe("javascript");
    expect(canonicalLang("py")).toBe("python");
    expect(canonicalLang("C++")).toBe("cpp");
    expect(canonicalLang("C#")).toBe("csharp");
  });

  it("keeps unknown languages as typed instead of dropping them", () => {
    expect(canonicalLang("protobuf2")).toBe("protobuf2");
    expect(langLabel("protobuf2")).toBe("protobuf2");
    expect(fenceLangFor("protobuf2")).toBe("protobuf2");
  });

  it("normalises a picked spelling to the catalog id, preserving the user's case for unknown ones", () => {
    expect(fenceLangFor("JS")).toBe("javascript");
    expect(fenceLangFor("c++")).toBe("cpp");
    expect(fenceLangFor("MyLang")).toBe("MyLang");
    expect(fenceLangFor("   ")).toBe("");
  });

  it("labels the common languages and treats an empty fence as untagged", () => {
    expect(langLabel("js")).toBe("JavaScript");
    expect(langLabel("ts")).toBe("TypeScript");
    expect(langLabel("yml")).toBe("YAML");
    expect(langLabel("")).toBe("");
  });

  it("treats explicit plain-text fences as uncoloured but leaves untagged fences alone", () => {
    expect(isPlainLang("text")).toBe(true);
    expect(isPlainLang("plain")).toBe(true);
    expect(isPlainLang("")).toBe(false);
    expect(isPlainLang("js")).toBe(false);
  });
});

describe("language search", () => {
  it("returns the curated order for an empty query", () => {
    expect(searchLangs("")).toEqual([...CODE_LANGS]);
  });

  it("ranks exact matches above prefix matches", () => {
    // "go" is an exact id; "golang" is an alias of the same row, so the row appears once
    const results = searchLangs("go");
    expect(results[0].id).toBe("go");
    expect(results.filter((r) => r.id === "go")).toHaveLength(1);
  });

  it("matches on aliases and labels, case-insensitively", () => {
    expect(searchLangs("golang")[0].id).toBe("go");
    expect(searchLangs("SHELL").some((l) => l.id === "bash")).toBe(true);
    expect(searchLangs("c++").some((l) => l.id === "cpp")).toBe(true);
  });

  it("returns nothing for a query that matches no language", () => {
    expect(searchLangs("zzzz-not-a-lang")).toEqual([]);
  });

  it("offers at least 100 languages with a label for each", () => {
    expect(CODE_LANGS.length).toBeGreaterThanOrEqual(100);
    for (const lang of CODE_LANGS) expect(lang.label.trim().length).toBeGreaterThan(0);
  });

  it("resolves newly added families and their aliases", () => {
    expect(canonicalLang("tf")).toBe("hcl");
    expect(canonicalLang("G-code")).toBe("gcode");
    expect(canonicalLang("purs")).toBe("purescript");
    expect(searchLangs("terraform")[0].id).toBe("hcl");
  });
});
