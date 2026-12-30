"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { presenceDataSchema, type MemberStatus, type PresenceReport, type PresenceStateValue } from "@repo/validators/presence";

import { useLiveConnection } from "@/components/live/LiveProvider";
import { ACTIVE_WINDOW_MS } from "@/lib/realtime/limits";
import { trpc } from "@/lib/trpc/api-client";

import { liveDndUntil, nextExpiry } from "./presenceLabel";

// Presence for the signed-in tab (real time FRD, F8; FR-30, FR-31; TDD,
// "Presence and typing on the existing channels").
//
// The tab works out its own state: active while visible and used in the last
// 10 minutes, idle when not used, hidden when not visible. It reports that
// with presence.set on every change and every 5 minutes while visible (the
// Redis mirror), and with a beacon when the page goes away.
//
// With Ably, the tab also enters presence on each workspace channel with
// { s: "active" | "idle" } and follows everyone else's there: changes show in
// a second or two, and a closed tab leaves after Ably's 15-second grace.
// With the local driver (development and CI), presence.list gives the same
// and refetches on presence.changed. Do not disturb, away and status always
// come from presence.statuses.

const REPORT_EVERY_MS = 5 * 60 * 1000;
const IDLE_CHECK_MS = 30 * 1000;
export const BEACON_URL = "/api/realtime/presence";

type AblyState = "active" | "idle";
// workspaceId → userId → state, from Ably presence.
type AblyPresence = Record<string, Record<string, AblyState>>;

type PresenceContextValue = {
  // Whether others' presence comes from Ably (otherwise presence.list).
  ably: boolean;
  online: AblyPresence;
  userId: string | null;
  report: PresenceReport;
};

const PresenceContext = createContext<PresenceContextValue>({ ably: false, online: {}, userId: null, report: "active" });

const isHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

