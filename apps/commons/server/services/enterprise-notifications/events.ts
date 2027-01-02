import type { NotificationType } from "../../../app/generated/prisma/client";

// Enterprise notices (H7 FRD, FR-77; FR-8, FR-25, FR-48, FR-55, FR-74): each
// goes to named people, in the app only, and opens its page
// (NotificationDropdown's notificationHref reads the metadata):
// TEAM_ADDED { teamId, teamHandle }, GUEST_EXPIRING { guestUserId },
// WEBHOOK_DISABLED { endpointId }, EXPORT_READY { exportId, exportKind },
// IMPORT_FINISHED { importId }, WORKSPACE_ADDED {} (SCIM, FR-67).
export type EnterpriseNoticeType = Extract<NotificationType, "TEAM_ADDED" | "GUEST_EXPIRING" | "WEBHOOK_DISABLED" | "EXPORT_READY" | "IMPORT_FINISHED" | "WORKSPACE_ADDED">;

export type EnterpriseNoticeEvent = {
  kind: "enterprise_notice";
  requestId: string;
  // Null when Commons itself acts (a sweep, a delivery).
  actorUserId: string | null;
  workspaceId: string;
  type: EnterpriseNoticeType;
  recipientUserIds: string[];
  message: string;
  // What makes it one notice, such as "<exportId>" or "<guestId>:<end date>".
  dedupeKey: string;
  metadata: Record<string, string | number | boolean | null>;
  occurredAt: string;
};

export type EnterpriseNotificationEvent = EnterpriseNoticeEvent;
