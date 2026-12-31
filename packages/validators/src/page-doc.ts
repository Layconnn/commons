import { z } from "zod";

const id = z.string().cuid();

// The page document sync protocol (knowledge TDD, "Document sync protocol";
// FRD FR-20, FR-21, FR-52 to FR-58). Yjs updates travel as base64.
// A 1 MB update is about 1.37 MB of base64 (lib/pages/limits.ts MAX_UPDATE).
export const DOC_UPDATE_BASE64_MAX = 1_400_000;
const base64 = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9+/]*={0,2}$/, "Not base64.");

export const docSessionInputSchema = z.object({ pageId: id });

export const docPushInputSchema = z.object({
  pageId: id,
  update: base64(DOC_UPDATE_BASE64_MAX),
  // The client's batch id: a retry with the same nonce returns the stored seq.
  nonce: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/),
  // false when the sender sees nobody else on the page (NFR-10).
  relay: z.boolean().default(true),
});

export const docPullInputSchema = z.object({
  pageId: id,
  after: z.number().int().min(0),
});

// Cursor updates relayed by the server for the local driver (row 9, FR-54).
export const docAwarenessInputSchema = z.object({
  pageId: id,
  // A sealed y-protocols awareness update.
  data: base64(16_000),
});

// Messages on a page channel doc:<pageId>. Never notices: "u" is a document
// change the server published (no Ably clientId), "a" a sealed awareness
// update a browser published. data is sealed with the page key (NFR-11).
export const docMessageSchema = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("u"),
    seq: z.number().int().positive(),
    // Over 60 KB the update stays on the server: clients pull it.
    big: z.boolean().optional(),
    data: z.string().min(1).optional(),
    // The member whose change it is, so their own tab can skip it.
    by: z.string().min(1).max(64).nullable().optional(),
  }).strict(),
  z.object({
    t: z.literal("a"),
    data: z.string().min(1).max(32_000),
  }).strict(),
]);
export type DocMessage = z.infer<typeof docMessageSchema>;

export const DOC_CHANNEL_PREFIX = "doc:";
export const docChannel = (pageId: string) => `${DOC_CHANNEL_PREFIX}${pageId}`;
export const pageIdFromDocChannel = (channel: string) => (channel.startsWith(DOC_CHANNEL_PREFIX) ? channel.slice(DOC_CHANNEL_PREFIX.length) : null);

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export type DocTransportKind = "ably" | "local" | "poll";

export type DocSession = {
  pageId: string;
  seq: number;
  // The page's Yjs state (base64), applied to a fresh Y.Doc.
  state: string;
  canEdit: boolean;
  // The page key for the relay (base64), handed only to readers (NFR-11).
  key: string;
  channel: string;
  transport: DocTransportKind;
  user: { id: string; name: string; color: string };
};

export type DocPushResult = { seq: number };

export type DocPullResult =
  | { kind: "updates"; seq: number; updates: { seq: number; update: string }[] }
  // The log was compacted past "after": start again from this state.
  | { kind: "reset"; seq: number; state: string };

export type DocSessionInput = z.infer<typeof docSessionInputSchema>;
export type DocPushInput = z.infer<typeof docPushInputSchema>;
export type DocPullInput = z.infer<typeof docPullInputSchema>;
export type DocAwarenessInput = z.infer<typeof docAwarenessInputSchema>;
