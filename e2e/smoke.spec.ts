import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

/**
 * G23 — thirteen browser smoke cases over the main chain:
 * open library → edit → save → export → restart recovery.
 *
 * Every test gets a fresh browser context (therefore fresh localStorage) and pins the UI to
 * English so assertions do not depend on the machine locale. Seeds are deterministic; the
 * document id is read from the DOM instead of hardcoded because the browser backend uses the
 * title as the id.
 */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("vellink-locale")) localStorage.setItem("vellink-locale", "en");
  });
  await page.goto("/");
  await expect(page.locator(".doc-body.pm-host .ProseMirror")).toBeVisible();
});

const wysiwyg = (page: Page) => page.locator(".doc-body.pm-host .ProseMirror");
const source = (page: Page) => page.locator(".source-wrap .cm-content");

const storedSource = (page: Page, id: string) =>
  page.evaluate((key) => localStorage.getItem(key) ?? "", `vellink:workspace:v1:doc:${id}`);

const activeDocId = async (page: Page) =>
  (await page.locator(".doc-wrap").getAttribute("data-editor-id")) ?? "";

async function typeAtEnd(page: Page, text: string) {
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text);
}

/** Default mode is focus; the file tree is only clickable after switching to manage. */
async function showFileTree(page: Page) {
  const manage = page.getByRole("tab", { name: "Manage" });
  if ((await manage.getAttribute("aria-selected")) !== "true") await manage.click();
  await expect(page.locator(".drawer.left:not(.closed)")).toBeVisible();
}

test("01 cold start opens the seeded library and its first document", async ({ page }) => {
  await expect(page.locator(".tree .doc-row")).toHaveCount(2);
  await expect(page.locator(".doc-name")).toHaveText(/Welcome to Vellink\.md/);
  await expect(wysiwyg(page).locator("h1").first()).toHaveText("Welcome to Vellink");
  await expect(page.locator("footer.statusbar")).toBeVisible();
  await expect(page.locator(".hint.show")).toHaveCount(0);
});

test("02 WYSIWYG typing flows into the source view", async ({ page }) => {
  await wysiwyg(page).click();
  await typeAtEnd(page, "\nE2E-WYSIWYG-OK");
  await expect(wysiwyg(page)).toContainText("E2E-WYSIWYG-OK");

  await page.keyboard.press("Control+1");
  await expect(source(page)).toContainText("E2E-WYSIWYG-OK");
  await expect(wysiwyg(page)).toBeHidden();
});

test("03 source typing round-trips and shares one undo stack", async ({ page }) => {
  await page.keyboard.press("Control+1");
  await source(page).click();
  await typeAtEnd(page, " E2E-SOURCE-OK");
  await expect(source(page)).toContainText("E2E-SOURCE-OK");

  await page.keyboard.press("Control+2");
  await expect(wysiwyg(page)).toContainText("E2E-SOURCE-OK");

  await page.keyboard.press("Control+z");
  await expect(wysiwyg(page)).not.toContainText("E2E-SOURCE-OK");
  await page.keyboard.press("Control+Shift+z");
  await expect(wysiwyg(page)).toContainText("E2E-SOURCE-OK");
});

test("04 explicit save writes the document to the workspace store", async ({ page }) => {
  const docId = await activeDocId(page);
  await wysiwyg(page).click();
  await typeAtEnd(page, " E2E-SAVE-OK");
  await page.keyboard.press("Control+s");

  await expect(page.locator(".hint.show")).toContainText("Saved");
  await expect.poll(() => storedSource(page, docId)).toContain("E2E-SAVE-OK");
});

test("05 reload restores the active document, tabs and edited text", async ({ page }) => {
  const docId = await activeDocId(page);
  await wysiwyg(page).click();
  await typeAtEnd(page, " E2E-RELOAD-OK");
  await page.keyboard.press("Control+s");
  await expect.poll(() => storedSource(page, docId)).toContain("E2E-RELOAD-OK");

  await showFileTree(page);
  await page.locator(".tree .doc-row").nth(1).click();
  await expect(page.locator(".doc-name")).toHaveText(/Export fidelity sample\.md/);
  await page.reload();
  await expect(page.locator(".doc-name")).toHaveText(/Export fidelity sample\.md/);
  await expect(page.locator(".doc-tab")).toHaveCount(2);

  await page.locator(".doc-tab", { hasText: "Welcome to Vellink" }).first().click();
  await expect(page.locator(".doc-name")).toHaveText(/Welcome to Vellink\.md/);
  await expect(wysiwyg(page)).toContainText("E2E-RELOAD-OK");
});

