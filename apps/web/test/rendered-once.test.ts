import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import http, { type IncomingMessage, type RequestListener, type ServerResponse } from "node:http";
import { join, relative, sep } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { NextRequest } from "next/server";
import { OLD_SESSION_COOKIE } from "../lib/old-names";
import { invalidRouteParam } from "../lib/route-params";
import { proxy } from "../proxy";
import { renderOnce, RENDERED_ONCE, RENDERED_ONCE_PARAMS } from "../server/rendered-once";
import "../server/start";

const web = fileURLToPath(new URL("../", import.meta.url));
const TREE = encodeURIComponent(JSON.stringify(["", { children: ["(authenticated)", { children: ["week", { children: ["__PAGE__", {}, null, null, 0] }, null, "refetch", 0] }, null, null, 0] }, null, null, 16]));
const VARY = "rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch, Accept-Encoding";
const BROWSER = { "accept-encoding": "gzip, deflate, br, zstd" };
const sha = (script: string) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`;

type Answer = { status: number; headers: http.IncomingHttpHeaders; body: string };
type Page = (req: IncomingMessage, res: ServerResponse, nonce: string, count: number) => unknown;

function html(nonce: string, text: string) {
  return `<!DOCTYPE html><html><head><script nonce="${nonce}">theme()</script><script src="/_next/static/a.js" async="" nonce="${nonce}"></script></head><body>${text}<script nonce="${nonce}">flight(${JSON.stringify(text)})</script></body></html>`;
}

function sendPage(req: IncomingMessage, res: ServerResponse, nonce: string, body: string, headers: http.OutgoingHttpHeaders = {}) {
  const rsc = req.headers.rsc !== undefined;
  res.writeHead(200, {
    "content-type": rsc ? "text/x-component" : "text/html; charset=utf-8",
    "cache-control": "private, no-cache, no-store, max-age=0, must-revalidate",
    "content-security-policy": proxy(new NextRequest("http://localhost/")).headers.get("content-security-policy")!.replace(/'nonce-[^']+'/, `'nonce-${nonce}'`),
    "x-page": "same as today",
    vary: VARY,
    ...headers
  });
  res.end(rsc ? `flight ${body}` : html(nonce, body));
}

let startRenders = 0;
const startListener: RequestListener = (req, res) => { startRenders++; sendPage(req, res, "bm9uY2U=", "x"); };
const firstServer = http.createServer({}, startListener);

async function serve(t: TestContext, page: Page, options: Parameters<typeof renderOnce>[2] = {}) {
  const renders: { url: string; headers: http.IncomingHttpHeaders; kept: boolean }[] = [];
  const app = (kept: boolean): RequestListener => (req, res) => {
    renders.push({ url: req.url!, headers: req.headers, kept });
    void page(req, res, Buffer.from(`nonce ${renders.length}`).toString("base64"), renders.length);
  };
  const inner = http.createServer(app(true));
  await new Promise<void>((resolve) => inner.listen(0, "127.0.0.1", resolve));
  const innerPort = (inner.address() as { port: number }).port;
  const server = http.createServer(renderOnce(app(false), (path, init) => fetch(`http://127.0.0.1:${innerPort}${path}`, init), options));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const outer = (server.address() as { port: number }).port;
  t.after(() => { for (const one of [inner, server]) { one.closeAllConnections(); one.close(); } });
  const get = (path: string, headers: http.OutgoingHttpHeaders = BROWSER, method = "GET") => new Promise<Answer>((resolve, reject) => {
    http.request({ port: outer, path, method, headers }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (part: Buffer) => parts.push(part)).on("error", reject).on("end", () => {
        const body = Buffer.concat(parts);
        resolve({ status: res.statusCode!, headers: res.headers, body: (res.headers["content-encoding"] === "gzip" && body.length ? gunzipSync(body) : body).toString() });
      });
    }).on("error", reject).end();
  });
  return { get, renders };
}

const simple: Page = (req, res, nonce) => sendPage(req, res, nonce, `page ${req.url}`);

