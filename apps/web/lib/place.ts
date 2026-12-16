import type { ApiClient } from "./api";
import type { Vault } from "./vault";

export type Place = { lat: number | null; lon: number | null; accuracy: number | null; label: string };
export type Position = { lat: number; lon: number; accuracy: number };

export const PLACE_LABEL_MAX = 200;
export const MAX_PLACE_BYTES = 1024;
export const LOCATE_TIMEOUT_MS = 15_000;
export const THOUGHT_PLACE_SCOPE = "thought";

export const placeMessages = {
  denied: "Nowment can't use your location. Allow location for this site in your browser, or type the place.",
  unavailable: "Your device couldn't find where you are. Try again, or type the place.",
  timeout: "Finding your location took too long. Try again, or type the place.",
  unsupported: "This browser can't share your location. Type the place instead.",
  empty: "Type a place or use your location.",
  long: `Keep the place name to ${PLACE_LABEL_MAX} characters.`,
  invalid: "Backup contains an invalid place."
};

export class PlaceError extends Error {}

const chars = (value: string) => Array.from(value).length;

export const roundCoordinate = (value: number) => Math.round(value * 10_000) / 10_000 + 0;

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export function makePlace(label: string, position: Position | null): Place {
  const trimmed = label.trim();
  if (chars(trimmed) > PLACE_LABEL_MAX) throw new PlaceError(placeMessages.long);
  if (!trimmed && !position) throw new PlaceError(placeMessages.empty);
  const place = position
    ? { lat: roundCoordinate(position.lat), lon: roundCoordinate(position.lon), accuracy: Math.max(0, Math.round(position.accuracy)), label: trimmed }
    : { lat: null, lon: null, accuracy: null, label: trimmed };
  if (new TextEncoder().encode(JSON.stringify(place)).length > MAX_PLACE_BYTES) throw new PlaceError(placeMessages.long);
  return place;
}

export function readPlace(value: unknown): Place | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new PlaceError(placeMessages.invalid);
  const { lat, lon, accuracy, label } = value as Record<string, unknown>;
  const located = finite(lat) && finite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const unlocated = lat === null && lon === null;
  if (typeof label !== "string" || label.includes("\0") || chars(label) > PLACE_LABEL_MAX || !(located || unlocated)) throw new PlaceError(placeMessages.invalid);
  if (!(accuracy === null || (finite(accuracy) && accuracy >= 0)) || (!located && accuracy !== null) || (unlocated && label.trim() === "")) throw new PlaceError(placeMessages.invalid);
  return { lat: located ? roundCoordinate(lat) : null, lon: located ? roundCoordinate(lon) : null, accuracy: located && accuracy !== null ? Math.round(accuracy) : null, label: label.trim() };
}

export const coordinatesText = (place: Place) => place.lat === null || place.lon === null ? "" : `${place.lat.toFixed(4)}, ${place.lon.toFixed(4)}`;

export const placeText = (place: Place) => place.label || coordinatesText(place);

export function placeLine(place: Place): string {
  const coordinates = coordinatesText(place);
  return place.label && coordinates ? `${place.label} (${coordinates})` : place.label || coordinates;
}

export function mapUrl(place: Place): string | null {
  if (place.lat === null || place.lon === null) return null;
  const lat = place.lat.toFixed(4);
  const lon = place.lon.toFixed(4);
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`;
}

export async function sealPlace(vault: Vault, place: Place | null, scope: string): Promise<string | null> {
  return place === null ? null : vault.seal("place", JSON.stringify(readPlace(place)), scope);
}

export async function openPlace(vault: Vault, value: unknown, scope: string): Promise<Place | null> {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") throw new PlaceError(placeMessages.invalid);
  return readPlace(JSON.parse(await vault.open("place", value, scope)));
}

export async function savePlace(api: ApiClient, path: string, place: Place | null): Promise<Place | null> {
  const saved = await api<{ place: Place | null }>(path, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ place }) });
  return saved.place;
}

export function locate(geolocation: Geolocation | undefined = typeof navigator === "undefined" ? undefined : navigator.geolocation): Promise<Position> {
  if (!geolocation) return Promise.reject(new PlaceError(placeMessages.unsupported));
  return new Promise((resolve, reject) => {
    geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy }),
      (error) => reject(new PlaceError(error.code === 1 ? placeMessages.denied : error.code === 3 ? placeMessages.timeout : placeMessages.unavailable)),
      { enableHighAccuracy: false, timeout: LOCATE_TIMEOUT_MS, maximumAge: 60_000 }
    );
  });
}