test("06 new document appears in the tree and keeps its own session", async ({ page }) => {
  await page.keyboard.press("Control+n");
  await expect(page.locator(".tree .doc-row")).toHaveCount(3);
  await expect(page.locator(".doc-tab")).toHaveCount(2);

  const freshTab = page.locator(".doc-tab", { hasText: "Untitled" }).first();
  await expect(freshTab).toHaveAttribute("aria-selected", "true");
  await wysiwyg(page).click();
  await typeAtEnd(page, " E2E-NEW-DOC");
  await expect(wysiwyg(page)).toContainText("E2E-NEW-DOC");

  await page.locator(".doc-tab", { hasText: "Welcome to Vellink" }).first().click();
  await expect(wysiwyg(page)).not.toContainText("E2E-NEW-DOC");
  await freshTab.click();
  await expect(wysiwyg(page)).toContainText("E2E-NEW-DOC");
});

test("07 command palette runs a command and updates the mode", async ({ page }) => {
  const modeBefore = await page.locator('.mode-btn[aria-selected="true"]').textContent();
  const expected = modeBefore === "Focus" ? "Manage" : "Focus";

  await page.keyboard.press("Control+p");
  const palette = page.getByRole("textbox", { name: "Search commands" });
  await expect(palette).toBeVisible();
  await palette.fill("Toggle focus mode");
  await page.locator(".palette-item", { hasText: "Toggle focus mode" }).first().click();

  await expect(page.locator('.mode-btn[aria-selected="true"]')).toHaveText(expected);
});

