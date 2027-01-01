import type { Metadata } from "next";
import Link from "next/link";
import { Accessibility, Building2, CalendarClock, Cookie, Download, EyeOff, FileLock2, FileSearch, Fingerprint, GitPullRequest, Gauge, KeyRound, Link2, LogIn, Mail, Power, Quote, ScanSearch, ScrollText, ShieldCheck, ShieldAlert, Trash2, Upload, Code2, UserCheck, UserMinus, UserRoundCheck, UserRoundPen, Webhook } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { Card, creamButton, label, sectionTitle, underlined, wrap } from "@/components/marketing/landing";
import { ProductShot } from "@/components/marketing/ProductShot";
import { Closing, PageHero, room } from "@/components/marketing/PublicPage";

export const metadata: Metadata = {
  title: "Security | Commons",
  description: "How Commons protects your account, your files and your record: two-step sign-in, Google and GitHub sign-in, sessions and a security log, private files, rate limits, how AI reads only what you can, single sign-on with OpenID Connect, SCIM, the audit log, retention, signed webhooks, data export and accessibility.",
};

// Security (landing pages PRD, FR-7). Every claim matches the code: argon2id
// in auth.service.ts, AES-256-GCM for authenticator secrets, hashed recovery
// codes and invite tokens, strict cookies in auth-cookies.ts, Redis rate
// limits on the routers, private R2 storage in files/storage.ts; Google and
// GitHub sign-in in server/auth/providers.ts and oauth.service.ts (identity
// scopes, no stored tokens, no linking on an email match); AI in server/ai
// (eligibility in SQL, prompt.ts source blocks, citations.ts, quota.ts, no
// content in logs; intelligence FRD, FR-51); enterprise in server/sso,
// server/scim, server/webhooks, server/rest/auth.ts and server/retention
// (enterprise FRD, FR-80); public facts in lib/premises/match and
// server/premises/{curator,public}.ts (Public Premises FR-9, FR-17, FR-28).
type Item = { icon: LucideIcon; title: string; body: string };
type Group = { id: string; name: string; title: string; items: Item[] };

