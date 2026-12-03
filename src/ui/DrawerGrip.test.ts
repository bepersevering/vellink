import { describe, expect, it } from "vitest";
import { clampDrawerWidth, DRAWER_MAX, DRAWER_MIN } from "./DrawerGrip";

describe("drawer resize limits", () => {
  it("clamps each side into its own range", () => {
    expect(clampDrawerWidth("left", 50)).toBe(DRAWER_MIN.left);
    expect(clampDrawerWidth("left", 999)).toBe(DRAWER_MAX.left);
    expect(clampDrawerWidth("right", 50)).toBe(DRAWER_MIN.right);
    expect(clampDrawerWidth("right", 999)).toBe(DRAWER_MAX.right);
  });

  it("keeps a value already inside the range untouched", () => {
    expect(clampDrawerWidth("left", 300)).toBe(300);
    expect(clampDrawerWidth("right", 320)).toBe(320);
  });
});