test("08 quick switch fuzzy-navigates and records recents without a link prompt", async ({
  page,
}) => {
  let prompts = 0;
  page.on("dialog", (dialog) => {
    prompts += 1;
    void dialog.dismiss();
  });

  await showFileTree(page);
  await page.locator(".tree .doc-row").nth(1).click();
  await expect(page.locator(".doc-name")).toHaveText(/Export fidelity sample\.md/);

  await page.keyboard.press("Control+k");
  const quick = page.locator(".palette.quick-switch");
  await expect(quick).toBeVisible();
  expect(prompts).toBe(0);

  const input = page.getByRole("textbox", { name: "Quick switch" });
  await input.fill("wel");
  await expect(quick.locator(".palette-item")).toHaveCount(1);
  await quick.locator(".palette-item").first().click();
  await expect(page.locator(".doc-name")).toHaveText(/Welcome to Vellink\.md/);
  expect(prompts).toBe(0);

  await page.keyboard.press("Control+k");
  await page.getByRole("button", { name: "Recent", exact: true }).click();
  await expect(quick.locator(".palette-item")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(quick).toBeHidden();
});

test("09 library search finds a newly written marker and jumps to it", async ({ page }) => {
  const docId = await activeDocId(page);
  await wysiwyg(page).click();
  await typeAtEnd(page, " E2E-LIBSEARCH-OK");
  await page.keyboard.press("Control+s");
  await expect.poll(() => storedSource(page, docId)).toContain("E2E-LIBSEARCH-OK");

  await page.keyboard.press("Control+Shift+f");
  const dialog = page.getByRole("dialog", { name: "Search all documents" });
  await expect(dialog).toBeVisible();
  await dialog.locator(".ls-input").first().fill("E2E-LIBSEARCH-OK");
  await expect(dialog.locator(".ls-hit")).toHaveCount(1);
  await dialog.locator(".ls-hit").first().click();

  await expect(dialog).toBeHidden();
  await expect(wysiwyg(page)).toContainText("E2E-LIBSEARCH-OK");
});

test("10 export downloads the edited document as Markdown and HTML", async ({ page }) => {
  const docId = await activeDocId(page);
  await wysiwyg(page).click();
  await typeAtEnd(page, " E2E-EXPORT-OK");
  await page.keyboard.press("Control+s");
  await expect.poll(() => storedSource(page, docId)).toContain("E2E-EXPORT-OK");

  await page.keyboard.press("Control+e");
  const dialog = page.getByRole("dialog", { name: "Export" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("radio", { name: /Markdown/ }).click();

  const markdownDownload = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  const markdown = await markdownDownload;
  expect(markdown.suggestedFilename()).toMatch(/\.md$/);
  const markdownPath = await markdown.path();
  expect(markdownPath).not.toBeNull();
  await expect(dialog).toBeHidden();
  expect(await readFile(markdownPath!, "utf8")).toContain("E2E-EXPORT-OK");

  await page.keyboard.press("Control+e");
  await dialog.getByRole("radio", { name: /^HTML/ }).click();
  const htmlDownload = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  const html = await htmlDownload;
  expect(html.suggestedFilename()).toMatch(/\.html$/);
  const htmlPath = await html.path();
  expect(htmlPath).not.toBeNull();
  expect(await readFile(htmlPath!, "utf8")).toContain("E2E-EXPORT-OK");
});

test("11 split view renders a read-only preview beside the editor", async ({ page }) => {
  await expect(page.locator(".editor-pane")).toHaveCount(1);
  await page.keyboard.press("Control+3");
  await expect(page.locator(".editor-surface.split .editor-pane")).toHaveCount(2);
  const panes = page.locator(".editor-pane .ProseMirror");
  await expect(panes).toHaveCount(2);
  await expect(panes.nth(0)).toContainText("Welcome to Vellink");
  await expect(panes.nth(1)).toContainText("Welcome to Vellink");

  // Each pane carries a corner badge naming its role.
  await expect(page.locator(".pane-badge")).toHaveCount(2);
  await expect(page.locator('.pane-badge[data-pane-role="edit"]')).toHaveText("Edit");
  await expect(page.locator('.pane-badge[data-pane-role="preview"]')).toHaveText("Preview");

  // Right pane is a rendered mirror: non-editable, no imperative handle, no focus of its own.
  await expect(page.locator(".editor-pane-preview")).toHaveCount(1);
  await expect(panes.nth(1)).toHaveAttribute("contenteditable", "false");

  // Typing in the primary pane flows into the preview through the shared store.
  await panes.nth(0).click();
  await typeAtEnd(page, " E2E-SPLIT-OK");
  await expect(panes.nth(1)).toContainText("E2E-SPLIT-OK");

  // The same holds in source mode: primary shows Markdown, preview stays rendered.
  await page.keyboard.press("Control+1");
  await expect(page.locator(".editor-pane-primary .source-wrap .cm-content")).toBeVisible();
  await expect(page.locator(".editor-pane-preview .doc-body.pm-host")).toBeVisible();
  await expect(panes.nth(1)).toContainText("E2E-SPLIT-OK");

  await page.keyboard.press("Control+2");
  await page.keyboard.press("Control+3");
  await expect(page.locator(".editor-pane")).toHaveCount(1);
  await expect(page.locator(".pane-badge")).toHaveCount(0);
  await expect(wysiwyg(page)).toContainText("E2E-SPLIT-OK");
});

/**
 * The status bar must stay the topmost layer at its own row. A regression where
 * `.editor-pane` lost its column-flex constraint let the long seed document grow
 * past the viewport and paint over the left three status items (saved/docs/storage).
 * Check both single and split panes: the fix moved the constraint to the shared class.
 */
async function expectStatusBarOnTop(page: Page) {
  const geometry = await page.evaluate(() => {
    const shell = document.querySelector(".editor-shell")!.getBoundingClientRect();
    const bar = document.querySelector("footer.statusbar")!.getBoundingClientRect();
    const y = Math.round(bar.top + bar.height / 2);
    const covered = [40, 120, 240, 400].filter((x) => {
      const el = document.elementFromPoint(x, y);
      return !el?.closest("footer.statusbar");
    });
    return { shellBottom: shell.bottom, barTop: bar.top, covered };
  });
  expect(geometry.shellBottom, "editor must not extend under the status bar").toBeLessThanOrEqual(
    geometry.barTop + 1,
  );
  expect(geometry.covered, "status bar left items must be the topmost layer").toEqual([]);
}

test("12 status bar stays on top in single and split views", async ({ page }) => {
  await expectStatusBarOnTop(page);
  await page.keyboard.press("Control+3");
  await expect(page.locator(".editor-surface.split .editor-pane")).toHaveCount(2);
  await expectStatusBarOnTop(page);
  await page.keyboard.press("Control+3");
  await expect(page.locator(".editor-pane")).toHaveCount(1);
  await expectStatusBarOnTop(page);
});

/**
 * M6.64: the browser backend uses the same lock contract with an expiring lease, so two pages in
 * one context can prove the holder/editable → contender/read-only → released/editable sequence.
 * The native backend is covered by Rust unit tests on all CI platforms.
 */
test("13 a second window is read-only until the lock holder releases it", async ({
  context,
  page,
}) => {
  const docId = await activeDocId(page);
  await expect(page.locator(".status-i.lock.owned")).toBeVisible();

  const second = await context.newPage();
  await second.addInitScript(() => {
    if (!localStorage.getItem("vellink-locale")) localStorage.setItem("vellink-locale", "en");
  });
  await second.goto("/");
  const secondId = await second.locator(".doc-wrap").getAttribute("data-editor-id");
  expect(secondId).toBe(docId);

  const dialog = second.getByRole("alertdialog", { name: "Document locked" });
  await expect(dialog).toBeVisible();
  await expect(second.locator(".status-i.lock.held")).toContainText("Locked by");
  await expect(second.locator(".editor-pane-primary")).toHaveAttribute("aria-readonly", "true");
  await expect(wysiwyg(second)).toHaveAttribute("contenteditable", "false");

  // The dialog is modal; a user chooses "Read only" before inspecting the locked document.
  await dialog.locator(".service-btn", { hasText: "Read only" }).click();
  await expect(dialog).toBeHidden();
  await expect(wysiwyg(second)).toHaveAttribute("contenteditable", "false");

  const before = await storedSource(second, docId);
  await wysiwyg(second).click();
  await second.keyboard.type("E2E-LOCK-MUST-NOT-WRITE");
  expect(await storedSource(second, docId)).toBe(before);

  // pagehide releases the browser lease; Rust's window-destroy hook is the native backstop.
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await second.locator(".status-i.lock.held").click();
  await expect(second.locator(".status-i.lock.owned")).toBeVisible();
  await expect(wysiwyg(second)).toHaveAttribute("contenteditable", "true");

  await second.close();
});
