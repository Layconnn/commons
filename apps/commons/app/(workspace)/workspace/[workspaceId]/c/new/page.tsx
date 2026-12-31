"use client";

import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/StateNotice";
import { DirectDraft } from "@/components/direct/DirectDraft";
import { useAuth } from "@/hooks/useAuth";
import { resolveUserIdentity } from "@/lib/user-identity";

// A direct or group message that has no message yet (real time FRD, F4):
// /workspace/<id>/c/new?to=<draft key from direct.open>. The first message
// creates the conversation and replaces this page with it.
function DraftPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const params = useSearchParams();
  const { user } = useAuth();
  const viewer = user ? { label: resolveUserIdentity(user).label } : null;
  return <DirectDraft key={params?.get("to") ?? ""} workspaceId={workspaceId} draftKey={params?.get("to") ?? ""} viewer={viewer} />;
}

export default function DirectDraftRoute() {
  return <Suspense fallback={<div className="w-full min-w-0 py-6"><LoadingState label="Opening conversation…" /></div>}>
    <DraftPage />
  </Suspense>;
}
