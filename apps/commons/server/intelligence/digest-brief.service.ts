import type { Prisma } from "../../app/generated/prisma/client";

// Smart digest (H6 TDD, Features, row 7; FRD FR-43 to FR-45): one shared
// brief per workspace with AI on and UTC day, from sources every member can
// read; the digest shows it as "In brief" to members whose aiDigest is on.

export type DigestBriefSentence = { text: string; links: { label: string; href: string }[] };
export type DigestBrief = { workspace: { id: string; name: string }; sentences: DigestBriefSentence[] };

// Called by the digest run route before runDigest; never throws, never waits
// past deadline (FR-45). Row 1 stub: does nothing. Row 7 fills it.
export async function prepareDigestBriefs(now: Date, deadline: number): Promise<{ prepared: number }> {
  void now;
  void deadline;
  return { prepared: 0 };
}

// The briefs a member's digest shows, citations they can no longer read
// dropped (FR-44). Row 1 stub: none. Row 7 fills it.
export async function digestBriefsFor(userId: string, workspaceIds: string[], day: string, db?: Prisma.TransactionClient): Promise<DigestBrief[]> {
  void userId;
  void workspaceIds;
  void day;
  void db;
  return [];
}
