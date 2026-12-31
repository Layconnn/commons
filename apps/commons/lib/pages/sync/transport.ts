import type { DocPullResult, DocSession, DocTransportKind } from "@repo/validators/page-doc";

import { fromBase64 } from "../base64";
import { POLL_MS } from "../limits";
import { createLiveTransport } from "./live-transport";

// How remote changes reach an open page (knowledge TDD, "Sync transport
// interface"; FR-52, FR-58). The provider (row 3) pushes local changes through
// pageDoc.push itself; a transport only brings others' changes and carries
// cursors. Polling is complete here; the Ably and local relay is row 9's
// createLiveTransport.

export type RemoteChange =
  | { type: "update"; seq: number; update: Uint8Array }
  // The log was compacted past what the tab knew: start from this state.
  | { type: "reset"; seq: number; state: Uint8Array }
  | { type: "awareness"; update: Uint8Array; clientId: string };

export interface DocTransport {
  readonly kind: DocTransportKind;
  start(onRemote: (change: RemoteChange) => void): void;
  // A y-protocols awareness update; dropped by transports without cursors.
  sendAwareness(update: Uint8Array): void;
  stop(): void;
}

// A message on the page channel, as useDocChannel delivers it.
export type DocChannelMessage = { name: string; data: string; clientId?: string | null };

export type DocTransportDeps = {
  pull: (after: number) => Promise<DocPullResult>;
  // The highest seq the tab has applied.
  getSeq: () => number;
  // The page channel from useDocChannel, when live updates are on.
  channel?: {
    ready: boolean;
    publish: (name: string, data: string) => Promise<boolean>;
    subscribe: (listener: (message: DocChannelMessage) => void) => () => void;
  } | null;
  isVisible?: () => boolean;
  intervalMs?: number;
};

// Turns a pull result into remote changes, oldest first.
export function changesFromPull(result: DocPullResult): RemoteChange[] {
  if (result.kind === "reset") return [{ type: "reset", seq: result.seq, state: fromBase64(result.state) }];
  return result.updates.map((item) => ({ type: "update" as const, seq: item.seq, update: fromBase64(item.update) }));
}

const defaultVisible = () => typeof document === "undefined" || document.visibilityState === "visible";

// Pulls every POLL_MS while the page is visible, and at once when it becomes
// visible again (FR-58). One pull at a time; a failed pull waits for the next tick.
export class PollingTransport implements DocTransport {
  readonly kind: DocTransportKind = "poll";
  private timer: ReturnType<typeof setInterval> | undefined;
  private busy = false;
  private stopped = true;
  private onVisibility = () => { if (this.visible()) void this.tick(); };

  constructor(private readonly deps: DocTransportDeps, private onRemote: (change: RemoteChange) => void = () => undefined) {}

  private visible() {
    return (this.deps.isVisible ?? defaultVisible)();
  }

  async tick(): Promise<void> {
    if (this.busy || this.stopped || !this.visible()) return;
    this.busy = true;
    try {
      const result = await this.deps.pull(this.deps.getSeq());
      if (!this.stopped) for (const change of changesFromPull(result)) this.onRemote(change);
    } catch {
      // Offline or refused: the next tick tries again; the provider shows the state.
    } finally {
      this.busy = false;
    }
  }

  start(onRemote: (change: RemoteChange) => void) {
    this.onRemote = onRemote;
    this.stopped = false;
    clearInterval(this.timer);
    this.timer = setInterval(() => void this.tick(), this.deps.intervalMs ?? POLL_MS);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onVisibility);
  }

  sendAwareness() {
    // No cursors while polling (FR-58).
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    this.timer = undefined;
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility);
  }
}

// The transport for a session: polling when live updates are off, the live
// relay otherwise. The page and edit access let the relay publish who is here.
export function createTransport(session: Pick<DocSession, "transport" | "key" | "user"> & Partial<Pick<DocSession, "pageId" | "canEdit">>, deps: DocTransportDeps): DocTransport {
  if (session.transport === "poll" || !deps.channel) return new PollingTransport(deps);
  // H4 slots (transport): knowledge rows replace their own placeholder with one line.
  return createLiveTransport(session, deps); // H4 row 9: the Ably and local relay with cursors (lib/pages/sync/live-transport.ts)
  // /H4 slots
}