function pages(): string[] {
  const root = join(web, "app");
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.name === "page.tsx")
    .map((entry) => "/" + relative(root, entry.parentPath).split(sep).filter((part) => part && !/^\(.*\)$|^\[\[/.test(part)).join("/"))
    .sort();
}

test("every page is listed as kept, or as rendered each time with its reason", () => {
  const renderedEachTime = {
    "/print": "its title and days come from the query",
    "/thoughts/[id]": "an id belongs to one account, so nobody else would gain, and the answer time would tell a stranger that it was opened"
  };
  assert.deepEqual([...RENDERED_ONCE, ...Object.keys(RENDERED_ONCE_PARAMS), ...Object.keys(renderedEachTime)].sort(), pages());
});

test("only the files reviewed for it read the visitor's request while a page renders", () => {
  const reads: string[] = [];
  for (const folder of ["app", "components", "features", "lib"]) {
    for (const entry of readdirSync(join(web, folder), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.tsx?$/.test(entry.name)) continue;
      const file = join(entry.parentPath, entry.name);
      const source = readFileSync(file, "utf8");
      const name = relative(web, file).split(sep).join("/");
      if (source.includes("next/headers")) reads.push(`${name} headers`);
      if (folder === "app" && /\bsearchParams\b/.test(source)) reads.push(`${name} query`);
      if (folder === "app") assert.doesNotMatch(name, /\(\.{1,3}\)/, "an intercepting route depends on next-url, which the key leaves out");
    }
  }
  assert.deepEqual(reads.sort(), ["app/(authenticated)/print/page.tsx query", "app/layout.tsx headers", "app/not-found.tsx headers", "app/page.tsx headers"]);
  assert.deepEqual([...readFileSync(join(web, "app/layout.tsx"), "utf8").matchAll(/headers\(\)\)([^;]*)/g)].map((match) => match[1]), ['.get("x-nonce") ?? undefined']);
  assert.deepEqual([...readFileSync(join(web, "app/page.tsx"), "utf8").matchAll(/cookies\(\)/g)].length, 1);
  assert.match(readFileSync(join(web, "app/page.tsx"), "utf8"), /hasSessionCookie\(await cookies\(\)\)/);
});

test("the params of a kept page are the ones the page accepts", () => {
  for (const [route, valid] of Object.entries(RENDERED_ONCE_PARAMS)) {
    for (const value of ["2026-12-08", "2024-02-29", "2026-13-45", "2026", "12", "0000", "abcd", "new", "1", "..", "", "2026-12-08 "]) {
      if (value) assert.equal(valid(value), !invalidRouteParam(route.replace(/\[.*\]/, value)), `${route} ${value}`);
    }
  }
});

test("a kept page is made once, from a request that carries nothing of the visitor", async (t) => {
  const app = await serve(t, simple);
  const visitor = {
    ...BROWSER, cookie: "nowment_session=secret-token; theme=private", authorization: "Bearer private", "user-agent": "private", "accept-language": "private",
    "x-forwarded-for": "private", "x-real-ip": "private", referer: "http://localhost/private", "next-url": "/private", host: "private.test", "x-nonce": "private", origin: "http://private"
  };
  const first = await app.get("/week", visitor);
  for (const one of [
    await app.get("/week", visitor),
    await app.get("/week", { ...BROWSER, cookie: `a=b; ${OLD_SESSION_COOKIE}=other` }),
    await app.get("/week", { "accept-encoding": "gzip", cookie: "nowment_session=x", "x-anything": "else" })
  ]) assert.deepEqual({ ...one, headers: { ...one.headers, date: "" } }, { ...first, headers: { ...first.headers, date: "" } });
  assert.equal(app.renders.length, 1);
  assert.ok(app.renders[0].kept);
  assert.equal(app.renders[0].headers.cookie, "nowment_session=1");
  assert.doesNotMatch(JSON.stringify(app.renders[0]).toLowerCase(), /private|secret/);
  await app.get("/week");
  assert.equal(app.renders.length, 2, "signed out has its own copy");
  assert.equal(app.renders[1].headers.cookie, undefined);
});

test("a page that starts reading a cookie, a header or an address shows nobody's to anybody", async (t) => {
  const app = await serve(t, (req, res, nonce) => sendPage(req, res, nonce, JSON.stringify([req.url, req.headers])));
  for (const name of ["ann", "ben"]) {
    const answer = await app.get("/settings", { ...BROWSER, cookie: `nowment_session=${name}; name=${name}`, "x-real-ip": name, "x-name": name });
    assert.doesNotMatch(answer.body, /ann|ben/);
  }
});

