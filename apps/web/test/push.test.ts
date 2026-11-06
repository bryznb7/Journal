import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { mock } from "node:test";
import { base64UrlBytes, forgetThisDevice, reminderBody, reminderCardState, reminderMode, saveAction, saveReminder, sameKey, turnOffReminder } from "../lib/push";
import type { Reminder } from "../lib/types";

test("reminderMode picks the first blocking state", () => {
  const base = { configured: true, hasPush: true, isIos: false, standalone: false, permission: "default" as NotificationPermission };
  const cases: [Partial<typeof base>, string][] = [
    [{ configured: false }, "not-configured"],
    [{ configured: false, isIos: true, hasPush: false }, "not-configured"],
    [{ isIos: true, standalone: false, hasPush: false }, "ios-install"],
    [{ isIos: true, standalone: false, hasPush: true }, "ios-install"],
    [{ hasPush: false }, "unsupported"],
    [{ isIos: true, standalone: true, hasPush: false }, "unsupported"],
    [{ permission: "denied" }, "denied"],
    [{ permission: "default" }, "ready"],
    [{ permission: "granted" }, "ready"],
    [{ isIos: true, standalone: true }, "ready"]
  ];
  for (const [change, want] of cases) assert.equal(reminderMode({ ...base, ...change }), want, JSON.stringify(change));
});

test("reminderBody keeps only the subscription fields", () => {
  const json = { endpoint: "https://push.example/a", expirationTime: null, keys: { p256dh: "P", auth: "A" } };
  const subscription = { endpoint: json.endpoint, keys: { p256dh: "P", auth: "A" } };
  assert.deepEqual(reminderBody("20:00", "Europe/London", json), { time: "20:00", timeZone: "Europe/London", subscription });
  assert.deepEqual(reminderBody("20:00", "Europe/London", json, "https://push.example/old"), {
    time: "20:00",
    timeZone: "Europe/London",
    subscription,
    previousEndpoint: "https://push.example/old"
  });
});

test("base64UrlBytes and sameKey", () => {
  const bytes = [251,255,191,106,143,180,217,254,35,72,109,146,183,220,1,38,75,112,149,186,223,4,41,78,115,152,189,226,7,44,81,118,155,192,229,10,47,84,121,158,195,232,13,50,87,124,161,198,235,16,53,90,127,164,201,238,19,56,93,130,167,204,241,22,59];
  const url = "-_-_ao-02f4jSG2St9wBJktwlbrfBClOc5i94gcsUXabwOUKL1R5nsPoDTJXfKHG6xA1Wn-kye4TOF2Cp8zxFjs";
  const std = "+/+/ao+02f4jSG2St9wBJktwlbrfBClOc5i94gcsUXabwOUKL1R5nsPoDTJXfKHG6xA1Wn+kye4TOF2Cp8zxFjs";
  assert.equal(bytes.length, 65);
  assert.ok(url.includes("-") && url.includes("_"));
  assert.equal(Buffer.from(std, "base64").toString("base64url"), url);
  assert.deepEqual([...base64UrlBytes(url)], bytes);
  assert.ok(sameKey(base64UrlBytes(url).buffer, url));
  assert.equal(sameKey(null, url), false);
  assert.equal(sameKey(base64UrlBytes(url).buffer, "AAAA"), false);
  assert.equal(sameKey(base64UrlBytes(url.slice(0, -4)).buffer, url), false);
});

