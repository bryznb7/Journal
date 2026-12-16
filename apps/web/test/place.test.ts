import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ApiClient } from "../lib/api";
import { aad, DecryptError, importJournalKey, makeJournalKey, open } from "../lib/crypto";
import {
  coordinatesText, locate, savePlace, LOCATE_TIMEOUT_MS, makePlace, mapUrl, openPlace, PlaceError, placeLine, placeMessages, placeText, readPlace, roundCoordinate, sealPlace,
  THOUGHT_PLACE_SCOPE
} from "../lib/place";
import { createSealedApi, createVault } from "../lib/vault";

async function vaultFor(userId = 7) {
  const key = await importJournalKey(makeJournalKey());
  return { key, vault: createVault(key, userId) };
}

test("coordinates are kept to 4 decimals, about 11 m, and accuracy to whole metres", () => {
  assert.equal(roundCoordinate(51.478749), 51.4787);
  assert.equal(roundCoordinate(-0.29555), -0.2955);
  assert.ok(Object.is(roundCoordinate(-0.00001), 0));
  assert.deepEqual(makePlace("  Kew Gardens ", { lat: 51.478749, lon: -0.295551, accuracy: 35.6 }), { lat: 51.4787, lon: -0.2956, accuracy: 36, label: "Kew Gardens" });
  assert.deepEqual(makePlace("Library", null), { lat: null, lon: null, accuracy: null, label: "Library" });
  assert.deepEqual(makePlace("", { lat: 1, lon: 2, accuracy: 3 }), { lat: 1, lon: 2, accuracy: 3, label: "" });
});

test("a place needs a name or a position, and a name of at most 200 characters", () => {
  assert.throws(() => makePlace("   ", null), new PlaceError(placeMessages.empty));
  assert.throws(() => makePlace("é".repeat(201), null), new PlaceError(placeMessages.long));
  assert.doesNotThrow(() => makePlace("\u{1F600}".repeat(200), null));
  assert.throws(() => makePlace("\u0001".repeat(200), { lat: -89.9999, lon: -179.9999, accuracy: 99999 }), new PlaceError(placeMessages.long));
  assert.throws(() => makePlace("\ud800".repeat(200), null), new PlaceError(placeMessages.long));
});

test("a stored place is checked before it is shown", () => {
  assert.equal(readPlace(null), null);
  assert.deepEqual(readPlace({ lat: 10.123456, lon: 20, accuracy: 4.4, label: "x" }), { lat: 10.1235, lon: 20, accuracy: 4, label: "x" });
  for (const bad of [
    "Kew", [], { lat: 91, lon: 0, accuracy: 1, label: "" }, { lat: 0, lon: 181, accuracy: 1, label: "" }, { lat: 1, lon: null, accuracy: null, label: "x" },
    { lat: null, lon: null, accuracy: 5, label: "x" }, { lat: null, lon: null, accuracy: null, label: " " }, { lat: 1, lon: 2, accuracy: -1, label: "" },
    { lat: 1, lon: 2, accuracy: 1, label: 5 }, { lat: Number.NaN, lon: 2, accuracy: 1, label: "" }, { lat: null, lon: null, accuracy: null, label: "a\0b" }
  ]) {
    assert.throws(() => readPlace(bad), PlaceError, JSON.stringify(bad));
  }
});

test("a place reads as its name, or its coordinates, and links to OpenStreetMap only when it has a position", () => {
  const kew = { lat: 51.4787, lon: -0.2956, accuracy: 30, label: "Kew Gardens" };
  assert.equal(placeText(kew), "Kew Gardens");
  assert.equal(placeText({ ...kew, label: "" }), "51.4787, -0.2956");
  assert.equal(coordinatesText({ ...kew, lat: 1, lon: -2 }), "1.0000, -2.0000");
  assert.equal(placeLine(kew), "Kew Gardens (51.4787, -0.2956)");
  assert.equal(placeLine({ lat: null, lon: null, accuracy: null, label: "Home" }), "Home");
  assert.equal(mapUrl(kew), "https://www.openstreetmap.org/?mlat=51.4787&mlon=-0.2956#map=16/51.4787/-0.2956");
  assert.equal(mapUrl({ lat: null, lon: null, accuracy: null, label: "Home" }), null);
});

test("a place is sealed bound to its day, or to thoughts, and a moved envelope does not open", async () => {
  const { key, vault } = await vaultFor();
  const place = makePlace("Home", { lat: 1, lon: 2, accuracy: 3 });
  const sealed = await sealPlace(vault, place, "2026-12-09");
  assert.ok(sealed?.startsWith("e1."));
  assert.deepEqual(JSON.parse(await open(key, aad(7, "place", "2026-12-09"), sealed!)), place);
  assert.deepEqual(await openPlace(vault, sealed, "2026-12-09"), place);
  await assert.rejects(openPlace(vault, sealed, "2026-12-10"), DecryptError);
  await assert.rejects(openPlace(vault, sealed, THOUGHT_PLACE_SCOPE), DecryptError);
  assert.equal(await sealPlace(vault, null, "2026-12-09"), null);
  assert.equal(await openPlace(vault, null, "2026-12-09"), null);
  await assert.rejects(openPlace(vault, "Home", "2026-12-09"), DecryptError);
});

