import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const documentFile = "docs/reference/openapi.yaml";
const routeFolders = ["apps/api/internal/auth", "apps/api/internal/httpapi"];
const catchAlls = ["/", "/api/"];
const methods = ["get", "put", "post", "delete", "patch", "head", "options"];

type Access = "public" | "session";
type Route = { method: string; path: string; access: Access; at: string };
type Parameter = { name?: string; in?: string; $ref?: string };
type Operation = { operationId?: string; summary?: string; security?: unknown[]; parameters?: Parameter[]; responses?: Record<string, unknown> };
type PathItem = Record<string, unknown> & { parameters?: Parameter[] };
type Document = {
  openapi?: string;
  security?: unknown[];
  paths?: Record<string, PathItem>;
  components?: Record<string, Record<string, unknown>>;
};

const read = (file: string) => readFileSync(`${root}${file}`, "utf8");

const goFiles = () =>
  routeFolders.flatMap((folder) =>
    readdirSync(`${root}${folder}`)
      .filter((name) => name.endsWith(".go") && !name.endsWith("_test.go"))
      .map((name) => `${folder}/${name}`),
  );

const accessOf = (file: string, receiver: string, handler: string): Access | undefined => {
  if (handler.startsWith("s.public(")) return "public";
  if (handler.startsWith("s.Middleware(")) return "session";
  if (receiver === "public") return handler.startsWith("authenticated") ? "session" : handler.startsWith("func(") ? "public" : undefined;
  if (receiver === "protected") return "session";
  if (receiver === "mux" && file.startsWith("apps/api/internal/httpapi/") && /^func register\w+Routes\(mux \*http\.ServeMux/m.test(read(file))) return "session";
  return undefined;
};

const readRoutes = (file: string, source: string, access = accessOf) => {
  const routes: Route[] = [];
  const unreadable: string[] = [];
  for (const call of source.matchAll(/(\w+)\.Handle(?:Func)?\(/g)) {
    const at = `${file}:${source.slice(0, call.index).split("\n").length}`;
    const rest = source.slice(call.index + call[0].length);
    const parts = /^\s*"([^"]+)"\s*,\s*(\S[^\n]*)/.exec(rest);
    const pattern = parts?.[1];
    if (!parts || !pattern) {
      unreadable.push(`${at} the pattern is not one string literal followed by its handler`);
      continue;
    }
    const route = /^([A-Z]+) (\/\S*)$/.exec(pattern);
    if (!route) {
      if (!catchAlls.includes(pattern)) unreadable.push(`${at} "${pattern}" names no method`);
      continue;
    }
    const routeAccess = access(file, call[1], parts[2].trim());
    if (!routeAccess) {
      unreadable.push(`${at} ${route[0]}: cannot tell whether it needs a session`);
      continue;
    }
    routes.push({ method: route[1], path: route[2], access: routeAccess, at });
  }
  return { routes, unreadable };
};

const registeredRoutes = () => {
  const found = goFiles().map((file) => readRoutes(file, read(file)));
  return { routes: found.flatMap((result) => result.routes), unreadable: found.flatMap((result) => result.unreadable) };
};

const loadDocument = () => parse(read(documentFile)) as Document;

const operations = (document: Document) =>
  Object.entries(document.paths ?? {}).flatMap(([path, item]) =>
    methods.filter((method) => item[method]).map((method) => ({ path, method, item, operation: item[method] as Operation })),
  );

const component = (document: Document, ref: string) => {
  const [, section, name] = /^#\/components\/(\w+)\/([^/]+)$/.exec(ref) ?? [];
  return section ? document.components?.[section]?.[name] : undefined;
};

const resolve = (document: Document, value: Parameter): Parameter => (value.$ref ? ((component(document, value.$ref) as Parameter | undefined) ?? {}) : value);

const refs = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(refs);
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, inner]) => (key === "$ref" && typeof inner === "string" ? [inner] : refs(inner)));
  }
  return [];
};

const label = (route: { method: string; path: string; access: Access }) => `${route.method} ${route.path} (${route.access})`;

test("every route registration in the API names its method and path as one literal", () => {
  const { routes, unreadable } = registeredRoutes();
  assert.equal(unreadable.join("\n"), "");
  assert.ok(routes.length > 50, `found only ${routes.length} routes; the route reader no longer matches the Go source`);
  assert.ok(routes.some((route) => route.path === "/api/health" && route.method === "GET" && route.access === "public"));
  assert.ok(routes.some((route) => route.path === "/api/auth/sign-in" && route.access === "public"));
  assert.ok(routes.some((route) => route.path === "/api/journal/{date}" && route.access === "session"));
});

