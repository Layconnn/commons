import type { DocPullResult, DocPushResult, DocSession } from "@repo/validators/page-doc";
import * as Y from "yjs";

import { fromBase64, toBase64 } from "../base64";
import { ERROR_COPY, type SaveState } from "../labels";
import { RELAY_MS_SHARED, RELAY_MS_SOLO } from "../limits";
import { changesFromPull, createTransport, type DocTransport, type DocTransportDeps, type RemoteChange } from "./transport";

// The browser side of a page's document (knowledge TDD, Document sync
// protocol, steps 1 to 5; FR-20, FR-21, FR-55): it applies the session's
// state to a fresh Y.Doc, batches local updates (RELAY_MS_SHARED with others
// present, RELAY_MS_SOLO alone, at once on blur and pagehide) into
// pageDoc.push with a nonce, retries with backoff while showing Offline,
// applies remote changes from its transport, pulls on gaps, and sends the
// checkpoint beacon on pagehide.
//
// A batch keeps its nonce until the server has it, so a retry after a lost
// answer is stored once; edits made meanwhile wait for the next batch. A
// refused change (too large, not valid) stays in the tab marked "Not saved"
// and goes again, merged with what follows, after the next edit or Retry, so
// deleting what made the page too large saves it. A change the server can't
// follow (CONFLICT) means this copy has drifted: the editor loads the page
// again from the server (onReload). Losing edit access stops sending.

// Changes applied from the server carry this origin, so they are never sent back.
export const REMOTE_ORIGIN = "remote";

export const RETRY_MAX_MS = 30_000;
// 1, 2, 4… seconds, up to 30 (TDD, Document sync protocol, step 2).
export const retryDelay = (attempt: number) => Math.min(RETRY_MAX_MS, 1000 * 2 ** Math.max(0, attempt - 1));

export type DocProviderOptions = {
  session: DocSession;
  doc: Y.Doc;
  push: (input: { pageId: string; update: string; nonce: string; relay: boolean }) => Promise<DocPushResult>;
  pull: (after: number) => Promise<DocPullResult>;
  channel?: DocTransportDeps["channel"];
  // Whether anyone else is on the page (from awareness, NFR-10).
  othersPresent?: () => boolean;
  // The server refused a change this copy can't follow: load the page again.
  onReload?: (reason: string) => void;
  // How remote changes arrive; createTransport unless a test passes its own.
  transport?: (deps: DocTransportDeps) => DocTransport;
  // The checkpoint beacon (TDD, APIs); navigator.sendBeacon unless replaced.
  beacon?: (pageId: string) => void;
};

type Batch = { update: Uint8Array; nonce: string };

function errorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const data = (error as { data?: { code?: unknown } | null }).data;
  if (data && typeof data.code === "string") return data.code;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return "";
}

const newNonce = () => globalThis.crypto.randomUUID().replaceAll("-", "");

function sendCheckpoint(pageId: string) {
  if (typeof navigator === "undefined" || typeof navigator.sendBeacon !== "function") return;
  try {
    navigator.sendBeacon("/api/pages/checkpoint", new Blob([JSON.stringify({ pageId })], { type: "application/json" }));
  } catch {
    // Best effort: the sweep derives the page later.
  }
}

export class DocProvider {
  readonly doc: Y.Doc;
  seq: number;
  state: SaveState = "saved";
  // Why the last change was refused, in the words to show (FR-21).
  problem: string | null = null;

  private pending: Uint8Array[] = [];
  private batch: Batch | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private attempts = 0;
  private inflight: Promise<void> | null = null;
  private started = false;
  // A refused change waits for the next edit or Retry.
  private held = false;
  // Edit access is gone, or the copy is being reloaded: nothing more is sent.
  private closed = false;
  private edited = false;
  private transport: DocTransport | null = null;
  private listeners = new Set<(state: SaveState) => void>();
  private awarenessListeners = new Set<(update: Uint8Array, clientId: string) => void>();

