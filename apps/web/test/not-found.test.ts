import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { AppNotFoundView } from "../features/not-found/app-not-found-view";
import { invalidRouteParam, isYearParam } from "../lib/route-params";

test("the signed-in not-found renders inside the app shell, with no landmark or public header of its own", () => {
  const boundary = readFileSync(new URL("../app/(authenticated)/not-found.tsx", import.meta.url), "utf8");
  assert.ok(boundary.includes("<title>Page not found – Nowment</title>") && boundary.includes("<LazyAppNotFound />"));
  assert.deepEqual([...boundary.matchAll(/from "([^"]+)"/g)].map((m) => m[1]), ["../../features/not-found/lazy-not-found"]);
  assert.ok(readFileSync(new URL("../features/not-found/lazy-not-found.tsx", import.meta.url), "utf8").includes('dynamic(() => import("./app-not-found-view")'));
  const html = renderToStaticMarkup(createElement(AppNotFoundView));
  assert.match(html, /<h1[^>]*>Page not found\.<\/h1>/);
  assert.ok(html.includes('href="/dashboard"') && html.includes('href="/journal"'));
  assert.equal((html.match(/class="[^"]*\bprimary\b/g) ?? []).length, 1);
  for (const absent of ["<main", "<header", "<footer", "Sign in", "Create account", "Privacy"]) assert.ok(!html.includes(absent), absent);
});

test("route params are checked the way the signed-in pages check them", () => {
  assert.equal(invalidRouteParam("/journal/2026-02-29"), true);
  assert.equal(invalidRouteParam("/journal/2028-02-29"), false);
  assert.equal(invalidRouteParam("/year/0999"), false);
  assert.equal(invalidRouteParam("/year/20261"), true);
  assert.equal(invalidRouteParam("/thoughts/9007199254740992"), true);
  assert.equal(invalidRouteParam("/thoughts/new"), false);
  assert.equal(invalidRouteParam("/settings"), false);
  assert.equal(isYearParam("2026"), true);
  assert.equal(isYearParam("26"), false);
});
