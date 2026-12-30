#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
const WEB = path.join(ROOT, "apps", "web");
const PORT = Number(process.env.NOWMENT_RUN_PORT ?? 14318);
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65534 || [4318, 4317, 8025, 8024].includes(PORT)) fail("NOWMENT_RUN_PORT must be a free port from 1024 to 65534, and not one the real stack uses");
const MAIL_PORT = PORT + 1;
const PROJECT = `nowment-run-${PORT}`;
const ORIGIN = `http://localhost:${PORT}`;
const MAILPIT = `http://127.0.0.1:${MAIL_PORT}`;
const STATE = path.join(WEB, ".auth", PROJECT);
const SESSION = path.join(STATE, "session.json");
const ACCOUNT = path.join(STATE, "account.env");
const SHOTS = path.join(STATE, "shots");
const COMPOSE_FILE = path.join(ROOT, "deploy", "compose.yaml");
const VIEWPORTS = { desktop: { width: 1440, height: 1000 }, mobile: { width: 390, height: 844 } };

const USAGE = `usage: node .claude/skills/run-nowment/driver.mjs <command>
  up                         build and start the throwaway stack, sign up an account
  account                    replace the account with a fresh, empty one
  drive                      run browser commands from stdin, one per line
  api <METHOD> /api/<path> [json]
                             call the API as the account
  mail                       print the newest message in the throwaway inbox
  compose <args...>          run docker compose on the throwaway project
  down                       delete the stack, its data, its images and the account

drive commands:
  nav <path>            wait <selector>        click <selector>
  fill <selector> => <text>                    press <key>
  text [selector]       ss [name]              eval <js>
  viewport desktop|mobile                      theme light|dark
  seed                  offline                online
  signed-out            errors`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function stackEnv() {
  const read = new Set([...readFileSync(COMPOSE_FILE, "utf8").matchAll(/\$\{(\w+)/g)].map((match) => match[1]));
  const kept = Object.entries(process.env).filter(([key]) => !read.has(key) && !key.startsWith("COMPOSE_"));
  return {
    ...Object.fromEntries(kept),
    COMPOSE_DISABLE_ENV_FILE: "1",
    NOWMENT_PORT: String(PORT),
    NOWMENT_RUN_MAIL_PORT: String(MAIL_PORT),
    NOWMENT_ORIGIN: ORIGIN,
    NOWMENT_CONTACT_EMAIL: "help@example.test",
    NOWMENT_LEGAL_OPERATOR: "Example Operator",
    NOWMENT_LEGAL_REGION: "Example Region",
    NOWMENT_LEGAL_HOST: "Example Host",
    NOWMENT_LEGAL_BACKUP_PROVIDER: "Example Backups",
    NOWMENT_LEGAL_EMAIL_PROVIDER: "Mailpit",
    NOWMENT_LEGAL_GOVERNING_LAW: "the laws of Example",
    NOWMENT_LEGAL_EFFECTIVE_DATE: "2026-12-01",
    NOWMENT_FLAGS: capture(process.execPath, [path.join(ROOT, "scripts", "flags.mjs"), "all"]),
  };
}

function capture(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) fail(`${command} ${args[0]} failed: ${result.error?.message ?? result.stderr.trim()}`);
  return result.stdout.trim();
}

function compose(...args) {
  const files = ["-p", PROJECT, "-f", COMPOSE_FILE, "-f", path.join(HERE, "compose.run.yaml")];
  return spawnSync("docker", ["compose", ...files, ...args], { env: stackEnv(), stdio: "inherit" }).status ?? 1;
}

function refuseForeignStack() {
  const stacks = JSON.parse(capture("docker", ["compose", "ls", "-a", "--format", "json"]));
  const other = stacks.find((stack) => stack.Name === PROJECT && !stack.ConfigFiles.toLowerCase().split(",").includes(COMPOSE_FILE.toLowerCase()));
  if (other) fail(`${PROJECT} belongs to another worktree (${other.ConfigFiles}). Set NOWMENT_RUN_PORT to another port, such as ${PORT + 10}.`);
}

