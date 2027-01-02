import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import type * as Y from "yjs";

import { presenceColor } from "../labels";
import { AWARENESS_MS } from "../limits";

// Who is on a page and where their cursors are (knowledge TDD, Document sync
// protocol, step 4; FR-53, FR-54, NFR-10). One PageAwareness per open page
// in this tab holds the y-protocols Awareness on the page's Y.Doc:
//   - the editor's carets extension binds it to the document (bind),
//   - the live transport connects it to the page channel (connect, receive),
//   - Collaborators reads who is here (subscribe, snapshot),
//   - the provider asks whether anyone else is here before relaying (othersPresent).
// The local state is { user: { id, name, color }, mode, cursor }. It goes out
// at most every AWARENESS_MS, plus y-protocols' heartbeat every 15 seconds;
// remote states expire after 30 seconds without one.
//
// Awareness is never trusted (TDD, Security): a remote update is applied only
// when every state in it names the member the relay says sent it (the Ably
// clientId, or the signed-in member for the local driver), and only clears
// states that member published before.

export type PresenceMode = "edit" | "view";
export type PresenceUser = { id: string; name: string; color: string };
export type AwarenessState = { user?: Partial<PresenceUser>; mode?: PresenceMode; cursor?: unknown };

// One person on the page (several tabs collapse into one; editing wins).
export type Collaborator = { userId: string; name: string; color: string; mode: PresenceMode };

export type PresenceSnapshot = {
  // Everyone else, by name.
  people: readonly Collaborator[];
  // The live relay carries this page's cursors.
  connected: boolean;
  // The page channel has been unavailable for a while: changes arrive by polling (FR-58).
  limited: boolean;
};

const EMPTY: PresenceSnapshot = Object.freeze({ people: Object.freeze([]), connected: false, limited: false });
export const EMPTY_PRESENCE = EMPTY;

const REMOTE = "remote";

// ---------------------------------------------------------------------------
// Reading an awareness update (y-protocols encoding: a count, then for each
// client its id, its clock and its state as JSON; varints are LEB128).
// ---------------------------------------------------------------------------

export type AwarenessEntry = { clientID: number; clock: number; state: AwarenessState | null };

export function decodeAwarenessUpdate(update: Uint8Array): AwarenessEntry[] | null {
  let at = 0;
  const varUint = (): number => {
    let value = 0;
    let shift = 0;
    while (at < update.length) {
      const byte = update[at]!;
      at += 1;
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return value;
      shift += 7;
      if (shift > 49) throw new Error("Varint too long.");
    }
    throw new Error("Unexpected end of update.");
  };
  try {
    const count = varUint();
    if (count > 1_000) return null;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const entries: AwarenessEntry[] = [];
    for (let index = 0; index < count; index += 1) {
      const clientID = varUint();
      const clock = varUint();
      const length = varUint();
      if (at + length > update.length) return null;
      const parsed: unknown = JSON.parse(decoder.decode(update.subarray(at, at + length)));
      at += length;
      if (parsed !== null && (typeof parsed !== "object" || Array.isArray(parsed))) return null;
      entries.push({ clientID, clock, state: parsed as AwarenessState | null });
    }
    return at === update.length ? entries : null;
  } catch {
    return null;
  }
}

// Whether a remote update may be applied (FR-56 for cursors): every state
// names the sender, a state is cleared only by the member who published it,
// and nobody speaks for this tab.
export function acceptsAwareness(entries: readonly AwarenessEntry[], senderId: string, owners: ReadonlyMap<number, string>, ownClientId: number): boolean {
  if (!senderId || !entries.length) return false;
  return entries.every((entry) => {
    if (entry.clientID === ownClientId) return false;
    const owner = owners.get(entry.clientID);
    if (owner !== undefined && owner !== senderId) return false;
    if (entry.state === null) return true;
    const user = entry.state.user;
    if (!user || user.id !== senderId || typeof user.name !== "string" || user.name.length > 200) return false;
    return entry.state.mode === undefined || entry.state.mode === "edit" || entry.state.mode === "view";
  });
}

