"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { liveNoticeSchema, type LiveNotice } from "@repo/validators/live";
import { docChannel, docMessageSchema, pageIdFromDocChannel } from "@repo/validators/page-doc";

import { affects } from "@/lib/live/rules";
import { MAX_DOC_CHANNELS } from "@/lib/pages/limits";
import type { DocChannelMessage } from "@/lib/pages/sync/transport";
import { trpc } from "@/lib/trpc/api-client";

// Live updates in the browser (live updates TDD, "Client"; FR-2, FR-17 to
// FR-19). One connection per tab, to the member's own channel and their
// workspaces' channels. A notice marks the queries it affects as stale; the
// ones on screen refetch through the usual checked queries. Hidden tabs
// disconnect after a minute and catch up when shown again.

export type LiveStatus = "off" | "connecting" | "live" | "offline" | "reconnecting" | "paused";

// Something new to tell screen-reader users about (FR-20).
// Messages (H3 NFR-4) name their conversation: "3 new messages from Ada in #design".
export type Arrival = { group: "reply" | "notification" | "message"; from: string; place?: string };

// The tab's one connection, shared with presence (real time TDD, Live
// updates): the Ably realtime client, or the local transport (development
// and CI), where presence goes through presence.set and presence.list.
export type AblyRealtimeClient = ReturnType<typeof import("@ably/pubsub-device").createClient>;
export type LiveConnection =
  | { driver: "ably"; client: AblyRealtimeClient; channels: string[] }
  | { driver: "local"; channels: string[] }
  | null;

// Page channels doc:<pageId> (knowledge TDD, Live updates): the pages open in
// this tab, at most MAX_DOC_CHANNELS (the oldest is released). Ably grants
// them through the token (re-authorized when the list changes); the local
// transport reconnects its stream with them.
type DocListener = (message: DocChannelMessage) => void;
type DocChannels = {
  add: (pageId: string, listener: DocListener) => () => void;
  publish: (pageId: string, name: string, data: string) => Promise<boolean>;
  ready: ReadonlySet<string>;
};

type LiveContextValue = {
  status: LiveStatus;
  subscribe: (listener: (notice: LiveNotice) => void) => () => void;
  announce: (arrival: Arrival) => void;
  connection: LiveConnection;
  docs: DocChannels;
};

const NO_DOCS: DocChannels = { add: () => () => undefined, publish: async () => false, ready: new Set() };

const LiveContext = createContext<LiveContextValue>({ status: "off", subscribe: () => () => undefined, announce: () => undefined, connection: null, docs: NO_DOCS });

export const useLiveStatus = () => useContext(LiveContext).status;
export const useLiveAnnounce = () => useContext(LiveContext).announce;
// Null until connected, and when live updates are off.
export const useLiveConnection = () => useContext(LiveContext).connection;

const ANNOUNCE_MS = 1_500;

// One sentence per group for everything that arrived together.
export function announcementFor(arrivals: Arrival[]): string {
  const sentences: string[] = [];
  for (const group of ["message", "reply", "notification"] as const) {
    const items = arrivals.filter((arrival) => arrival.group === group);
    if (!items.length) continue;
    const people = [...new Set(items.map((item) => item.from).filter(Boolean))];
    const from = people.length === 1 && items.every((item) => item.from) ? ` from ${people[0]}` : "";
    if (group === "message") {
      const places = [...new Set(items.map((item) => item.place).filter(Boolean))];
      const place = places.length === 1 ? ` in ${places[0]}` : "";
      sentences.push(`${items.length} new ${items.length === 1 ? "message" : "messages"}${from}${place}.`);
    } else if (group === "reply") sentences.push(`${items.length} new ${items.length === 1 ? "reply" : "replies"}${from}.`);
    else sentences.push(items.length === 1 ? `New notification${from}.` : `${items.length} new notifications${from}.`);
  }
  return sentences.join(" ");
}

// An open page's channel (knowledge TDD, Document sync protocol): adds the
// page to this tab's token (or local stream) while mounted and delivers its
// messages. publish sends on it (cursors: from the browser with Ably, through
// pageDoc.awareness with the local driver; false otherwise). ready
// is true once the channel is granted. Messages carry the sender's clientId:
// none means the server sent it.
export function useDocChannel(pageId: string | null, onMessage?: DocListener) {
  const { docs, connection } = useContext(LiveContext);
  const latest = useRef(onMessage);
  useEffect(() => { latest.current = onMessage; });
  const subscribers = useRef(new Set<DocListener>());
  useEffect(() => {
    if (!pageId) return;
    return docs.add(pageId, (message) => {
      latest.current?.(message);
      for (const subscriber of subscribers.current) subscriber(message);
    });
  }, [pageId, docs]);
  const publish = useCallback((name: string, data: string) => (pageId ? docs.publish(pageId, name, data) : Promise.resolve(false)), [pageId, docs]);
  const subscribe = useCallback((listener: DocListener) => {
    subscribers.current.add(listener);
    return () => { subscribers.current.delete(listener); };
  }, []);
  return { publish, subscribe, ready: pageId ? docs.ready.has(pageId) : false, driver: connection?.driver ?? ("off" as const) };
}

