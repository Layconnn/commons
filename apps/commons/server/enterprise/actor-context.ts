import { AsyncLocalStorage } from "node:async_hooks";

import type { ActionVia } from "../../app/generated/prisma/client";

// How an action was made (H7 TDD, Foundation; FRD FR-3, NFR-14). The REST
// API, SCIM, imports, H5 automations and the sweeps run their work inside
// runWithVia; recordActivity and recordAudit read currentVia() and store it,
// so no service signature changes. Outside any context an action is APP.

export type ViaContext = {
  via: ActionVia;
  // The token, import or rule id.
  viaRef?: string | null;
  // The token name, "Notion import", the rule name.
  viaLabel?: string | null;
};

const storage = new AsyncLocalStorage<ViaContext>();

const APP: ViaContext = { via: "APP", viaRef: null, viaLabel: null };

// Nested calls keep the outer value: an automation an API write triggers is
// still "via API", and a sweep's inner steps stay "via SYSTEM".
export function runWithVia<T>(context: ViaContext, work: () => T): T {
  const outer = storage.getStore();
  if (outer) return work();
  return storage.run({ via: context.via, viaRef: context.viaRef ?? null, viaLabel: context.viaLabel ?? null }, work);
}

export function currentVia(): Required<ViaContext> {
  const context = storage.getStore() ?? APP;
  return { via: context.via, viaRef: context.viaRef ?? null, viaLabel: context.viaLabel ?? null };
}
