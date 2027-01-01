"use client";

import { createContext, useContext } from "react";

// Who is a guest in the workspace on screen, and whether the viewer is one
// (H7 FR-20, FR-23). The app shell provides it; outside it, nobody is. It only
// shapes what shows: the server checks every read and action again.

export type GuestDirectory = {
  workspaceId: string | undefined;
  viewerIsGuest: boolean;
  ids: ReadonlySet<string>;
  usernames: ReadonlySet<string>;
};

const NOBODY: ReadonlySet<string> = new Set();
export const GuestContext = createContext<GuestDirectory>({ workspaceId: undefined, viewerIsGuest: false, ids: NOBODY, usernames: NOBODY });

export const useGuestDirectory = () => useContext(GuestContext);

// A guest's screens show what is shared with them and nothing that leads
// into the rest of the workspace.
export const useViewerIsGuest = () => useContext(GuestContext).viewerIsGuest;
