import { createHash } from "node:crypto";
import type { IncomingMessage, OutgoingHttpHeaders, RequestListener, ServerResponse } from "node:http";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { isValidDate, localDateString } from "../lib/dates.ts";
import { OLD_SESSION_COOKIE } from "../lib/old-names.ts";

export const RENDERED_ONCE = [
  "/", "/dashboard", "/delete-account", "/forgot-password", "/help", "/journal", "/life", "/memories", "/privacy", "/reset-password",
  "/settings", "/sign-in", "/sign-up", "/terms", "/thoughts", "/thoughts/new", "/verify-email", "/week", "/wishlist"
];
export const RENDERED_ONCE_PARAMS: Record<string, (value: string) => boolean> = {
  "/journal/[date]": isValidDate,
  "/year/[year]": (value) => /^\d{4}$/.test(value)
};

type Key = { path: string; signedIn: boolean; payload: Record<string, string> };
type Kept = { headers: OutgoingHttpHeaders; body: Buffer };
type Render = (path: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>;
type Options = { now?: () => Date; waitMs?: number; renderMs?: number; retryMs?: number; fixedBytes?: number; paramBytes?: number; paramRenders?: number };

const MAX_PAGE = 512_000;
const MAX_SCRIPTS = 40;
const FIXED_RENDERS = 16;
const ENTRY_BYTES = 4_000;
const PAYLOAD_HEADERS = ["rsc", "next-router-prefetch", "next-router-segment-prefetch", "next-router-state-tree"];
const TREE_WORDS = ["", "children", "(authenticated)", "__PAGE__", "refetch", "metadata-only", "d", "date", "year"];
const SESSION_COOKIE = new RegExp(`(?:^|;)\\s*(?:nowment_session|${OLD_SESSION_COOKIE})\\s*(?:=|;|$)`);
const UNUSUAL = /^(?:if-.*|range|expect|content-length|transfer-encoding|upgrade|next-.*|x-(?:next|middleware|invoke|prerender|matched|now).*)$/;
const OWN_HEADERS = ["connection", "content-encoding", "content-length", "date", "keep-alive", "transfer-encoding"];
const compress = promisify(gzip);

const isFixed = (path: string) => RENDERED_ONCE.includes(path);

function isKeptPath(path: string): boolean {
  if (isFixed(path)) return true;
  const at = path.lastIndexOf("/");
  return Object.entries(RENDERED_ONCE_PARAMS).some(([route, valid]) => route.startsWith(`${path.slice(0, at)}/[`) && valid(path.slice(at + 1)));
}

function isKnownTree(value: string, path: string): boolean {
  if (value.length > 1_000) return false;
  const words = [...TREE_WORDS, ...path.split("/")];
  const rest = decodeURIComponent(value).replace(/"([^"]*)"/g, (_, word: string) => words.includes(word) ? "" : "!");
  return /^(?:[[\]{},:\d]|null|true|false)*$/.test(rest);
}

function keyOf(req: IncomingMessage): Key | null {
  const [path, query, ...more] = (req.url ?? "").split("?");
  if (req.method !== "GET" || req.httpVersion !== "1.1" || more.length || !isKeptPath(path)) return null;
  const { headers } = req;
  if (!/^(?:[\w-]+, ?)*gzip(?:, ?[\w-]+)*$/.test(String(headers["accept-encoding"]))) return null;
  if (Object.keys(headers).some((name) => UNUSUAL.test(name) && name !== "next-url" && !PAYLOAD_HEADERS.includes(name))) return null;
  const payload = Object.fromEntries(PAYLOAD_HEADERS.filter((name) => headers[name] !== undefined).map((name) => [name, String(headers[name])]));
  if (Object.keys(payload).length || query !== undefined) {
    const { rsc, "next-router-prefetch": prefetch = "1", "next-router-segment-prefetch": segment = "/_tree", "next-router-state-tree": tree } = payload;
    if (rsc !== "1" || !/^[12]$/.test(prefetch) || segment !== "/_tree" || (tree !== undefined && !isKnownTree(tree, path))) return null;
    if (!/^_rsc=[\w-]{1,64}$/.test(query ?? "")) return null;
  }
  return { path, signedIn: SESSION_COOKIE.test(headers.cookie ?? ""), payload };
}

