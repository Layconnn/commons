import {
  changePasswordInputSchema,
  completeProviderSignUpInputSchema,
  connectWithPasswordInputSchema,
  currentUserSchema,
  loginInputSchema,
  logoutInputSchema,
  providerStartInputSchema,
  providerTwoStepInputSchema,
  registerInputSchema,
  usernameAvailableInputSchema,
  verifyTwoStepInputSchema,
} from "@repo/validators/auth";

import { AppError, execute, toTRPCError } from "../../errors/app-error";
import { env } from "../../env";
import { getSessionCookieToken, isCookieAuth } from "../../middleware/auth";
import { parseCookies } from "../../middleware/cookies";
import { requireCsrfToken } from "../../middleware/csrf";
import { oauthService } from "../../services/oauth.service";
import { PENDING_COOKIE, buildFlowCookie, buildPendingCookie, clearPendingCookie } from "../../utils/oauth-cookies";
import { createRateLimitGuardByKey, UNKNOWN_CLIENT } from "../../middleware/rateLimit";
import { authService } from "../../services/auth.service";
import { profileService } from "../../services/profile.service";
import { buildAuthCookies, buildLogoutCookies } from "../../utils/auth-cookies";
import { clientOf } from "../../services/session.service";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../trpc";

const loginRateLimit = createRateLimitGuardByKey({
  routeKey: "auth.login",
  limit: 5,
  windowSeconds: 60,
});

// Five codes per challenge, and at most ten tries a minute from one address.
const verifyTwoStepRateLimit = createRateLimitGuardByKey({
  routeKey: "auth.verifyTwoStep",
  limit: 10,
  windowSeconds: 60,
});

// Google and GitHub sign-in (Google and GitHub sign-in FRD, FR-25).
const providerStartRateLimit = createRateLimitGuardByKey({
  routeKey: "auth.providerStart",
  limit: 20,
  windowSeconds: 60,
});

// Creating an account from a provider (FR-3) and checking usernames for it.
const providerSignUpRateLimit = createRateLimitGuardByKey({
  routeKey: "auth.completeProviderSignUp",
  limit: 10,
  windowSeconds: 60,
});
// The password on "You already have an account" (FR-25): ten a minute.
const connectWithPasswordRateLimit = createRateLimitGuardByKey({
  routeKey: "auth.connectWithPassword",
  limit: 10,
  windowSeconds: 60,
});
const providerUsernameRateLimit = createRateLimitGuardByKey({
  routeKey: "auth.providerUsernameAvailable",
  limit: 60,
  windowSeconds: 60,
});

const registerRateLimit = createRateLimitGuardByKey({
  routeKey: "auth.register",
  limit: 5,
  windowSeconds: 600,
});

// Each attempt checks the current password, so a stolen session can't use
// it to guess: five tries per user per ten minutes (#176).
const changePasswordRateLimit = createRateLimitGuardByKey({
  routeKey: "auth.changePassword",
  limit: 5,
  windowSeconds: 600,
});

const loginProcedure = publicProcedure.use(async ({ ctx, next }) => {
  const ip = ctx.ip ?? UNKNOWN_CLIENT;
  await loginRateLimit(ip, ctx.requestId);
  return next();
});

const registerProcedure = publicProcedure.use(async ({ ctx, next }) => {
  const ip = ctx.ip ?? UNKNOWN_CLIENT;
  await registerRateLimit(ip, ctx.requestId);
  return next();
});

