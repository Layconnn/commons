"use client";

import { useParams } from "next/navigation";

import { BrowseChannels } from "@/components/channel/BrowseChannels";

// Browse channels (real time FRD, F2; TDD, Client).
export default function BrowseChannelsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <BrowseChannels workspaceId={workspaceId} />;
}
