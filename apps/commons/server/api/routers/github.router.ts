import {
  type GitHubConnectUrl,
  type GitHubConnectionResult,
  type GitHubLinkView,
  type GitHubRepositoryView,
  githubAddLinkInputSchema,
  githubConnectUrlInputSchema,
  githubConnectionInputSchema,
  githubDisconnectInputSchema,
  githubLinkRefInputSchema,
  githubLinksForDecisionInputSchema,
  githubLinksForTaskInputSchema,
  githubRepositoriesInputSchema,
  githubSetOptionsInputSchema,
  githubStatusInputSchema,
} from "@repo/validators/github";

import { RATES } from "../../../lib/work/limits";
import { AppError, execute } from "../../errors/app-error";
import { githubStatus } from "../../github/status";
import { createRateLimitGuard } from "../../middleware/rateLimit";
import { createTRPCRouter, protectedProcedure } from "../trpc";

function limited(routeKey: string, limit: number) {
  const guard = createRateLimitGuard({ routeKey, limit, windowSeconds: 60 });
  return protectedProcedure.use(async ({ ctx, next }) => {
    await guard(ctx.user.id, ctx.requestId);
    return next();
  });
}

// GitHub (work TDD, APIs; FRD FR-47 to FR-55, FR-60). Budgets from NFR-9:
// GitHub connect 10, link add and remove 60, link refresh 20 per member per
// minute. status is complete in row 1.
// Registered by row 1 with final inputs, budgets and output types; row 7
// replaces each notBuiltYet() with its service call and removes the helper.
async function notBuiltYet<T = never>(): Promise<T> {
  throw new AppError("SERVICE_UNAVAILABLE", "This isn't available yet.");
}

type Ok = { ok: true };

export const githubRouter = createTRPCRouter({
  status: limited("github.status", RATES.taskRead).input(githubStatusInputSchema).query(({ ctx, input }) => execute(() => githubStatus(ctx.user.id, input.workspaceId))),
  connectUrl: limited("github.connectUrl", RATES.githubConnect).input(githubConnectUrlInputSchema).mutation(() => execute<GitHubConnectUrl>(notBuiltYet)),
  connection: limited("github.connection", RATES.taskRead).input(githubConnectionInputSchema).query(() => execute<GitHubConnectionResult>(notBuiltYet)),
  setOptions: limited("github.setOptions", RATES.githubConnect).input(githubSetOptionsInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  disconnect: limited("github.disconnect", RATES.githubConnect).input(githubDisconnectInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  repositories: limited("github.repositories", RATES.taskRead).input(githubRepositoriesInputSchema).query(() => execute<GitHubRepositoryView[]>(notBuiltYet)),
  addLink: limited("github.addLink", RATES.linkChange).input(githubAddLinkInputSchema).mutation(() => execute<GitHubLinkView>(notBuiltYet)),
  removeLink: limited("github.removeLink", RATES.linkChange).input(githubLinkRefInputSchema).mutation(() => execute<Ok>(notBuiltYet)),
  refreshLink: limited("github.refreshLink", RATES.linkRefresh).input(githubLinkRefInputSchema).mutation(() => execute<GitHubLinkView>(notBuiltYet)),
  linksForTask: limited("github.linksForTask", RATES.taskRead).input(githubLinksForTaskInputSchema).query(() => execute<GitHubLinkView[]>(notBuiltYet)),
  linksForDecision: limited("github.linksForDecision", RATES.taskRead).input(githubLinksForDecisionInputSchema).query(() => execute<GitHubLinkView[]>(notBuiltYet)),
});
