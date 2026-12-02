#!/usr/bin/env node
/**
 * Pre-release check (E5).
 *
 * Runs locally before pushing a v* tag. Verifies everything that can be
 * checked *without* actually signing or building: version consistency,
 * updater public key, release workflow wiring, platform configs, and the
 * signing key when supplied via env. Does not need `gh` or network.
 *
 * Usage:
 *   node scripts/release-check.mjs
 *   TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.vellink/updater.key)" node scripts/release-check.mjs
 *   node scripts/release-check.mjs --quiet   (only failures)
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const quiet = process.argv.includes("--quiet");
const read = (p) => readFileSync(resolve(root, p), "utf8");
const log = (ok, msg) => {
  if (!quiet || !ok) console.log(`${ok ? "PASS" : "FAIL"} ${msg}`);
};
let failures = 0;
const check = (ok, msg, detail = "") => {
  log(ok, detail ? `${msg} — ${detail}` : msg);
  if (!ok) failures += 1;
};

const pkg = JSON.parse(read("package.json"));
const tauri = JSON.parse(read("src-tauri/tauri.conf.json"));
const cargo = read("src-tauri/Cargo.toml");
const workflow = read(".github/workflows/build-desktop.yml");

// 1. Version in three places
const version = pkg.version;
check(
  tauri.version === version && cargo.includes(`version = "${version}"`),
  `version ${version} consistent in package.json / tauri.conf.json / Cargo.toml`,
  `tauri=${tauri.version}, cargo=${/version = "([^"]+)"/.exec(cargo)?.[1] ?? "?"}`,
);

// 2. Updater endpoint + pubkey present and configured
const endpoint = tauri.plugins?.updater?.endpoints?.[0] ?? "";
const pubkey = tauri.plugins?.updater?.pubkey ?? "";
check(endpoint.startsWith("https://"), "updater endpoint is HTTPS", endpoint);
check(pubkey.length > 100, "updater public key present", `${pubkey.length} chars`);

// 3. Bundle settings required for a usable updater
check(tauri.bundle?.createUpdaterArtifacts === true, "createUpdaterArtifacts enabled");
check(
  tauri.plugins?.updater?.windows?.installMode === "passive",
  "Windows updater uses passive install",
);

// 4. Release workflow wiring
check(
  /tags:\s*\["v\*"\]/.test(workflow) && /workflow_dispatch/.test(workflow),
  "workflow triggers on v* tags and manual dispatch",
);
check(/uploadUpdaterJson:\s*true/.test(workflow), "workflow uploads latest.json");
check(/releaseDraft:\s*false/.test(workflow), "releases are not drafts (latest.json is readable)");

// 4b. Offline channel: a parallel ~130 MB installer for air-gapped machines must not
// produce updater artifacts (otherwise it would overwrite latest.json's NSIS URL).
check(existsSync(resolve(root, "src-tauri/tauri.offline.json")), "tauri.offline.json exists");
if (existsSync(resolve(root, "src-tauri/tauri.offline.json"))) {
  const offline = JSON.parse(read("src-tauri/tauri.offline.json"));
  check(
    offline.bundle?.windows?.webviewInstallMode?.type === "offlineInstaller",
    "offline config embeds WebView2 runtime",
  );
  check(
    offline.bundle?.createUpdaterArtifacts === false,
    "offline config disables updater artifacts (latest.json stays on the online build)",
  );
}
check(
  /--config src-tauri\/tauri\.offline\.json/.test(workflow),
  "workflow builds the offline installer with the offline config",
);
check(
  /gh release upload/.test(workflow) && /-offline\.exe/.test(workflow),
  "workflow attaches the renamed offline installer to the release",
);
check(/max-parallel:\s*1/.test(workflow), "platform builds are serialised (single latest.json)");
check(
  /TAURI_SIGNING_PRIVATE_KEY/.test(workflow) && /TAURI_SIGNING_PRIVATE_KEY_PASSWORD/.test(workflow),
  "workflow passes both signing env vars (CLI must not prompt)",
);

// 5. Platform configs for E4 (must keep native controls on macOS)
for (const name of ["tauri.windows.conf.json", "tauri.linux.conf.json"]) {
  const path = `src-tauri/${name}`;
  check(existsSync(resolve(root, path)), `${path} exists`);
  if (existsSync(resolve(root, path))) {
    const cfg = JSON.parse(read(path));
    check(cfg.app?.windows?.[0]?.decorations === false, `${name} disables decorations`);
  }
}
if (existsSync(resolve(root, "src-tauri/tauri.macos.conf.json"))) {
  const mac = JSON.parse(read("src-tauri/tauri.macos.conf.json"));
  check(
    mac.app?.windows?.[0]?.decorations !== false,
    "macOS keeps decorations (native traffic lights preserved)",
  );
}

// 6. Signing key, when provided
const key = (process.env.TAURI_SIGNING_PRIVATE_KEY ?? "").replace(/\s/g, "");
if (key) {
  check(
    key.startsWith("dW50cnVzdGVk") && key.length >= 200,
    "signing key format valid",
    `${key.length} chars`,
  );
} else {
  // Missing key is a warning here: the CI preflight gate already blocks tag
  // releases without it. Local checks should still pass for development work.
  console.log(
    "WARN signing key not in env — set TAURI_SIGNING_PRIVATE_KEY before pushing a v* tag (CI preflight enforces this)",
  );
}

console.log("");
if (failures > 0) {
  console.error(`${failures} check(s) failed. Fix them before pushing a v* tag.`);
  process.exit(1);
}
console.log("All release checks passed.");
