"use client";

// Workspace settings: "Who can create channels" (FR-9). Managers change it.
// Cross-row stub (real time TDD, Client): row 2 replaces the body. Until then it renders nothing.
export type ChannelCreationSettingProps = {
  workspaceId: string;
  canManage: boolean;
};

export function ChannelCreationSetting(props: ChannelCreationSettingProps) {
  void props;
  return null;
}
