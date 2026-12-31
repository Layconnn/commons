"use client";

import { useParams } from "next/navigation";

import { TemplatesPage } from "@/components/pages/templates/TemplatesPage";

// Templates (knowledge FRD, F6; TDD, Client).
export default function TemplatesRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <TemplatesPage workspaceId={workspaceId} />;
}
