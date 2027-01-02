import {
  addDomainInputSchema,
  domainInputSchema,
  saveSsoConnectionInputSchema,
  ssoGetInputSchema,
  ssoLookupInputSchema,
  ssoRequiredInputSchema,
  ssoToggleInputSchema,
} from "@repo/validators/enterprise";

import { RATES } from "../../../lib/enterprise/limits";
import { execute } from "../../errors/app-error";
import { createRateLimitGuard, createRateLimitGuardByKey, UNKNOWN_CLIENT } from "../../middleware/rateLimit";
import { clientOf } from "../../services/session.service";
import { domainService } from "../../sso/domains";
import { lookupSso } from "../../sso/flow";
import type { SsoContext } from "../../sso/owner";
import { ssoService } from "../../sso/sso.service";
import { siteOrigin } from "../../utils/site-origin";
import { buildSsoFlowCookie } from "../../utils/sso-cookies";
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

const contextOf = (ctx: { requestId: string; headers: Headers; ip: string | null }): SsoContext =>
  ({ requestId: ctx.requestId, origin: siteOrigin(ctx.headers), client: { device: clientOf(ctx.headers).device, ip: ctx.ip } });

// Domains and single sign-on (H7 TDD, APIs; FRD FR-56 to FR-63). Owner only
// (MANAGE_SECURITY), except lookup, which anyone signing in may ask and
// which answers only whether SSO is set up for the address.
export const ssoRouter = createTRPCRouter({
  get: limited("sso.get", RATES.read).input(ssoGetInputSchema)
    .query(({ ctx, input }) => execute(() => ssoService.get(ctx.user.id, input.workspaceId, contextOf(ctx)))),
  addDomain: limited("sso.change", RATES.ssoSettings).input(addDomainInputSchema)
    .mutation(({ ctx, input }) => execute(() => domainService.addDomain(ctx.user.id, input, contextOf(ctx)))),
  checkDomain: limited("sso.check", RATES.domainCheck).input(domainInputSchema)
    .mutation(({ ctx, input }) => execute(() => domainService.checkDomain(ctx.user.id, input, contextOf(ctx)))),
  removeDomain: limited("sso.change", RATES.ssoSettings).input(domainInputSchema)
    .mutation(({ ctx, input }) => execute(() => domainService.removeDomain(ctx.user.id, input, contextOf(ctx)))),
  saveConnection: limited("sso.change", RATES.ssoSettings).input(saveSsoConnectionInputSchema)
    .mutation(({ ctx, input }) => execute(() => ssoService.saveConnection(ctx.user.id, input, contextOf(ctx)))),
  removeConnection: limited("sso.change", RATES.ssoSettings).input(ssoGetInputSchema)
    .mutation(({ ctx, input }) => execute(() => ssoService.removeConnection(ctx.user.id, input.workspaceId, contextOf(ctx)))),
  // Where to send the owner's browser; the state cookie brings them back.
  startTest: limited("sso.start", RATES.ssoStart).input(ssoGetInputSchema)
    .mutation(({ ctx, input }) => execute(async () => {
      const { url, state } = await ssoService.startTest(ctx.user.id, input.workspaceId, contextOf(ctx));
      ctx.responseHeaders.append("set-cookie", buildSsoFlowCookie(state));
      return { url };
    })),
  setEnabled: limited("sso.change", RATES.ssoSettings).input(ssoToggleInputSchema)
    .mutation(({ ctx, input }) => execute(() => ssoService.setEnabled(ctx.user.id, input, contextOf(ctx)))),
  setRequired: limited("sso.change", RATES.ssoSettings).input(ssoRequiredInputSchema)
    .mutation(({ ctx, input }) => execute(() => ssoService.setRequired(ctx.user.id, input, contextOf(ctx)))),
  lookup: lookupProcedure.query(({ input }) => execute(() => lookupSso(input.email))),
});
