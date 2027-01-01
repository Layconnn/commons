import type { Prisma } from "../../app/generated/prisma/client";

// Team mentions (H7 TDD, Teams; FRD FR-10). The four mention planners
// (messages, discussion comments, pages, tasks) call this through their H7
// slot lines. Row 1 returns nobody; row 2 replaces the body: active teams'
// @handles in the text (a full member's own username wins), up to 100
// members, filtered by canRead, minus the writer and anyone already mentioned.

type Db = Prisma.TransactionClient;

export type TeamMentionRecipient = { userId: string; teamHandle: string };

export async function teamMentionRecipients(
  db: Db,
  input: { workspaceId: string; text: string; writerId: string; alreadyMentioned?: readonly string[]; canRead: (userIds: string[]) => Promise<string[]> },
): Promise<TeamMentionRecipient[]> {
  void db; void input;
  return [];
}
