import type { LiveKind } from "@repo/validators/live";

import type { PageAccess } from "../../app/generated/prisma/client";
import { emitLive, type LiveNoticeInput } from "../live/publish";

// Who hears about a change to a page (knowledge TDD, Live updates; FR-72,
// NFR-2). A non-private page: one notice on the workspace channel. A private
// page (or a row of a private database): one notice to its creator only,
// marked private (s: "p"), so the workspace never learns it exists. Every H4
// notice about a page goes through here.

export type PageAudience = {
  id: string;
  workspaceId: string;
  // The governing access: the database's for a row.
  access: PageAccess;
  // The governing creator: the database's for a row.
  createdById: string | null;
};

export type PageNotice = Omit<LiveNoticeInput, "k" | "w" | "u" | "g" | "s">;

export function pageNoticeFor(page: PageAudience, kind: LiveKind, notice: PageNotice = {}, g: string = page.id): LiveNoticeInput | null {
  const base: LiveNoticeInput = { ...notice, k: kind, w: page.workspaceId, g };
  if (page.access !== "PRIVATE") return base;
  // A private page whose creator was erased has nobody to tell.
  if (!page.createdById) return null;
  return { ...base, u: page.createdById, s: "p" };
}

export function emitPage(page: PageAudience, kind: LiveKind, notice: PageNotice = {}, g?: string): void {
  const full = pageNoticeFor(page, kind, notice, g);
  if (full) emitLive(full);
}
