"use client";

import { useEffect, useState } from "react";

import { UserAvatar } from "@/components/common/UserAvatar";
import { useMentionMembers } from "@/hooks/useMentionMembers";
import type { SuggestionHub } from "@/lib/pages/editor/suggestions";
import { resolveUserIdentity } from "@/lib/user-identity";
import { SuggestionList, useSuggestion } from "./SuggestionList";

// "@" in a page (knowledge FRD, FR-17, F5): members of the workspace by name
// or username; choosing one inserts a mention chip with their id and name.
// Saving notifies them once per block if they can read the page (the derive
// step plans it; never for private pages).

const MENTION_QUERY = /^[a-zA-Z0-9_]{0,30}$/;

export function MentionPicker({ hub, workspaceId }: { hub: SuggestionHub; workspaceId: string }) {
  const snapshot = useSuggestion(hub, "mention");
  const query = snapshot?.query ?? "";
  const [debounced, setDebounced] = useState(query);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 150);
    return () => window.clearTimeout(timer);
  }, [query]);
  const valid = MENTION_QUERY.test(debounced);
  const members = useMentionMembers(workspaceId, valid ? debounced.toLowerCase() : "", Boolean(snapshot) && valid);
  if (!snapshot) return null;
  // H7 row 2 (mention suggestions): useTeamMentionItems (components/teams/teamMentionItems.ts) adds teams after people here.
  const people = valid ? members.data ?? [] : [];
  const status = !valid ? "Names use letters, numbers and underscores." : members.isLoading || debounced !== query ? "Searching…" : members.isError ? "Members could not be loaded." : "No members match.";
  return <SuggestionList
    snapshot={snapshot}
    hub={hub}
    label="Members"
    status={status}
    options={people.map((person) => {
      const identity = resolveUserIdentity(person);
      return {
        id: person.id,
        label: identity.label,
        hint: `@${person.username}`,
        icon: <UserAvatar name={identity.avatarName} photo={identity.photo} className="size-6" />,
      };
    })}
    onChoose={(index) => {
      const person = people[index];
      if (person) snapshot.command({ id: person.id, label: resolveUserIdentity(person).label });
    }}
  />;
}
