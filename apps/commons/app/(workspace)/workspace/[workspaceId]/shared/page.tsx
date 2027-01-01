"use client";

import { useParams } from "next/navigation";

import { SharedWithMe } from "@/components/guests/SharedWithMe";

// Shared with you (H7 FRD, F4.2): a guest's home in a workspace.
export default function SharedRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <SharedWithMe workspaceId={workspaceId} />;
}
