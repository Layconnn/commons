"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { CyclePage } from "@/components/work/cycles/CyclePage";

// A cycle's page and report (work FRD, F10.3, F11, FR-43, FR-44).
export default function CycleRoute() {
  const { workspaceId, cycleNumber } = useParams<{ workspaceId: string; cycleNumber: string }>();
  const number = /^\d{1,9}$/.test(cycleNumber) ? Number(cycleNumber) : NaN;
  return <Suspense fallback={<div className="py-6"><LoadingState label="Loading cycle…" /></div>}>
    <CyclePage workspaceId={workspaceId} number={number} />
  </Suspense>;
}