test("the OpenAPI document lists exactly the API's routes, each with its access", () => {
  const document = loadDocument();
  const global = document.security ?? [];
  const documented = operations(document).map(({ path, method, operation }) => ({
    method: method.toUpperCase(),
    path,
    access: ((operation.security ?? global).length === 0 ? "public" : "session") as Access,
  }));
  const registered = registeredRoutes().routes;
  const want = registered.map(label);
  const got = documented.map(label);
  const missing = registered.filter((route) => !got.includes(label(route))).map((route) => `${label(route)} at ${route.at}`).sort();
  const extra = got.filter((route) => !want.includes(route)).sort();
  assert.deepEqual({ missing, extra }, { missing: [], extra: [] }, `${documentFile} differs from the routes registered in ${routeFolders.join(" and ")}`);
});

test("the OpenAPI document is OpenAPI 3.1 with a unique id, a summary and responses on every operation", () => {
  const document = loadDocument();
  assert.match(document.openapi ?? "", /^3\.1\.\d+$/);
  assert.deepEqual(document.security, [{ session: [] }]);
  const ids = operations(document).map(({ operation }) => operation.operationId);
  assert.equal(new Set(ids).size, ids.length, "operationId values repeat");
  for (const { path, method, operation } of operations(document)) {
    const name = `${method.toUpperCase()} ${path}`;
    assert.match(operation.operationId ?? "", /^[a-z][A-Za-z0-9]+$/, `${name} needs a camelCase operationId`);
    assert.ok(operation.summary?.trim(), `${name} needs a summary`);
    assert.ok(Object.keys(operation.responses ?? {}).length > 0, `${name} needs responses`);
  }
});

test("every path parameter in the OpenAPI document is declared, and every declared one is in the path", () => {
  const document = loadDocument();
  for (const { path, method, item, operation } of operations(document)) {
    const inPath = [...path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    const declared = [...(item.parameters ?? []), ...(operation.parameters ?? [])]
      .map((parameter) => resolve(document, parameter))
      .filter((parameter) => parameter.in === "path")
      .map((parameter) => parameter.name ?? "")
      .sort();
    assert.deepEqual(declared, inPath, `${method.toUpperCase()} ${path} path parameters`);
  }
});

test("every $ref in the OpenAPI document points at a component it defines", () => {
  const document = loadDocument();
  const broken = refs(document).filter((ref) => component(document, ref) === undefined);
  assert.deepEqual(broken, []);
});

test("the route reader tells public registrations from signed-in ones, and refuses one it cannot tell", () => {
  const auth = "apps/api/internal/auth/routes.go";
  const product = "apps/api/internal/httpapi/thought_routes.go";
  const handler = "apps/api/internal/httpapi/handler.go";
  assert.equal(accessOf(auth, "mux", "s.public(s.register))"), "public");
  assert.equal(accessOf(auth, "mux", "s.Middleware(http.HandlerFunc(s.me)))"), "session");
  assert.equal(accessOf(auth, "mux", "s.listSessions)"), undefined);
  assert.equal(accessOf(handler, "public", "func(response http.ResponseWriter, _ *http.Request) {"), "public");
  assert.equal(accessOf(handler, "public", "authenticated)"), "session");
  assert.equal(accessOf(handler, "public", "s.health)"), undefined);
  assert.equal(accessOf(handler, "protected", "func(response http.ResponseWriter, request *http.Request) {"), "session");
  assert.equal(accessOf(product, "mux", "func(response http.ResponseWriter, request *http.Request) {"), "session");
  assert.equal(accessOf(handler, "other", "func(response http.ResponseWriter, request *http.Request) {"), undefined);
});

test("the route reader reads a call split over lines, and refuses a pattern that is not one literal", () => {
  const session = () => "session" as const;
  const split = readRoutes("a.go", 'mux.Handle(\n\t"GET /api/a",\n\tx)\nmux.HandleFunc("GET /api/b", y)', session);
  assert.deepEqual(split.routes.map((route) => `${route.method} ${route.path} ${route.at}`), ["GET /api/a a.go:1", "GET /api/b a.go:4"]);
  assert.deepEqual(split.unreadable, []);
  const odd = readRoutes("b.go", 'mux.HandleFunc(pattern, x)\nmux.Handle("/other/", y)\nmux.Handle("/api/", z)\nmux.Handle("GET /api/c", w)', () => undefined);
  assert.deepEqual(odd.routes, []);
  assert.deepEqual(odd.unreadable, ["b.go:1 the pattern is not one string literal followed by its handler", 'b.go:2 "/other/" names no method', "b.go:4 GET /api/c: cannot tell whether it needs a session"]);
});
