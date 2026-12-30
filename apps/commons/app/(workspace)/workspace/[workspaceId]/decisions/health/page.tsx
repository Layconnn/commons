"use client";

import { useParams } from "next/navigation";

import { HealthBoard } from "@/components/decision-insights/HealthBoard";

// Decisions → Health (signature depth FRD, F12).
export default function DecisionHealthPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <HealthBoard workspaceId={workspaceId} />;
}
