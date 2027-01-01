"use client";

import { createContext } from "react";

// The workspace's team handles, for showing mentions in written text (H7
// FR-9, FR-10): an active team's @handle is a mention, an archived one's is
// plain text. Empty outside a workspace, and for guests, who cannot see teams.
export type TeamHandles = { active: ReadonlySet<string>; archived: ReadonlySet<string> };

export const NO_TEAM_HANDLES: TeamHandles = { active: new Set(), archived: new Set() };

export const TeamHandlesContext = createContext<TeamHandles>(NO_TEAM_HANDLES);
