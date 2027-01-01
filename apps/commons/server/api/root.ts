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
// Real time (H3 TDD, APIs). Rows 2 to 9 fill the stub routers.
import { channelRouter } from "./routers/channel.router";
import { conversationRouter } from "./routers/conversation.router";
import { messageRouter } from "./routers/message.router";
import { directRouter } from "./routers/direct.router";
import { presenceRouter } from "./routers/presence.router";
import { pollRouter } from "./routers/poll.router";
import { scheduleRouter } from "./routers/schedule.router";
import { reminderRouter } from "./routers/reminder.router";
import { slashRouter } from "./routers/slash.router";
import { pushRouter } from "./routers/push.router";
// Knowledge (H4 TDD, APIs). pageDoc is complete; rows 2 to 11 fill the other stub routers.
import { pageRouter } from "./routers/page.router";
import { pageDocRouter } from "./routers/page-doc.router";
import { pageTemplateRouter } from "./routers/page-template.router";
import { pageLinkRouter } from "./routers/page-link.router";
import { pageCommentRouter } from "./routers/page-comment.router";
import { pageHistoryRouter } from "./routers/page-history.router";
import { databaseRouter } from "./routers/database.router";
import { pageVerifyRouter } from "./routers/page-verify.router";
import { meetingRouter } from "./routers/meeting.router";
import { pageTaskRouter } from "./routers/page-task.router";
// Work (H5 TDD, APIs). github.status is complete; rows 2 to 10 fill the other stub routers.
import { taskRouter } from "./routers/task.router";
import { taskCommentRouter } from "./routers/task-comment.router";
import { deliveryRouter } from "./routers/delivery.router";
import { projectRouter } from "./routers/project.router";
import { cycleRouter } from "./routers/cycle.router";
import { githubRouter } from "./routers/github.router";
import { whyRouter } from "./routers/why.router";
import { automationRouter } from "./routers/automation.router";
import { adrRouter } from "./routers/adr.router";
// Intelligence (H6 TDD, APIs). intelligence.state and intelligence.touch are complete; rows 2 to 6 fill the other stub routers.
import { intelligenceRouter } from "./routers/intelligence.router";
import { catchUpRouter } from "./routers/catch-up.router";
import { askRouter } from "./routers/ask.router";
import { draftRouter } from "./routers/draft.router";
import { decisionCheckRouter } from "./routers/decision-check.router";
// Enterprise (H7 TDD, APIs). permissions.mine and webhook.catalog are complete; rows 2 to 11 fill the other stub routers.
import { permissionsRouter } from "./routers/permissions.router";
import { teamRouter } from "./routers/team.router";
import { guestRouter } from "./routers/guest.router";
import { auditRouter } from "./routers/audit.router";
import { apiTokenRouter } from "./routers/api-token.router";
import { webhookRouter } from "./routers/webhook.router";
import { importerRouter } from "./routers/importer.router";
import { ssoRouter } from "./routers/sso.router";
import { scimRouter } from "./routers/scim.router";
import { dataControlsRouter } from "./routers/data-controls.router";
// Public Premises (TDD, APIs): stubs until A6 (premiseCurator), A7 (premise) and A10 (reasons).
import { premiseRouter } from "./routers/premise.router";
import { premiseCuratorRouter } from "./routers/premise-curator.router";
import { reasonsRouter } from "./routers/reasons.router";
import { twoStepRuleRouter } from "./routers/two-step-rule.router";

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
  channel: channelRouter,
  conversation: conversationRouter,
  message: messageRouter,
  direct: directRouter,
  presence: presenceRouter,
  poll: pollRouter,
  schedule: scheduleRouter,
  reminder: reminderRouter,
  slash: slashRouter,
  push: pushRouter,
  page: pageRouter,
  pageDoc: pageDocRouter,
  pageTemplate: pageTemplateRouter,
  pageLink: pageLinkRouter,
  pageComment: pageCommentRouter,
  pageHistory: pageHistoryRouter,
  database: databaseRouter,
  pageVerify: pageVerifyRouter,
  meeting: meetingRouter,
  pageTask: pageTaskRouter,
  task: taskRouter,
  taskComment: taskCommentRouter,
  delivery: deliveryRouter,
  project: projectRouter,
  cycle: cycleRouter,
  github: githubRouter,
  why: whyRouter,
  automation: automationRouter,
  adr: adrRouter,
  intelligence: intelligenceRouter,
  catchUp: catchUpRouter,
  ask: askRouter,
  draft: draftRouter,
  decisionCheck: decisionCheckRouter,
  permissions: permissionsRouter,
  team: teamRouter,
  guest: guestRouter,
  audit: auditRouter,
  apiToken: apiTokenRouter,
  webhook: webhookRouter,
  importer: importerRouter,
  sso: ssoRouter,
  twoStepRule: twoStepRuleRouter,
  scim: scimRouter,
  dataControls: dataControlsRouter,
  premise: premiseRouter,
  premiseCurator: premiseCuratorRouter,
  reasons: reasonsRouter,
});

export type AppRouter = typeof appRouter;
