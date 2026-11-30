import { describe, expect, it } from "vitest";
import { windowChrome } from "./platform";

describe("windowChrome", () => {
  const macUA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";
  const winUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
  const linuxUA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36";

  it("draws nothing in the browser regardless of platform", () => {
    expect(windowChrome(false, macUA)).toBe("none");
    expect(windowChrome(false, winUA)).toBe("none");
    expect(windowChrome(false, linuxUA)).toBe("none");
  });

  it("keeps native controls on macOS desktop", () => {
    expect(windowChrome(true, macUA)).toBe("native");
  });

  it("draws custom controls on Windows and Linux desktop", () => {
    expect(windowChrome(true, winUA)).toBe("custom");
    expect(windowChrome(true, linuxUA)).toBe("custom");
  });
});
