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
import { execute } from "../../errors/app-error";
import { githubStatus } from "../../github/status";
import { githubService } from "../../services/github.service";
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
// minute. Connecting, options and disconnecting are for managers; links for
// every member (github.service.ts checks both).
export const githubRouter = createTRPCRouter({
  status: limited("github.status", RATES.taskRead).input(githubStatusInputSchema).query(({ ctx, input }) => execute(() => githubStatus(ctx.user.id, input.workspaceId))),
  connectUrl: limited("github.connectUrl", RATES.githubConnect).input(githubConnectUrlInputSchema)
    .mutation(({ ctx, input }) => execute<GitHubConnectUrl>(() => githubService.connectUrl(ctx.user.id, input.workspaceId))),
  connection: limited("github.connection", RATES.taskRead).input(githubConnectionInputSchema)
    .query(({ ctx, input }) => execute<GitHubConnectionResult>(() => githubService.connection(ctx.user.id, input.workspaceId))),
  setOptions: limited("github.setOptions", RATES.githubConnect).input(githubSetOptionsInputSchema)
    .mutation(({ ctx, input }) => execute(() => githubService.setOptions(ctx.user.id, input))),
  disconnect: limited("github.disconnect", RATES.githubConnect).input(githubDisconnectInputSchema)
    .mutation(({ ctx, input }) => execute(() => githubService.disconnect(ctx.user.id, input))),
  repositories: limited("github.repositories", RATES.taskRead).input(githubRepositoriesInputSchema)
    .query(({ ctx, input }) => execute<GitHubRepositoryView[]>(() => githubService.repositories(ctx.user.id, input.workspaceId))),
  addLink: limited("github.addLink", RATES.linkChange).input(githubAddLinkInputSchema)
    .mutation(({ ctx, input }) => execute<GitHubLinkView>(() => githubService.addLink(ctx.user.id, input))),
  removeLink: limited("github.removeLink", RATES.linkChange).input(githubLinkRefInputSchema)
    .mutation(({ ctx, input }) => execute(() => githubService.removeLink(ctx.user.id, input))),
  refreshLink: limited("github.refreshLink", RATES.linkRefresh).input(githubLinkRefInputSchema)
    .mutation(({ ctx, input }) => execute<GitHubLinkView>(() => githubService.refreshLink(ctx.user.id, input))),
  linksForTask: limited("github.linksForTask", RATES.taskRead).input(githubLinksForTaskInputSchema)
    .query(({ ctx, input }) => execute<GitHubLinkView[]>(() => githubService.linksForTask(ctx.user.id, input))),
  linksForDecision: limited("github.linksForDecision", RATES.taskRead).input(githubLinksForDecisionInputSchema)
    .query(({ ctx, input }) => execute<GitHubLinkView[]>(() => githubService.linksForDecision(ctx.user.id, input))),
});
