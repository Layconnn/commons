import type { Metadata } from "next";
import Link from "next/link";

import { LegalPage, type LegalSection } from "@/components/marketing/LegalPage";

export const metadata: Metadata = {
  title: "Privacy | Commons",
  description: "What Commons collects, where it is stored, how long it is kept, and how to export or delete it.",
};

// Privacy (landing pages PRD, FR-10). Matches the schema (User, UserSession,
// SecurityEvent), auth-cookies.ts, lib/theme.ts and server/env.ts providers.
// "How AI uses your data" matches server/ai (eligible.ts, run.ts, usage.ts,
// cache.ts) and lib/ai/disclosure.ts (intelligence FRD, FR-51). What a
// workspace's admins see and set matches server/audit, server/sso and
// server/scim (enterprise FRD, FR-79, FR-80).
const SECTIONS: LegalSection[] = [
  {
    id: "collect", title: "What we collect",
    body: <>
      <p><strong>Your account:</strong> your email address, username, name, an optional profile photo, and a hash of your password (never the password itself). If you turn on two-step sign-in, an encrypted authenticator secret and hashed recovery codes.</p>
      <p><strong>What you write:</strong> discussions, replies, decisions, reviews, channel and direct messages, polls and your votes, scheduled messages and reminders, pages, page comments and databases, tasks, task comments, projects and automation rules, reactions, files you attach, items you save, and the edit history of each. When a decision relies on a public fact that is no longer true, your answer about it and your note.</p>
      <p><strong>Sign-in records:</strong> for each session, the device and browser name and your approximate country (from your connection), with sign-in and last-seen times. A security log of sign-ins and account changes.</p>
      <p><strong>AI use:</strong> when a workspace turns AI on, a count of each request (which feature, when, how many sources and how long it took, never the question or the answer), the ratings you give answers, and when you were last active in each workspace, so Catch me up knows what is new.</p>
      <p><strong>In a workspace:</strong> the teams you are in, what you were given permission to do, and what was shared with you as a guest. If your company signs you in or adds you through its directory, the identifier, name and email it sends. For API tokens, a hash, the name and when each was last used. An audit log that the workspace&rsquo;s admins can read says who changed access, tokens, sign-in or data settings, and who signed in through the company, with the time, device name and IP address.</p>
      <p><strong>Settings:</strong> your notification choices, digest hour and time zone, appearance preferences, your AI choices, your status, do not disturb and quiet hours. For each device where you turn on push notifications, its push address and a label such as &ldquo;Chrome on Windows&rdquo;.</p>
      <p>We do not use advertising, analytics trackers or third-party cookies, and we do not sell or share your data for marketing.</p>
    </>,
  },
  {
    id: "where", title: "Where it is stored",
    body: <>
      <p>Commons runs on services that store or carry data on our behalf:</p>
      <ul>
        <li><strong>Vercel</strong> hosts the application.</li>
        <li><strong>Neon</strong> (PostgreSQL) holds your account, content and records.</li>
        <li><strong>Upstash</strong> (Redis) holds short-lived data such as rate-limit counters, caches and who is online. When its QStash service is switched on, it calls Commons when a scheduled message or reminder is due, carrying only an id.</li>
        <li><strong>Cloudflare R2</strong> holds files and profile photos in a private bucket.</li>
        <li><strong>Resend</strong> sends email: email-change codes and notices, and the daily digest.</li>
        <li><strong>Ably</strong> carries live-update signals to open pages. They name what changed by id only (for example &ldquo;a reply in discussion 123&rdquo;), never the content, which your browser then loads from Commons. While you have a page open, its edits and cursors also travel through Ably, encrypted with a key for that page that only Commons and the page&rsquo;s readers hold. It also shows teammates whether you are online.</li>
        <li><strong>Browser push services</strong> (from Google, Apple, Mozilla or Microsoft, depending on your browser) deliver push notifications to the devices where you turn them on. Each one is encrypted so the push service cannot read it, and with previews off it carries no message text.</li>
        <li><strong>GitHub</strong>, when a workspace connects the Commons GitHub App, sends Commons events about pull requests, issues and commits in the repositories it chose. Commons keeps their number, title, state, branch and the author&rsquo;s GitHub login, never their description or code. It writes to GitHub only when the workspace asks: a &ldquo;Why is this here?&rdquo; comment on a pull request (the task and decision, never the rationale) or a pull request that publishes its ADRs.</li>
        <li><strong>Your workspace&rsquo;s own systems</strong>, when its admins connect them: webhooks send names, titles and links about what changed, never message text, emails or anything private, and the company&rsquo;s identity provider signs people in. What those systems do with it is the company&rsquo;s responsibility.</li>
        <li><strong>Google&rsquo;s Gemini API</strong>, only in workspaces where a manager turned AI on, receives the text needed to answer a request. See <a href="#ai">How AI uses your data</a>.</li>
        <li><strong>Sentry</strong>, when error reporting is on, receives technical details of errors so we can fix them.</li>
      </ul>
    </>,
  },
  {
    id: "ai", title: "How AI uses your data",
    body: <>
      <p>AI in Commons (Catch me up, Ask, Draft a decision, duplicate and contradiction checks, and the &ldquo;In brief&rdquo; part of the daily digest) is off in every workspace until a manager turns it on, after reading what is sent and to whom. Anyone can hide it for themselves in Settings.</p>
      <ul>
        <li><strong>What is sent:</strong> only the items needed for one request that the person asking can read, with their question or draft, and fixed instructions. On Commons&rsquo; current terms, never private channels, direct messages or private pages. The digest summary uses only what every member of the workspace can read. Email addresses, passwords and other workspaces&rsquo; content are never sent.</li>
        <li><strong>To whom, and under which terms:</strong> Google&rsquo;s Gemini API, on Google&rsquo;s free tier. On that tier Google may use what is sent to improve its products, and people at Google may read it. If Commons moves to Google&rsquo;s paid tier, Google stops using it that way, managers are asked to accept the new terms, and this notice will say so.</li>
        <li><strong>What Commons keeps:</strong> answers are saved briefly so the same question is not sent twice (15 minutes for answers and drafts, up to 6 hours for a brief, 2 days for the digest summary), then deleted. Duplicate and contradiction results stay on the decisions they compare, which every member can read. The usage log keeps counts for 90 days. Questions, prompts and answers never go to our logs or error reports, and Commons never trains a model on your data.</li>
        <li><strong>When access changes:</strong> leaving a workspace deletes your saved answers there; turning AI off deletes every saved answer in the workspace; a saved answer checks again that you can still open each source before it is shown.</li>
      </ul>
    </>,
  },
  {
    id: "browser", title: "Cookies and your browser",
    body: <>
      <p>Two cookies keep you signed in. They are HTTP-only, so scripts cannot read them, and they are only sent to Commons.</p>
      <p>Your browser also remembers your theme, motion and density choices in local storage, so pages look right before they load. If you install Commons, a service worker also keeps the app&rsquo;s static files and an offline page. Nothing else is stored in your browser.</p>
    </>,
  },
  {
    id: "keep", title: "How long we keep it",
    body: <>
      <ul>
        <li>The security log keeps 90 days of events, and the AI usage log 90 days of counts.</li>
        <li>Messages are kept until someone deletes them, unless the workspace&rsquo;s owner sets a period (30 days to two years) after which they are deleted; messages a decision came from stay. Admin events in the audit log are kept for one or two years, webhook deliveries for 30 days, and a workspace export for 7 days.</li>
        <li>Files that were uploaded but never attached are removed by a daily clean-up.</li>
        <li>When you close your account, you have 30 days to change your mind. After that, your personal data is erased; what you wrote stays for your teammates, credited to &ldquo;Former member&rdquo;. Your scheduled messages, reminders and push devices are deleted, and your poll votes still count without naming you. Pages you created and your page comments stay, credited to &ldquo;Former member&rdquo;; your private pages are deleted, and mentions of you in pages read &ldquo;Former member&rdquo;. Your tasks, task comments, projects and automation rules stay, credited to &ldquo;Former member&rdquo;; you stop being anyone&rsquo;s assignee or a project&rsquo;s lead, mentions of you in tasks read &ldquo;@Former member&rdquo;, and GitHub links keep the GitHub login without naming you. Your saved AI answers and visit times are deleted; AI usage counts and your ratings stay as numbers without naming you, and decisions you proposed from a draft stay marked AI-assisted. Your API tokens, company sign-in links, team places, permissions and guest access are deleted; teams, webhooks and imports you set up keep working, and admin events stay without your name, device or address, credited to &ldquo;Former member&rdquo;. Your answers about public facts stay on their decisions, credited to &ldquo;Former member&rdquo;; if you looked after public facts, the facts and their history stay without your name.</li>
      </ul>
    </>,
  },
  {
    id: "control", title: "Your choices",
    body: <>
      <p>From Settings you can:</p>
      <ul>
        <li>download everything about your account as a JSON file, with your pages in Markdown, your databases as CSV, your tasks, projects and rules, and your AI choices, ratings and monthly usage counts, and your teams, guest access, API tokens (never the secret), company sign-in links, imports and admin actions, and your answers about public facts;</li>
        <li>hide every AI feature for yourself, or leave the AI summary out of your digest;</li>
        <li>see and sign out your sessions, and read your security log;</li>
        <li>choose which notifications and emails you get, or stop the digest entirely;</li>
        <li>create and revoke your API tokens;</li>
        <li>change your email address, or close your account.</li>
      </ul>
    </>,
  },
  {
    id: "contact", title: "Contact",
    body: <p>Questions about your data: open an issue on <a href="https://github.com/Layconnn/commons/issues">GitHub</a>, or for anything sensitive, report it privately as described on the <Link href="/security">Security</Link> page. If this notice changes in a way that matters, we will say so here and in the <Link href="/changelog">Changelog</Link>.</p>,
  },
];

export default function Privacy() {
  return <LegalPage title="Privacy notice" phrases={["Privacy", "notice"]} updated="2027-01-01" sections={SECTIONS}
    intro={<p>Commons keeps as little about you as it can: who you are, what you write, and what keeps your account safe. This page says what that is, where it lives, and how to take it with you or delete it.</p>} />;
}
