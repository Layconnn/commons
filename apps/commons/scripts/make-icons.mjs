// Draws every icon file from the two arches in components/brand/paths.ts.
// Don't edit the files by hand; run this from apps/commons after a change:
//
//   pnpm exec tsx scripts/make-icons.mjs
//
// It uses the Chromium that Playwright already installs for the tests. When an
// icon changes, raise VERSION in public/sw.js, which caches them.
import { writeFile } from "node:fs/promises";
import path from "node:path";

import { chromium } from "@playwright/test";

import { BRAND, DOUBLE_ARCH, SINGLE_ARCH } from "../components/brand/paths.ts";

const root = path.resolve(import.meta.dirname, "..");
const { forest, cream } = BRAND;

const svg = (width, height, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`;
// An eighth of the tile is rounded, 2 px at 16. Android and iOS cut their own corners.
const tile = (size, rounded) => `<rect width="${size}" height="${size}"${rounded ? ` rx="${size / 8}"` : ""} fill="${forest}"/>`;

// The double arch `width` px wide, in the middle of a tile. Its top is on a
// whole pixel, so the long straight edge stays sharp.
function double(size, width, { rounded = false } = {}) {
  const scale = width / 32;
  const x = (size - width) / 2;
  const y = Math.round((size - 22 * scale) / 2);
  return svg(size, size, `${tile(size, rounded)}<path transform="translate(${x} ${y}) scale(${scale})" d="${DOUBLE_ARCH}" fill="${cream}"/>`);
}

const single = svg(16, 16, `${tile(16, true)}<path d="${SINGLE_ARCH}" fill="${cream}"/>`);

const files = [
  // 64% of the width; the maskable one 52%, inside Android's safe circle.
  ["public/icons/icon-192.png", 192, double(192, 192 * 0.64, { rounded: true })],
  ["public/icons/icon-512.png", 512, double(512, 512 * 0.64, { rounded: true })],
  ["public/icons/icon-maskable-512.png", 512, double(512, 512 * 0.52)],
  ["public/icons/apple-touch-icon.png", 180, double(180, 112)],
  // Android fills the badge's shape with its own colour.
  ["public/icons/badge-96.png", 96, svg(96, 96, `<path transform="scale(6)" d="${SINGLE_ARCH}" fill="#fff"/>`)],
  // Mail clients drop SVG. Shown at half this size, on the email's white card;
  // the white stays behind the mark when a client darkens the message.
  ["public/icons/email-mark.png", [64, 44], svg(64, 44, `<rect width="64" height="44" fill="#fff"/><path transform="scale(2)" d="${DOUBLE_ARCH}" fill="${forest}"/>`)],
];
const favicon = [[16, single], [32, double(32, 24, { rounded: true })], [48, double(48, 32, { rounded: true })]];

// An .ico holding PNGs: a 6-byte header, 16 bytes for each picture, then the pictures.
function ico(pictures) {
  const header = Buffer.alloc(6 + 16 * pictures.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pictures.length, 4);
  let offset = header.length;
  pictures.forEach(([size, png], index) => {
    const at = 6 + 16 * index;
    header.writeUInt8(size, at);
    header.writeUInt8(size, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...pictures.map(([, png]) => png)]);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const draw = async (size, markup) => {
    const [width, height] = [size].flat().length === 2 ? size : [size, size];
    await page.setViewportSize({ width, height });
    await page.setContent(`<style>body{margin:0}svg{display:block;width:${width}px;height:${height}px}</style>${markup}`);
    return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width, height } });
  };
  for (const [file, size, markup] of files) await writeFile(path.join(root, file), await draw(size, markup));
  const pictures = [];
  for (const [size, markup] of favicon) pictures.push([size, await draw(size, markup)]);
  await writeFile(path.join(root, "app/favicon.ico"), ico(pictures));
  await writeFile(path.join(root, "app/icon.svg"), `${single}\n`);
} finally {
  await browser.close();
}
