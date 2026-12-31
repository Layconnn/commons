"use client";

import { useParams } from "next/navigation";

import { PageView } from "@/components/pages/PageView";

// A page, a database or a database row (knowledge FRD, F1 to F14).
export default function PageRoute() {
  const { workspaceId, pageId } = useParams<{ workspaceId: string; pageId: string }>();
  return <PageView workspaceId={workspaceId} pageId={pageId} />;
}