test("reminderCardState notes, tick, zone and summary", () => {
  const r = (over: Partial<Reminder>): Reminder => ({ time: "20:00", timeZone: "Europe/London", devices: 1, thisDevice: true, publicKey: "k", ...over });
  const off = r({ time: null, timeZone: null, devices: 0, thisDevice: false });
  const state = (reminder: Reminder, localSubscribed = false, deviceZone = "Europe/London") => reminderCardState({ reminder, localSubscribed, deviceZone });

  const stopped = state(r({ devices: 0, thisDevice: false }), true);
  assert.equal(stopped.note, "Reminders stopped on every device. Tick the box and save on each device you want reminded.");
  assert.equal(stopped.on, false);
  assert.equal(stopped.ticked, false);
  assert.equal(stopped.summary, null);

  assert.equal(state(r({ devices: 2, thisDevice: false }), true).note, "This device stopped receiving reminders. Tick the box and save to turn them back on.");
  assert.equal(state(r({ devices: 2, thisDevice: false })).note, "Reminders are on for 2 other device(s). Tick the box and save to add this device.");
  assert.equal(state(r({ devices: 3 })).note, "Unticking and saving turns reminders off on all 3 devices.");
  assert.equal(state(r({})).note, null);
  assert.equal(state(off).note, null);

  const local = state(r({ devices: 2, thisDevice: false }), true);
  assert.equal(local.on, true);
  assert.equal(local.ticked, false);
  assert.equal(state(r({})).ticked, true);

  assert.equal(state(r({}), false, "Asia/Taipei").zoneNote, "Save to switch to Asia/Taipei.");
  assert.equal(state(r({})).zoneNote, null);
  assert.equal(state(off, false, "Asia/Taipei").zoneNote, null);

  assert.equal(state(r({ devices: 2 })).summary, "Reminders are on for 2 device(s) at 20:00 in Europe/London.");
});

test("saveAction", () => {
  assert.equal(saveAction(false, true), "save");
  assert.equal(saveAction(true, true), "save");
  assert.equal(saveAction(true, false), "turn-off");
  assert.equal(saveAction(false, false), "none");
});

const KEY = "-_-_ao-02f4jSG2St9wBJktwlbrfBClOc5i94gcsUXabwOUKL1R5nsPoDTJXfKHG6xA1Wn-kye4TOF2Cp8zxFjs";
const OTHER_KEY = "AAAA";
const input = { time: "20:00", timeZone: "Europe/London", publicKey: KEY };

function fakeSubscription(endpoint: string, key: string, unsubscribe: () => Promise<boolean> = async () => true) {
  const calls: string[] = [];
  return {
    endpoint,
    options: { applicationServerKey: base64UrlBytes(key).buffer },
    toJSON: () => ({ endpoint, keys: { p256dh: "P", auth: "A" } }),
    unsubscribe: () => (calls.push("unsubscribe"), unsubscribe()),
    calls
  };
}

function fakeWorker({ existing = null, subscribeRejects = false }: { existing?: ReturnType<typeof fakeSubscription> | null; subscribeRejects?: boolean } = {}) {
  const log: string[] = [];
  const subscribeArgs: unknown[] = [];
  const created = fakeSubscription("https://push.example/new", KEY);
  const pushManager = {
    getSubscription: async () => existing as unknown as PushSubscription | null,
    subscribe: async (options: unknown) => {
      log.push("subscribe");
      subscribeArgs.push(options);
      if (subscribeRejects) throw new Error("nope");
      return created as unknown as PushSubscription;
    }
  };
  return {
    register: async (url: string) => void log.push(`register ${url}`),
    ready: Promise.resolve({ pushManager }),
    getRegistration: async () => ({ pushManager }),
    log,
    subscribeArgs,
    created
  };
}

type Call = [string, string | undefined, unknown];
type Inits = RequestInit[];
function fakeApi(responses: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const inits: Inits = [];
  const api = (async (path: string, init?: RequestInit) => {
    calls.push([path, init?.method, init?.body ? JSON.parse(init.body as string) : undefined]);
    inits.push(init ?? {});
    const response = responses[`${init?.method} ${path}`];
    if (response instanceof Error) throw response;
    return response ?? null;
  }) as <T>(path: string, init?: RequestInit) => Promise<T>;
  return Object.assign(api, { calls, inits });
}

function statusRecorder() {
  const statuses: [string, string][] = [];
  return Object.assign((message: string, kind: "success" | "error") => void statuses.push([message, kind]), { statuses });
}

const granted = { permission: "granted" as NotificationPermission, requestPermission: async () => "granted" as NotificationPermission };
const saved: Reminder = { time: "20:00", timeZone: "Europe/London", devices: 1, thisDevice: true, publicKey: KEY };

