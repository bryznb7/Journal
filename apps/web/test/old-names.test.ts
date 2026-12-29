import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { themeBootstrap } from "../components/theme-bootstrap";
import { forgetOfflineUser, signOutDevice, userDraftKeys } from "../lib/drafts";
import { forgetDeviceKey, loadDeviceKey, readDeviceSnapshot, saveDeviceKey } from "../lib/device-key";
import { hasSessionCookie } from "../lib/session-cookie";
import { fakeIndexedDb, settled } from "./fake-indexed-db";

const offlineTheme = readFileSync(new URL("../public/offline-theme.js", import.meta.url), "utf8");
const firstScripts = { "every page": themeBootstrap, "the offline page": offlineTheme };

function memoryStorage(entries: Record<string, string> = {}, refuse: (key: string) => boolean = () => false) {
  const values = new Map(Object.entries(entries));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { if (refuse(key)) throw new Error("QuotaExceededError"); values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; }
  };
}

function load(script: string, localStorage: unknown, sessionStorage: unknown = memoryStorage(), indexedDB?: unknown) {
  const root = { dataset: {} as DOMStringMap };
  const blocked = { get() { throw new Error("SecurityError"); } };
  const context = { indexedDB, document: { documentElement: root, head: { prepend() {} }, createElement: () => ({ setAttribute() {} }) } };
  Object.defineProperty(context, "localStorage", localStorage === "blocked" ? blocked : { value: localStorage });
  Object.defineProperty(context, "sessionStorage", sessionStorage === "blocked" ? blocked : { value: sessionStorage });
  runInNewContext(script, context);
  return root.dataset;
}
const key = (name: string) => ({ name }) as unknown as CryptoKey;
const held = (storage: ReturnType<typeof memoryStorage>) => Object.fromEntries([...storage.values].sort());

