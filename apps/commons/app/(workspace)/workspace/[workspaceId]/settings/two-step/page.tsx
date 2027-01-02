"use client";

import { useParams } from "next/navigation";

import { OrganizationPage } from "@/components/organization/OrganizationPage";
import { TwoStepRulePage } from "@/components/two-step/TwoStepRulePage";

// Required two-step (H7 FRD, F9b).
export default function TwoStepRuleRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <OrganizationPage workspaceId={workspaceId} page="two-step" description="Ask everyone in this workspace for a code from their phone when they sign in.">
    <TwoStepRulePage workspaceId={workspaceId} />
  </OrganizationPage>;
}