// Everyone else on the page, one entry per member, sorted by name. Colours
// come from the member id (never from the message), so they keep FR-54's contrast.
export function collaboratorsFrom(states: ReadonlyMap<number, AwarenessState | null | undefined>, ownClientId: number, ownUserId: string | null): Collaborator[] {
  const people = new Map<string, Collaborator>();
  for (const [clientId, state] of states) {
    if (clientId === ownClientId || !state?.user?.id || state.user.id === ownUserId) continue;
    const mode: PresenceMode = state.mode === "edit" ? "edit" : "view";
    const known = people.get(state.user.id);
    if (known) {
      if (mode === "edit") known.mode = "edit";
      continue;
    }
    people.set(state.user.id, { userId: state.user.id, name: state.user.name?.trim() || "Member", color: presenceColor(state.user.id), mode });
  }
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId));
}

const samePeople = (a: readonly Collaborator[], b: readonly Collaborator[]) =>
  a.length === b.length && a.every((person, index) => person.userId === b[index]!.userId && person.mode === b[index]!.mode && person.name === b[index]!.name);

export type AwarenessConnection = {
  user: PresenceUser;
  mode: PresenceMode;
  // Sends an encoded awareness update on the page channel (the transport seals it).
  send: (update: Uint8Array) => void;
};

export class PageAwareness {
  private current: Awareness | null = null;
  private doc: Y.Doc | null = null;
  private self: { user: PresenceUser; mode: PresenceMode } | null = null;
  private send: ((update: Uint8Array) => void) | null = null;
  // Which member published each remote awareness client.
  private owners = new Map<number, string>();
  private lastSent = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private limited = false;
  private listeners = new Set<() => void>();
  private snap: PresenceSnapshot = EMPTY;

  constructor(readonly pageId: string, private readonly now: () => number = Date.now) {}

  get awareness(): Awareness | null {
    return this.current;
  }

  // The Awareness for this page's document (the carets extension calls it
  // when the editor starts). The same document keeps the same Awareness.
  bind(doc: Y.Doc): Awareness {
    if (this.current && this.doc === doc) return this.current;
    this.teardown();
    this.doc = doc;
    const awareness = new Awareness(doc);
    awareness.on("update", this.onUpdate);
    awareness.on("change", this.onChange);
    this.current = awareness;
    // Connected already: this tab is announced on the new document at once.
    awareness.setLocalState(this.self ? { user: this.self.user, mode: this.self.mode } : null);
    this.refresh();
    return awareness;
  }

  // The editor closed: tell the others and let the document go.
  unbind(doc: Y.Doc): void {
    if (this.doc !== doc) return;
    this.teardown();
    this.refresh();
  }

  // The live transport started: publish who this tab is and send changes.
  connect(connection: AwarenessConnection): () => void {
    this.self = { user: connection.user, mode: connection.mode };
    this.send = connection.send;
    const awareness = this.current;
    if (awareness) awareness.setLocalState({ ...(awareness.getLocalState() ?? {}), user: connection.user, mode: connection.mode });
    this.refresh();
    const send = connection.send;
    return () => {
      if (this.send !== send) return;
      this.leave();
    };
  }

  // Viewing or editing changed (FR-57): the others see it.
  setMode(mode: PresenceMode): void {
    if (!this.self || this.self.mode === mode) return;
    this.self = { ...this.self, mode };
    this.current?.setLocalStateField("mode", mode);
  }

  setLimited(limited: boolean): void {
    if (this.limited === limited) return;
    this.limited = limited;
    this.refresh();
  }

  // A remote update from the relay, sent by senderId. True when applied.
  receive(update: Uint8Array, senderId: string): boolean {
    const awareness = this.current;
    if (!awareness || !this.send) return false;
    const entries = decodeAwarenessUpdate(update);
    if (!entries || !acceptsAwareness(entries, senderId, this.owners, awareness.clientID)) return false;
    for (const entry of entries) if (entry.state !== null) this.owners.set(entry.clientID, senderId);
    applyAwarenessUpdate(awareness, update, REMOTE);
    return true;
  }