test("everything outside the list, and every unusual request, is passed on untouched", async (t) => {
  const app = await serve(t, simple);
  const requests: [string, http.OutgoingHttpHeaders?, string?][] = [
    ["/print?from=2026-01-01"], ["/print"], ["/thoughts/12"], ["/no-such-page"], ["/api/health"], ["/_next/static/a.js"], ["/week/"], ["/wee%6B"], ["//week"], ["/week?x=1"], ["/week?"], ["/week?_rsc=abc"],
    ["/journal/2026-13-45"], ["/journal/2026-12-08/extra"], ["/year/12"], ["/sign-in/factor"], ["http://localhost/week"],
    ["/week", BROWSER, "HEAD"], ["/week", BROWSER, "POST"], ["/week", {}], ["/week", { "accept-encoding": "br" }], ["/week", { "accept-encoding": "gzip;q=0" }], ["/week", { "accept-encoding": "identity" }],
    ["/week", { ...BROWSER, "if-none-match": "x" }], ["/week", { ...BROWSER, "if-modified-since": "x" }], ["/week", { ...BROWSER, range: "bytes=0-1" }],
    ["/week", { ...BROWSER, "next-action": "x" }], ["/week", { ...BROWSER, "x-nextjs-data": "1" }], ["/week", { ...BROWSER, "x-middleware-subrequest": "proxy" }], ["/week", { ...BROWSER, "content-length": "0" }],
    ["/week", { ...BROWSER, rsc: "1" }], ["/week?_rsc=abc&x=1", { ...BROWSER, rsc: "1" }], ["/week?_rsc=abc", { ...BROWSER, rsc: "2" }], ["/week?_rsc=%3Cb%3E", { ...BROWSER, rsc: "1" }],
    ["/week?_rsc=abc", { ...BROWSER, rsc: "1", "next-router-prefetch": "x" }], ["/week?_rsc=abc", { ...BROWSER, rsc: "1", "next-router-segment-prefetch": "/other" }],
    ["/week", { ...BROWSER, "next-router-prefetch": "1" }],
    ...["%", "private", JSON.stringify(["private"]), JSON.stringify(["", { children: ["__PAGE__?{\"q\":\"private\"}", {}] }]), `["${"\",\"".repeat(2000)}"]`].map((tree): [string, http.OutgoingHttpHeaders] => ["/week?_rsc=abc", { ...BROWSER, rsc: "1", "next-router-state-tree": encodeURI(tree) }])
  ];
  for (const [path, headers, method] of requests) {
    for (let time = 0; time < 2; time++) {
      const before = app.renders.length;
      const answer = await app.get(path, headers, method);
      assert.equal(app.renders.length, before + 1, `${method ?? "GET"} ${path} ${JSON.stringify(headers)}`);
      const seen = app.renders.at(-1)!;
      assert.equal(seen.kept, false, path);
      assert.equal(seen.url, path);
      assert.match(String(answer.headers["content-security-policy"]), /'nonce-/);
    }
  }
});

test("each payload a tab asks for is kept apart, and no visitor's origin page is passed on", async (t) => {
  const app = await serve(t, (req, res, nonce) => {
    if (!req.headers.rsc || req.url === "/week?_rsc=right") return sendPage(req, res, nonce, "x");
    res.writeHead(307, { location: req.url!.replace(/_rsc=.*/, "_rsc=right") }).end();
  });
  const kinds: http.OutgoingHttpHeaders[] = [
    {}, { rsc: "1", "next-router-prefetch": "1", "next-router-segment-prefetch": "/_tree" }, { rsc: "1", "next-router-prefetch": "1", "next-router-state-tree": encodeURIComponent('["",{},null,"metadata-only"]') }, { rsc: "1", "next-router-state-tree": TREE }
  ];
  for (let time = 0; time < 2; time++) {
    for (const kind of kinds) {
      const answer = await app.get(kind.rsc ? `/week?_rsc=hash${time}` : "/week", { ...BROWSER, ...kind, "next-url": `/from${time}` });
      assert.match(answer.body, kind.rsc ? /^flight / : /^<!DOCTYPE/);
      if (kind.rsc) assert.match(String(answer.headers["content-security-policy"]), /script-src 'self' https:\/\/challenges\.cloudflare\.com;/);
    }
  }
  const made = app.renders.filter((render) => render.url !== "/week?_rsc=");
  assert.equal(made.length, kinds.length);
  made.forEach((render, index) => {
    const sent = Object.fromEntries(Object.entries(render.headers).filter(([name]) => name === "rsc" || name.startsWith("next-")));
    assert.deepEqual(sent, kinds[index]);
  });
});

test("the kept policy allows exactly the page's own inline scripts and nothing more", async (t) => {
  const app = await serve(t, simple);
  const passed = await app.get("/week", {});
  const kept = await app.get("/week");
  const again = await app.get("/week");
  const scripts = [...kept.body.matchAll(/<script nonce="[^"]+">([^<]*)<\/script>/g)].map((match) => match[1]);
  assert.equal(scripts.length, 2);
  const policy = String(kept.headers["content-security-policy"]);
  assert.equal(policy, String(passed.headers["content-security-policy"]).replace(/'nonce-[^']+'/, scripts.map(sha).join(" ")));
  assert.doesNotMatch(policy, /nonce|unsafe-eval|script-src[^;]*'unsafe/);
  assert.deepEqual(again.headers["content-security-policy"], policy);
  for (const name of ["cache-control", "content-type", "vary", "x-page"]) assert.equal(kept.headers[name], passed.headers[name], name);
  assert.equal(kept.headers["content-encoding"], "gzip");
  assert.equal(kept.headers["set-cookie"], undefined);
});

test("a script the page did not put there itself is never allowed, and its page is not kept", async (t) => {
  const bad = [
    () => "<script>planted()</script>",
    () => '<script nonce="guess">planted()</script>',
    (nonce: string) => `<script nonce="${nonce}" src="https://other.test/a.js"></script>`,
    (nonce: string) => `<script nonce="${nonce}" data-x="a>b">x</script>`,
    (nonce: string) => `<script nonce="${nonce}">a<script>b</script>`,
    (nonce: string) => `<script nonce="${nonce}">a\r\nb</script>`,
    (nonce: string) => `<script nonce="${nonce}">never closed`,
    (nonce: string) => Array.from({ length: 50 }, (_, index) => `<script nonce="${nonce}">${index}</script>`).join("")
  ];
  for (const body of bad) {
    const app = await serve(t, (req, res, nonce) => {
      sendPage(req, { writeHead: res.writeHead.bind(res), end: () => res.end(`<!DOCTYPE html><html><body>${body(nonce)}</body></html>`) } as unknown as ServerResponse, nonce, "");
    });
    const answer = await app.get("/week");
    assert.equal(app.renders.at(-1)!.kept, false, body("n"));
    assert.match(String(answer.headers["content-security-policy"]), /'nonce-/);
  }
});

test("an answer that is an error, a redirect, a cookie, cacheable, too large or varies by more is not kept", async (t) => {
  const answers: Page[] = [
    (req, res) => { res.statusCode = 500; res.end("broken"); },
    (req, res) => { res.statusCode = 404; res.end("gone"); },
    (req, res) => { res.writeHead(307, { location: "/sign-in" }); res.end(); },
    (req, res, nonce) => sendPage(req, res, nonce, "x", { "set-cookie": "a=b" }),
    (req, res, nonce) => sendPage(req, res, nonce, "x", { "cache-control": "s-maxage=60" }),
    (req, res, nonce) => sendPage(req, res, nonce, "x", { vary: `${VARY}, Cookie` }),
    (req, res, nonce) => sendPage(req, res, nonce, "x", { vary: "*" }),
    (req, res, nonce) => sendPage(req, res, nonce, "x", { "content-type": "text/plain" }),
    (req, res, nonce) => sendPage(req, res, nonce, "x", { "content-security-policy": "script-src 'self'" }),
    (req, res, nonce) => sendPage(req, res, nonce, "x".repeat(600_000)),
    (req, res) => { res.destroy(); }
  ];
  for (const [index, page] of answers.entries()) {
    const app = await serve(t, page);
    for (let time = 0; time < 3; time++) await app.get("/week").catch(() => null);
    assert.deepEqual(app.renders.filter((render) => !render.kept && render.url === "/week").length, 3, `answer ${index} reaches the visitor as today`);
    assert.equal(app.renders.filter((render) => render.kept && render.url === "/week").length, 1, `answer ${index} is not tried again at once`);
  }
});

test("many first requests cause one render", async (t) => {
  const app = await serve(t, (req, res, nonce) => setTimeout(() => sendPage(req, res, nonce, "x"), 50));
  const answers = await Promise.all(Array.from({ length: 100 }, () => app.get("/week")));
  assert.equal(new Set(answers.map((answer) => answer.body)).size, 1);
  assert.equal(app.renders.length, 1);
});

test("a render that hangs holds the others only for the wait, and is given up", async (t) => {
  let closed = 0;
  const app = await serve(t, (req, res, nonce, count) => {
    if (count === 1) res.on("close", () => { closed++; });
    else sendPage(req, res, nonce, "x");
  }, { waitMs: 60, renderMs: 200 });
  const started = Date.now();
  await Promise.all([app.get("/week"), app.get("/week"), app.get("/week")]);
  assert.ok(Date.now() - started < 190, `${Date.now() - started} ms`);
  const late = Date.now();
  await app.get("/week");
  assert.ok(Date.now() - late < 50, "a later request does not wait again");
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(closed, 1);
  assert.equal(app.renders.filter((render) => render.kept).length, 1);
});

test("a visitor who leaves during the render harms nobody", async (t) => {
  const app = await serve(t, (req, res, nonce) => setTimeout(() => sendPage(req, res, nonce, "x"), 50));
  const gone = app.get("/week", { ...BROWSER, connection: "close" });
  const other = await app.get("/week");
  assert.equal(other.status, 200);
  assert.equal((await gone).status, 200);
});

test("a new day starts empty, and a page made across midnight is not kept", async (t) => {
  let now = new Date(2026, 11, 31, 23, 59, 59);
  const app = await serve(t, (req, res, nonce) => {
    const today = now.getFullYear();
    sendPage(req, res, nonce, String(today));
  }, { now: () => now });
  const year = async () => /<body>(\d+)/.exec((await app.get("/week")).body)![1];
  assert.equal(await year(), "2026");
  now = new Date(2027, 0, 1);
  assert.equal(await year(), "2027");
  assert.equal(await year(), "2027");
  assert.equal(app.renders.length, 2);

  let late = new Date(2026, 11, 31, 23, 59, 59);
  const across = await serve(t, (req, res, nonce, count) => {
    const made = late.getFullYear();
    if (count === 1) late = new Date(2027, 0, 1);
    sendPage(req, res, nonce, String(made));
  }, { now: () => late });
  await across.get("/week");
  assert.deepEqual(across.renders.map((render) => render.kept), [true, false]);
  assert.match((await across.get("/week")).body, /<body>2027/);
  assert.match((await across.get("/week")).body, /<body>2027/);
  assert.equal(across.renders.length, 3);
});

test("a flood of days stays within its bytes, drops the oldest first and leaves the fixed pages", async (t) => {
  const app = await serve(t, simple, { paramBytes: 20_000 });
  await app.get("/week");
  const day = (index: number) => `/journal/${new Date(Date.UTC(2000, 0, 1 + index)).toISOString().slice(0, 10)}`;
  for (let index = 0; index < 60; index++) {
    await app.get(day(index));
    await app.get(day(0));
  }
  assert.equal(app.renders.length, 61, "a day in use stays");
  await app.get("/week");
  await app.get(day(59));
  assert.equal(app.renders.length, 61);
  await app.get(day(1));
  assert.equal(app.renders.length, 62, "the oldest unused day was dropped");
});

test("only so many pages are made for keeping at once", async (t) => {
  const app = await serve(t, (req, res, nonce) => setTimeout(() => sendPage(req, res, nonce, "x"), 100), { paramRenders: 3 });
  await Promise.all(Array.from({ length: 20 }, (_, index) => app.get(`/year/${2000 + index}`)));
  assert.equal(app.renders.filter((render) => render.kept).length, 3);
  assert.equal(app.renders.length, 20);
});

test("the start file puts the kept pages in front of the first server, and only that one", async (t) => {
  const plain = http.createServer({}, startListener);
  t.after(() => { for (const one of [firstServer, plain]) { one.closeAllConnections(); one.close(); } });
  const ask = async (server: http.Server) => {
    if (!server.listening) await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return (await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/week`)).headers.get("content-security-policy")!;
  };
  assert.match(await ask(plain), /'nonce-/);
  assert.match(await ask(plain), /'nonce-/);
  assert.equal(startRenders, 2);
  assert.doesNotMatch(await ask(firstServer), /'nonce-/);
  assert.doesNotMatch(await ask(firstServer), /'nonce-/);
  assert.equal(startRenders, 3);
});

test("the web image starts with the kept pages in front of Next", () => {
  const dockerfile = readFileSync(join(web, "Dockerfile"), "utf8");
  assert.match(dockerfile, /CMD \["node", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", "\.\/server\/start\.ts", "server\.js"\]/);
  const needed = new Set(["server/start.ts"]);
  for (const file of needed) {
    for (const [, from] of readFileSync(join(web, file), "utf8").matchAll(/from "(\.[^"]+)"/g)) needed.add(join(file, "..", from).split(sep).join("/"));
  }
  for (const file of needed) assert.ok(new RegExp(`COPY [^\\n]*(?:\\./${file.replaceAll(".", "\\.")}|\\./server/?)(?: |$)`, "m").test(dockerfile) || dockerfile.includes(file), file);
});
