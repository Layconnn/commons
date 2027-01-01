"use client";

import type { TeamMentionItem } from "@repo/validators/enterprise";

// Teams to offer after "@" in a composer (H7 FR-10), next to people. Row 2
// replaces this body with team.mentionable and adds the options to
// MentionTextarea and MentionPicker at their H7 slots.
const NONE: TeamMentionItem[] = [];

export function useTeamMentionItems(workspaceId: string, query: string, enabled: boolean): TeamMentionItem[] {
  void workspaceId; void query; void enabled;
  return NONE;
}
