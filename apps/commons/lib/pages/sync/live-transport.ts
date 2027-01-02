import { docMessageSchema, type DocMessage, type DocSession, type DocTransportKind } from "@repo/validators/page-doc";

import { fromBase64 } from "../base64";
import { open, seal } from "../crypto";
import { POLL_MS } from "../limits";
import { pageAwareness, type PageAwareness } from "./awareness";
import { changesFromPull, PollingTransport, type DocChannelMessage, type DocTransport, type DocTransportDeps, type RemoteChange } from "./transport";

// The live relay for an open page (knowledge TDD, Collaboration and Document
// sync protocol, steps 3 and 4; FR-52 to FR-56, FR-58, NFR-10, NFR-11):
// document changes ("u", published by the server after it stored them, so
// without a clientId) and sealed cursors ("a", published by browsers, so with
// their member's clientId) on doc:<pageId>.
//
// - A change is opened with the page key and handed to the provider, which
//   applies it and pulls on a gap. A big change (over 60 KB, sent without its
//   data) or one that can't be opened is pulled instead.
// - A "u" with a clientId came from a browser, not the server: ignored (FR-56).
// - An "a" is opened, checked against its clientId and applied to the page's
//   awareness (lib/pages/sync/awareness.ts).
// - It pulls when the channel becomes ready (a reconnect may have missed
//   changes), when the tab is shown again or comes back online, every POLL_MS
//   while the channel is unavailable (a live outage: FR-58, the page says
//   "Live editing is limited"), and every SAFETY_MS otherwise, so a change
//   lost on the relay never stays missing for long.
// - Cursors go out sealed: Ably publishes them from the browser; with the
//   local driver LiveProvider sends them to pageDoc.awareness, which
//   publishes them for the member.

export type LiveSession = Pick<DocSession, "transport" | "key" | "user"> & Partial<Pick<DocSession, "pageId" | "canEdit">>;

// How long the channel may be unavailable before the page says it is polling.
export const LIMITED_AFTER_MS = 5_000;
// A slow catch-up pull while the relay works.
export const SAFETY_MS = 30_000;
// pageDoc.awareness takes sealed updates up to this size.
const AWARENESS_SEALED_MAX = 16_000;

const defaultVisible = () => typeof document === "undefined" || document.visibilityState === "visible";

export class LiveTransport implements DocTransport {
  readonly kind: DocTransportKind;
  private onRemote: (change: RemoteChange) => void = () => undefined;
  private stopped = true;
  private unsubscribe: (() => void) | null = null;
  private disconnect: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  // Messages are opened one after another, so changes keep their order.
  private queue: Promise<void> = Promise.resolve();
  private pulling: Promise<void> | null = null;
  private wasReady = false;
  private unavailableSince: number | null = null;
  private lastPull = 0;
  private readonly key: Uint8Array;
  private readonly presence: PageAwareness | null;

  constructor(private readonly session: LiveSession, private readonly deps: DocTransportDeps, private readonly now: () => number = Date.now) {
    this.kind = session.transport === "local" ? "local" : "ably";
    this.key = fromBase64(session.key);
    this.presence = session.pageId ? pageAwareness(session.pageId) : null;
  }

