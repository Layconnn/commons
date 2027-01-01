"use client";

import { useMemo, type ReactNode } from "react";

import { useGuestLabels } from "@/hooks/useGuests";

import { GuestContext, type GuestDirectory } from "./GuestContext";

// Mounted by the app shell around every page of a workspace (GuestContext.tsx).
export function GuestDirectoryProvider({ workspaceId, viewerIsGuest, children }: { workspaceId: string | undefined; viewerIsGuest: boolean; children: ReactNode }) {
  const labels = useGuestLabels(workspaceId);
  const guests = labels.data?.guests;
  const directory = useMemo<GuestDirectory>(() => ({
    workspaceId,
    viewerIsGuest,
    ids: new Set(guests?.map((guest) => guest.userId)),
    usernames: new Set(guests?.map((guest) => guest.username.toLowerCase())),
  }), [workspaceId, viewerIsGuest, guests]);
  return <GuestContext.Provider value={directory}>{children}</GuestContext.Provider>;
}
