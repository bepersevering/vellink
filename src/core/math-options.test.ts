import { describe, expect, it } from "vitest";
import katex from "katex";
import { prepareMath, type MathRenderOptions } from "./math-options";

const options = (patch: Partial<MathRenderOptions> = {}): MathRenderOptions => ({
  displaylines: false,
  physics: false,
  physicsDiv: false,
  ...patch,
});

describe("math presentation options", () => {
  it("leaves formulas untouched when every switch is off", () => {
    expect(prepareMath("a\\\\b", true, options())).toEqual({ source: "a\\\\b", macros: {} });
  });

  it("auto-wraps multi-line display formulas in aligned", () => {
    const { source, macros } = prepareMath("a\\\\b", true, options({ displaylines: true }));
    expect(source).toBe("\\begin{aligned}a\\\\b\\end{aligned}");
    expect(macros["\\displaylines"]).toBe("\\begin{gathered}#1\\end{gathered}");
    expect(() => katex.renderToString(source, { macros, throwOnError: true })).not.toThrow();
  });

  it("never double-wraps an explicit environment or \\displaylines", () => {
    const env = "\\begin{aligned}a\\\\b\\end{aligned}";
    expect(prepareMath(env, true, options({ displaylines: true })).source).toBe(env);
    const macro = "\\displaylines{a\\\\b}";
    expect(prepareMath(macro, true, options({ displaylines: true })).source).toBe(macro);
  });

  it("does not wrap inline math", () => {
    expect(prepareMath("a\\\\b", false, options({ displaylines: true })).source).toBe("a\\\\b");
  });

  it("injects physics macros only when requested", () => {
    expect(prepareMath("x", true, options()).macros).toEqual({});
    const phys = prepareMath("\\dv{f}{x}", false, options({ physics: true })).macros;
    expect(phys["\\dv"]).toContain("#1");
    expect(phys["\\div"]).toBeUndefined();
    const withDiv = prepareMath("\\div F", false, options({ physics: true, physicsDiv: true }));
    expect(withDiv.macros["\\div"]).toBe("\\nabla\\cdot");
    expect(() => katex.renderToString("\\div F", { macros: withDiv.macros })).not.toThrow();
  });

  it("keeps plain \\div as the division symbol when physics is off", () => {
    const { macros } = prepareMath("\\div", false, options({ physicsDiv: true }));
    expect(macros).toEqual({});
  });
});
