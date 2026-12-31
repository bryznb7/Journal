import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../", import.meta.url));
const script = `import("./playwright.config.ts").then(({ default: { default: config = {}, ...rest } }) => {
  const { workers, use } = { ...rest, ...config };
  console.log(JSON.stringify({ workers, session: use.storageState.cookies[0].value, email: process.env.NOWMENT_E2E_EMAIL }));
});`;

function loadAsWorker(index: string | null, env: Record<string, string> = {}, handMade = false) {
  mkdirSync(path.join(web, ".auth"), { recursive: true });
  const folder = mkdtempSync(path.join(web, ".auth", "workers-"));
  try {
    const accounts = ["ann", "ben"].map((name) => {
      const file = path.relative(web, path.join(folder, name)).replaceAll("\\", "/");
      writeFileSync(path.join(web, `${file}.json`), JSON.stringify({ cookies: [{ value: `${name}-session` }], origins: [] }));
      writeFileSync(path.join(web, `${file}.env`), `NOWMENT_E2E_STORAGE_STATE=${file}.json\nNOWMENT_E2E_EMAIL=${name}@example.test\n`);
      return `${file}.env`;
    });
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(NOWMENT_|TEST_)/.test(name)));
    const child = spawnSync(process.execPath, ["--import", "tsx", "-e", script], {
      cwd: web,
      encoding: "utf8",
      env: { ...inherited, NOWMENT_E2E_ALLOW_RESTORE: "1", NOWMENT_E2E_BASE_URL: "http://localhost:24318", ...(handMade ? { NOWMENT_E2E_STORAGE_STATE: accounts[0].replace(/env$/, "json") } : { NOWMENT_E2E_ACCOUNTS: accounts.join(",") }), ...(index !== null && { TEST_PARALLEL_INDEX: index }), ...env } as unknown as NodeJS.ProcessEnv
    });
    return { error: child.stderr, value: child.status === 0 ? JSON.parse(child.stdout) : null };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

test("Playwright runs one worker per account, and each worker signs in as its own account", () => {
  const workers = ["0", "1"].map((index) => loadAsWorker(index));
  assert.deepEqual(workers.map(({ value }) => value), [
    { workers: 2, session: "ann-session", email: "ann@example.test" },
    { workers: 2, session: "ben-session", email: "ben@example.test" }
  ], workers.map(({ error }) => error).join("\n"));
});

test("a worker without an account of its own fails instead of sharing one", () => {
  for (const [index, handMade] of [["2", false], ["1", true]] as const) {
    const { value, error } = loadAsWorker(index, {}, handMade);
    assert.equal(value, null);
    assert.match(error, new RegExp(`worker ${index} has no account of its own`));
  }
});

test("a run with one hand-made account uses one worker", () => {
  const { value, error } = loadAsWorker(null, {}, true);
  assert.equal(value?.workers, 1, error);
  assert.equal(value.session, "ann-session");
});

test("writing the accessibility baseline uses one worker, because every test rewrites the same file", () => {
  assert.equal(loadAsWorker(null, { NOWMENT_A11Y_WRITE_BASELINE: "1" }).value?.workers, 1);
});