// The site's own address, for the provider's return URL (it must match the one
// registered at Google and GitHub).
function siteOrigin(headers: Headers): string {
  if (env.NEXT_PUBLIC_APP_URL) return env.NEXT_PUBLIC_APP_URL;
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "localhost:3000";
  const proto = headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

const pendingId = (headers: Headers) => parseCookies(headers.get("cookie"))[PENDING_COOKIE] ?? null;

function appendSetCookies(headers: Headers, cookies: string[]): void {
  for (const cookie of cookies) {
    headers.append("set-cookie", cookie);
  }
}

export const authRouter = createTRPCRouter({
  me: protectedProcedure.output(currentUserSchema).query(({ ctx }) =>
    execute(() => authService.getCurrentUser(ctx.user.id)),
  ),

  register: registerProcedure.input(registerInputSchema).mutation(({ ctx, input }) =>
    execute(async () => {
      const result = await authService.register(input, { requestId: ctx.requestId, client: clientOf(ctx.headers) });
      appendSetCookies(ctx.responseHeaders, buildAuthCookies(result));
      return {
        success: true as const,
        csrfToken: result.csrfToken,
        expiresInSeconds: result.expiresInSeconds,
      };
    }),
  ),

  login: loginProcedure.input(loginInputSchema).mutation(({ ctx, input }) =>
    execute(async () => {
      const result = await authService.login(input, { requestId: ctx.requestId, client: clientOf(ctx.headers) });
      if ("challengeToken" in result) {
        return { success: false as const, twoStep: true as const, challengeToken: result.challengeToken };
      }
      appendSetCookies(ctx.responseHeaders, buildAuthCookies(result));
      return {
        success: true as const,
        twoStep: false as const,
        csrfToken: result.csrfToken,
        expiresInSeconds: result.expiresInSeconds,
      };
    }),
  ),

  verifyTwoStep: publicProcedure
    .use(async ({ ctx, next }) => {
      await verifyTwoStepRateLimit(ctx.ip ?? UNKNOWN_CLIENT, ctx.requestId);
      return next();
    })
    .input(verifyTwoStepInputSchema)
    .mutation(({ ctx, input }) =>
      execute(async () => {
        const result = await authService.verifyTwoStep(input, { requestId: ctx.requestId, client: clientOf(ctx.headers) });
        appendSetCookies(ctx.responseHeaders, buildAuthCookies(result));
        return {
          success: true as const,
          twoStep: false as const,
          csrfToken: result.csrfToken,
          expiresInSeconds: result.expiresInSeconds,
        };
      }),
    ),

  // Which providers are set up here (FR-1); their buttons show only then.
  providers: publicProcedure.query(() => oauthService.providers()),

  // Starts a Google or GitHub flow and returns where to send the browser. Signing
  // in is public; connecting and confirming need the session and CSRF.
  providerStart: publicProcedure
    .use(async ({ ctx, next }) => {
      await providerStartRateLimit(ctx.ip ?? UNKNOWN_CLIENT, ctx.requestId);
      return next();
    })
    .input(providerStartInputSchema)
    .mutation(({ ctx, input }) =>
      execute(async () => {
        if (input.intent !== "signin") {
          if (!ctx.user) throw new AppError("UNAUTHORIZED", "Authentication required.");
          if (isCookieAuth(ctx.headers)) {
            try {
              requireCsrfToken(ctx.headers, ctx.requestMethod);
            } catch (error) {
              throw toTRPCError(error);
            }
          }
        }
        const { url, state } = await oauthService.start({ ...input, origin: siteOrigin(ctx.headers), user: ctx.user });
        ctx.responseHeaders.append("set-cookie", buildFlowCookie(state));
        return { url };
      }),
    ),

  // The step still to finish after a provider: choose a username, connect, or
  // a two-step code. NOT_FOUND once it has expired (FRD F9.6).
  providerPending: publicProcedure.query(({ ctx }) => execute(() => oauthService.view(pendingId(ctx.headers)))),

  // Availability as the person types on "Choose your username" (FR-4). Only
  // while a sign-up is waiting, so it is no open lookup.
  providerUsernameAvailable: publicProcedure
    .use(async ({ ctx, next }) => {
      await providerUsernameRateLimit(ctx.ip ?? UNKNOWN_CLIENT, ctx.requestId);
      return next();
    })
    .input(usernameAvailableInputSchema)
    .query(({ ctx, input }) =>
      execute(async () => {
        const pending = await oauthService.pending(pendingId(ctx.headers));
        if (pending.kind !== "signup") throw new AppError("BAD_REQUEST", "There is no sign-up waiting.");
        return profileService.usernameAvailable("", input);
      }),
    ),

  // "Create account" on Choose your username (FR-3, FR-5).
  completeProviderSignUp: publicProcedure
    .use(async ({ ctx, next }) => {
      await providerSignUpRateLimit(ctx.ip ?? UNKNOWN_CLIENT, ctx.requestId);
      return next();
    })
    .input(completeProviderSignUpInputSchema)
    .mutation(({ ctx, input }) =>
      execute(async () => {
        const { tokens, to } = await oauthService.completeSignUp(pendingId(ctx.headers), input, clientOf(ctx.headers));
        appendSetCookies(ctx.responseHeaders, [...buildAuthCookies(tokens), clearPendingCookie()]);
        return { success: true as const, csrfToken: tokens.csrfToken, expiresInSeconds: tokens.expiresInSeconds, next: to };
      }),
    ),

  // "You already have an account" (F3, FR-9): the password, then the code
  // step if two-step is on, then the identity is connected and you're in.
  connectWithPassword: publicProcedure
    .use(async ({ ctx, next }) => {
      await connectWithPasswordRateLimit(ctx.ip ?? UNKNOWN_CLIENT, ctx.requestId);
      return next();
    })
    .input(connectWithPasswordInputSchema)
    .mutation(({ ctx, input }) =>
      execute(async () => {
        const result = await oauthService.connectWithPassword(pendingId(ctx.headers), input.password, clientOf(ctx.headers), ctx.requestId);
        if ("twoStep" in result) {
          ctx.responseHeaders.append("set-cookie", buildPendingCookie(result.pendingId));
          return { success: false as const, twoStep: true as const };
        }
        appendSetCookies(ctx.responseHeaders, [...buildAuthCookies(result.tokens), clearPendingCookie()]);
        return { success: true as const, twoStep: false as const, csrfToken: result.tokens.csrfToken, expiresInSeconds: result.tokens.expiresInSeconds, next: result.to, connected: result.connected };
      }),
    ),

  // The code step after a provider sign-in, when two-step is on (FR-7).
  providerTwoStep: publicProcedure
    .use(async ({ ctx, next }) => {
      await verifyTwoStepRateLimit(ctx.ip ?? UNKNOWN_CLIENT, ctx.requestId);
      return next();
    })
    .input(providerTwoStepInputSchema)
    .mutation(({ ctx, input }) =>
      execute(async () => {
        const { tokens, to, connected } = await oauthService.twoStep(pendingId(ctx.headers), input.code, clientOf(ctx.headers));
        appendSetCookies(ctx.responseHeaders, [...buildAuthCookies(tokens), clearPendingCookie()]);
        return { success: true as const, csrfToken: tokens.csrfToken, expiresInSeconds: tokens.expiresInSeconds, next: to, connected: connected ?? null };
      }),
    ),

  logout: protectedProcedure.input(logoutInputSchema).mutation(({ ctx, input }) =>
    execute(async () => {
      const sessionToken = input.sessionToken ?? getSessionCookieToken(ctx.headers);
      const result = await authService.logout(sessionToken, ctx.user, clientOf(ctx.headers));
      appendSetCookies(ctx.responseHeaders, buildLogoutCookies());
      return result;
    }),
  ),

  // Rate limited: each attempt checks the current password (#176).
  changePassword: protectedProcedure
    .use(async ({ ctx, next }) => {
      await changePasswordRateLimit(ctx.user.id, ctx.requestId);
      return next();
    })
    .input(changePasswordInputSchema)
    .mutation(({ ctx, input }) =>
      execute(() =>
        authService.changePassword(ctx.user.id, input, {
          requestId: ctx.requestId,
          sessionToken: getSessionCookieToken(ctx.headers),
          sessionId: ctx.user.sessionId,
          client: clientOf(ctx.headers),
        }),
      ),
    ),
});