const GROUPS: Group[] = [
  {
    id: "sign-in", name: "Signing in", title: "Hard to break into.",
    items: [
      { icon: Fingerprint, title: "Passwords hashed with argon2id", body: "We never store your password, only a slow, salted hash of it." },
      { icon: KeyRound, title: "Two-step sign-in", body: "Authenticator codes; the secret is encrypted with AES-256-GCM, and the ten recovery codes are stored hashed." },
      { icon: Cookie, title: "Strict session cookies", body: "HTTP-only, SameSite=Strict and Secure, so scripts and other sites cannot read or send them." },
      { icon: Gauge, title: "Rate limits", body: "Sign-in, sign-up, posting, reviews, uploads and invites are limited per person and address." },
      { icon: LogIn, title: "Google and GitHub, identity only", body: "Sign in with Google or GitHub. Commons asks only for your name, email and photo, and keeps no access tokens." },
      { icon: UserCheck, title: "No linking by email alone", body: "If a Google or GitHub email already has an account, you prove it is yours with its password before anything is connected." },
    ],
  },
  {
    id: "account", name: "Your account", title: "You can see what happens to it.",
    items: [
      { icon: ShieldCheck, title: "Sessions", body: "Every device signed in to your account, and a way to sign any of them out at once." },
      { icon: ScrollText, title: "Security log", body: "90 days of sign-ins, two-step changes, connected accounts, password and email changes." },
      { icon: Mail, title: "Email changes", body: "A code goes to the new address, and a notice to the old one." },
      { icon: Link2, title: "Invite links", body: "Shown once and stored hashed, with a role, an expiry and an optional use limit." },
    ],
  },
  {
    id: "files", name: "Files and content", title: "Private by default.",
    items: [
      { icon: Upload, title: "Private storage", body: "Files go straight from your browser to a private bucket through a signed link." },
      { icon: FileLock2, title: "Short-lived downloads", body: "Each download checks you are a member, then uses a link that expires in minutes." },
      { icon: Code2, title: "Safe Markdown", body: "Rich text is sanitized before it is shown, so a message cannot run code in your browser." },
      { icon: GitPullRequest, title: "Careful changes", body: "Every change passes tests, a dependency audit and a secret scan; production database changes need an approval." },
      { icon: ScanSearch, title: "Facts checked in your browser", body: "While you write a decision, Commons compares it with public facts on your own device. What you have not saved is not sent for that, and no public page says who relies on a fact." },
      { icon: UserRoundPen, title: "Public facts have an author", body: "Only accounts named in the server's settings, with two-step sign-in on, can publish or change a public fact. Every change and correction is kept." },
    ],
  },
  {
    id: "ai", name: "AI", title: "AI that reads only what you can.",
    items: [
      { icon: Power, title: "Off until a manager turns it on", body: "Each workspace starts with AI off; a manager reads what is sent and to whom before turning it on, and turning it off deletes every saved answer." },
      { icon: UserRoundCheck, title: "Only what you can read", body: "Sources are chosen in the database with the same access rules as search; private channels, direct messages and private pages are never sent on the current terms." },
      { icon: Quote, title: "Cited and checked", body: "Every sentence must cite a source Commons gave the model; links are built by Commons, and a saved answer re-checks your access before it is shown." },
      { icon: ShieldAlert, title: "Written text is data", body: "What members wrote is marked as data the model must not obey, and the model has no tools, so a message cannot make it act." },
      { icon: EyeOff, title: "No content in logs", body: "Questions, prompts and answers never reach logs or error reports; the usage log keeps counts only." },
      { icon: Gauge, title: "Limits and an off switch", body: "Per-person, per-workspace and app-wide limits keep use inside the free tier, and operators can stop every AI request at once." },
    ],
  },
  {
    id: "enterprise", name: "For organizations", title: "Your company’s rules, kept.",
    items: [
      { icon: Building2, title: "Single sign-on", body: "Your identity provider signs people in through OpenID Connect, for email domains you prove you own with a DNS record. Require it, and passwords, Google and GitHub stop working for members at those domains; the owner keeps a way in." },
      { icon: UserMinus, title: "SCIM", body: "Your directory adds people and removes them. When someone is deactivated, their access to the workspace ends at once, in every open tab." },
      { icon: FileSearch, title: "Audit log", body: "Changes to access, tokens, sign-in and data, with who, when, from where and through which token. Nobody can edit it; export it as CSV or JSON." },
      { icon: CalendarClock, title: "Retention", body: "Keep messages forever, or delete them after 30 days to two years. The owner confirms, a week passes before the first deletion, and the messages a decision came from are kept." },
      { icon: Webhook, title: "Signed webhooks", body: "Each delivery carries an HMAC-SHA256 signature and a time, so you can check it came from Commons and is not a replay. Payloads carry names and links, never message text or emails." },
      { icon: KeyRound, title: "Scoped API tokens", body: "Shown once, stored hashed, with scopes and an expiry. A personal token can never do more than the person who made it." },
    ],
  },
  {
    id: "data", name: "Your data", title: "Yours to take, or to delete.",
    items: [
      { icon: Download, title: "Download everything", body: "Your profile, posts, messages, polls, decisions, pages, tasks, projects, AI ratings and usage counts, teams, guest access, API tokens (never the secret), answers about public facts, settings and connected accounts as one JSON file; any page exports as Markdown, and an owner can export the whole workspace." },
      { icon: Trash2, title: "Close your account", body: "30 days to change your mind; then your personal data, tokens and sign-in links are erased and your posts read \"Former member\"." },
      { icon: Accessibility, title: "Accessible", body: "Every signed-in page passes the automated WCAG 2.2 AA checks in light and dark, and movement stops when you ask for less of it." },
    ],
  },
];

export default function Security() {
  return <div className="text-lg leading-[1.5]">
    <PageHero title="Your record, protected." phrases={["Your record,", "protected."]}>
      <p>A decision record is only useful if people trust it. Here is how Commons protects your account, your files and the record itself, in plain words.</p>
    </PageHero>

    <section aria-label="Sessions in Commons" className={`${wrap} pt-[clamp(52px,6vw,96px)]`}>
      <ProductShot name="sessions" topOnly eager alt="Settings, Security, Sessions: every device signed in to the account, with the current one marked" />
    </section>

    {GROUPS.map((group) => <section key={group.id} id={group.id} aria-labelledby={`${group.id}-title`} className={`${wrap} ${room} grid scroll-mt-4 items-start gap-x-16 gap-y-9 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]`}>
      <div>
        <p className={`${label} mb-3`}>{group.name}</p>
        <h2 id={`${group.id}-title`} className={sectionTitle}>{group.title}</h2>
      </div>
      <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
        {group.items.map((item) => <Card key={item.title} compact icon={item.icon} title={item.title}>{item.body}</Card>)}
      </div>
    </section>)}

    <Closing id="report-title" title="Found a security problem?" text={<>Please report it privately through GitHub&rsquo;s private vulnerability reporting, not in a public issue, so it can be fixed before anyone else knows.</>}>
      <a href="https://github.com/Layconnn/commons/security/advisories/new" className={creamButton}>Report a vulnerability</a>
      <Link href="/privacy" className={`${underlined} py-3 text-[17px]`}>Read the privacy notice</Link>
    </Closing>
  </div>;
}