test("saveReminder stops when notifications are denied", async () => {
  for (const notification of [
    { permission: "denied" as NotificationPermission, requestPermission: async () => "granted" as NotificationPermission },
    { permission: "default" as NotificationPermission, requestPermission: async () => "denied" as NotificationPermission }
  ]) {
    const serviceWorker = fakeWorker();
    const api = fakeApi();
    const setStatus = statusRecorder();
    assert.equal(await saveReminder({ notification, serviceWorker, api, setStatus }, input), null);
    assert.deepEqual(setStatus.statuses, [["Notifications are blocked for Daybook.", "error"]]);
    assert.equal(api.calls.length, 0);
    assert.deepEqual(serviceWorker.log, []);
  }
});

test("saveReminder reuses a subscription with the same key", async () => {
  const existing = fakeSubscription("https://push.example/old", KEY);
  const serviceWorker = fakeWorker({ existing });
  const api = fakeApi({ "PUT /api/reminder": saved });
  await saveReminder({ notification: granted, serviceWorker, api, setStatus: statusRecorder() }, input);
  assert.deepEqual(serviceWorker.log, ["register /sw.js"]);
  assert.deepEqual(existing.calls, []);
  assert.equal("previousEndpoint" in (api.calls[0][2] as object), false);
  assert.equal((api.calls[0][2] as { subscription: { endpoint: string } }).subscription.endpoint, "https://push.example/old");
});

test("saveReminder replaces a subscription with a different key", async () => {
  const existing = fakeSubscription("https://push.example/old", OTHER_KEY);
  const serviceWorker = fakeWorker({ existing });
  const api = fakeApi({ "PUT /api/reminder": saved });
  await saveReminder({ notification: granted, serviceWorker, api, setStatus: statusRecorder() }, input);
  assert.deepEqual(existing.calls, ["unsubscribe"]);
  assert.deepEqual(serviceWorker.subscribeArgs, [{ userVisibleOnly: true, applicationServerKey: base64UrlBytes(KEY) }]);
  assert.equal((api.calls[0][2] as { previousEndpoint: string }).previousEndpoint, "https://push.example/old");
});

test("saveReminder reports a rejecting subscribe without calling the api", async () => {
  const api = fakeApi();
  const setStatus = statusRecorder();
  assert.equal(await saveReminder({ notification: granted, serviceWorker: fakeWorker({ subscribeRejects: true }), api, setStatus }, input), null);
  assert.deepEqual(setStatus.statuses, [["This browser could not turn on reminders.", "error"]]);
  assert.equal(api.calls.length, 0);
});

test("saveReminder rolls back when the PUT is refused", async () => {
  const existing = fakeSubscription("https://push.example/old", OTHER_KEY);
  const serviceWorker = fakeWorker({ existing });
  const api = fakeApi({ "PUT /api/reminder": new Error("Too many devices have reminders.") });
  const setStatus = statusRecorder();
  assert.equal(await saveReminder({ notification: granted, serviceWorker, api, setStatus }, input), null);
  assert.deepEqual(setStatus.statuses, [["Too many devices have reminders.", "error"]]);
  assert.deepEqual(serviceWorker.created.calls, ["unsubscribe"]);
  assert.deepEqual(api.calls.map((c) => c.slice(0, 2)), [["/api/reminder", "PUT"], ["/api/reminder/device", "DELETE"]]);
  assert.deepEqual(api.calls[1][2], { endpoint: "https://push.example/old" });
});

test("saveReminder gives a network failure its own message", async () => {
  const api = fakeApi({ "PUT /api/reminder": new TypeError("Failed to fetch") });
  const setStatus = statusRecorder();
  await saveReminder({ notification: granted, serviceWorker: fakeWorker(), api, setStatus }, input);
  assert.deepEqual(setStatus.statuses, [["Could not save the reminder.", "error"]]);
});

test("saveReminder returns the saved reminder", async () => {
  const api = fakeApi({ "PUT /api/reminder": saved });
  const setStatus = statusRecorder();
  assert.equal(await saveReminder({ notification: granted, serviceWorker: fakeWorker(), api, setStatus }, input), saved);
  assert.deepEqual(setStatus.statuses, [["Reminder saved.", "success"]]);
  assert.equal(api.calls[0][0], "/api/reminder");
  assert.equal(api.inits[0].method, "PUT");
  assert.deepEqual(api.inits[0].headers, { "content-type": "application/json" });
});