for (const [page, script] of Object.entries(firstScripts)) {
  test(`${page} moves stored values to the new names before it applies the theme`, () => {
    const local = memoryStorage({
      "daybook:theme": '{"appearanceMode":"dark"}', "daybook:text-size": "large", "daybook:sidebar-collapsed": "1", "daybook:offline-user": "7",
      "daybook:7:prompt-shuffle": '{"date":"2026-11-05","offset":2}',
      "daybook:7:journal:2026-11-05": "unsent", "daybook:7:journal:2026-11-05:base": "2026-11-05T08:00:00Z",
      "daybook:7:thought:new": "idea", "daybook:7:thought:new:created": "sending",
      "someone-else": "untouched"
    });
    const session = memoryStorage({ "daybook:7:journal-onboarding-dismissed": "1", "daybook:7:thought:42": "earlier" });
    const root = load(script, local, session);
    assert.equal(root.theme, "dark");
    assert.deepEqual(held(local), {
      "nowment:theme": '{"appearanceMode":"dark"}', "nowment:text-size": "large", "nowment:sidebar-collapsed": "1", "nowment:offline-user": "7",
      "daybook:offline-user": "7", "nowment:old-tab-user": "7",
      "nowment:7:prompt-shuffle": '{"date":"2026-11-05","offset":2}',
      "nowment:7:journal:2026-11-05": "unsent", "nowment:7:journal:2026-11-05:base": "2026-11-05T08:00:00Z",
      "nowment:7:thought:new": "idea", "nowment:7:thought:new:created": "sending",
      "someone-else": "untouched"
    });
    assert.deepEqual(held(session), { "nowment:7:journal-onboarding-dismissed": "1", "nowment:7:thought:42": "earlier" });
    load(script, local, session);
    assert.equal(local.length, 12, "a second load changes nothing");
  });

  test(`${page} finishes a sign-out made in a tab that still runs the previous version`, async () => {
    const local = memoryStorage({
      "daybook:offline-user": "7", "daybook:7:journal:2026-11-05": "unsent", "daybook:7:journal:2026-11-05:base": "b", "daybook:7:thought:new": "idea",
      "daybook:7:prompt-shuffle": "{}", "daybook:8:thought:1": "someone else's", "daybook:text-size": "large"
    });
    const db = fakeIndexedDb({ "nowment-keys": [[7, key("mine")], ["snapshot:7", "copy"], [8, key("other")]] });
    load(script, local, undefined, db.idb);
    await settled();
    assert.equal(local.getItem("nowment:7:journal:2026-11-05"), "unsent", "nothing is cleared while the person stays signed in");
    assert.deepEqual(Object.keys(db.entries("nowment-keys")).sort(), ["7", "8", "snapshot:7"]);
    local.removeItem("daybook:offline-user");
    load(script, local, undefined, db.idb);
    await settled();
    assert.deepEqual(held(local), { "nowment:7:prompt-shuffle": "{}", "nowment:8:thought:1": "someone else's", "nowment:text-size": "large" });
    assert.deepEqual(db.entries("nowment-keys"), { 8: key("other") });
  });

  test(`${page} clears an old tab's sign-out without creating a key database or touching the person signed in now`, async () => {
    const local = memoryStorage({ "nowment:old-tab-user": "7", "nowment:offline-user": "8", "nowment:7:thought:new": "idea", "nowment:8:thought:new": "mine" });
    const db = fakeIndexedDb();
    load(script, local, undefined, db.idb);
    await settled();
    assert.deepEqual(held(local), { "nowment:offline-user": "8", "nowment:8:thought:new": "mine" });
    assert.deepEqual(db.names(), []);
  });

  test(`${page} leaves a draft under its old name while anything of it exists under the new one`, () => {
    const day = "7:journal:2026-11-05";
    const old = { [`daybook:${day}`]: "from the old tab", [`daybook:${day}:base`]: "old base" };
    for (const [part, value] of [["", "newer writing"], [":base", "new base"], [":created", "sending"]]) {
      const local = memoryStorage({ ...old, [`nowment:${day}${part}`]: value, "daybook:7:journal:2026-11-06": "another day" });
      load(script, local);
      assert.deepEqual(held(local), { ...old, [`nowment:${day}${part}`]: value, "nowment:7:journal:2026-11-06": "another day" }, `new name holds ${part || "the draft"}`);
      local.removeItem(`nowment:${day}${part}`);
      load(script, local);
      assert.deepEqual(held(local), { "nowment:7:journal:2026-11-05": "from the old tab", "nowment:7:journal:2026-11-05:base": "old base", "nowment:7:journal:2026-11-06": "another day" }, "it moves once the newer one is saved");
    }
  });

  test(`${page} keeps the value under the new name for everything that is not a draft`, () => {
    const local = memoryStorage({ "daybook:theme": '{"appearanceMode":"light"}', "nowment:theme": '{"appearanceMode":"dark"}' });
    assert.equal(load(script, local).theme, "dark");
    assert.deepEqual(held(local), { "nowment:theme": '{"appearanceMode":"dark"}' });
  });

  test(`${page} loses nothing when storage is full, and works when it is blocked`, () => {
    const entries = { "daybook:7:journal:2026-11-05": "unsent", "daybook:7:journal:2026-11-05:base": "b", "daybook:text-size": "large" };
    const full = memoryStorage(entries, (key) => key.endsWith(":base"));
    load(script, full);
    assert.deepEqual(held(full), { "daybook:7:journal:2026-11-05": "unsent", "daybook:7:journal:2026-11-05:base": "b", "nowment:text-size": "large" });
    const session = memoryStorage({ "daybook:7:thought:new": "idea" });
    load(script, "blocked", session);
    assert.deepEqual(held(session), { "nowment:7:thought:new": "idea" }, "one blocked storage does not stop the other");
    load(script, "blocked", "blocked");
    const unmarked = memoryStorage({ "daybook:offline-user": "7" }, (key) => key === "nowment:old-tab-user");
    load(script, unmarked);
    assert.deepEqual(held(unmarked), { "daybook:offline-user": "7" }, "the id moves together with its marker or not at all");
  });
}

