import { defineConfig, devices } from "@playwright/test";

/**
 * G23 browser regression.
 *
 * The suite drives the same Vite bundle the desktop WebView loads. It cannot exercise Tauri's
 * native dialogs (folder picker / OS save dialog), so the browser fallbacks are the deterministic
 * seam: browser-storage workspace + download event for exports. The core file backend already has
 * real-disk unit/integration coverage; E2E owns the UI chain around it.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? [["github"], ["list"]] : [["list"]],
  timeout: 45_000,
  expect: { timeout: 8_000 },
  use: {
    baseURL: "http://127.0.0.1:1420",
    locale: "en-US",
    acceptDownloads: true,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run dev -- --host 127.0.0.1",
    url: "http://127.0.0.1:1420",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
