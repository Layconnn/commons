import { initTRPC, TRPCError } from "@trpc/server";
import { ipAddress } from "@vercel/functions";
import superjson from "superjson";

import { toTRPCError } from "../errors/app-error";
import {
  isCookieAuth,
  resolveAuthenticatedUser,
  resolveRequestId,
  signAccessToken,
  trackAuthFailure,
} from "../middleware/auth";
import { CsrfRefusal, requireCsrfToken } from "../middleware/csrf";
import { buildAccessTokenCookie } from "../utils/auth-cookies";
import { sessionService } from "../services/session.service";
import { emitPersonalChange } from "../live/personal";
import { withLiveChanges } from "../live/publish";
import { aiStateFromCause } from "../ai/errors";
import { heldWorkspaces, runWithViewer, twoStepNeededMessage, TwoStepNeeded } from "../two-step/context";
import { heldWorkspacesOf } from "../two-step/requirement";

export type RequestUser = {
  id: string;
  // The signed-in session, when the request carries one (settings PRD, FR-9).
  sessionId?: string;
};

export type TRPCContext = {
  user: RequestUser | null;
  requestId: string;
  headers: Headers;
  requestMethod: string | null;
  ip: string | null;
  responseHeaders: Headers;
};

// On Vercel, its edge sets the caller's address and replaces anything the
// caller sent. Elsewhere (local runs, CI) the forwarding headers are all there is.
export function resolveClientIp(headers: Headers): string | null {
  if (process.env.VERCEL) return ipAddress(headers) ?? null;

  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() ?? null;
  }

  const realIp = headers.get("x-real-ip");
  if (realIp) {
    return realIp.trim();
  }

  return null;
}

export async function createTRPCContext(opts: {
  headers: Headers;
  request: Request;
}): Promise<TRPCContext> {
  const requestId = resolveRequestId(opts.headers);
  const authenticated = await resolveAuthenticatedUser(opts.headers);
  const responseHeaders = new Headers();

  // The session cookie authenticated a request whose access token was missing or
  // stale: issue a fresh access token so later requests skip the fallback.
  if (authenticated?.via === "session" && authenticated.sessionId) {
    responseHeaders.append(
      "set-cookie",
      buildAccessTokenCookie(signAccessToken(authenticated.id, authenticated.sessionId)),
    );
  }

  // Last active for Settings > Sessions, at most every 10 minutes.
  if (authenticated?.sessionId) {
    await sessionService.touch(authenticated.id, authenticated.sessionId, opts.headers).catch(() => undefined);
  }

  return {
    user: authenticated ? { id: authenticated.id, sessionId: authenticated.sessionId } : null,
    requestId,
    headers: opts.headers,
    requestMethod: opts.request.method,
    ip: resolveClientIp(opts.headers),
    responseHeaders,
  };
}

// heldWorkspace "allow": a person may call it for a workspace that waits for
// their two-step sign-in, such as leaving it.
type ProcedureMeta = { heldWorkspace?: "allow" };

const t = initTRPC.context<TRPCContext>().meta<ProcedureMeta>().create({
  transformer: superjson,
  // An AI refusal carries its state (H6 FRD, FR-1): the client shows the exact
  // state, such as which limit was reached, never anything else of the cause.
  // A call refused for its CSRF token says so (#530): the client may repeat it.
  errorFormatter({ shape, error }) {
    // A workspace waiting for the person's two-step sign-in (H7 FR-82) names itself.
    const twoStep = error.cause instanceof TwoStepNeeded ? { workspaceId: error.cause.workspaceId, name: error.cause.workspaceName } : null;
    return { ...shape, data: { ...shape.data, aiState: aiStateFromCause(error.cause) ?? null, csrfRefused: error.cause instanceof CsrfRefusal, twoStep } };
  },
});

// Live updates (live updates TDD, FR-1): a mutation's change notices are
// published only if the mutation succeeded, so rolled-back work stays silent.
const liveChanges = t.middleware(({ type, path, ctx, next }) => {
  if (type !== "mutation") return next();
  return withLiveChanges(async () => {
    const result = await next();
    if (result.ok && ctx.user) await emitPersonalChange(path, ctx.user.id);
    return result;
  }, (result) => result.ok);
});

// Required two-step (H7 TDD; FRD FR-82, FR-84). The membership helpers treat
// the caller as a non-member of each workspace that holds them back; a call
// that names such a workspace is refused here, so the client can say why.
// Calls that arrive together in a batch share one read; it is never kept.
const reads = new WeakMap<Headers, Promise<Map<string, string>>>();
function heldOnce(headers: Headers, user: RequestUser): Promise<Map<string, string>> {
  const running = reads.get(headers);
  if (running) return running;
  const reading = heldWorkspacesOf(user.id, user.sessionId).finally(() => reads.delete(headers));
  reads.set(headers, reading);
  return reading;
}

const requiredTwoStep = t.middleware(async ({ ctx, meta, getRawInput, next }) => {
  const { user } = ctx;
  if (!user || meta?.heldWorkspace === "allow") return next();
  const held = await heldOnce(ctx.headers, user);
  return runWithViewer({ userId: user.id, held }, async () => {
    if (held.size) {
      const input = await getRawInput();
      const named = input && typeof input === "object" && "workspaceId" in input ? input.workspaceId : null;
      const name = typeof named === "string" ? heldWorkspaces(user.id).get(named) : undefined;
      if (typeof named === "string" && name !== undefined) {
        throw new TRPCError({ code: "FORBIDDEN", message: twoStepNeededMessage(name), cause: new TwoStepNeeded(named, name) });
      }
    }
    return next();
  });
});

export const createTRPCRouter = t.router;
export const publicProcedure = t.procedure.use(liveChanges).use(requiredTwoStep);
export const protectedProcedure = publicProcedure.use(async ({ ctx, next }) => {
  if (!ctx.user) {
    await trackAuthFailure(ctx.requestId, undefined, "missing_or_invalid_auth_credentials");
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Authentication required.",
    });
  }

  if (isCookieAuth(ctx.headers)) {
    try {
      requireCsrfToken(ctx.headers, ctx.requestMethod);
    } catch (error) {
      throw toTRPCError(error);
    }
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});
