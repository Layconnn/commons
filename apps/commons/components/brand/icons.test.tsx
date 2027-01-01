// @vitest-environment node
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { DOUBLE_ARCH, SINGLE_ARCH, BRAND } from "./paths";

// The files scripts/make-icons.mjs draws (arch redesign FRD, FR-11, FR-12).
type Picture = { width: number; height: number; pixel: (x: number, y: number) => number[] };

// Enough of a PNG reader for Chromium's own output: 8 bits, RGB or RGBA.
function png(file: Buffer): Picture {
  expect(file.subarray(1, 4).toString()).toBe("PNG");
  const width = file.readUInt32BE(16), height = file.readUInt32BE(20);
  const channels = { 2: 3, 6: 4 }[file[25]!]!;
  const data: Buffer[] = [];
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at);
    if (file.toString("latin1", at + 4, at + 8) === "IDAT") data.push(file.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(data));
  const row = width * channels;
  const out = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)]!;
    for (let i = 0; i < row; i++) {
      const left = i >= channels ? out[y * row + i - channels]! : 0;
      const up = y ? out[(y - 1) * row + i]! : 0;
      const corner = y && i >= channels ? out[(y - 1) * row + i - channels]! : 0;
      const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
      const paeth = a <= b && a <= c ? left : b <= c ? up : corner;
      out[y * row + i] = raw[y * (row + 1) + 1 + i]! + [0, left, up, (left + up) >> 1, paeth][filter]!;
    }
  }
  return { width, height, pixel: (x, y) => { const at = (y * width + x) * channels; return [out[at]!, out[at + 1]!, out[at + 2]!, channels === 4 ? out[at + 3]! : 255]; } };
}

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const FOREST = [...rgb(BRAND.forest), 255], CREAM = [...rgb(BRAND.cream), 255];
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url));
const icon = (name: string) => png(read(`public/icons/${name}`));

// How far the mark reaches from the middle, and how wide it is.
function reach(picture: Picture, isMark: (pixel: number[]) => boolean) {
  let far = 0, left = picture.width, right = 0;
  for (let y = 0; y < picture.height; y++) for (let x = 0; x < picture.width; x++) {
    if (!isMark(picture.pixel(x, y))) continue;
    far = Math.max(far, Math.hypot(x + 0.5 - picture.width / 2, y + 0.5 - picture.height / 2));
    left = Math.min(left, x); right = Math.max(right, x + 1);
  }
  return { far, width: right - left };
}
const notForest = (pixel: number[]) => pixel[0]! > 60;

// Reading half a million pixels can pass 5 s on a busy machine.
describe("app icons", { timeout: 30_000 }, () => {
  it("draws icon.svg as the single arch, cream on forest", () => {
    const svg = read("app/icon.svg").toString();
    expect(svg).toContain(`d="${SINGLE_ARCH}"`);
    expect(svg).toContain(BRAND.forest);
    expect(svg).not.toContain(DOUBLE_ARCH);
  });

  it("holds 16, 32 and 48 px in the favicon: one arch at 16, two from 32", () => {
    const ico = read("app/favicon.ico");
    const pictures = Array.from({ length: ico.readUInt16LE(4) }, (_, index) => {
      const at = 6 + 16 * index;
      return png(ico.subarray(ico.readUInt32LE(at + 12), ico.readUInt32LE(at + 12) + ico.readUInt32LE(at + 8)));
    });
    expect(pictures.map((picture) => picture.width)).toEqual([16, 32, 48]);
    // Across the feet: cream, gap, cream is one arch; one more pier is two.
    const piers = pictures.map((picture) => {
      const y = Math.round(picture.height * 0.7);
      let count = 0;
      for (let x = 1; x < picture.width; x++) if (picture.pixel(x, y)[0]! > 130 && picture.pixel(x - 1, y)[0]! <= 130) count++;
      return count;
    });
    expect(piers).toEqual([2, 3, 3]);
  });

  it("gives each app icon its size and share of the tile", () => {
    for (const [name, size, share] of [["icon-192.png", 192, 0.64], ["icon-512.png", 512, 0.64], ["icon-maskable-512.png", 512, 0.52], ["apple-touch-icon.png", 180, 0.62]] as const) {
      const picture = icon(name);
      expect([picture.width, picture.height], name).toEqual([size, size]);
      expect(Math.abs(reach(picture, (pixel) => pixel[3]! > 0 && notForest(pixel)).width / size - share), name).toBeLessThan(0.01);
      expect(picture.pixel(size / 2, Math.round(size * 0.37)), name).toEqual(CREAM);
    }
  });

  it("keeps the maskable mark inside Android's safe circle, on forest to the corners", () => {
    const picture = icon("icon-maskable-512.png");
    expect(reach(picture, notForest).far).toBeLessThan(512 * 0.4);
    for (const [x, y] of [[0, 0], [511, 0], [0, 511], [511, 511]] as const) expect(picture.pixel(x, y)).toEqual(FOREST);
  });

  it("gives the Apple touch icon no transparency", () => {
    const picture = icon("apple-touch-icon.png");
    for (let y = 0; y < 180; y++) for (let x = 0; x < 180; x++) if (picture.pixel(x, y)[3] !== 255) throw new Error(`Clear at ${x}, ${y}`);
  });

  it("draws the badge in white only, on nothing", () => {
    const picture = icon("badge-96.png");
    expect([picture.width, picture.height]).toEqual([96, 96]);
    expect(picture.pixel(0, 0)[3]).toBe(0);
    for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) {
      const [red, green, blue, alpha] = picture.pixel(x, y);
      if (alpha === 255 && (red !== 255 || green !== 255 || blue !== 255)) throw new Error(`Not white at ${x}, ${y}`);
    }
  });

  it("draws the email mark at twice its size", () => {
    const picture = icon("email-mark.png");
    expect([picture.width, picture.height]).toEqual([64, 44]);
    expect(picture.pixel(2, 2)).toEqual(FOREST);
  });
});