  // The page channel just became ready: send this tab's state again, since
  // what went out before (on joining) may have had nowhere to go.
  announce(): void {
    if (!this.current || !this.send || this.current.getLocalState() === null) return;
    this.schedule();
  }

  // Anyone else with this page open, other tabs of this member included (NFR-10).
  othersPresent(): boolean {
    const awareness = this.current;
    if (!awareness || !this.send) return false;
    for (const [clientId, state] of awareness.getStates()) if (clientId !== awareness.clientID && state) return true;
    return false;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  snapshot = (): PresenceSnapshot => this.snap;

  private onUpdate = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    const awareness = this.current;
    if (!awareness || origin !== "local") return;
    const own = awareness.clientID;
    if (added.includes(own) || updated.includes(own) || removed.includes(own)) this.schedule();
  };

  private onChange = ({ added }: { added: number[] }, origin: unknown) => {
    // Someone new: answer with this tab's state soon, so they see us within
    // a second rather than at our next heartbeat (FR-53).
    if (origin === REMOTE && added.length && this.self) this.schedule();
    this.refresh();
  };

  private schedule() {
    if (!this.send || this.timer) return;
    const wait = this.lastSent + AWARENESS_MS - this.now();
    if (wait <= 0) this.sendNow();
    else this.timer = setTimeout(() => this.sendNow(), wait);
  }

  private sendNow() {
    this.timer = undefined;
    const awareness = this.current;
    if (!awareness || !this.send) return;
    this.lastSent = this.now();
    this.send(encodeAwarenessUpdate(awareness, [awareness.clientID]));
  }

  // Leaving: a last update clears this tab's state for the others at once,
  // and their states are forgotten until the next connection.
  private leave() {
    const awareness = this.current;
    const send = this.send;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.send = null;
    this.self = null;
    if (awareness) {
      removeAwarenessStates(awareness, [awareness.clientID], "local");
      try { send?.(encodeAwarenessUpdate(awareness, [awareness.clientID])); } catch { /* best effort: states expire */ }
      const others = [...awareness.getStates().keys()].filter((id) => id !== awareness.clientID);
      if (others.length) removeAwarenessStates(awareness, others, REMOTE);
    }
    this.owners.clear();
    this.refresh();
  }

  private teardown() {
    const awareness = this.current;
    if (!awareness) return;
    const send = this.send;
    clearTimeout(this.timer);
    this.timer = undefined;
    awareness.off("update", this.onUpdate);
    awareness.off("change", this.onChange);
    if (send && awareness.getLocalState() !== null) {
      removeAwarenessStates(awareness, [awareness.clientID], "local");
      try { send(encodeAwarenessUpdate(awareness, [awareness.clientID])); } catch { /* best effort */ }
    }
    awareness.destroy();
    this.current = null;
    this.doc = null;
    this.owners.clear();
  }

  private refresh() {
    const awareness = this.current;
    const people = awareness && this.send ? collaboratorsFrom(awareness.getStates() as Map<number, AwarenessState>, awareness.clientID, this.self?.user.id ?? null) : [];
    const connected = Boolean(awareness && this.send);
    const next = this.snap;
    if (samePeople(next.people, people) && next.connected === connected && next.limited === this.limited) return;
    this.snap = { people, connected, limited: this.limited };
    for (const listener of this.listeners) listener();
  }
}

// One PageAwareness per page in this tab, shared by the editor, the
// transport and the header. A handful at most (three page channels per tab).
const registry = new Map<string, PageAwareness>();

export function pageAwareness(pageId: string): PageAwareness {
  let found = registry.get(pageId);
  if (!found) {
    found = new PageAwareness(pageId);
    registry.set(pageId, found);
    // Forget pages nobody uses any more.
    if (registry.size > 12) {
      for (const [id, entry] of registry) {
        if (registry.size <= 12) break;
        if (id !== pageId && !entry.awareness) registry.delete(id);
      }
    }
  }
  return found;
}

// Tests start from a clean tab.
export function resetPageAwarenessForTests(): void {
  registry.clear();
}
