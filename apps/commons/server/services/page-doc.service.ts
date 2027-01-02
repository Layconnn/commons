import { docChannel, type DocAwarenessInput, type DocPullInput, type DocPullResult, type DocPushInput, type DocPushResult, type DocSession, type DocSessionInput, type DocTransportKind } from "@repo/validators/page-doc";

import { fromBase64, toBase64 } from "../../lib/pages/base64";
import { presenceColor } from "../../lib/pages/labels";
import { prisma } from "../db/prisma";
import { env } from "../env";
import { AppError } from "../errors/app-error";
import { scheduleDerive } from "../pages/derive";
import { appendUpdate, pullUpdates, readState } from "../pages/doc-store";
import { requirePage } from "../pages/page.access";
import { pageKey, relayAwareness } from "../pages/relay";
import { activityActorLabel } from "./activity.service";

// Opening, saving and catching up on a page's document (knowledge TDD,
// Document sync protocol; FR-20, FR-21, FR-52, FR-56, NFR-11). Every call
// checks access on the server: a session and a pull need read access, every
// push needs edit access at the moment it arrives.

export function docTransport(): DocTransportKind {
  if (env.LIVE_DRIVER === "ably" && env.ABLY_API_KEY) return "ably";
  if (env.LIVE_DRIVER === "local") return "local";
  return "poll";
}

function decode(update: string): Uint8Array {
  try {
    return fromBase64(update);
  } catch {
    throw new AppError("BAD_REQUEST", "This change could not be read.");
  }
}

export const pageDocService = {
  async session(userId: string, input: DocSessionInput): Promise<DocSession> {
    const page = await requirePage(prisma, userId, input.pageId, "read", { guests: true });
    const [{ state, seq }, key, user] = await Promise.all([
      readState(page.id),
      pageKey(page.id),
      prisma.user.findUnique({ where: { id: userId }, select: { name: true, username: true } }),
    ]);
    return {
      pageId: page.id,
      seq,
      state: toBase64(state),
      canEdit: page.viewer.canEdit,
      key: toBase64(key),
      channel: docChannel(page.id),
      transport: docTransport(),
      user: { id: userId, name: user ? activityActorLabel(user) : "Member", color: presenceColor(userId) },
    };
  },

  async push(userId: string, input: DocPushInput): Promise<DocPushResult> {
    // Re-checked on every send, so a stale editor cannot write (FR-56, FR-57).
    const page = await requirePage(prisma, userId, input.pageId, "edit");
    const result = await appendUpdate({ pageId: page.id, userId, update: decode(input.update), nonce: input.nonce, relay: input.relay });
    if (!result.duplicate) {
      const meta = await prisma.page.findUnique({ where: { id: page.id }, select: { derivedAt: true } });
      await scheduleDerive(page.id, meta?.derivedAt ?? null);
    }
    return { seq: result.seq };
  },

  async pull(userId: string, input: DocPullInput): Promise<DocPullResult> {
    const page = await requirePage(prisma, userId, input.pageId, "read", { guests: true });
    const result = await pullUpdates(page.id, input.after);
    if (result.kind === "reset") return { kind: "reset", seq: result.seq, state: toBase64(result.state) };
    return { kind: "updates", seq: result.seq, updates: result.updates.map((row) => ({ seq: row.seq, update: toBase64(row.update) })) };
  },

  // Cursors for the local driver (row 9; FR-53, FR-54): a reader's sealed
  // awareness update, published on the page channel with the reader's id as
  // its clientId, as Ably would. The server can't read it and never trusts
  // it; browsers accept it only when the update names that same member.
  // Viewers publish too ("viewing" in who is here). Without a live driver it
  // is dropped: open pages poll and show no cursors (FR-58).
  async awareness(userId: string, input: DocAwarenessInput): Promise<{ ok: true }> {
    const page = await requirePage(prisma, userId, input.pageId, "read", { guests: true });
    if (decode(input.data).length <= 12) throw new AppError("BAD_REQUEST", "This change could not be read.");
    await relayAwareness(page.id, input.data, userId);
    return { ok: true };
  },
};
