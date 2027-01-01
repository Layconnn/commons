import { createHash } from "node:crypto";

import { premiseList } from "@/server/premises/list";

// What a decision form matches its text against, in the browser (Public
// Premises TDD, APIs). Anyone may read it, and nothing about the person or what
// they write is sent: the request has no parameters.
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const body = JSON.stringify(await premiseList());
  const etag = `"${createHash("sha256").update(body).digest("base64url").slice(0, 27)}"`;
  const headers = { ETag: etag, "Cache-Control": "public, max-age=0, must-revalidate" };
  const known = request.headers.get("if-none-match")?.split(",").map((tag) => tag.trim().replace(/^W\//, ""));
  if (known?.includes(etag)) return new Response(null, { status: 304, headers });
  return new Response(body, { headers: { ...headers, "Content-Type": "application/json; charset=utf-8" } });
}
