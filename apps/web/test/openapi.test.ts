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

const accessOf = (receiver: string, handler: string): Access => {
  if (handler.startsWith("s.public(")) return "public";
  if (receiver === "public" && !handler.startsWith("authenticated")) return "public";
  return "session";
};

const registeredRoutes = () => {
  const routes: Route[] = [];
  const unreadable: string[] = [];
  const pattern = /(\w+)\.Handle(?:Func)?\(([^,]*),\s*([^\n]*)/g;
  for (const file of goFiles()) {
    const lines = read(file).split("\n");
    lines.forEach((line, index) => {
      for (const match of line.matchAll(pattern)) {
        const [, receiver, first, handler] = match;
        const at = `${file}:${index + 1}`;
        const literal = /^"([^"]+)"$/.exec(first.trim());
        if (!literal) {
          unreadable.push(`${at} ${line.trim()}`);
          continue;
        }
        const route = /^([A-Z]+) (\/\S*)$/.exec(literal[1]);
        if (!route) {
          if (!catchAlls.includes(literal[1])) unreadable.push(`${at} ${line.trim()}`);
          continue;
        }
        routes.push({ method: route[1], path: route[2], access: accessOf(receiver, handler.trim()), at });
      }
    });
  }
  return { routes, unreadable };
};

const loadDocument = () => parse(read(documentFile)) as Document;

const operations = (document: Document) =>
  Object.entries(document.paths ?? {}).flatMap(([path, item]) =>
    methods.filter((method) => item[method]).map((method) => ({ path, method, item, operation: item[method] as Operation })),
  );

const resolve = (document: Document, value: Parameter): Parameter => {
  if (!value.$ref) return value;
  const [, section, name] = /^#\/components\/(\w+)\/(.+)$/.exec(value.$ref) ?? [];
  return (document.components?.[section]?.[name] as Parameter | undefined) ?? {};
};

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
  const want = registeredRoutes().routes.map(label).sort();
  const got = documented.map(label).sort();
  const missing = want.filter((route) => !got.includes(route));
  const extra = got.filter((route) => !want.includes(route));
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
  const broken = refs(document).filter((ref) => {
    const [, section, name] = /^#\/components\/(\w+)\/([^/]+)$/.exec(ref) ?? [];
    return !section || document.components?.[section]?.[name] === undefined;
  });
  assert.deepEqual(broken, []);
});

test("the route reader tells public registrations from signed-in ones", () => {
  assert.equal(accessOf("mux", "s.public(s.register))"), "public");
  assert.equal(accessOf("mux", "s.Middleware(http.HandlerFunc(s.me)))"), "session");
  assert.equal(accessOf("public", "func(response http.ResponseWriter, _ *http.Request) {"), "public");
  assert.equal(accessOf("public", "authenticated)"), "session");
  assert.equal(accessOf("protected", "func(response http.ResponseWriter, request *http.Request) {"), "session");
});
