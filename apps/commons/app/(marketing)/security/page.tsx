import type { Metadata } from "next";
import Link from "next/link";
import { Accessibility, ArrowRight, Cookie, Download, EyeOff, FileLock2, Fingerprint, GitPullRequest, Gauge, KeyRound, Link2, LogIn, Mail, Power, Quote, ScrollText, ShieldCheck, ShieldAlert, Trash2, Upload, Code2, UserCheck, UserRoundCheck } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { Band, Card, display, eyebrow, h2, label, primary, secondary, wrap } from "@/components/marketing/landing";
import { ProductShot } from "@/components/marketing/ProductShot";

export const metadata: Metadata = {
  title: "Security | Commons",
  description: "How Commons protects your account, your files and your record: two-step sign-in, Google and GitHub sign-in, sessions and a security log, private files, rate limits, how AI reads only what you can, data export and accessibility.",
};

// Security (landing pages PRD, FR-7). Every claim matches the code: argon2id
// in auth.service.ts, AES-256-GCM for authenticator secrets, hashed recovery
// codes and invite tokens, strict cookies in auth-cookies.ts, Redis rate
// limits on the routers, private R2 storage in files/storage.ts; Google and
// GitHub sign-in in server/auth/providers.ts and oauth.service.ts (identity
// scopes, no stored tokens, no linking on an email match); AI in server/ai
// (eligibility in SQL, prompt.ts source blocks, citations.ts, quota.ts, no
// content in logs; intelligence FRD, FR-51).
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
    id: "data", name: "Your data", title: "Yours to take, or to delete.",
    items: [
      { icon: Download, title: "Download everything", body: "Your profile, posts, messages, polls, decisions, pages, tasks, projects, AI ratings and usage counts, settings and connected accounts as one JSON file; any page exports as Markdown." },
      { icon: Trash2, title: "Close your account", body: "30 days to change your mind; then your personal data is erased and your posts read \"Former member\"." },
      { icon: Accessibility, title: "Accessible", body: "Every signed-in page passes WCAG 2.2 AA in light and dark; reduced motion and transparency are respected." },
    ],
  },
];

export default function Security() {
  return <>
    <Band top>
      <section className={`${wrap} pt-16 sm:pt-20`}>
        <span className={eyebrow}>Security</span>
        <h1 className={`${display} mt-5 max-w-[15ch] text-[clamp(3rem,7vw,5.5rem)]`}>Your record, <span className="text-[var(--mk-coral)]">protected.</span></h1>
        <p className="mt-6 max-w-[60ch] text-[17px] leading-relaxed text-[var(--mk-muted)] sm:text-[19px]">A decision record is only useful if people trust it. Here is how Commons protects your account, your files and the record itself, in plain words.</p>
      </section>
    </Band>

    <section aria-label="Sessions in Commons" className={`${wrap} mt-14 sm:mt-16`}>
      <ProductShot name="sessions" eager alt="Settings, Security, Sessions: every device signed in to the account, with the current one marked" />
    </section>

    {GROUPS.map((group) => <section key={group.id} id={group.id} aria-labelledby={`${group.id}-title`} className={`${wrap} mt-24 scroll-mt-24 sm:mt-28`}>
      <span className={label}>{group.name}</span>
      <h2 id={`${group.id}-title`} className={`${h2} mt-3.5`}>{group.title}</h2>
      <div className={`mt-8 grid gap-4 sm:grid-cols-2 ${group.items.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        {group.items.map((item) => <Card key={item.title} compact icon={item.icon} title={item.title}>{item.body}</Card>)}
      </div>
    </section>)}

    <Band>
      <section className={`${wrap} mt-24 text-center sm:mt-28`}>
        <div className="glass rounded-[32px] px-6 py-14 sm:px-7 sm:py-16">
          <h2 className={`${display} text-[clamp(2.25rem,5vw,3.75rem)]`}>Found a security problem?</h2>
          <p className="mx-auto mt-4 max-w-[60ch] text-[17px] leading-relaxed text-[var(--mk-muted)]">Please report it privately through GitHub&rsquo;s private vulnerability reporting, not in a public issue, so it can be fixed before anyone else knows.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <a href="https://github.com/Layconnn/commons/security/advisories/new" className={primary}>Report a vulnerability<ArrowRight size={17} aria-hidden="true" /></a>
            <Link href="/privacy" className={secondary}>Read the privacy notice</Link>
          </div>
        </div>
      </section>
    </Band>
  </>;
}
