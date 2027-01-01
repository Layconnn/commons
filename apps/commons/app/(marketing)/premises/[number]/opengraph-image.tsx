import { readFile } from "node:fs/promises";
import path from "node:path";

import { notFound } from "next/navigation";
import { ImageResponse } from "next/og";

import { BRAND, DOUBLE_ARCH } from "@/components/brand/paths";
import { premiseNumber, readPremiseNumber } from "@/lib/premises/name";
import { standing } from "@/lib/premises/register-words";
import { findPremise } from "@/server/premises/register";

// The picture shown when a link to a fact is shared. It carries the answer, and
// the statement is struck through, so the picture alone never says that
// something is true when it is not.
export const alt = "A fact from Public Premises by Commons, with its number, its current answer and the day it changed.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const { forest, cream } = BRAND;
const MARK = `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 22" width="64" height="44"><path d="${DOUBLE_ARCH}" fill="${cream}"/></svg>`).toString("base64")}`;

export default async function PremiseImage({ params }: { params: Promise<{ number: string }> }) {
  const number = readPremiseNumber((await params).number);
  const premise = number === null ? null : await findPremise(number);
  if (!premise) notFound();
  // Whole paths, so the build finds the files and ships them with this route.
  const [besley, besleySemibold, franklin] = await Promise.all([
    readFile(path.join(process.cwd(), "components/brand/fonts/besley-500.ttf")),
    readFile(path.join(process.cwd(), "components/brand/fonts/besley-600.ttf")),
    readFile(path.join(process.cwd(), "components/brand/fonts/libre-franklin-600.ttf")),
  ]);
  const gone = premise.answer === "NO_LONGER";
  const { length } = premise.statement;
  return new ImageResponse(
    <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", background: gone ? "#DB7A6D" : "#9FD3B4", color: forest, fontFamily: "Libre Franklin", fontWeight: 600 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "32px 72px", background: forest, color: cream }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18, fontFamily: "Besley", fontSize: 38 }}>
          {/* The renderer draws plain <img> only. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt="" src={MARK} width={64} height={44} />
          Commons
        </div>
        <div style={{ display: "flex", fontSize: 30 }}>{`Premise ${premiseNumber(premise.number)}`}</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", flexGrow: 1, justifyContent: "center", padding: "0 72px" }}>
        <div style={{ display: "flex", fontFamily: "Besley", fontWeight: 500, fontSize: length > 90 ? 52 : length > 45 ? 72 : 92, lineHeight: 1.08, letterSpacing: "-0.03em", ...(gone ? { textDecoration: "line-through" } : {}) }}>{premise.statement}</div>
        <div style={{ display: "flex", marginTop: 34, fontSize: 38 }}>{standing(premise)}</div>
      </div>
    </div>,
    {
      ...size,
      // An answer can change, so the picture is not kept for a year.
      headers: { "Cache-Control": "public, max-age=300, s-maxage=300" },
      fonts: [
        { name: "Besley", data: besley, weight: 500, style: "normal" },
        { name: "Besley", data: besleySemibold, weight: 600, style: "normal" },
        { name: "Libre Franklin", data: franklin, weight: 600, style: "normal" },
      ],
    },
  );
}