test("the sealed client seals a place on its way out and opens it on its way back, for days and thoughts", async () => {
  const { key, vault } = await vaultFor();
  const sent: Record<string, unknown>[] = [];
  const api = (async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (body) sent.push(body);
    if (path.endsWith("/place")) return { place: body.place };
    return { id: 4, typeId: null, typeName: "Uncategorized", title: null, content: "", place: sent.at(-1)?.place ?? null, createdAt: "", updatedAt: "" };
  }) as ApiClient;
  const sealedApi = createSealedApi(api, vault);
  const place = makePlace("Cafe", null);
  const day = await sealedApi<{ place: unknown }>("/api/journal/2026-12-09/place", { method: "PUT", body: JSON.stringify({ place }) });
  assert.deepEqual(day.place, place);
  assert.deepEqual(Object.keys(sent[0]), ["place"]);
  assert.deepEqual(JSON.parse(await open(key, aad(7, "place", "2026-12-09"), String(sent[0].place))), place);
  const thought = await sealedApi<{ place: unknown }>("/api/thoughts/4/place", { method: "PUT", body: JSON.stringify({ place }) });
  assert.deepEqual(thought.place, place);
  assert.deepEqual(JSON.parse(await open(key, aad(7, "place", "thought"), String(sent[1].place))), place);
  assert.deepEqual((await sealedApi<{ place: unknown }>("/api/thoughts/4")).place, place);
  const cleared = await sealedApi<{ place: unknown }>("/api/journal/2026-12-09/place", { method: "PUT", body: JSON.stringify({ place: null }) });
  assert.equal(sent[2].place, null);
  assert.equal(cleared.place, null);
});

test("saving a place sends it as JSON to the owner's place route", async () => {
  const calls: { path: string; init?: RequestInit }[] = [];
  const api = (async (path: string, init?: RequestInit) => { calls.push({ path, init }); return JSON.parse(String(init?.body)); }) as ApiClient;
  const place = makePlace("Home", null);
  assert.deepEqual(await savePlace(api, "/api/journal/2026-12-09/place", place), place);
  assert.equal(await savePlace(api, "/api/thoughts/4/place", null), null);
  assert.deepEqual(calls.map((call) => [call.path, call.init?.method, new Headers(call.init?.headers).get("content-type"), call.init?.body]), [
    ["/api/journal/2026-12-09/place", "PUT", "application/json", JSON.stringify({ place })],
    ["/api/thoughts/4/place", "PUT", "application/json", JSON.stringify({ place: null })]
  ]);
});

test("finding the device's position asks once, without high accuracy, and explains each refusal", async () => {
  const options: PositionOptions[] = [];
  const answer = (respond: (success: PositionCallback, failure: PositionErrorCallback) => void) => ({
    getCurrentPosition: (success: PositionCallback, failure: PositionErrorCallback, option: PositionOptions) => { options.push(option); respond(success, failure); },
    watchPosition: () => { throw new Error("watching is not allowed"); },
    clearWatch: () => undefined
  }) as unknown as Geolocation;
  const found = answer((success) => success({ coords: { latitude: 51.5, longitude: -0.12, accuracy: 25 } } as GeolocationPosition));
  assert.deepEqual(await locate(found), { lat: 51.5, lon: -0.12, accuracy: 25 });
  assert.equal(options[0].enableHighAccuracy, false);
  assert.equal(options[0].timeout, LOCATE_TIMEOUT_MS);
  assert.equal(LOCATE_TIMEOUT_MS, 15_000);
  const refused = (code: number) => answer((_success, failure) => failure!({ code } as GeolocationPositionError));
  await assert.rejects(locate(refused(1)), new PlaceError(placeMessages.denied));
  await assert.rejects(locate(refused(2)), new PlaceError(placeMessages.unavailable));
  await assert.rejects(locate(refused(3)), new PlaceError(placeMessages.timeout));
  await assert.rejects(locate(undefined), new PlaceError(placeMessages.unsupported));
});

test("Nowment itself loads no map and calls no geocoder: the only map address is a link the person opens", () => {
  const sources = ["lib/place.ts", "components/place-control.tsx"].map((file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
  const addresses = sources.flatMap((source) => source.match(/https?:\/\/[^\s"'`]+/g) ?? []);
  assert.deepEqual([...new Set(addresses.map((address) => new URL(address.replace(/\$\{.*$/, "")).host))], ["www.openstreetmap.org"]);
  assert.match(sources[1], /target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(sources.join("\n"), /\bfetch\(|watchPosition/);
});