// Lets a page react to notices beyond refetching (pills, announcements).
export function useLiveNotices(listener: (notice: LiveNotice) => void) {
  const { subscribe } = useContext(LiveContext);
  const latest = useRef(listener);
  useEffect(() => { latest.current = listener; });
  useEffect(() => subscribe((notice) => latest.current(notice)), [subscribe]);
}

const HIDDEN_DISCONNECT_MS = 60_000;
const OFFLINE_AFTER_MS = 10_000;
const BATCH_MS = 150;
const BATCH_MAX_MS = 1_000;

// Changes to the member's own access mean a new set of channels.
const RECONNECT_KINDS = new Set(["membership.added", "membership.removed", "workspace.created", "twostep.changed"]);

type Transport = { close: () => void };

export function LiveProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const queryClient = useQueryClient();
  const utils = trpc.useUtils();
  // Kept in a ref so a new utils object never tears the connection down.
  const utilsRef = useRef(utils);
  useEffect(() => { utilsRef.current = utils; });
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const [connection, setConnection] = useState<LiveConnection>(null);
  const listeners = useRef(new Set<(notice: LiveNotice) => void>());
  const pending = useRef<LiveNotice[]>([]);
  const timers = useRef<{ flush?: ReturnType<typeof setTimeout>; firstAt?: number; offline?: ReturnType<typeof setTimeout> }>({});
  const restart = useRef<() => void>(() => undefined);
  const arrivals = useRef<Arrival[]>([]);
  const announceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [announcement, setAnnouncement] = useState("");
  const announceRef = useRef<(arrival: Arrival) => void>(() => undefined);
  const wasOffline = useRef(false);
  // Page channels (H4): open pages in order of use, their listeners, the Ably
  // client and channels subscribed, and which are granted.
  const docs = useRef<string[]>([]);
  const docListeners = useRef(new Map<string, Set<DocListener>>());
  const ablyClient = useRef<AblyRealtimeClient | null>(null);
  const subscribedDocs = useRef(new Set<string>());
  // The pages the local stream carries (cursors go through pageDoc.awareness).
  const localDocs = useRef<ReadonlySet<string>>(new Set());
  const [docKey, setDocKey] = useState("");
  // The open pages the current connection was made with, and a reconnect
  // that keeps cached data (the local stream takes its channels at connect).
  const connectedDocs = useRef("");
  const reconnect = useRef<() => void>(() => undefined);
  const [readyDocs, setReadyDocs] = useState<ReadonlySet<string>>(() => new Set());
  const deliverDoc = useCallback((pageId: string | null, message: DocChannelMessage) => {
    if (!pageId) return;
    for (const listener of docListeners.current.get(pageId) ?? []) listener(message);
  }, []);
  const subscribeDoc = useCallback((client: AblyRealtimeClient, pageId: string) => {
    if (subscribedDocs.current.has(pageId)) return;
    subscribedDocs.current.add(pageId);
    void client.channels.get(docChannel(pageId)).subscribe((message) => {
      deliverDoc(pageId, { name: message.name ?? "", data: typeof message.data === "string" ? message.data : "", clientId: message.clientId ?? null });
    });
  }, [deliverDoc]);

  const catchUp = useCallback(() => {
    void queryClient.invalidateQueries({ refetchType: "active" });
  }, [queryClient]);

  // Batches notices for up to BATCH_MS (at most BATCH_MAX_MS), so a burst of
  // changes refetches each affected query once (NFR-3).
  const flush = useCallback(() => {
    const notices = pending.current;
    pending.current = [];
    timers.current.firstAt = undefined;
    if (!notices.length) return;
    const tests = notices.map(affects);
    void queryClient.invalidateQueries({ predicate: (query) => tests.some((test) => test(query.queryKey)), refetchType: "active" });
  }, [queryClient]);

  const receive = useCallback((raw: unknown) => {
    const parsed = liveNoticeSchema.safeParse(raw);
    if (!parsed.success) return;
    const notice = parsed.data;
    for (const listener of listeners.current) listener(notice);
    // Typing is ephemeral: listeners only, never a refetch (H3 FR-33).
    if (notice.k === "typing") return;
    if (notice.k === "notification.created" && notice.by !== userId) announceRef.current({ group: "notification", from: "" });
    if (notice.u === userId && RECONNECT_KINDS.has(notice.k)) restart.current();
    pending.current.push(notice);
    const now = Date.now();
    timers.current.firstAt ??= now;
    clearTimeout(timers.current.flush);
    timers.current.flush = setTimeout(flush, Math.max(0, Math.min(BATCH_MS, timers.current.firstAt + BATCH_MAX_MS - now)));
  }, [flush, userId]);

  const markOnline = useCallback(() => {
    clearTimeout(timers.current.offline);
    timers.current.offline = undefined;
    setStatus("live");
    if (wasOffline.current) catchUp();
    wasOffline.current = false;
  }, [catchUp]);

  const markDown = useCallback((final = false) => {
    if (final) {
      setStatus("paused");
      return;
    }
    setStatus((current) => (current === "offline" ? "reconnecting" : current));
    if (timers.current.offline) return;
    timers.current.offline = setTimeout(() => {
      wasOffline.current = true;
      setStatus(navigator.onLine ? "paused" : "offline");
    }, OFFLINE_AFTER_MS);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let transport: Transport | null = null;
    const pendingTimers = timers.current;
    let hiddenTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = async () => {
      connectedDocs.current = docs.current.join(",");
      const token = await utilsRef.current.client.live.token.query({ docs: docs.current }).catch(() => null);
      if (cancelled) return;
      if (!token || token.driver === "off") {
        setStatus(token ? "off" : "paused");
        return;
      }
      if (token.driver === "local") {
        const open = [...docs.current];
        const source = new EventSource(open.length ? `/api/live/stream?docs=${open.join(",")}` : "/api/live/stream");
        source.onopen = () => {
          markOnline();
          localDocs.current = new Set(open);
          setReadyDocs(new Set(open));
        };
        source.onmessage = (event) => { try { receive(JSON.parse(event.data)); } catch { /* ignore */ } };
        // Page channel messages (H4) arrive as "doc" events.
        source.addEventListener("doc", (event) => {
          try {
            const message = JSON.parse((event as MessageEvent<string>).data) as { channel: string; name: string; data: string; clientId?: string };
            deliverDoc(pageIdFromDocChannel(message.channel), { name: message.name, data: message.data, clientId: message.clientId ?? null });
          } catch { /* ignore */ }
        });
        source.onerror = () => markDown();
        transport = { close: () => source.close() };
        setConnection({ driver: "local", channels: token.channels });
        return;
      }
      // Accounts on Ably's per-user (MAU) pricing must use the device library
      // in browsers; tokens carry the member's clientId (one MAU per member).
      const { createClient } = await import("@ably/pubsub-device");
      if (cancelled) return;
      const client = createClient({
        authCallback: (_params, callback) => {
          utilsRef.current.client.live.token.query({ docs: docs.current })
            .then((next) => (next.driver === "ably" ? callback(null, next.tokenRequest) : callback("Live updates are off.", null)))
            .catch((error: unknown) => callback(String(error), null));
        },
        closeOnUnload: true,
        echoMessages: false,
      });
      client.connection.on((change) => {
        if (change.current === "connected") markOnline();
        else if (change.current === "failed") markDown(true);
        else if (change.current === "disconnected" || change.current === "suspended") markDown();
      });
      for (const channel of token.channels) {
        void client.channels.get(channel).subscribe("change", (message) => {
          try { receive(typeof message.data === "string" ? JSON.parse(message.data) : message.data); } catch { /* ignore */ }
        });
      }
      subscribedDocs.current.clear();
      for (const pageId of docs.current) subscribeDoc(client, pageId);
      setReadyDocs(new Set(docs.current));
      ablyClient.current = client;
      transport = { close: () => client.close() };
      setConnection({ driver: "ably", client, channels: token.channels });
    };

    const stop = () => {
      transport?.close();
      transport = null;
      ablyClient.current = null;
      subscribedDocs.current.clear();
      localDocs.current = new Set();
      setReadyDocs(new Set());
      setConnection(null);
    };
    const start = () => {
      stop();
      setStatus((current) => (current === "live" ? "live" : "connecting"));
      void connect();
    };
    restart.current = () => {
      start();
      catchUp();
    };
    reconnect.current = start;

    // Quiet in the background (FR-19); catch up when shown (FR-18).
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenTimer = setTimeout(stop, HIDDEN_DISCONNECT_MS);
        return;
      }
      clearTimeout(hiddenTimer);
      if (!transport) {
        start();
        catchUp();
      }
    };
    const onOnline = () => catchUp();

    start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      cancelled = true;
      clearTimeout(hiddenTimer);
      clearTimeout(pendingTimers.flush);
      clearTimeout(pendingTimers.offline);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      stop();
    };
  }, [userId, receive, markOnline, markDown, catchUp, deliverDoc, subscribeDoc]);

  // The open pages changed: Ably asks for a token with the new channels and
  // joins them; the local stream reconnects with them.
  useEffect(() => {
    if (!connection) return;
    const open = docKey ? docKey.split(",") : [];
    if (connection.driver === "local") {
      if (connectedDocs.current !== docKey) reconnect.current();
      return;
    }
    const client = ablyClient.current;
    if (!client) return;
    let cancelled = false;
    for (const pageId of [...subscribedDocs.current]) {
      if (open.includes(pageId)) continue;
      subscribedDocs.current.delete(pageId);
      void client.channels.get(docChannel(pageId)).detach().catch(() => undefined);
    }
    if (!open.some((pageId) => !subscribedDocs.current.has(pageId))) {
      setReadyDocs(new Set(open));
      return;
    }
    void client.auth.authorize().then(() => {
      if (cancelled) return;
      for (const pageId of open) subscribeDoc(client, pageId);
      setReadyDocs(new Set(open));
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [docKey, connection, subscribeDoc]);

  const addDoc = useCallback((pageId: string, listener: DocListener) => {
    const listeners = docListeners.current.get(pageId) ?? new Set<DocListener>();
    listeners.add(listener);
    docListeners.current.set(pageId, listeners);
    docs.current = [...docs.current.filter((id) => id !== pageId), pageId].slice(-MAX_DOC_CHANNELS);
    setDocKey(docs.current.join(","));
    return () => {
      listeners.delete(listener);
      if (listeners.size) return;
      docListeners.current.delete(pageId);
      docs.current = docs.current.filter((id) => id !== pageId);
      setDocKey(docs.current.join(","));
    };
  }, []);
  const publishDoc = useCallback(async (pageId: string, name: string, data: string) => {
    const client = ablyClient.current;
    // The local driver: the server publishes a cursor update for this member
    // (pageDoc.awareness, knowledge TDD, Document sync protocol, step 4).
    if (!client && name === "a" && localDocs.current.has(pageId)) {
      try {
        const message = docMessageSchema.parse(JSON.parse(data));
        if (message.t !== "a") return false;
        await utilsRef.current.client.pageDoc.awareness.mutate({ pageId, data: message.data });
        return true;
      } catch {
        return false;
      }
    }
    if (!client || !subscribedDocs.current.has(pageId)) return false;
    try {
      await client.channels.get(docChannel(pageId)).publish(name, data);
      return true;
    } catch {
      return false;
    }
  }, []);
  const docChannels = useMemo<DocChannels>(() => ({ add: addDoc, publish: publishDoc, ready: readyDocs }), [addDoc, publishDoc, readyDocs]);

  const subscribe = useCallback((listener: (notice: LiveNotice) => void) => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);

  const announce = useCallback((arrival: Arrival) => {
    arrivals.current.push(arrival);
    if (announceTimer.current) return;
    announceTimer.current = setTimeout(() => {
      setAnnouncement(announcementFor(arrivals.current));
      arrivals.current = [];
      announceTimer.current = undefined;
    }, ANNOUNCE_MS);
  }, []);
  useEffect(() => { announceRef.current = announce; }, [announce]);
  useEffect(() => () => clearTimeout(announceTimer.current), []);

  const value = useMemo(() => ({ status, subscribe, announce, connection, docs: docChannels }), [status, subscribe, announce, connection, docChannels]);
  return <LiveContext.Provider value={value}>
    {children}
    <div aria-live="polite" aria-atomic="true" className="sr-only">{announcement}</div>
  </LiveContext.Provider>;
}

const COPY: Partial<Record<LiveStatus, string>> = {
  offline: "Offline. Changes will appear when you are back online.",
  reconnecting: "Reconnecting…",
  paused: "Live updates paused. This page will catch up when they resume.",
};

// The quiet connection note in the top bar (FR-17): nothing when live.
export function LiveStatusNote() {
  const status = useLiveStatus();
  const text = COPY[status];
  return <p role="status" className="min-w-0 truncate text-xs text-text-muted empty:hidden">{text ?? ""}</p>;
}
