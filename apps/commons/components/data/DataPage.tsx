"use client";

import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { useDataControls } from "@/hooks/useDataControls";

import { ExportsList } from "./ExportsList";
import { RetentionBanner } from "./RetentionBanner";
import { RetentionForm } from "./RetentionForm";

// Organization, Data (H7 FRD, F11; FR-70 to FR-75): how long messages and
// admin events are kept, and the workspace export. Live: data.changed.
export function DataPage({ workspaceId }: { workspaceId: string }) {
  const controls = useDataControls(workspaceId);
  if (!controls.data) {
    return controls.error
      ? <ErrorState title="Could not load retention and exports" description="Please try again in a moment." onRetry={() => void controls.refetch()} retrying={controls.isFetching} />
      : <LoadingState label="Loading Data…" />;
  }
  return <div className="min-w-0 space-y-9">
    <RetentionBanner workspaceId={workspaceId} />
    <RetentionForm workspaceId={workspaceId} view={controls.data} />
    {controls.data.canExport ? <ExportsList workspaceId={workspaceId} view={controls.data} /> : null}
  </div>;
}
