import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "../lib/api";
import type { JournalVersionPreview } from "../lib/types";
import { chosenVersion, deleteVersionHistory, loadLatestVersionText, loadVersion, loadVersionPreviews } from "../lib/versions";

type Sent = { url: string; method: string; signal: AbortSignal | null | undefined };

function server(routes: Record<string, () => Response>) {
  const sent: Sent[] = [];
  const api = createApiClient({
    getUserId: () => "user_alice",
    onUnauthenticated: () => {},
    fetch: async (input, init) => {
      const url = String(input);
      sent.push({ url, method: init?.method ?? "GET", signal: init?.signal });
      if (init?.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      return routes[url]?.() ?? Response.json({ error: { code: "NOT_FOUND", message: "Not found" } }, { status: 404 });
    }
  });
  return { api, sent };
}

const previews: JournalVersionPreview[] = [
  { id: 12, savedAt: "2026-11-07T09:00:00.000Z", words: 3, excerpt: "the newest copy" },
  { id: 7, savedAt: "2026-11-07T08:00:00.000Z", words: 2, excerpt: "older copy" }
];

test("the version list asks for previews only, never every full text", async () => {
  const { api, sent } = server({ "/api/journal/versions/2026-11-07/previews": () => Response.json(previews) });
  const controller = new AbortController();
  assert.deepEqual(await loadVersionPreviews(api, "2026-11-07", controller.signal), previews);
  assert.deepEqual(sent.map(({ url, method }) => ({ url, method })), [{ url: "/api/journal/versions/2026-11-07/previews", method: "GET" }]);
  assert.equal(sent[0].signal?.aborted, false);
  controller.abort();
  assert.equal(sent[0].signal?.aborted, true, "the caller's abort reaches the request");
});

test("one version's full text is fetched by its id, and an aborted fetch rejects as an abort", async () => {
  const text = { id: 7, savedAt: "2026-11-07T08:00:00.000Z", content: "older copy\n\nin full" };
  const { api, sent } = server({ "/api/journal/versions/2026-11-07/7": () => Response.json(text) });
  const controller = new AbortController();
  assert.deepEqual(await loadVersion(api, "2026-11-07", 7, controller.signal), text);
  assert.deepEqual(sent.map(({ url, method }) => ({ url, method })), [{ url: "/api/journal/versions/2026-11-07/7", method: "GET" }]);

  controller.abort();
  assert.equal(sent[0].signal?.aborted, true, "the caller's abort reaches the request");
  await assert.rejects(loadVersion(api, "2026-11-07", 7, controller.signal), { name: "AbortError" });
  await assert.rejects(loadVersion(api, "2026-11-07", 99), { status: 404 });
});

test("loading the other device's text reads the newest version's full text", async () => {
  const { api, sent } = server({
    "/api/journal/versions/2026-11-07/previews": () => Response.json(previews),
    "/api/journal/versions/2026-11-07/12": () => Response.json({ id: 12, savedAt: previews[0].savedAt, content: "the newest copy, whole" })
  });
  assert.equal(await loadLatestVersionText(api, "2026-11-07"), "the newest copy, whole");
  assert.deepEqual(sent.map((request) => request.url), ["/api/journal/versions/2026-11-07/previews", "/api/journal/versions/2026-11-07/12"]);

  const empty = server({ "/api/journal/versions/2026-11-07/previews": () => Response.json([]) });
  assert.equal(await loadLatestVersionText(empty.api, "2026-11-07"), false);
  assert.equal(empty.sent.length, 1);

  const gone = server({ "/api/journal/versions/2026-11-07/previews": () => Response.json(previews) });
  await assert.rejects(loadLatestVersionText(gone.api, "2026-11-07"), { status: 404 });
});

test("deleting a day's history keeps the original route", async () => {
  const { api, sent } = server({ "/api/journal/versions/2026-11-07": () => new Response(null, { status: 204 }) });
  assert.equal(await deleteVersionHistory(api, "2026-11-07"), null);
  assert.deepEqual(sent.map(({ url, method }) => ({ url, method })), [{ url: "/api/journal/versions/2026-11-07", method: "DELETE" }]);
});

test("the dialog opens the asked-for version, or the newest when it is gone or none was asked for", () => {
  assert.equal(chosenVersion(previews, 7)?.id, 7);
  assert.equal(chosenVersion(previews, null)?.id, 12);
  assert.equal(chosenVersion(previews, 3)?.id, 12);
  assert.equal(chosenVersion([], 7), null);
});
