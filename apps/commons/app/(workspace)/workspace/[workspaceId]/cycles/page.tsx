"use client";

import { useParams } from "next/navigation";

import { CyclesOverview } from "@/components/work/cycles/CyclesOverview";

// The cycles overview (work FRD, F10.2, FR-45).
export default function CyclesRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <CyclesOverview workspaceId={workspaceId} />;
}
