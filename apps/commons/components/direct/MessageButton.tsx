"use client";

import { LoaderCircle, MessageCircle } from "lucide-react";

import { Button } from "@/components/ui/Button";

import { directError, useOpenDirect } from "./useDirect";

// "Message" beside a member (real time FRD, F4, FR-15): opens the one-to-one
// conversation with them, or its draft when they have not talked yet.
export type MessageButtonProps = {
  workspaceId: string;
  userId: string;
  // The member's name, for the accessible name ("Message Ada Lovelace").
  label: string;
};

export function MessageButton({ workspaceId, userId, label }: MessageButtonProps) {
  const opener = useOpenDirect(workspaceId);
  const error = directError(opener.error, "Could not open the conversation.");
  return <span className="inline-flex flex-col items-end">
    <Button size="sm" variant="secondary" onClick={() => opener.open([userId])} disabled={opener.isPending}
      aria-label={`Message ${label}`} title={`Message ${label}`} className="gap-1.5">
      {opener.isPending ? <LoaderCircle size={14} aria-hidden="true" className="animate-spin" /> : <MessageCircle size={14} aria-hidden="true" />}
      <span className="hidden sm:inline">Message</span>
    </Button>
    {error ? <span role="alert" className="mt-1 max-w-48 text-right text-xs text-danger">{error}</span> : null}
  </span>;
}
