import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { lint, readConfig } from "markdownlint/sync";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const configFile = fileURLToPath(new URL("../../../.markdownlint.json", import.meta.url));
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))) as NodeJS.ProcessEnv;
const maintained = /^(?:README|AGENTS|CODING_STANDARDS|SECURITY)\.md$|^docs\/(?!superpowers\/).+\.md$/;

const maintainedDocs = () => execFileSync("git", ["ls-files", "-z"], { cwd: root, env: gitEnv, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter((file) => maintained.test(file));

test("the maintained Markdown passes markdownlint", () => {
  const files = maintainedDocs();
  assert.ok(files.includes("README.md") && files.some((file) => file.startsWith("docs/")));
  const results = lint({ files: files.map((file) => `${root}${file}`), config: readConfig(configFile), noInlineConfig: true });
  const findings = Object.entries(results).flatMap(([file, errors]) => errors.map((e) => `${file.slice(root.length)}:${e.lineNumber} ${e.ruleNames[0]} ${e.ruleDescription}${e.errorDetail ? ` [${e.errorDetail}]` : ""}`));
  assert.equal(findings.join("\n"), "");
});

test("the markdownlint config turns off line length and nothing else", () => {
  assert.deepEqual(readConfig(configFile), { MD013: false });
});