  start(onRemote: (change: RemoteChange) => void): void {
    this.onRemote = onRemote;
    this.stopped = false;
    this.unsubscribe?.();
    this.unsubscribe = this.deps.channel?.subscribe((message) => this.enqueue(message)) ?? null;
    this.disconnect?.();
    this.disconnect = this.presence?.connect({
      user: this.session.user,
      mode: this.session.canEdit === false ? "view" : "edit",
      send: (update) => this.sendAwareness(update),
    }) ?? null;
    this.lastPull = this.now();
    this.wasReady = Boolean(this.deps.channel?.ready);
    this.unavailableSince = this.wasReady ? null : this.now();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.check(), Math.min(this.deps.intervalMs ?? POLL_MS, POLL_MS));
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onVisibility);
    if (typeof window !== "undefined") window.addEventListener("online", this.onOnline);
  }

  sendAwareness(update: Uint8Array): void {
    const channel = this.deps.channel;
    if (this.stopped || !channel) return;
    void seal(this.key, update).then((data) => {
      if (data.length > AWARENESS_SEALED_MAX) return;
      const message: DocMessage = { t: "a", data };
      return channel.publish("a", JSON.stringify(message));
    }).catch(() => undefined);
  }

  stop(): void {
    // The last awareness update (leaving) goes out before the channel closes.
    this.disconnect?.();
    this.disconnect = null;
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    clearInterval(this.timer);
    this.timer = undefined;
    this.presence?.setLimited(false);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility);
    if (typeof window !== "undefined") window.removeEventListener("online", this.onOnline);
  }

  // One tick: notices the channel coming and going, and pulls when needed.
  check(): void {
    if (this.stopped) return;
    const ready = Boolean(this.deps.channel?.ready);
    const now = this.now();
    if (ready) {
      this.unavailableSince = null;
      this.presence?.setLimited(false);
      // Joined (or rejoined) the channel: say who is here again.
      if (!this.wasReady) this.presence?.announce();
      // Granted again after a reconnect or a re-authorization: catch up.
      if (!this.wasReady || now - this.lastPull >= SAFETY_MS) void this.pull();
    } else {
      this.unavailableSince ??= now;
      if (now - this.unavailableSince >= LIMITED_AFTER_MS) this.presence?.setLimited(true);
      void this.pull();
    }
    this.wasReady = ready;
  }

  // Pulls what the tab hasn't seen, one pull at a time, while visible.
  pull(): Promise<void> {
    if (this.stopped || !this.visible()) return Promise.resolve();
    if (this.pulling) return this.pulling;
    this.lastPull = this.now();
    this.pulling = this.deps.pull(this.deps.getSeq())
      .then((result) => { if (!this.stopped) for (const change of changesFromPull(result)) this.onRemote(change); })
      .catch(() => undefined)
      .finally(() => { this.pulling = null; });
    return this.pulling;
  }

  // Resolves once every message received so far is handled (tests).
  settled(): Promise<void> {
    return this.queue;
  }

  private visible() {
    return (this.deps.isVisible ?? defaultVisible)();
  }

  private onVisibility = () => { if (this.visible()) void this.pull(); };
  private onOnline = () => { void this.pull(); };

  private enqueue(message: DocChannelMessage) {
    this.queue = this.queue.then(() => this.handle(message)).catch(() => undefined);
  }

  private async handle(raw: DocChannelMessage): Promise<void> {
    if (this.stopped) return;
    let parsed: DocMessage;
    try {
      const result = docMessageSchema.safeParse(JSON.parse(raw.data));
      if (!result.success) return;
      parsed = result.data;
    } catch {
      return;
    }
    if (parsed.t === "u") {
      // Only the server publishes document changes (FR-56).
      if (raw.clientId) return;
      if (parsed.seq <= this.deps.getSeq()) return;
      if (parsed.big || !parsed.data) return this.pull();
      let update: Uint8Array;
      try {
        update = await open(this.key, parsed.data);
      } catch {
        return this.pull();
      }
      if (!this.stopped) this.onRemote({ type: "update", seq: parsed.seq, update });
      return;
    }
    // Cursors always name the member whose browser sent them.
    const sender = raw.clientId;
    if (!sender) return;
    let update: Uint8Array;
    try {
      update = await open(this.key, parsed.data);
    } catch {
      return;
    }
    if (this.stopped) return;
    if (this.presence && !this.presence.receive(update, sender)) return;
    this.onRemote({ type: "awareness", update, clientId: sender });
  }
}

// The relay for a session with live updates on (createTransport's live branch).
export function createLiveTransport(session: LiveSession, deps: DocTransportDeps): DocTransport {
  if (!deps.channel || session.transport === "poll") return new PollingTransport(deps);
  return new LiveTransport(session, deps);
}
