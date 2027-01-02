import type { ApiScope } from "@repo/validators/enterprise";

// What each API scope lets a token do (H7 FR-32, FR-33), in the same words in
// the token dialogs, on the developers page and in the OpenAPI document.
export const API_SCOPE_LABELS: Readonly<Record<ApiScope, string>> = {
  read: "Read",
  "discussions:write": "Write discussions",
  "decisions:write": "Propose decisions",
  "audit:read": "Read the audit log",
};

export const API_SCOPE_DESCRIPTIONS: Readonly<Record<ApiScope, string>> = {
  read: "Read decisions, discussions, pages, tasks, people and activity.",
  "discussions:write": "Start discussions and reply as the token's person.",
  "decisions:write": "Propose decisions as the token's person. Finalizing stays in Commons.",
  "audit:read": "Read the audit log: activity and admin events.",
};
