import { describe, expect, it } from "vitest";
import { panePolicy } from "./editor-pane-policy";

describe("split-view pane policy", () => {
  it("primary pane follows the chosen mode and stays editable", () => {
    expect(panePolicy(true, "wysiwyg")).toEqual({ mode: "wysiwyg", readOnly: false });
    expect(panePolicy(true, "source")).toEqual({ mode: "source", readOnly: false });
  });

  it("preview pane is always a rendered, read-only mirror", () => {
    expect(panePolicy(false, "wysiwyg")).toEqual({ mode: "wysiwyg", readOnly: true });
    expect(panePolicy(false, "source")).toEqual({ mode: "wysiwyg", readOnly: true });
  });
});