function readAccount() {
  if (!existsSync(ACCOUNT) || !existsSync(SESSION)) fail("No account yet. Run the up command first.");
  const values = Object.fromEntries(readFileSync(ACCOUNT, "utf8").trim().split("\n").map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
  return { ...values, NOWMENT_E2E_BASE_URL: ORIGIN };
}

function createAccount() {
  mkdirSync(STATE, { recursive: true });
  rmSync(ACCOUNT, { force: true });
  const args = [path.join(ROOT, "scripts", "e2e-account.mjs"), "--origin", ORIGIN, "--mailpit", MAILPIT, "--out", SESSION, "--env-out", ACCOUNT];
  if (spawnSync(process.execPath, args, { stdio: "inherit" }).status !== 0) fail("Creating the account failed.");
}

function request(method, route, body) {
  const cookie = JSON.parse(readFileSync(SESSION, "utf8")).cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
  const headers = { Cookie: cookie, Origin: ORIGIN, "X-Nowment-Contract": "1", ...(body && { "Content-Type": "application/json" }) };
  return fetch(new URL(route, ORIGIN), { method, headers, body });
}

const signedIn = async () => existsSync(SESSION) && existsSync(ACCOUNT) && (await request("GET", "/api/auth/me")).ok;

async function up() {
  refuseForeignStack();
  if (compose("up", "-d", "--build", "--wait") !== 0) {
    compose("logs", "--no-color", "--tail", "60");
    fail("The stack did not start.");
  }
  if (!(await signedIn())) createAccount();
  console.log(`app   ${ORIGIN}\nmail  ${MAILPIT}\nlogin ${ACCOUNT}`);
}

async function api([method, given, body]) {
  const at = given?.indexOf("/api/") ?? -1;
  if (at < 0) fail("usage: api <METHOD> /api/<path> [json]");
  const route = given.slice(at);
  readAccount();
  const response = await request(method.toUpperCase(), route, body);
  console.log(`HTTP ${response.status}`);
  console.log(await response.text());
  if (!response.ok) process.exitCode = 1;
}

async function mail() {
  const { messages } = await (await fetch(`${MAILPIT}/api/v1/messages?limit=1`)).json();
  if (!messages.length) return console.log("The inbox is empty.");
  const { Subject, Text } = await (await fetch(`${MAILPIT}/api/v1/message/${messages[0].ID}`)).json();
  console.log(`${Subject}\n\n${Text}`);
}

async function drive() {
  Object.assign(process.env, readAccount());
  const load = createRequire(path.join(WEB, "package.json"));
  const { chromium } = load("playwright-core");
  const { tsImport } = await import(pathToFileURL(load.resolve("tsx/esm/api")).href);
  const journal = await tsImport(pathToFileURL(path.join(WEB, "e2e", "journal.ts")).href, import.meta.url);
  const sample = JSON.parse(readFileSync(path.join(WEB, "e2e", "fixtures", "nowment-backup.json"), "utf8"));
  mkdirSync(SHOTS, { recursive: true });

  const browser = await chromium.launch({ channel: "chromium" });
  const problems = [];
  let page;
  let shot = 0;

  async function open(storageState) {
    await page?.context().close();
    const context = await browser.newContext({ baseURL: ORIGIN, viewport: VIEWPORTS.desktop, storageState });
    context.setDefaultTimeout(15_000);
    page = await context.newPage();
    page.on("console", (message) => { if (message.type() === "error") problems.push(`console: ${message.text()}`); });
    page.on("pageerror", (error) => problems.push(`page: ${error.message}`));
    page.on("response", (response) => { if (response.status() >= 400) problems.push(`HTTP ${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`); });
    if (storageState) await journal.trustDevice(page);
  }

  async function screenshot(name) {
    const file = path.join(SHOTS, `${name || String(++shot).padStart(2, "0")}.png`);
    await page.screenshot({ path: file, animations: "disabled" });
    console.log(`screenshot ${file}`);
  }

  const commands = {
    nav: async (route) => {
      const response = await page.goto(route);
      console.log(`HTTP ${response?.status() ?? "none"} ${new URL(page.url()).pathname}`);
    },
    wait: (selector) => page.locator(selector).first().waitFor(),
    click: (selector) => page.locator(selector).click(),
    fill: (rest) => {
      const at = rest.indexOf(" => ");
      if (at < 0) throw new Error("usage: fill <selector> => <text>");
      return page.locator(rest.slice(0, at)).fill(rest.slice(at + 4));
    },
    press: (key) => page.keyboard.press(key),
    text: async (selector) => console.log(await page.locator(selector || "body").first().innerText()),
    ss: screenshot,
    eval: async (code) => console.log(JSON.stringify(await page.evaluate(code))),
    viewport: (name) => {
      if (!VIEWPORTS[name]) throw new Error("usage: viewport desktop|mobile");
      return page.setViewportSize(VIEWPORTS[name]);
    },
    theme: (colorScheme) => page.emulateMedia({ colorScheme }),
    seed: () => journal.restoreBackup(page.request, { ...sample, settings: { ...sample.settings, appearanceMode: "system" } }),
    offline: () => page.context().setOffline(true),
    online: () => page.context().setOffline(false),
    "signed-out": () => open(undefined),
    errors: () => console.log(problems.length ? problems.join("\n") : "no errors"),
  };

  try {
    await open(SESSION);
    for await (const raw of createInterface({ input: process.stdin })) {
      const line = raw.trim();
      if (!line) continue;
      const [name] = line.split(" ", 1);
      console.log(`> ${line}`);
      if (!commands[name]) throw new Error(`unknown command ${name}\n${USAGE}`);
      await commands[name](line.slice(name.length).trim());
    }
  } catch (error) {
    console.error(stripVTControlCharacters(error.message));
    if (page) await screenshot("failed").catch(() => {});
    if (problems.length) console.error(problems.join("\n"));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

function down() {
  refuseForeignStack();
  if (compose("down", "-v", "--remove-orphans", "--rmi", "local") !== 0) fail("The stack was not removed.");
  rmSync(STATE, { recursive: true, force: true });
}

const [command, ...args] = process.argv.slice(2);
const actions = { up, account: createAccount, drive, api: () => api(args), mail, compose: () => { process.exitCode = compose(...args); }, down };
if (!actions[command]) fail(USAGE);
await actions[command]();
