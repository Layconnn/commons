"use client";

import { Modal } from "@/components/common/Modal";
import { LoadingState } from "@/components/common/StateNotice";
import { useCapabilities } from "@/hooks/useCapabilities";
import { CapabilityList } from "./CapabilityList";

// What you can do in a workspace and why, from its menu in Settings >
// Workspaces (H7 FR-19, F3.3). Policy and grant changes follow live.
export function YourPermissions({ workspaceId, workspaceName, onClose }: {
  workspaceId: string;
  workspaceName: string;
  onClose: () => void;
}) {
  const capabilities = useCapabilities(workspaceId);
  const title = `Your permissions in ${workspaceName}`;
  return <Modal title={title} onClose={onClose}>
    {capabilities.data ? <CapabilityList data={capabilities.data} label={title} />
      : capabilities.isLoading ? <LoadingState label="Loading your permissions…" />
        : <p role="alert" className="m-0 text-sm text-danger">{capabilities.denied ? "You're no longer a member of this workspace." : "Could not load your permissions. Please try again in a moment."}</p>}
  </Modal>;
}
