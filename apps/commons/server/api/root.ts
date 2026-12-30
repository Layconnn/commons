import { createTRPCRouter } from "./trpc";
import { authRouter } from "./routers/auth.router";
import { commentRouter } from "./routers/comment.router";
import { discussionRouter } from "./routers/discussion.router";
import { activityRouter } from "./routers/activity.router";
import { searchRouter } from "./routers/search.router";
import { homeRouter } from "./routers/home.router";
import { decisionRouter } from "./routers/decision.router";
import { decisionReviewRouter } from "./routers/decision-review.router";
import { reactionRouter } from "./routers/reaction.router";
import { followRouter } from "./routers/follow.router";
import { pinRouter } from "./routers/pin.router";
import { savedRouter } from "./routers/saved.router";
import { digestRouter } from "./routers/digest.router";
import { attachmentRouter } from "./routers/attachment.router";
import { inviteRouter } from "./routers/invite.router";
import { notificationRouter } from "./routers/notification.router";
import { preferencesRouter } from "./routers/preferences.router";
import { profileRouter } from "./routers/profile.router";
import { securityRouter } from "./routers/security.router";
import { workspaceRouter } from "./routers/workspace.router";
import { liveRouter } from "./routers/live.router";
// Signature depth (H2 TDD, APIs). Rows 3 to 8 fill the stub routers.
import { decisionDetailsRouter } from "./routers/decision-details.router";
import { questionRouter } from "./routers/question.router";
import { dissentRouter } from "./routers/dissent.router";
import { followThroughRouter } from "./routers/follow-through.router";
import { decisionLinkRouter } from "./routers/decision-link.router";
import { decisionInsightsRouter } from "./routers/decision-insights.router";
import { savedViewRouter } from "./routers/saved-view.router";

export const appRouter = createTRPCRouter({
  auth: authRouter,
  profile: profileRouter,
  preferences: preferencesRouter,
  security: securityRouter,
  workspace: workspaceRouter,
  live: liveRouter,
  discussion: discussionRouter,
  decision: decisionRouter,
  decisionReview: decisionReviewRouter,
  reaction: reactionRouter,
  follow: followRouter,
  pin: pinRouter,
  saved: savedRouter,
  digest: digestRouter,
  attachment: attachmentRouter,
  invite: inviteRouter,
  comment: commentRouter,
  notification: notificationRouter,
  activity: activityRouter,
  search: searchRouter,
  home: homeRouter,
  decisionDetails: decisionDetailsRouter,
  question: questionRouter,
  dissent: dissentRouter,
  followThrough: followThroughRouter,
  decisionLink: decisionLinkRouter,
  decisionInsights: decisionInsightsRouter,
  savedView: savedViewRouter,
});

export type AppRouter = typeof appRouter;
