import type { Metadata } from "next";
import Link from "next/link";

import { LegalPage, type LegalSection } from "@/components/marketing/LegalPage";

export const metadata: Metadata = {
  title: "Privacy | Commons",
  description: "What Commons collects, where it is stored, how long it is kept, and how to export or delete it.",
};

// Privacy (landing pages PRD, FR-10). Matches the schema (User, UserSession,
// SecurityEvent), auth-cookies.ts, lib/theme.ts and server/env.ts providers.
const SECTIONS: LegalSection[] = [
  {
    id: "collect", title: "What we collect",
    body: <>
      <p><strong>Your account:</strong> your email address, username, name, an optional profile photo, and a hash of your password (never the password itself). If you turn on two-step sign-in, an encrypted authenticator secret and hashed recovery codes.</p>
      <p><strong>What you write:</strong> discussions, replies, decisions, reviews, channel and direct messages, polls and your votes, scheduled messages and reminders, pages, page comments and databases, tasks, task comments, projects and automation rules, reactions, files you attach, items you save, and the edit history of each.</p>
      <p><strong>Sign-in records:</strong> for each session, the device and browser name and your approximate country (from your connection), with sign-in and last-seen times. A security log of sign-ins and account changes.</p>
      <p><strong>Settings:</strong> your notification choices, digest hour and time zone, appearance preferences, your status, do not disturb and quiet hours. For each device where you turn on push notifications, its push address and a label such as &ldquo;Chrome on Windows&rdquo;.</p>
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
        <li><strong>Sentry</strong>, when error reporting is on, receives technical details of errors so we can fix them.</li>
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
        <li>The security log keeps 90 days of events.</li>
        <li>Files that were uploaded but never attached are removed by a daily clean-up.</li>
        <li>When you close your account, you have 30 days to change your mind. After that, your personal data is erased; what you wrote stays for your teammates, credited to &ldquo;Former member&rdquo;. Your scheduled messages, reminders and push devices are deleted, and your poll votes still count without naming you. Pages you created and your page comments stay, credited to &ldquo;Former member&rdquo;; your private pages are deleted, and mentions of you in pages read &ldquo;Former member&rdquo;. Your tasks, task comments, projects and automation rules stay, credited to &ldquo;Former member&rdquo;; you stop being anyone&rsquo;s assignee or a project&rsquo;s lead, mentions of you in tasks read &ldquo;@Former member&rdquo;, and GitHub links keep the GitHub login without naming you.</li>
      </ul>
    </>,
  },
  {
    id: "control", title: "Your choices",
    body: <>
      <p>From Settings you can:</p>
      <ul>
        <li>download everything about your account as a JSON file, with your pages in Markdown, your databases as CSV, and your tasks, projects and rules;</li>
        <li>see and sign out your sessions, and read your security log;</li>
        <li>choose which notifications and emails you get, or stop the digest entirely;</li>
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
  return <LegalPage kicker="Privacy" title="Privacy notice" updated="2026-11-30" sections={SECTIONS}
    intro={<p>Commons keeps as little about you as it can: who you are, what you write, and what keeps your account safe. This page says what that is, where it lives, and how to take it with you or delete it.</p>} />;
}
