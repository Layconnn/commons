import type { DocPullResult, DocPushResult, DocSession } from "@repo/validators/page-doc";
import type * as Y from "yjs";

import type { SaveState } from "../labels";
import type { DocTransportDeps } from "./transport";

// The browser side of a page's document (knowledge TDD, Document sync
// protocol, steps 1 to 5; FR-20, FR-55): it applies the session's state to a
// fresh Y.Doc, batches local updates (RELAY_MS_SHARED with others present,
// RELAY_MS_SOLO alone, at once on blur and pagehide) into pageDoc.push with a
// nonce, retries with backoff while showing Offline, applies remote changes
// from its transport, pulls on gaps, and sends the checkpoint beacon on
// pagehide.
//
// Cross-row stub (row 1): row 3 replaces the body with the final signatures
// kept. Until then it holds the document and does nothing else.
export type DocProviderOptions = {
  session: DocSession;
  doc: Y.Doc;
  push: (input: { pageId: string; update: string; nonce: string; relay: boolean }) => Promise<DocPushResult>;
  pull: (after: number) => Promise<DocPullResult>;
  channel?: DocTransportDeps["channel"];
  // Whether anyone else is on the page (from awareness, NFR-10).
  othersPresent?: () => boolean;
};

export class DocProvider {
  readonly doc: Y.Doc;
  seq: number;
  state: SaveState = "saved";

  constructor(private readonly options: DocProviderOptions) {
    this.doc = options.doc;
    this.seq = options.session.seq;
  }

  start(): void {}

  // Sends what is waiting now (blur, pagehide).
  async flush(): Promise<void> {}

  onState(listener: (state: SaveState) => void): () => void {
    void listener;
    return () => undefined;
  }

  stop(): void {
    void this.options;
  }
}
