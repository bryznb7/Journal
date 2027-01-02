import { expect, request } from "@playwright/test";
import { RENDERED_ONCE, RENDERED_ONCE_PARAMS } from "../server/rendered-once";
import { test } from "./browser";

const params = Object.keys(RENDERED_ONCE_PARAMS).map((route) => route.replace("[date]", "2026-12-08").replace("[year]", "2026"));
const pages = [...RENDERED_ONCE, ...params];
const TREE = encodeURIComponent('["",{},null,"metadata-only"]');
const PAYLOADS: Record<string, string>[] = [
  {},
  { rsc: "1" },
  { rsc: "1", "next-router-prefetch": "1", "next-router-segment-prefetch": "/_tree" },
  { rsc: "1", "next-router-prefetch": "1", "next-router-state-tree": TREE }
];
const MADE_ANEW = "gzip;q=0.9";
const sameAside = (body: string) => body
  .replace(/nonce\\*"?[:=]\\*"[^"\\]+\\*"/g, "nonce")
  .replace(/"[\w-]{21}([mv])"/g, '"render-$1"');

test("a kept page is byte for byte the page any visitor would get, whatever their cookies and headers", async ({ baseURL }) => {
  const api = await request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const get = async (path: string, payload: Record<string, string>, visitor: Record<string, string>) => {
    const response = await api.get(payload.rsc ? `${path}?_rsc=` : path, { headers: { ...payload, ...visitor } });
    expect(response.status(), path).toBe(200);
    const { date, "content-length": length, "transfer-encoding": chunked, "content-security-policy": policy, link, ...headers } = response.headers();
    void [date, length, chunked];
    return { policy, same: { headers, link: sameAside(link ?? ""), body: sameAside(await response.text()) } };
  };
  try {
    for (const path of pages) {
      for (const payload of PAYLOADS) {
        for (const session of ["", "nowment_session=made-up; "]) {
          const name = `${path} ${Object.values(payload)} ${session && "signed in"}`;
          const visitor = { cookie: `${session}theme=x; visitor=someone`, "user-agent": "Someone", "accept-language": "zh-TW", referer: "http://other.test/?q=1", authorization: "Bearer made-up", "next-url": "/memories", "x-visitor": "someone" };
          const kept = await get(path, payload, { ...visitor, "accept-encoding": "gzip" });
          expect(kept.policy, name).not.toContain("nonce-");
          const anew = await get(path, payload, { ...visitor, "next-url": "/week", "accept-encoding": MADE_ANEW });
          expect(anew.policy, name).toContain("'nonce-");
          expect(anew.same, name).toEqual(kept.same);
        }
      }
    }
  } finally {
    await api.dispose();
  }
});
