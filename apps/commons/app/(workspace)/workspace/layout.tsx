import type { ReactNode } from "react";

import { DataProviders } from "@/app/data-providers";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { ProviderConnectedNotice } from "@/components/auth/ProviderConnectedNotice";
import { WorkspaceAppShell, WorkspaceShellLoading } from "@/components/shell/WorkspaceAppShell";
import { TeamHandlesProvider } from "@/components/teams/TeamHandlesProvider";

export default function AuthenticatedWorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <DataProviders>
      <AuthGuard loadingFallback={<WorkspaceShellLoading />}>
        <WorkspaceAppShell><TeamHandlesProvider>{children}</TeamHandlesProvider></WorkspaceAppShell>
        <ProviderConnectedNotice />
      </AuthGuard>
    </DataProviders>
  );
}
