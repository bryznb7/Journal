import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const deploy = fileURLToPath(new URL("../../../deploy/", import.meta.url));
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(NOWMENT|DAYBOOK|POSTGRES|SMTP|VAPID|TURNSTILE|COMPOSE)_/.test(name))) as NodeJS.ProcessEnv;
const composeMissing = spawnSync("docker", ["compose", "version"], { env: environment }).status !== 0;
const skip = composeMissing && !process.env.CI ? "docker compose not found" : false;

const project = "nowment-settings-test";

type Settings = Record<string, string>;
type Service = { image?: string; environment?: Record<string, string | null>; ports?: { published: string }[] };

type Named = Record<string, { name?: string; external?: boolean }>;
type Resolved = { status: number; stderr: string; services: Record<string, Service>; volumes: Named; networks: Named };

async function resolve(settings: Settings, ...overlays: string[]): Promise<Resolved> {
  const dir = mkdtempSync(path.join(tmpdir(), "compose-settings-"));
  try {
    const envFile = path.join(dir, "settings.env");
    writeFileSync(envFile, Object.entries(settings).map(([name, value]) => `${name}=${value}\n`).join(""));
    const files = ["compose.yaml", ...overlays].flatMap((file) => ["-f", path.join(deploy, file)]);
    const args = ["compose", "-p", project, "--env-file", envFile, ...files, "config", "--format", "json"];
    return await new Promise((done) => {
      execFile("docker", args, { env: environment, encoding: "utf8" }, (error, stdout, stderr) => {
        const { services = {}, volumes = {}, networks = {} } = error ? {} : JSON.parse(stdout);
        done({ status: error ? 1 : 0, stderr, services, volumes, networks });
      });
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const legal = ["LEGAL_OPERATOR", "LEGAL_REGION", "LEGAL_HOST", "LEGAL_BACKUP_PROVIDER", "LEGAL_EMAIL_PROVIDER", "LEGAL_GOVERNING_LAW", "LEGAL_EFFECTIVE_DATE"];
const received = {
  api: ["ORIGIN", "EMAIL_DAILY_LIMIT", ...legal],
  web: ["ORIGIN", "CONTACT_EMAIL", "ANDROID_PACKAGE", "ANDROID_CERT_SHA256", "FLAGS", "NOTICE", ...legal],
};
const local = [...new Set([...received.api, ...received.web, "PORT"])];
const release = ["VERSION", "API_DIGEST", "WEB_DIGEST"];
const required = ["ORIGIN", "SIGNUP_ALLOWLIST", ...release];

const named = (prefix: string, names: string[], value: (name: string) => string): Settings => Object.fromEntries(names.map((name) => [`${prefix}_${name}`, value(name)]));
const blank = () => "";
const oldValue = (name: string) => (name === "PORT" ? "4501" : `old ${name}`);
const newValue = (name: string) => (name === "PORT" ? "4502" : `new ${name}`);

function assertReceived(services: Record<string, Service>, value: (name: string) => string) {
  for (const [app, names] of Object.entries(received)) {
    for (const name of names) assert.equal(services[app].environment?.[`NOWMENT_${name}`], value(name), `${app} NOWMENT_${name}`);
  }
  assert.equal(services.proxy.ports?.[0].published, value("PORT"));
  assertOnlyNewNames(services);
}

function assertOnlyNewNames(services: Record<string, Service>) {
  for (const [name, service] of Object.entries(services)) {
    assert.deepEqual(Object.keys(service.environment ?? {}).filter((key) => key.startsWith("DAYBOOK_")), [], name);
  }
}

test("the settings example lists every setting under its new name only", () => {
  const names = readFileSync(path.join(deploy, ".env.example"), "utf8").split(/\r?\n/).map((line) => line.split("=")[0]);
  const expected = [...new Set([...local, ...required])].map((name) => `NOWMENT_${name}`);
  assert.deepEqual(names.filter((name) => name.startsWith("NOWMENT_")).sort(), expected.sort());
  assert.deepEqual(names.filter((name) => name.startsWith("DAYBOOK_")), []);
});

test("a settings file with the old names reaches the containers under the new names", { skip }, async () => {
  assertReceived((await resolve(named("DAYBOOK", local, oldValue))).services, oldValue);
});

test("a settings file with the new names reaches the containers", { skip }, async () => {
  assertReceived((await resolve(named("NOWMENT", local, newValue))).services, newValue);
});

test("a new name wins over the old one, and a blank new value counts as not set", { skip }, async () => {
  const old = named("DAYBOOK", local, oldValue);
  assertReceived((await resolve({ ...old, ...named("NOWMENT", local, newValue) })).services, newValue);
  assertReceived((await resolve({ ...old, ...named("NOWMENT", local, blank) })).services, oldValue);
});

test("a value with signs that Compose reads as syntax arrives as typed under either name", { skip }, async () => {
  const typed = "50% off: $HOME, ${PATH:-x} {and} #1";
  for (const prefix of ["NOWMENT", "DAYBOOK"]) {
    const { services } = await resolve({ [`${prefix}_NOTICE`]: `'${typed}'` });
    assert.equal(services.web.environment?.NOWMENT_NOTICE?.replaceAll("$$", "$"), typed, prefix);
  }
});

test("without settings, or with every one blank, the stack takes its local defaults", { skip }, async () => {
  for (const settings of [{}, { ...named("NOWMENT", local, blank), ...named("DAYBOOK", local, blank) }]) {
    const { services } = await resolve(settings);
    const { api, web, proxy } = services;
    assert.equal(api.environment?.NOWMENT_ORIGIN, "http://127.0.0.1:4318");
    assert.equal(api.environment?.NOWMENT_TRUST_PROXY, "true");
    assert.equal(api.environment?.NOWMENT_MEDIA_DIR, "/data/media");
    assert.equal(api.environment?.NOWMENT_EMAIL_DAILY_LIMIT, "");
    for (const name of received.web) assert.equal(web.environment?.[`NOWMENT_${name}`], "", name);
    assert.equal(proxy.ports?.[0].published, "4318");
    assertOnlyNewNames(services);
  }
});

test("mail comes from nowment@localhost unless the settings file names a sender", { skip }, async () => {
  const sender = async (settings: Settings) => (await resolve(settings)).services.api.environment?.SMTP_FROM;
  assert.deepEqual([await sender({}), await sender({ SMTP_FROM: "" }), await sender({ SMTP_FROM: "me@example.test" })], ["nowment@localhost", "nowment@localhost", "me@example.test"]);
  assert.match(readFileSync(path.join(deploy, ".env.example"), "utf8"), /^SMTP_FROM=nowment@localhost\r?$/m);
});

test("the e2e stack shares no port with the local stack, and its mail stays in its own inbox whatever the settings say", { skip }, async () => {
  const ports = (services: Record<string, Service>) => Object.values(services).flatMap((service) => service.ports ?? []).map((port) => port.published).sort();
  const real = { SMTP_HOST: "smtp.example.test", SMTP_PORT: "587", SMTP_FROM: "me@example.test", SMTP_FROM_NAME: "Me", SMTP_USERNAME: "me@example.test", SMTP_PASSWORD: "x", NOWMENT_PORT: "4318" };
  const { status, stderr, services } = await resolve(real, "compose.e2e.yaml");
  assert.equal(status, 0, stderr);
  assert.deepEqual(ports(services), ["24318", "24319"]);
  assert.deepEqual(ports((await resolve({})).services), ["4318", "8025"]);
  const smtp = Object.fromEntries(Object.entries(services.api.environment ?? {}).filter(([name]) => name.startsWith("SMTP_")));
  assert.deepEqual(smtp, { SMTP_HOST: "mailpit", SMTP_PORT: "1025", SMTP_FROM: "nowment@localhost", SMTP_FROM_NAME: "", SMTP_USERNAME: "", SMTP_PASSWORD: "" });
  const script = readFileSync(path.join(deploy, "../scripts/e2e-ci.sh"), "utf8");
  assert.match(script, /^origin=http:\/\/localhost:24318\r?$/m);
  assert.match(script, /^mailpit=http:\/\/127\.0\.0\.1:24319\r?$/m);
});

test("every volume and network of the e2e stack belongs to its own project, so removing them cannot reach another stack", { skip }, async () => {
  const { status, stderr, services, volumes, networks } = await resolve({}, "compose.e2e.yaml");
  assert.equal(status, 0, stderr);
  assert.deepEqual(Object.keys(volumes).sort(), ["nowment-mail", "nowment-media", "nowment-postgres"]);
  for (const [key, { name, external }] of Object.entries({ ...volumes, ...networks })) {
    assert.equal(name, `${project}_${key}`);
    assert.ok(!external, key);
  }
  for (const [name, service] of Object.entries(services)) assert.ok(!("container_name" in service), name);
});

const production: Settings = {
  ORIGIN: "https://nowment.example.test",
  SIGNUP_ALLOWLIST: "open",
  VERSION: "0123456789ab",
  API_DIGEST: `sha256:${"a".repeat(64)}`,
  WEB_DIGEST: `sha256:${"b".repeat(64)}`,
};
const password = { POSTGRES_PASSWORD: "x" };

test("the production overlay reads its required settings under either name", { skip }, async () => {
  for (const prefix of ["NOWMENT", "DAYBOOK"]) {
    const { status, stderr, services } = await resolve({ ...password, ...named(prefix, required, (name) => production[name]) }, "compose.prod.yaml");
    assert.equal(status, 0, stderr);
    assert.equal(services.api.image, `ghcr.io/bryznb7/nowment-api:0123456789ab@sha256:${"a".repeat(64)}`);
    assert.equal(services.web.image, `ghcr.io/bryznb7/nowment-web:0123456789ab@sha256:${"b".repeat(64)}`);
    assert.equal(services.api.environment?.NOWMENT_ORIGIN, "https://nowment.example.test");
    assert.equal(services.api.environment?.NOWMENT_SIGNUP_ALLOWLIST, "open");
    assert.equal(services.proxy.environment?.NOWMENT_SITE_ADDRESS, "https://nowment.example.test");
    assertOnlyNewNames(services);
  }
});

test("a required setting missing or blank under both names stops Compose and names the new one", { skip }, async () => {
  const overlays: [string, string[]][] = [["compose.prod.yaml", required], ["compose.load.yaml", release], ["compose.release.yaml", release]];
  await Promise.all(overlays.map(async ([file, names]) => {
    for (const missing of names) {
      const others = { ...password, ...named("NOWMENT", names.filter((name) => name !== missing), (name) => production[name]) };
      for (const settings of [others, { ...others, [`NOWMENT_${missing}`]: "", [`DAYBOOK_${missing}`]: "" }]) {
        const { status, stderr } = await resolve(settings, file);
        assert.notEqual(status, 0, `${file} loaded without ${missing}`);
        assert.match(stderr, new RegExp(`set NOWMENT_${missing} `), `${file} ${missing}`);
      }
    }
  }));
});
