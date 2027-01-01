"use client";

import { UsersRound } from "lucide-react";
import { useEffect, useState } from "react";

import { UserAvatar } from "@/components/common/UserAvatar";
import { teamMentionHint, useTeamMentionItems } from "@/components/teams/teamMentionItems";
import { useMentionMembers } from "@/hooks/useMentionMembers";
import { TEAM_TOO_LARGE } from "@/lib/enterprise/team-handles";
import type { SuggestionHub } from "@/lib/pages/editor/suggestions";
import { resolveUserIdentity } from "@/lib/user-identity";
import { SuggestionList, useSuggestion } from "./SuggestionList";

// "@" in a page (knowledge FRD, FR-17, F5): members of the workspace by name
// or username; choosing one inserts a mention chip with their id and name.
// Saving notifies them once per block if they can read the page (the derive
// step plans it; never for private pages). Teams come after people and are
// written as text, "@platform" (H7 FR-10).

const MENTION_QUERY = /^[a-zA-Z0-9_-]{0,30}$/;

export function MentionPicker({ hub, workspaceId }: { hub: SuggestionHub; workspaceId: string }) {
  const snapshot = useSuggestion(hub, "mention");
  const query = snapshot?.query ?? "";
  const [debounced, setDebounced] = useState(query);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 150);
    return () => window.clearTimeout(timer);
  }, [query]);
  const valid = MENTION_QUERY.test(debounced);
  const members = useMentionMembers(workspaceId, valid ? debounced.toLowerCase() : "", Boolean(snapshot) && valid && !debounced.includes("-"));
  const found = useTeamMentionItems(workspaceId, valid ? debounced.toLowerCase() : "", Boolean(snapshot) && valid);
  if (!snapshot) return null;
  // Usernames have no dashes, so "@design-o" can only be a team.
  const people = valid && !debounced.includes("-") ? members.data ?? [] : [];
  const teams = valid ? found.filter((team) => !team.tooLarge) : [];
  const tooLarge = valid ? found.filter((team) => team.tooLarge) : [];
  const status = !valid ? "Names use letters, numbers, dashes and underscores." : members.isLoading || debounced !== query ? "Searching…" : members.isError ? "Members could not be loaded." : "No members match.";
  return <SuggestionList
    snapshot={snapshot}
    hub={hub}
    label="Members and teams"
    status={status}
    footer={tooLarge.length ? `${tooLarge.map((team) => `@${team.handle}`).join(", ")} · ${TEAM_TOO_LARGE}` : undefined}
    options={[...people.map((person) => {
      const identity = resolveUserIdentity(person);
      return {
        id: person.id,
        label: identity.label,
        hint: `@${person.username}`,
        icon: <UserAvatar name={identity.avatarName} photo={identity.photo} className="size-6" />,
      };
    }), ...teams.map((team) => ({ id: team.id, label: `@${team.handle}`, hint: teamMentionHint(team), icon: <UsersRound size={14} /> }))]}
    onChoose={(index) => {
      const person = people[index];
      if (person) { snapshot.command({ id: person.id, label: resolveUserIdentity(person).label }); return; }
      const team = teams[index - people.length];
      if (team) snapshot.editor.chain().focus().insertContentAt(snapshot.range, { type: "text", text: `@${team.handle} ` }).run();
    }}
  />;
}
