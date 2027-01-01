"use client";

import { useParams } from "next/navigation";

import { CatchUpPage } from "@/components/intelligence/catch-up/CatchUpPage";

// Catch me up (H6 FRD, F3, FR-17 to FR-24): what changed since your last
// visit, with what needs you first.
export default function CatchUpRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <CatchUpPage key={workspaceId} workspaceId={workspaceId} />;
}
