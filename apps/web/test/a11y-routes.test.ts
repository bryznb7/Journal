import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { baselineKey, PUBLIC_ROUTES, routePattern, SCHEMES, SIGNED_IN_ROUTES, surfacesFor } from "../e2e/a11y-routes";

type Baseline = Record<string, Record<string, number>>;

const web = resolve(__dirname, "..");
const root = resolve(web, "../..");
const BASELINE = "apps/web/e2e/a11y-baseline.json";
const PROJECTS = ["desktop", "mobile"];

const readBaseline = (): Baseline => JSON.parse(readFileSync(resolve(root, BASELINE), "utf8"));

function git(...args: string[]) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))) as NodeJS.ProcessEnv;
  return spawnSync("git", args, { cwd: root, env, encoding: "utf8" });
}

function mainBaseline(): { baseline?: Baseline; reason?: string } {
  if (git("rev-parse", "--verify", "--quiet", "origin/main").status !== 0) return { reason: "origin/main is missing" };
  const base = git("merge-base", "HEAD", "origin/main");
  if (base.status !== 0) return { reason: "HEAD has no merge base with origin/main" };
  const shown = git("show", `${base.stdout.trim()}:${BASELINE}`);
  if (shown.status !== 0) return { reason: `the merge base with origin/main has no ${BASELINE}` };
  return { baseline: JSON.parse(shown.stdout) };
}

const loosened = (current: Baseline, base: Baseline) =>
  Object.entries(current).flatMap(([key, rules]) =>
    Object.entries(rules)
      .filter(([rule, count]) => count > (base[key]?.[rule] ?? 0))
      .map(([rule, count]) => `${key} ${rule}: ${count} is above the base's ${base[key]?.[rule] ?? 0}`));

const specSources = (): [string, string][] => readdirSync(resolve(web, "e2e"))
  .filter((file) => file.endsWith(".spec.ts") && file !== "a11y.spec.ts")
  .map((file) => [file, readFileSync(resolve(web, "e2e", file), "utf8")]);

function gotoPaths(): [string, string][] {
  return specSources()
    .flatMap(([file, source]) => [...source.matchAll(/\.goto\(\s*(["'`])(\/(?:(?!\1).)*)\1/g)]
      .map((match): [string, string] => [file, match[2]]));
}

function covers(scanned: Set<string>, wanted: string) {
  const want = wanted.split("/");
  return [...scanned].some((pattern) => {
    const have = pattern.split("/");
    return have.length === want.length && want.every((part, i) =>
      part === have[i] || (part === ":param" && (have[i] === ":date" || have[i] === ":id")));
  });
}

test("routePattern folds dates, ids and templates", () => {
  assert.equal(routePattern("/journal/2026-09-02"), "/journal/:date");
  assert.equal(routePattern("/thoughts/17"), "/thoughts/:id");
  assert.equal(routePattern("/journal/${today}"), "/journal/:param");
  assert.equal(routePattern("/print?from=2026-01-01"), "/print");
  assert.equal(routePattern("/settings#reminder"), "/settings");
  assert.equal(routePattern("/#/journal/2026-09-07"), "/");
  assert.equal(routePattern("/journal/${late ? today : other}/print"), "/journal/:param/print");
  assert.equal(routePattern("/year/${day.split(\"/\")[0]}#top"), "/year/:param");
  assert.equal(routePattern("/thoughts/${idOf({ tag: \"#work\" })}/edit?view=read"), "/thoughts/:param/edit");
});

test("covers matches a template segment only against a date or an id", () => {
  const scanned = new Set(["/journal/:date", "/year/:id", "/week"]);
  assert.ok(covers(scanned, "/journal/:param"));
  assert.ok(covers(scanned, "/year/:param"));
  assert.ok(!covers(scanned, "/thoughts/:param"));
  assert.ok(!covers(new Set(["/journal"]), "/journal/:param"));
});

test("the scan visits every page the e2e specs visit", () => {
  const scanned = new Set([...PUBLIC_ROUTES, ...SIGNED_IN_ROUTES].map(routePattern));
  const paths = gotoPaths();
  for (const [file, source] of specSources()) {
    if (source.includes("page.goto(")) assert.ok(paths.some(([from]) => from === file), `${file}: no goto path read`);
  }
  for (const [file, path] of paths) assert.ok(covers(scanned, routePattern(path)), `${file}: ${path}`);
});

test("a baseline key names the project, the dark theme, the page and the open surface", () => {
  assert.equal(baselineKey("desktop", "light", "/dashboard"), "desktop /dashboard");
  assert.equal(baselineKey("mobile", "dark", "/thoughts/999999999"), "mobile dark /thoughts/missing");
  assert.equal(baselineKey("mobile", "dark", "/dashboard", "account menu"), "mobile dark /dashboard + account menu");
});

test("a surface one project hides is scanned only in the other", () => {
  const names = (project: string) => surfacesFor(project).map((surface) => surface.name);
  assert.ok(names("mobile").includes("month") && !names("desktop").includes("month"));
  assert.ok(names("desktop").includes("date chooser") && !names("mobile").includes("date chooser"));
  assert.ok(names("mobile").includes("account menu") && names("desktop").includes("account menu"));
});

test("the baseline names only scanned pages and surfaces and only counts above zero", () => {
  const keys = new Set(PROJECTS.flatMap((project) => SCHEMES.flatMap((scheme) => [
    ...[...PUBLIC_ROUTES, ...SIGNED_IN_ROUTES].map((route) => baselineKey(project, scheme, route)),
    ...surfacesFor(project).map((surface) => baselineKey(project, scheme, surface.route, surface.name))
  ])));
  for (const [key, rules] of Object.entries(readBaseline())) {
    assert.ok(keys.has(key), `stale baseline key: ${key}`);
    for (const [rule, count] of Object.entries(rules)) assert.ok(count > 0, `${key} ${rule}`);
  }
});

test("a higher count or a new key loosens the baseline, a lower one does not", () => {
  const base = { "desktop /": { "color-contrast": 2 } };
  assert.deepEqual(loosened({ "desktop /": { "color-contrast": 1 } }, base), []);
  assert.deepEqual(loosened({}, base), []);
  assert.equal(loosened({ "desktop /": { "color-contrast": 3 } }, base).length, 1);
  assert.equal(loosened({ "desktop /": { label: 1 } }, base).length, 1);
  assert.equal(loosened({ "mobile /": { "color-contrast": 1 } }, base).length, 1);
});

test("the baseline only goes down against main", (t) => {
  const { baseline, reason } = mainBaseline();
  if (!baseline) return t.diagnostic(`not compared: ${reason}`);
  assert.deepEqual(loosened(readBaseline(), baseline), []);
});

test("a run that writes the baseline cannot pass", () => {
  const spec = readFileSync(resolve(web, "e2e/a11y.spec.ts"), "utf8").replaceAll("\r\n", "\n");
  assert.match(spec, /if \(WRITING && process\.env\.CI\) throw new Error\(/);
  assert.match(spec, /record\(key, counts\);\n      continue;/);
  assert.match(spec, /if \(WRITING\) throw new Error\("baseline written; rerun without DAYBOOK_A11Y_WRITE_BASELINE to compare"\);/);
});