function keptPolicy(policy: string, page: string | null): string | null {
  const nonces = [...policy.matchAll(/'nonce-([A-Za-z0-9+/=]+)'/g)];
  if (nonces.length !== 1) return null;
  const [source, nonce] = nonces[0];
  if (page === null) return policy.replace(`${source} `, "");
  const scripts = [...page.matchAll(/<script((?: [\w-]+="[^"<>]*")*)>([^]*?)<\/script>/g)];
  if (/[\r\0]/.test(page) || !scripts.length || scripts.length !== page.match(/<script/gi)?.length) return null;
  const hashes = new Set<string>();
  for (const [, attributes, code] of scripts) {
    if (!attributes.includes(` nonce="${nonce}"`)) return null;
    const src = / src="([^"]*)"/.exec(attributes)?.[1];
    if (src === undefined) hashes.add(`'sha256-${createHash("sha256").update(code).digest("base64")}'`);
    else if (code || !src.startsWith("/_next/static/")) return null;
  }
  return hashes.size > 0 && hashes.size <= MAX_SCRIPTS ? policy.replace(source, [...hashes].join(" ")) : null;
}

async function keptAnswer(response: Response, key: Key): Promise<Kept | null> {
  const { headers } = response;
  const isPage = !key.payload.rsc;
  const varies = (headers.get("vary") ?? "").toLowerCase().split(/\s*,\s*/).filter(Boolean);
  if (response.status !== 200 || new URL(response.url).pathname !== key.path || (isPage && response.redirected)) return null;
  if (headers.has("set-cookie") || headers.has("location") || headers.has("content-encoding") || !headers.get("cache-control")?.includes("no-store")) return null;
  if (!headers.get("content-type")?.startsWith(isPage ? "text/html" : "text/x-component")) return null;
  if (!varies.every((name) => name === "accept-encoding" || PAYLOAD_HEADERS.includes(name))) return null;
  const plain = Buffer.from(await response.arrayBuffer());
  if (plain.length > MAX_PAGE) return null;
  const policy = keptPolicy(headers.get("content-security-policy") ?? "", isPage ? plain.toString() : null);
  if (!policy) return null;
  const body = await compress(plain);
  const own = Object.fromEntries([...headers].filter(([name]) => !OWN_HEADERS.includes(name)));
  return { headers: { ...own, "content-security-policy": policy, "content-encoding": "gzip", "content-length": body.length }, body };
}

function createStore(maxBytes: number, maxRenders: number) {
  const entries = new Map<string, Kept>();
  let bytes = 0;
  const size = (entry: Kept) => entry.body.length + ENTRY_BYTES;
  const remove = (id: string) => {
    const entry = entries.get(id);
    if (entry && entries.delete(id)) bytes -= size(entry);
    return entry;
  };
  const put = (id: string, entry: Kept) => {
    remove(id);
    entries.set(id, entry);
    bytes += size(entry);
    for (const oldest of entries.keys()) {
      if (bytes <= maxBytes) break;
      remove(oldest);
    }
  };
  return {
    maxRenders,
    making: new Map<string, Promise<Kept | null>>(),
    put,
    get(id: string) {
      const entry = remove(id);
      if (entry) put(id, entry);
      return entry;
    }
  };
}

export function renderOnce(next: RequestListener, render: Render, options: Options = {}): RequestListener {
  const { now = () => new Date(), waitMs = 3_000, renderMs = 10_000, retryMs = 60_000, fixedBytes = 8_000_000, paramBytes = 8_000_000, paramRenders = 4 } = options;
  const emptyDay = (date: string) => ({ date, fixed: createStore(fixedBytes, FIXED_RENDERS), param: createStore(paramBytes, paramRenders), refusedUntil: new Map<string, number>() });
  let day = emptyDay("");

  const make = async (key: Key, id: string, { date, refusedUntil }: typeof day, store: ReturnType<typeof createStore>) => {
    const headers: Record<string, string> = { "accept-encoding": "identity", ...key.payload };
    if (key.signedIn) headers.cookie = "nowment_session=1";
    try {
      const kept = await keptAnswer(await render(key.payload.rsc ? `${key.path}?_rsc=` : key.path, { headers, signal: AbortSignal.timeout(renderMs) }), key);
      if (kept && date === localDateString(now())) {
        store.put(id, kept);
        return kept;
      }
    } catch {}
    if (refusedUntil.size >= 500) refusedUntil.clear();
    refusedUntil.set(id, now().getTime() + retryMs);
    return null;
  };

  const answer = (key: Key | null): Kept | Promise<Kept | null> | null => {
    if (!key) return null;
    const date = localDateString(now());
    if (day.date !== date) day = emptyDay(date);
    const store = isFixed(key.path) && !key.payload["next-router-state-tree"] ? day.fixed : day.param;
    const id = JSON.stringify([key.path, key.signedIn, key.payload]);
    const kept = store.get(id);
    if (kept || (day.refusedUntil.get(id) ?? 0) > now().getTime()) return kept ?? null;
    const { making, maxRenders } = store;
    if (making.has(id)) return making.get(id)!;
    if (making.size >= maxRenders) return null;
    let timer: NodeJS.Timeout;
    const late = new Promise<null>((resolve) => { timer = setTimeout(resolve, waitMs, null); });
    const made = make(key, id, day, store).finally(() => {
      clearTimeout(timer);
      making.delete(id);
    });
    const soon = Promise.race([made, late]);
    making.set(id, soon);
    return soon;
  };

  return (req, res) => {
    const finish = (kept: Kept | null) => {
      if (kept) send(res, kept);
      else if (!res.destroyed) next(req, res);
    };
    let found: ReturnType<typeof answer> = null;
    try { found = answer(keyOf(req)); } catch {}
    if (found instanceof Promise) void found.then(finish);
    else finish(found);
  };
}

function send(res: ServerResponse, kept: Kept) {
  res.writeHead(200, kept.headers);
  res.end(kept.body);
}