// The tab's own state from input and visibility.
function useOwnReport(): PresenceReport {
  const [report, setReport] = useState<PresenceReport>(() => (isHidden() ? "hidden" : "active"));
  const lastInput = useRef(0);

  useEffect(() => {
    lastInput.current = Date.now();
    const onInput = () => {
      lastInput.current = Date.now();
      if (!isHidden()) setReport("active");
    };
    const onVisibility = () => {
      if (isHidden()) {
        setReport("hidden");
        return;
      }
      lastInput.current = Date.now();
      setReport("active");
    };
    const check = setInterval(() => {
      if (!isHidden() && Date.now() - lastInput.current >= ACTIVE_WINDOW_MS) setReport("idle");
    }, IDLE_CHECK_MS);
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "focus"] as const;
    for (const name of events) window.addEventListener(name, onInput, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(check);
      for (const name of events) window.removeEventListener(name, onInput);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return report;
}

function safeJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}

type AblyPresenceMessage = { action?: string; clientId?: string; connectionId?: string; data?: unknown };

// Ably presence: enter each workspace channel with the tab's state and keep
// everyone else's. Data other than { s } is ignored (TDD, Security).
function useAblyPresence(report: PresenceReport): AblyPresence {
  const connection = useLiveConnection();
  const [online, setOnline] = useState<AblyPresence>({});
  const state: AblyState = report === "active" ? "active" : "idle";
  const latestState = useRef(state);
  useEffect(() => { latestState.current = state; });

  useEffect(() => {
    if (connection?.driver !== "ably") return;
    const cleanups: Array<() => void> = [];
    for (const name of connection.channels.filter((channel) => channel.startsWith("ws:"))) {
      const workspaceId = name.slice(3);
      const presence = connection.client.channels.get(name).presence;
      // clientId:connectionId → state, so several tabs of one person merge.
      const members = new Map<string, { userId: string; s: AblyState }>();
      const publish = () => {
        const merged: Record<string, AblyState> = {};
        for (const { userId, s } of members.values()) merged[userId] = merged[userId] === "active" ? "active" : s;
        setOnline((current) => ({ ...current, [workspaceId]: merged }));
      };
      const apply = (message: AblyPresenceMessage) => {
        if (!message.clientId) return;
        const key = `${message.clientId}:${message.connectionId ?? ""}`;
        if (message.action === "leave" || message.action === "absent") {
          members.delete(key);
          return;
        }
        const data = presenceDataSchema.safeParse(typeof message.data === "string" ? safeJson(message.data) : message.data);
        members.set(key, { userId: message.clientId, s: data.success ? data.data.s : "idle" });
      };
      const onMessage = (message: AblyPresenceMessage) => {
        apply(message);
        publish();
      };
      void presence.subscribe(onMessage).catch(() => undefined);
      void presence.get().then((list) => {
        for (const message of list) apply(message);
        publish();
      }).catch(() => undefined);
      void presence.enter({ s: latestState.current }).catch(() => undefined);
      cleanups.push(() => {
        presence.unsubscribe(onMessage);
        void presence.leave().catch(() => undefined);
      });
    }
    return () => {
      for (const cleanup of cleanups) cleanup();
      setOnline({});
    };
  }, [connection]);

  useEffect(() => {
    if (connection?.driver !== "ably") return;
    for (const name of connection.channels.filter((channel) => channel.startsWith("ws:"))) {
      void connection.client.channels.get(name).presence.update({ s: state }).catch(() => undefined);
    }
  }, [connection, state]);

  return online;
}

export type PresenceProviderProps = {
  userId: string;
  children: ReactNode;
};

export function PresenceProvider({ userId, children }: PresenceProviderProps) {
  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  useEffect(() => { utilsRef.current = utils; });
  const connection = useLiveConnection();
  const report = useOwnReport();
  const online = useAblyPresence(report);

  // The Redis mirror: on every change, and every 5 minutes while visible.
  useEffect(() => {
    const send = () => void utilsRef.current.client.presence.set.mutate({ state: report }).catch(() => undefined);
    send();
    if (report === "hidden") return;
    const timer = setInterval(send, REPORT_EVERY_MS);
    return () => clearInterval(timer);
  }, [report, userId]);

  // A closing or backgrounded page may not finish a request: the beacon does.
  useEffect(() => {
    const onPageHide = () => {
      try { navigator.sendBeacon?.(BEACON_URL); } catch { /* best effort */ }
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, []);

  const ably = connection?.driver === "ably";
  const value = useMemo<PresenceContextValue>(() => ({ ably, online, userId, report }), [ably, online, userId, report]);
  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>;
}

// The signed-in member, for components that must skip their own notices.
export const usePresenceUserId = () => useContext(PresenceContext).userId;

// Re-renders when the earliest of these expiries passes, so an ended status
// or do not disturb disappears without a refetch (FR-31, FR-32).
export function useNowUntil(statuses: Array<MemberStatus | null | undefined>): number {
  const [now, setNow] = useState(() => Date.now());
  const next = nextExpiry(statuses, now);
  useEffect(() => {
    if (next === null) return;
    // setTimeout holds at most about 24.8 days.
    const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.max(0, next - Date.now()) + 250, 2_147_000_000));
    return () => clearTimeout(timer);
  }, [next]);
  return now;
}

// The workspace's statuses (do not disturb, away, status), shared by every
// dot and status on the page through the query cache.
export function useWorkspaceStatuses(workspaceId: string) {
  return trpc.presence.statuses.useQuery({ workspaceId }, { enabled: Boolean(workspaceId), staleTime: 30_000, retry: false });
}

export type MemberPresence = {
  state: PresenceStateValue;
  status: MemberStatus | null;
  now: number;
};

// What others see of one member (FR-30 to FR-32).
export function useMemberPresence(workspaceId: string, userId: string): MemberPresence {
  const context = useContext(PresenceContext);
  const statuses = useWorkspaceStatuses(workspaceId);
  const self = userId === context.userId;
  const list = trpc.presence.list.useQuery({ workspaceId }, { enabled: Boolean(workspaceId) && !context.ably && !self, staleTime: 30_000, retry: false });
  const status = statuses.data?.find((entry) => entry.userId === userId) ?? null;
  const now = useNowUntil([status]);

  let base: PresenceStateValue;
  // You see your own tab's state at once.
  if (self) base = context.report === "active" ? "active" : "away";
  else if (context.ably) base = context.online[workspaceId]?.[userId] === "active" ? "active" : "away";
  // The list folds in do not disturb and away too; statuses below can be fresher.
  else base = list.data?.find((entry) => entry.userId === userId)?.state === "active" ? "active" : "away";

  let state: PresenceStateValue = base;
  if (liveDndUntil(status, now)) state = "dnd";
  else if (status?.setAway) state = "away";
  return { state, status, now };
}
