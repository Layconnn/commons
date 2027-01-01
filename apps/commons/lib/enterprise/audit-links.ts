import type { AuditActionKey } from "./audit-labels";
import { ORGANIZATION_PAGES, type OrganizationPage } from "./capabilities";

// Where an admin event's item lives (H7 FR-27): the Organization page that
// manages it. Null when there is none or the reader cannot open it.

const PAGE_BY_PREFIX: ReadonlyArray<[string, OrganizationPage]> = [
  ["POLICY_", "permissions"], ["CAPABILITY_", "permissions"], ["GUEST_", "guests"], ["API_TOKEN_", "api"], ["WEBHOOK_", "webhooks"],
  ["IMPORT_", "imports"], ["DOMAIN_", "sso"], ["SSO_", "sso"], ["SCIM_", "scim"], ["RETENTION_", "data"], ["WORKSPACE_EXPORTED", "data"],
];

export function adminEventPage(action: AuditActionKey): OrganizationPage | null {
  return PAGE_BY_PREFIX.find(([prefix]) => action.startsWith(prefix))?.[1] ?? null;
}

export function adminEventHref(workspaceId: string, action: AuditActionKey, openPages: readonly string[]): string | null {
  const page = adminEventPage(action);
  if (!page || !openPages.includes(page) || !ORGANIZATION_PAGES.some((entry) => entry.key === page && entry.built)) return null;
  return `/workspace/${workspaceId}/settings/${page}`;
}