  constructor(private readonly options: DocProviderOptions) {
    this.doc = options.doc;
    this.seq = options.session.seq;
    if (options.session.state) Y.applyUpdate(this.doc, fromBase64(options.session.state), REMOTE_ORIGIN);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.doc.on("update", this.onUpdate);
    const deps: DocTransportDeps = { pull: this.options.pull, getSeq: () => this.seq, channel: this.options.channel ?? null };
    this.transport = this.options.transport ? this.options.transport(deps) : createTransport(this.options.session, deps);
    this.transport.start(this.onRemote);
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", this.onPageHide);
      window.addEventListener("online", this.onOnline);
    }
  }

  // Sends what is waiting now (blur, pagehide, leaving the page).
  async flush(): Promise<void> {
    this.clearTimer();
    if (this.inflight) await this.inflight;
    if (this.closed || this.held || (!this.batch && !this.pending.length)) return;
    this.clearRetry();
    await this.send();
  }

  // "Not saved. Retry", and retrying at once while Offline.
  retry(): void {
    if (this.closed) return;
    this.held = false;
    void this.flush();
  }

  // Edit access is gone or the copy is being reloaded: the editor goes read-only.
  get isClosed(): boolean {
    return this.closed;
  }

  // Whether leaving now would lose edits (FR-20: closing asks first).
  hasUnsaved(): boolean {
    return !this.closed && (this.pending.length > 0 || this.batch !== null);
  }

  onState(listener: (state: SaveState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  // Cursor updates from the live relay, for row 9's awareness.
  onAwareness(listener: (update: Uint8Array, clientId: string) => void): () => void {
    this.awarenessListeners.add(listener);
    return () => { this.awarenessListeners.delete(listener); };
  }

  sendAwareness(update: Uint8Array): void {
    this.transport?.sendAwareness(update);
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.doc.off("update", this.onUpdate);
    this.transport?.stop();
    this.transport = null;
    this.clearTimer();
    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", this.onPageHide);
      window.removeEventListener("online", this.onOnline);
    }
    // Leaving inside the app: the last edits still go, then the checkpoint.
    if (this.hasUnsaved() && !this.held) void this.flush().finally(() => this.checkpoint());
    else this.checkpoint();
  }

  private onUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === REMOTE_ORIGIN || this.closed || !this.options.session.canEdit) return;
    this.pending.push(update);
    this.edited = true;
    this.held = false;
    if (this.state === "saved") this.setState("saving");
    this.schedule();
  };

  private onRemote = (change: RemoteChange) => {
    if (change.type === "awareness") {
      for (const listener of this.awarenessListeners) listener(change.update, change.clientId);
      return;
    }
    if (change.type === "reset") {
      // A compacted state merges into this copy like any update.
      Y.applyUpdate(this.doc, change.state, REMOTE_ORIGIN);
      this.seq = Math.max(this.seq, change.seq);
      return;
    }
    const known = this.seq;
    Y.applyUpdate(this.doc, change.update, REMOTE_ORIGIN);
    this.seq = Math.max(this.seq, change.seq);
    // A message went missing on the relay: fetch what lies between.
    if (change.seq > known + 1) void this.catchUp(known);
  };

  private async catchUp(after: number) {
    try {
      const result = await this.options.pull(after);
      for (const change of changesFromPull(result)) {
        if (change.type === "update") Y.applyUpdate(this.doc, change.update, REMOTE_ORIGIN);
        else this.onRemote(change);
        if (change.type !== "awareness") this.seq = Math.max(this.seq, change.seq);
      }
    } catch {
      // The transport pulls again on its next tick, focus or reconnect.
    }
  }

  private onPageHide = () => {
    void this.flush();
    this.checkpoint();
  };

  private onOnline = () => {
    if (this.state === "offline") this.retry();
  };

  private checkpoint() {
    if (!this.edited || !this.options.session.canEdit) return;
    this.edited = false;
    (this.options.beacon ?? sendCheckpoint)(this.options.session.pageId);
  }

  private schedule() {
    if (this.timer || this.inflight || this.retryTimer || this.held || this.closed) return;
    const delay = this.options.othersPresent?.() ? RELAY_MS_SHARED : RELAY_MS_SOLO;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.send();
    }, delay);
  }

  private send(): Promise<void> {
    if (this.inflight) return this.inflight;
    this.inflight = this.sendBatch().finally(() => {
      this.inflight = null;
      this.afterSend();
    });
    return this.inflight;
  }

  private async sendBatch() {
    if (!this.batch) {
      if (!this.pending.length) return;
      this.batch = { update: Y.mergeUpdates(this.pending.splice(0)), nonce: newNonce() };
    }
    const batch = this.batch;
    try {
      const result = await this.options.push({
        pageId: this.options.session.pageId,
        update: toBase64(batch.update),
        nonce: batch.nonce,
        relay: this.options.othersPresent?.() ?? false,
      });
      this.batch = null;
      this.attempts = 0;
      this.problem = null;
      // Ours was the next change: nothing to fetch. Otherwise the transport's
      // next pull brings what came between (ours again too, which is harmless).
      if (result.seq === this.seq + 1) this.seq = result.seq;
    } catch (error) {
      this.failed(error, batch);
    }
  }

  private afterSend() {
    if (this.closed || this.held || this.retryTimer) return;
    if (this.batch || this.pending.length) {
      this.schedule();
      return;
    }
    if (!this.timer) this.setState("saved");
  }

  private failed(error: unknown, batch: Batch) {
    const code = errorCode(error);
    const message = errorMessage(error);
    if (code === "CONFLICT") {
      this.closed = true;
      this.batch = null;
      this.pending = [];
      this.problem = message || "This page changed in a way this tab can't follow. Reload to continue.";
      this.setState("refused");
      this.options.onReload?.(this.problem);
      return;
    }
    if (code === "FORBIDDEN" || code === "NOT_FOUND") {
      this.closed = true;
      this.problem = code === "NOT_FOUND" ? ERROR_COPY.lostAccess : /trash/i.test(message) ? message : ERROR_COPY.readOnlyNow;
      this.setState("refused");
      return;
    }
    if (code === "BAD_REQUEST" || code === "PAYLOAD_TOO_LARGE") {
      // Kept in the tab; sent again, merged with later edits, under a new nonce.
      this.pending.unshift(batch.update);
      this.batch = null;
      this.held = true;
      this.problem = message || ERROR_COPY.tooLarge;
      this.setState("refused");
      return;
    }
    // Offline, rate limited or the server is busy: the same batch again later.
    this.attempts += 1;
    this.setState("offline");
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.send();
    }, retryDelay(this.attempts));
  }

  private setState(state: SaveState) {
    if (state === this.state) return;
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private clearRetry() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }
}
