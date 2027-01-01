"use client";

// "Check before you finalize" on a record: the notices its saved text has,
// answered or not (Public Premises FR-68). Row A13b replaces this body (it
// renders nothing without notices).
export function RecordNotices({ workspaceId, decisionId, version, canAnswer }: {
  workspaceId: string;
  decisionId: string;
  version: number;
  canAnswer: boolean;
}) {
  void workspaceId; void decisionId; void version; void canAnswer;
  return null;
}
