import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { inflateSync } from "node:zlib";
import { renderToStaticMarkup } from "react-dom/server";
import { brandMark } from "../components/icons";

const N = "M9 10A2 2 0 0 1 11 8H15.5A2 2 0 0 1 17.2 9L31 30.5V22A2 2 0 0 1 33 20H37A2 2 0 0 1 39 22V38A2 2 0 0 1 37 40H32.5A2 2 0 0 1 30.8 39L17 17.5V38A2 2 0 0 1 15 40H11A2 2 0 0 1 9 38Z";
const DOT = "M30.5 11.5A4.5 4.5 0 1 0 39.5 11.5A4.5 4.5 0 1 0 30.5 11.5Z";

const paths = (svg: string) => [...svg.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]);

test("the header mark draws the N with the red dot", () => {
  const html = renderToStaticMarkup(brandMark);
  assert.deepEqual(paths(html), [N, DOT]);
  assert.match(html, /viewBox="0 0 48 48"/);
  assert.match(html, /aria-hidden="true"/);
});

test("the app icon draws the same N and dot as the header mark", () => {
  const icon = readFileSync(join(__dirname, "..", "app", "icon.svg"), "utf8");
  assert.ok(paths(icon).includes(N), "icon.svg is missing the N");
  assert.ok(paths(icon).includes(DOT), "icon.svg is missing the dot");
});

test("the offline page draws the same N and dot in its header", () => {
  const html = readFileSync(join(__dirname, "..", "public", "offline.html"), "utf8");
  const header = /<header[\s\S]*?<\/header>/.exec(html)?.[0] ?? "";
  assert.deepEqual(paths(header), [N, DOT]);
  assert.match(header, /viewBox="0 0 48 48"/);
});

function decodePng(file: Buffer) {
  let at = 8;
  let width = 0, height = 0, channels = 0;
  const data: Buffer[] = [];
  while (at < file.length) {
    const length = file.readUInt32BE(at);
    const type = file.toString("latin1", at + 4, at + 8);
    const body = file.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      assert.equal(body[8], 8, "8-bit channels");
      channels = { 2: 3, 6: 4 }[body[9]] ?? 0;
      assert.ok(channels, `colour type ${body[9]}`);
    }
    if (type === "IDAT") data.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= channels ? pixels[y * stride + x - channels] : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      pixels[y * stride + x] = (v + [0, a, b, (a + b) >> 1, paeth][filter]) & 255;
    }
  }
  return { width, height, at: (x: number, y: number) => [...pixels.subarray((y * width + x) * channels, (y * width + x) * channels + 3)] };
}

const near = (actual: number[], expected: number[]) => actual.every((v, i) => Math.abs(v - expected[i]) <= 12);

for (const [file, size] of [["app/apple-icon.png", 180], ["public/icon-192.png", 192], ["public/icon-512.png", 512]] as const) {
  test(`${file} is a ${size}px ink tile with the white N and the red dot`, () => {
    const png = decodePng(readFileSync(join(__dirname, "..", file)));
    assert.deepEqual([png.width, png.height], [size, size]);
    const spot = (x: number, y: number) => png.at(Math.round((x / 48) * size), Math.round((y / 48) * size));
    assert.ok(near(spot(0.5, 0.5), [0x1c, 0x1c, 0x1e]), `corner ${spot(0.5, 0.5)}`);
    assert.ok(near(spot(16.3, 24), [0xff, 0xff, 0xff]), `N stem ${spot(16.3, 24)}`);
    assert.ok(near(spot(31.7, 15.25), [0xd9, 0x3a, 0x3f]), `dot ${spot(31.7, 15.25)}`);
  });
}
