import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { defineConfig, type BrowserContext } from "@playwright/test";

const accounts = (process.env.NOWMENT_E2E_ACCOUNTS ?? "").split(",").filter(Boolean);
const worker = Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const workers = accounts.length || 1;
if (worker >= workers) throw new Error(`E2E worker ${worker} has no account of its own; run at most ${workers}.`);
if (accounts.length) Object.assign(process.env, parseEnv(readFileSync(accounts[worker], "utf8")));

const baseURL = process.env.NOWMENT_E2E_BASE_URL;
let loopback = false;
try {
  const url = new URL(baseURL ?? "");
  loopback = url.protocol === "http:"
    && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
} catch {}
if (process.env.NOWMENT_E2E_ALLOW_RESTORE !== "1" || !loopback) {
  throw new Error("E2E restore requires NOWMENT_E2E_ALLOW_RESTORE=1 and a loopback NOWMENT_E2E_BASE_URL.");
}

let storageState: Awaited<ReturnType<BrowserContext["storageState"]>>;
try {
  const path = resolve(process.env.NOWMENT_E2E_STORAGE_STATE ?? "");
  if (!process.env.NOWMENT_E2E_STORAGE_STATE) throw new Error();
  execFileSync("git", ["check-ignore", "-q", "--", path], { stdio: "ignore" });
  storageState = JSON.parse(readFileSync(path, "utf8"));
  if (!storageState || !Array.isArray(storageState.cookies) || !Array.isArray(storageState.origins)) throw new Error();
} catch {
  throw new Error("NOWMENT_E2E_STORAGE_STATE must point to an existing, ignored signed-in state file (path redacted).");
}

export default defineConfig({
  testDir: "./e2e",
  workers: process.env.NOWMENT_A11Y_WRITE_BASELINE === "1" ? 1 : workers,
  outputDir: "./test-results",
  use: { baseURL, storageState, trace: { mode: "retain-on-failure", screenshots: false } },
  projects: [
    { name: "desktop", use: { browserName: "chromium", channel: "chromium", viewport: { width: 1440, height: 1000 } } },
    { name: "mobile", grepInvert: /@once/, use: { browserName: "chromium", channel: "chromium", viewport: { width: 390, height: 844 } } }
  ]
});
