import { readFile } from "node:fs/promises";
import path from "node:path";

import { ImageResponse } from "next/og";

import { BRAND, DOUBLE_ARCH } from "@/components/brand/paths";

// The picture shown when a link to Commons is shared (arch redesign FRD,
// FR-13): the wordmark, the line, and a three-pier bridge with one reason that
// gave way. It is drawn once, at build time.
export const alt = "Commons. It was right at the time. A bridge stands on three reasons, and one of them, “Redis is BSD licensed”, is no longer true.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const { forest, cream } = BRAND;
const CORAL = "#DB7A6D";
const PLAQUE = "#FFF8E9";
const BROKEN_TEXT = "#8F3026";

// The bridge in the mock-ups' proportions: an arch is 300 by 190, piers are
// 140 wide, and an arch spans from the middle of one pier to the next.
const SCALE = 1.2;
const SPAN = 300 * SCALE;
const PIER = 140 * SCALE;
const DECK = 244;
const SPRING = DECK + 190 * SCALE;
const centre = (pier: number) => 240 + pier * SPAN;
const DROP = 25;
const TILT = -1.4;

const PIERS = [
  { text: "Redis is BSD licensed", note: "No longer true" },
  { text: "Session reads stay under 5\u00a0ms" },
  { text: "We can host it anywhere" },
];

const ARCH = `
  <path d="M70 190A80 80 0 0 1 160 110.6A80 80 0 0 0 90 190Z" fill="#5F7A66"/><path d="M70 190A80 80 0 0 1 160 110.6A80 80 0 0 0 90 190Z" fill="url(#hatch)"/>
  <path d="M0 0H300.5V190.5H230A80 80 0 0 0 70 190.5H0Z" fill="${cream}"/><path d="M0 64H300V190H230A80 80 0 0 0 70 190H0Z" fill="url(#stone)"/>
  <path d="M52 190A98 98 0 0 1 248 190H230A80 80 0 0 0 70 190Z" fill="${cream}" stroke="${forest}" stroke-width="1.2"/>
  <path d="M228.3 173.4L245.9 169.6M223.1 157.5L239.5 150.1M214.7 143.0L229.3 132.4M203.5 130.5L215.6 117.2M190.0 120.7L199.0 105.1M174.7 113.9L180.3 96.8M158.4 110.4L160.2 92.5M141.6 110.4L139.8 92.5M125.3 113.9L119.7 96.8M110.0 120.7L101.0 105.1M96.5 130.5L84.4 117.2M85.3 143.0L70.7 132.4M76.9 157.5L60.5 150.1M71.7 173.4L54.1 169.6" stroke="${forest}" stroke-width="1.2" fill="none"/>
  <path d="M141 110L137 84H163L159 110Z" fill="${PLAQUE}" stroke="${forest}" stroke-width="1.2"/>
  <path d="M0 58H300M0 64H300" stroke="${forest}" stroke-width="1.5"/>`;

// `lean` turns an arch about the end that still stands.
const arch = (x: number, lean?: "left" | "right") => {
  const turn = lean === "left" ? " rotate(-4 300 0)" : lean === "right" ? " rotate(4 0 0)" : "";
  return `<g transform="translate(${x} ${DECK}) scale(${SCALE})${turn}">${ARCH}</g>`;
};

const pier = (index: number) => {
  const gaveWay = index === 0;
  const height = size.height - SPRING + 20;
  return `<g transform="translate(${centre(index) - PIER / 2} ${SPRING + (gaveWay ? DROP : 0)})${gaveWay ? ` rotate(${TILT} ${PIER / 2} 0)` : ""}">
    <rect x="${PIER}" width="24" height="${height}" fill="#5F7A66"/><rect x="${PIER}" width="24" height="${height}" fill="url(#hatch)"/>
    <rect width="${PIER}" height="${height}" fill="${gaveWay ? CORAL : cream}" stroke="${forest}" stroke-width="1.5"/><rect width="${PIER}" height="${height}" fill="url(#stone)"/>
  </g>`;
};

const BRIDGE = `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">
  <defs>
    <pattern id="stone" width="46" height="36" patternUnits="userSpaceOnUse"><path d="M0 .5H46M0 18.5H46M12.5 0V18M35.5 18V36" stroke="${forest}" stroke-opacity=".34" fill="none"/></pattern>
    <pattern id="hatch" width="6" height="4" patternUnits="userSpaceOnUse"><path d="M0 1H6" stroke="${forest}" stroke-opacity=".5" fill="none"/></pattern>
  </defs>
  ${PIERS.map((_, index) => pier(index)).join("")}
  ${arch(centre(-1), "right")}${arch(centre(0), "left")}${arch(centre(1))}${arch(centre(2))}
</svg>`;

const svgSource = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 22" width="64" height="44"><path d="${DOUBLE_ARCH}" fill="${cream}"/></svg>`;

const font = (file: string) => readFile(path.join(process.cwd(), "components/brand/fonts", file));

export default async function OpengraphImage() {
  const [besley, besleySemibold, franklin] = await Promise.all([font("besley-500.ttf"), font("besley-600.ttf"), font("libre-franklin-600.ttf")]);
  // The renderer draws plain <img> only; next/image has no meaning here.
  /* eslint-disable @next/next/no-img-element */
  return new ImageResponse(
    <div style={{ display: "flex", position: "relative", width: "100%", height: "100%", background: forest, color: cream }}>
      <img alt="" src={svgSource(BRIDGE)} width={size.width} height={size.height} style={{ position: "absolute", top: 0, left: 0 }} />
      <div style={{ position: "absolute", top: 44, left: 72, display: "flex", alignItems: "center", gap: 18, fontFamily: "Besley", fontWeight: 600, fontSize: 38 }}>
        <img alt="" src={svgSource(MARK)} width={64} height={44} />
        Commons
      </div>
      <div style={{ position: "absolute", top: 114, left: 68, display: "flex", fontFamily: "Besley", fontWeight: 500, fontSize: 88, lineHeight: 1, letterSpacing: "-0.035em", whiteSpace: "nowrap" }}>
        It was right at the time.
      </div>
      <div style={{ position: "absolute", top: DECK, left: centre(1), width: SPAN, height: 58 * SCALE, display: "flex", alignItems: "center", justifyContent: "center", color: forest, fontFamily: "Besley", fontWeight: 600, fontSize: 27 }}>
        Sessions live in Redis
      </div>
      {PIERS.map((item, index) => <div
        key={item.text}
        style={{
          position: "absolute", top: SPRING + 14 + (index === 0 ? DROP : 0), left: centre(index) - PIER / 2 + 7, width: PIER - 14,
          display: "flex", flexDirection: "column", padding: "9px 10px", background: PLAQUE, border: `1.5px solid ${forest}`,
          color: forest, fontFamily: "Libre Franklin", fontWeight: 600, fontSize: 19, lineHeight: 1.2,
          ...(index === 0 ? { transform: `rotate(${TILT}deg)`, transformOrigin: "50% -14px" } : {}),
        }}
      >
        {item.text}
        {item.note ? <span style={{ marginTop: 5, color: BROKEN_TEXT }}>{item.note}</span> : null}
      </div>)}
    </div>,
    {
      ...size,
      fonts: [
        { name: "Besley", data: besley, weight: 500, style: "normal" },
        { name: "Besley", data: besleySemibold, weight: 600, style: "normal" },
        { name: "Libre Franklin", data: franklin, weight: 600, style: "normal" },
      ],
    },
  );
}
