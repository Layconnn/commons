"use client";

// A poll in a message or a reply (FR-36 to FR-39): voting, results as text
// and bars, voters, close and convert.
// Cross-row stub (real time TDD, Client): row 6 replaces the body. Until then it renders nothing.
export type PollCardProps = {
  workspaceId: string;
  pollId: string;
};

export function PollCard(props: PollCardProps) {
  void props;
  return null;
}