test("signing out and deleting the account clear this person's drafts and id under both names", async () => {
  const mine = ["7:journal:2026-11-05", "7:journal:2026-11-05:base", "7:thought:new:created"].flatMap((key) => [`daybook:${key}`, `nowment:${key}`]);
  const seed = () => memoryStorage(Object.fromEntries([...mine, "daybook:offline-user", "nowment:offline-user", "nowment:old-tab-user", "nowment:text-size", "daybook:8:thought:1", "nowment:8:thought:1"].map((key) => [key, "x"]).concat([
    ["daybook:theme", '{"appearanceMode":"dark","saving":{"userId":"7","at":1}}'], ["nowment:theme", '{"appearanceMode":"dark","saving":{"userId":"7","at":1}}']
  ])));
  const left = { "daybook:8:thought:1": "x", "nowment:8:thought:1": "x", "nowment:text-size": "x", "nowment:theme": '{"appearanceMode":"dark"}' };
  assert.deepEqual(userDraftKeys(seed(), "7").sort(), [...mine].sort(), "an old draft counts as unsaved writing");
  const signedOut = seed();
  await signOutDevice(async () => new Response(null, { status: 204 }), signedOut, "7");
  assert.deepEqual(held(signedOut), left);
  const deleted = seed();
  for (const key of userDraftKeys(deleted, "7")) deleted.removeItem(key);
  forgetOfflineUser(deleted);
  assert.deepEqual(held(deleted), left);
});

test("the key database moves entry by entry, keeps newer entries, and is deleted afterwards", async () => {
  const db = fakeIndexedDb({
    "daybook-keys": [[701, key("old")], ["snapshot:701", "old copy"], [702, key("other")]],
    "nowment-keys": [["snapshot:701", "new copy"]]
  });
  assert.deepEqual(await loadDeviceKey(701, db.idb), key("old"), "the journal stays unlocked");
  assert.equal(await readDeviceSnapshot(701, db.idb), "new copy");
  await settled();
  assert.deepEqual(db.names(), ["nowment-keys"]);
  assert.deepEqual(db.entries("nowment-keys"), { 701: key("old"), 702: key("other"), "snapshot:701": "new copy" });
  assert.ok(db.log.indexOf("daybook-keys deleted") > db.log.lastIndexOf("nowment-keys put"));
});

test("a device without the old key database never gets one", async () => {
  const db = fakeIndexedDb();
  assert.equal(await loadDeviceKey(703, db.idb), null);
  await saveDeviceKey(703, key("mine"), db.idb);
  await settled();
  assert.deepEqual(db.names(), ["nowment-keys"]);
  assert.ok(!db.log.some((step) => step.startsWith("daybook-keys")));
});

test("a key database that cannot be copied is kept for the next load", async () => {
  for (const step of ["daybook-keys getAll", "nowment-keys put", "daybook-keys open"]) {
    const db = fakeIndexedDb({ "daybook-keys": [[704, key("old")]] });
    db.broken.add(step);
    assert.equal(await loadDeviceKey(704, db.idb), null, step);
    await settled();
    assert.deepEqual(db.entries("daybook-keys"), { 704: key("old") }, step);
  }
});

test("a snapshot too large to copy does not lock the journal, and stays for the next load", async () => {
  const db = fakeIndexedDb({ "daybook-keys": [[707, key("old")], ["snapshot:707", "copy"]] });
  db.broken.add("nowment-keys put snapshot:707");
  assert.deepEqual(await loadDeviceKey(707, db.idb), key("old"));
  await settled();
  assert.deepEqual(db.entries("daybook-keys"), { 707: key("old"), "snapshot:707": "copy" });
});

test("forgetting a device key clears it under both names, also when the move failed", async () => {
  for (const broken of [undefined, "nowment-keys put"]) {
    const db = fakeIndexedDb({ "daybook-keys": [[705, key("old")], ["snapshot:705", "copy"], [706, key("other")]] });
    if (broken) db.broken.add(broken);
    await forgetDeviceKey(705, db.idb);
    await settled();
    assert.deepEqual({ ...db.entries("daybook-keys"), ...db.entries("nowment-keys") }, { 706: key("other") }, String(broken));
  }
});

test("a page counts as signed in with either cookie name", () => {
  const jar = (...names: string[]) => ({ has: (name: string) => names.includes(name) });
  assert.equal(hasSessionCookie(jar("nowment_session")), true);
  assert.equal(hasSessionCookie(jar("daybook_session")), true);
  assert.equal(hasSessionCookie(jar("other")), false);
});
