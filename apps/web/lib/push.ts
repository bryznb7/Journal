import type { Reminder } from "./types";

export type ReminderMode = "not-configured" | "ios-install" | "unsupported" | "denied" | "ready";

export function reminderMode(input: { configured: boolean; hasPush: boolean; isIos: boolean; standalone: boolean; permission: NotificationPermission }): ReminderMode {
  if (!input.configured) return "not-configured";
  if (input.isIos && !input.standalone) return "ios-install";
  if (!input.hasPush) return "unsupported";
  if (input.permission === "denied") return "denied";
  return "ready";
}

export function reminderCardState({ reminder, localSubscribed, deviceZone }: { reminder: Reminder; localSubscribed: boolean; deviceZone: string }) {
  const { time, timeZone, devices, thisDevice } = reminder;
  const on = time !== null && devices > 0;
  let note: string | null = null;
  if (time !== null && devices === 0) note = "Reminders stopped on every device. Tick the box and save on each device you want reminded.";
  else if (on && !thisDevice && localSubscribed) note = "This device stopped receiving reminders. Tick the box and save to turn them back on.";
  else if (on && !thisDevice) note = `Reminders are on for ${devices} other device(s). Tick the box and save to add this device.`;
  else if (on && devices > 1) note = `Unticking and saving turns reminders off on all ${devices} devices.`;
  return {
    on,
    ticked: on && thisDevice,
    note,
    zoneNote: on && timeZone !== deviceZone ? `Save to switch to ${deviceZone}.` : null,
    summary: on ? `Reminders are on for ${devices} device(s) at ${time} in ${timeZone}.` : null
  };
}

export function saveAction(startTicked: boolean, ticked: boolean): "save" | "turn-off" | "none" {
  if (ticked) return "save";
  return startTicked ? "turn-off" : "none";
}

export function base64UrlBytes(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
}

export function sameKey(buffer: ArrayBuffer | null, key: string) {
  if (!buffer) return false;
  const have = new Uint8Array(buffer);
  const want = base64UrlBytes(key);
  return have.length === want.length && have.every((byte, i) => byte === want[i]);
}

export function reminderBody(time: string, timeZone: string, json: PushSubscriptionJSON, previousEndpoint?: string) {
  const body: { time: string; timeZone: string; subscription: { endpoint?: string; keys: { p256dh?: string; auth?: string } }; previousEndpoint?: string } = {
    time,
    timeZone,
    subscription: { endpoint: json.endpoint, keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth } }
  };
  if (previousEndpoint !== undefined) body.previousEndpoint = previousEndpoint;
  return body;
}

type Api = <T>(path: string, init?: RequestInit) => Promise<T>;
type SetStatus = (message: string, kind: "success" | "error") => void;
type PushManagerLike = { getSubscription(): Promise<PushSubscription | null>; subscribe(options: PushSubscriptionOptionsInit): Promise<PushSubscription> };
type WorkerLike = {
  register(url: string): Promise<unknown>;
  ready: Promise<{ pushManager: PushManagerLike }>;
  getRegistration(): Promise<{ pushManager?: PushManagerLike } | undefined>;
};

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export async function localSubscription(serviceWorker?: { getRegistration(): Promise<{ pushManager?: Pick<PushManagerLike, "getSubscription"> } | undefined> }) {
  try {
    return (await (await serviceWorker?.getRegistration())?.pushManager?.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

export async function saveReminder(
  { notification, serviceWorker, api, setStatus }: { notification: { permission: NotificationPermission; requestPermission(): Promise<NotificationPermission> }; serviceWorker: WorkerLike; api: Api; setStatus: SetStatus },
  { time, timeZone, publicKey }: { time: string; timeZone: string; publicKey: string }
): Promise<Reminder | null> {
  let permission = notification.permission;
  if (permission === "default") permission = await notification.requestPermission();
  if (permission !== "granted") {
    setStatus("Notifications are blocked for Daybook.", "error");
    return null;
  }

  let subscription: PushSubscription;
  let created: PushSubscription | null = null;
  let previousEndpoint: string | undefined;
  try {
    await serviceWorker.register("/sw.js");
    const { pushManager } = await serviceWorker.ready;
    const existing = await pushManager.getSubscription();
    if (existing && sameKey(existing.options.applicationServerKey, publicKey)) subscription = existing;
    else {
      if (existing) {
        previousEndpoint = existing.endpoint;
        await existing.unsubscribe();
      }
      subscription = created = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlBytes(publicKey) });
    }
  } catch {
    setStatus("This browser could not turn on reminders.", "error");
    return null;
  }

  try {
    const reminder = await api<Reminder>("/api/reminder", json("PUT", reminderBody(time, timeZone, subscription.toJSON(), previousEndpoint)));
    setStatus("Reminder saved.", "success");
    return reminder;
  } catch (e) {
    await created?.unsubscribe().catch(() => {});
    if (previousEndpoint !== undefined) await api("/api/reminder/device", json("DELETE", { endpoint: previousEndpoint })).catch(() => {});
    setStatus(e instanceof TypeError ? "Could not save the reminder." : (e as Error).message, "error");
    return null;
  }
}

export async function turnOffReminder({ api, setStatus, subscription }: { api: Api; setStatus: SetStatus; subscription: Pick<PushSubscription, "unsubscribe"> | null }) {
  try {
    await api("/api/reminder", { method: "DELETE" });
  } catch (e) {
    setStatus(e instanceof TypeError ? "Could not turn the reminder off." : (e as Error).message, "error");
    return;
  }
  void subscription?.unsubscribe().catch(() => {});
  setStatus("Reminder turned off.", "success");
}

// Runs after a successful sign-out, so there is no session left to DELETE the server row; the scheduler drops the dead endpoint on 404/410.
export function forgetThisDevice(serviceWorker?: { getRegistration(): Promise<{ pushManager?: Pick<PushManagerLike, "getSubscription"> } | undefined> }, timeoutMs = 2000): Promise<void> {
  const work = async () => { await (await localSubscription(serviceWorker))?.unsubscribe(); };
  return Promise.race([work().catch(() => {}), new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))]);
}