test("turnOffReminder sends DELETE before unsubscribing", async () => {
  const order: string[] = [];
  const sub = fakeSubscription("https://push.example/a", KEY, async () => (order.push("unsubscribe"), true));
  const api = (async (path: string, init?: RequestInit) => void order.push(`${init?.method} ${path}`)) as ReturnType<typeof fakeApi>;
  const setStatus = statusRecorder();
  await turnOffReminder({ api, setStatus, subscription: sub });
  assert.deepEqual(order, ["DELETE /api/reminder", "unsubscribe"]);
  assert.deepEqual(setStatus.statuses, [["Reminder turned off.", "success"]]);
});

test("turnOffReminder keeps the subscription when DELETE fails", async () => {
  for (const [error, message] of [[new Error("x"), "x"], [new TypeError("Failed to fetch"), "Could not turn the reminder off."]] as const) {
    const sub = fakeSubscription("https://push.example/a", KEY);
    const setStatus = statusRecorder();
    await turnOffReminder({ api: fakeApi({ "DELETE /api/reminder": error }), setStatus, subscription: sub });
    assert.deepEqual(setStatus.statuses, [[message, "error"]]);
    assert.deepEqual(sub.calls, []);
  }
});

test("turnOffReminder without a subscription only sends DELETE", async () => {
  const api = fakeApi();
  await turnOffReminder({ api, setStatus: statusRecorder(), subscription: null });
  assert.deepEqual(api.calls, [["/api/reminder", "DELETE", undefined]]);
});

const workerWith = (sub: ReturnType<typeof fakeSubscription>) => ({
  getRegistration: async () => ({ pushManager: { getSubscription: async () => sub as unknown as PushSubscription } })
});

test("forgetThisDevice gives up after the timeout", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setTimeout"] });
  const sub = fakeSubscription("https://push.example/a", KEY, () => new Promise(() => {}));
  let settled = false;
  const done = forgetThisDevice(workerWith(sub), 2000).then(() => (settled = true));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  mock.timers.tick(2000);
  await done;
  assert.deepEqual(sub.calls, ["unsubscribe"]);
});

test("forgetThisDevice unsubscribes the browser subscription", async () => {
  const sub = fakeSubscription("https://push.example/a", KEY);
  await forgetThisDevice(workerWith(sub), 50);
  assert.deepEqual(sub.calls, ["unsubscribe"]);
});

test("forgetThisDevice does nothing without a registration", async () => {
  await forgetThisDevice({ getRegistration: async () => undefined }, 50);
  await forgetThisDevice(undefined, 50);
});

test("the reminder card follows Life in weeks", () => {
  const read = (name: string) => readFileSync(new URL(`../features/settings/${name}`, import.meta.url), "utf8");
  const page = read("settings-page.tsx");
  const card = page.indexOf("<ReminderCard");
  assert.ok(card > page.indexOf('id="life-heading"'));
  assert.ok(card < page.indexOf('id="backup-heading"'));
  assert.ok(page.slice(card, page.indexOf("/>", card)).includes("restoring={restoring}"));
  const source = read("reminder-card.tsx");
  assert.ok(source.includes('aria-labelledby="reminder-heading"'));
  assert.ok(!source.includes("createSettingsSaver"));
  // Turning reminders off in the blocked view unmounts the focused button; the heading takes focus.
  assert.ok(source.includes('id="reminder-heading" ref={heading} tabIndex={-1}'));
  assert.ok(source.includes("heading.current?.focus()"));
});

test("sign-out forgets this device only after the session is revoked", () => {
  const shell = readFileSync(new URL("../components/app-shell.tsx", import.meta.url), "utf8");
  const start = shell.indexOf("const signOutNow");
  const end = shell.indexOf("useCallback(", shell.indexOf("useCallback(", start) + 1);
  const forget = shell.indexOf("await forgetThisDevice(");
  const revoke = shell.indexOf("await signOutDevice(");
  assert.ok(start > -1 && end > start);
  assert.ok(revoke > start && revoke < forget && forget < end);
  assert.ok(shell.includes("onConfirm={signOutNow}"));
  const api = shell.indexOf("const api = useMemo(");
  const signOut = shell.indexOf("const signOut ");
  assert.ok(api > -1 && api < start && (signOut === -1 || api < signOut));
});
