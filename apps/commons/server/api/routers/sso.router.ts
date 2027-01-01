import {
  addDomainInputSchema,
  domainInputSchema,
  saveSsoConnectionInputSchema,
  ssoGetInputSchema,
  ssoLookupInputSchema,
  ssoRequiredInputSchema,
  ssoToggleInputSchema,
  type DomainView,
  type SsoView,
} from "@repo/validators/enterprise";

import { RATES } from "../../../lib/enterprise/limits";
import { AppError, execute } from "../../errors/app-error";
import { createRateLimitGuard, createRateLimitGuardByKey, UNKNOWN_CLIENT } from "../../middleware/rateLimit";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// Asked before signing in: counted per address and per email (NFR-9).
const lookupByAddress = createRateLimitGuardByKey({ routeKey: "sso.lookup", limit: RATES.ssoStart, windowSeconds: 60 });
const lookupByEmail = createRateLimitGuardByKey({ routeKey: "sso.lookup.email", limit: RATES.ssoStart, windowSeconds: 60 });
const lookupProcedure = publicProcedure.input(ssoLookupInputSchema).use(async ({ ctx, input, next }) => {
  await lookupByAddress(ctx.ip ?? UNKNOWN_CLIENT, ctx.requestId);
  await lookupByEmail(input.email, ctx.requestId);
  return next();
});

// Domains and single sign-on (H7 TDD, APIs; FRD FR-56 to FR-63). Owner only
// (MANAGE_SECURITY), except lookup, which anyone signing in may ask.
// Registered by row 1 with final inputs, budgets and output types; row 9
// replaces each notBuiltYet with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

export const ssoRouter = createTRPCRouter({
  get: limited("sso.get", RATES.read).input(ssoGetInputSchema).query(() => execute<SsoView>(notBuiltYet)),
  addDomain: limited("sso.change", RATES.ssoSettings).input(addDomainInputSchema).mutation(() => execute<DomainView>(notBuiltYet)),
  checkDomain: limited("sso.check", RATES.domainCheck).input(domainInputSchema).mutation(() => execute<DomainView>(notBuiltYet)),
  removeDomain: limited("sso.change", RATES.ssoSettings).input(domainInputSchema).mutation(() => execute<{ success: true }>(notBuiltYet)),
  saveConnection: limited("sso.change", RATES.ssoSettings).input(saveSsoConnectionInputSchema).mutation(() => execute<SsoView>(notBuiltYet)),
  removeConnection: limited("sso.change", RATES.ssoSettings).input(ssoGetInputSchema).mutation(() => execute<SsoView>(notBuiltYet)),
  startTest: limited("sso.start", RATES.ssoStart).input(ssoGetInputSchema).mutation(() => execute<{ url: string }>(notBuiltYet)),
  setEnabled: limited("sso.change", RATES.ssoSettings).input(ssoToggleInputSchema).mutation(() => execute<SsoView>(notBuiltYet)),
  setRequired: limited("sso.change", RATES.ssoSettings).input(ssoRequiredInputSchema).mutation(() => execute<SsoView>(notBuiltYet)),
  lookup: lookupProcedure.query(() => execute<{ sso: boolean }>(notBuiltYet)),
});
