"use client";

import { useMemo } from "react";

import type { RuleNames } from "@/lib/work/rule-summary";
import { trpc } from "@/lib/trpc/api-client";

import type { BuilderOptions } from "./ruleDraft";

// The members, projects and public channels a rule can name (work FRD,
// FR-62), for the builder's choices and for reading rules in words.
export function useRuleOptions(workspaceId: string): { options: BuilderOptions; names: RuleNames } {
  const members = trpc.workspace.listMembers.useQuery({ workspaceId, take: 100 }, { staleTime: 30_000 });
  const projects = trpc.project.list.useQuery({ workspaceId }, { staleTime: 30_000 });
  const channels = trpc.channel.browse.useQuery({ workspaceId }, { staleTime: 30_000 });
  return useMemo(() => {
    const options: BuilderOptions = {
      members: (members.data?.items ?? [])
        .map((member) => ({ id: member.userId, label: member.user.name?.trim() || member.user.username }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      projects: (projects.data ?? []).map((project) => ({ id: project.id, label: project.name })),
      channels: (channels.data ?? []).map((channel) => ({ id: channel.id, label: channel.name })),
    };
    const names: RuleNames = {
      members: new Map(options.members.map((member) => [member.id, member.label])),
      projects: new Map(options.projects.map((project) => [project.id, project.label])),
      channels: new Map(options.channels.map((channel) => [channel.id, channel.label])),
    };
    return { options, names };
  }, [members.data, projects.data, channels.data]);
}
