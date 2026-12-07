# PRD: Sign up and sign in with Google and GitHub

Status: approved by the author on 2026-12-07, with the three proposals below accepted (no automatic linking on an email match; Horizon 1; the provider photo offered, ticked by default). Next: FRD, then TDD.

## Problem

Today there is one way into Commons: an email address, a username and a password, on Commons' own authentication (JWT access tokens, server sessions, CSRF, optional two-step sign-in; no auth library). It works, but it costs the people we most need right now:

- **Signing up is a form.** A new person types an email, picks a username and invents a password before they see anything. The H1 gate is a test team of 3 to 5 people using Commons daily for a week, so every invited teammate has to get through that form, and every extra step is a chance they don't.
- **A forgotten password locks you out.** Commons has no password reset. Email goes only to an allowlist until the sending domain exists (daily digest PRD), so a reset by email could not reach most people anyway. Today a forgotten password means a lost account.
- **Email addresses are never verified.** Anyone can register with any address. That is acceptable while the address is only a contact detail, but it matters the moment an address is used to match an account (see Risks).
- **The people Commons is for already have these accounts.** Commons is for small teams that build in the open and think in writing, the kind of team that works on GitHub and in Google Workspace. Slack, Notion and Linear all offer one-click sign-in with Google; its absence reads as unfinished.

## Goals and non-goals

Goals:

1. Anyone can **create an account** with Google or GitHub in a few clicks from the sign-up page, choosing only a username (suggested from the provider).
2. Anyone with a linked Google or GitHub account can **sign in** with it from the sign-in page, including straight into an invite link.
3. A person with an existing email-and-password account can **connect** Google or GitHub to it from Settings, and **disconnect** it, without ever ending up with no way in.
4. Signing in with a provider is **as safe as signing in with a password**: two-step sign-in still applies, every provider sign-in appears in Sessions and the security log, and no one can take over an existing account by registering a provider identity with the same email.
5. A provider gives Commons **identity only**: who you are and your email. Commons does not read your repositories, contacts, calendar or anything else.
6. A person who signed up with a provider can later **add a password**, so losing access to that provider does not mean losing Commons.

Non-goals:

- No other providers (Apple, Microsoft, GitLab), no enterprise single sign-on (SAML, required SSO for a workspace) in this project.
- No use of provider data beyond identity: no importing GitHub organisations, repositories or teams; no Google contacts.
- No email-based password reset or email verification for password accounts (they need the sending domain; see Scope).
- No change to how sessions, access tokens, CSRF or two-step sign-in work once you are signed in.

## Users and jobs

- **An invited teammate** wants to join their team's workspace from an invite link in seconds, without inventing another password.
- **A new visitor** trying Commons wants to sign up with the account they already use for work.
- **An existing member** wants to stop typing a password and sign in with GitHub instead, while keeping their username, workspaces and history.
- **A member who signed up with a provider** wants a fallback (a password) in case they lose that account, and wants to see and remove connected accounts.
- **The author, operating Commons**, wants no new monthly cost, no new identity vendor holding user data, and a flow that is testable in CI without real Google or GitHub accounts.

## Scope

In this project:

- "Continue with Google" and "Continue with GitHub" on the sign-in and sign-up pages (and on the invite-link sign-in step).
- First sign-in with a new provider identity creates an account after the person picks a username (prefilled from the GitHub login or the Google name), with the provider's verified email and name, and optionally its photo.
- Safe account linking for an email that already has a Commons account (rules in the FRD; see Risks).
- Settings → Security: a "Connected accounts" section to connect and disconnect Google and GitHub, and to add a password to an account that has none. The last way to sign in cannot be removed.
- Two-step sign-in applies to provider sign-ins; provider sign-ins, connects and disconnects appear in Sessions and the security log, with device and place, like password sign-ins.
- Live updates: connecting or disconnecting an account updates the open Settings page in the person's other tabs without a refresh.
- Rate limits on the new routes, using the shared limiter.
- Landing pages updated (Security page, Changelog), canvas Built boards for the new screens (desktop, tablet, phone; light and dark), and tests.

Deferred:

- Password reset and email verification for password accounts: when the sending domain exists (H1 if it lands in time, else H2).
- Other providers and enterprise SSO: later horizon, if teams ask.
- Using GitHub data in the product (linking a decision to a pull request, for example): H2 "signature depth" discussion, separate PRD.

Horizon: **H1** (confirmed by the author), because it removes friction exactly where the H1 gate needs it (getting a test team in).

## Success measures

- A person can go from the landing page to a signed-in Home with Google or GitHub, choosing only a username, checked end to end in CI against a stand-in provider (no real Google or GitHub account in tests).
- An invited person can join a workspace through an invite link with a provider in one pass, checked by a test.
- Registering a provider identity whose email matches an existing account never signs that person into the existing account without proof that they own it, checked by tests for each linking case in the FRD.
- Disconnecting the last way to sign in is refused, checked by a test.
- Two-step sign-in is asked after a provider sign-in when it is on, checked by a test.
- Every provider sign-in, connect and disconnect appears in the security log, checked by a test.
- Commons stores no provider access or refresh token after the sign-in completes (identity only), checked in review and by a test on what is stored.
- The new pages pass WCAG 2.2 AA in light and dark (the existing accessibility check), and the provider buttons follow Google's and GitHub's branding rules.
- Running cost stays $0.

## Constraints

- **Budget:** $0. Google OAuth clients and GitHub OAuth apps are free. No paid identity service (Auth0, Clerk, a managed Better Auth). Any library must be free and open source, and Commons keeps its own sessions and tokens.
- **Security:** OAuth 2.0 authorization code flow with PKCE and a state check (and OpenID Connect for Google). Only identity scopes (`openid email profile` for Google; `read:user user:email` for GitHub). Only provider emails the provider marks as verified are trusted. Client secrets live in Vercel environment variables, never in the repository. The new routes are rate limited and recorded in the security log.
- **Privacy:** store the provider's stable user id, the verified email used, and the display name; a photo only if the person keeps it. Disconnecting a provider deletes its stored link. Closing an account removes provider links with the rest of the personal data.
- **Platform:** Next.js 16 on Vercel. OAuth callbacks need fixed, registered URLs: production and local development. Vercel preview deployments have changing URLs, so provider sign-in on previews either goes through a fixed callback or is switched off there (the TDD decides).
- **Accessibility:** WCAG 2.2 AA; the provider buttons are real buttons with clear labels, keyboard reachable, in light and dark.
- **Testing:** CI cannot use real Google or GitHub accounts, so end-to-end tests run against a stand-in provider that speaks the same protocol.

## Risks and open questions

- **Account pre-hijacking.** Because Commons never verifies emails, someone could register `maya@example.com` with a password before Maya ever signs up. If Maya later signs in with Google and Commons silently links her Google identity to that account, the stranger, who knows its password, shares her account. Decided: a provider sign-in whose verified email matches an existing account does **not** link automatically; the person must first prove they own the existing account (sign in with its password, and two-step if on), then the link is made. The FRD sets the exact rules.
- **Unverified provider emails.** GitHub accounts can list unverified emails, and a GitHub account can have no public email. Only the provider's verified primary email is used; with none, the person is asked to add one at GitHub, or to sign up with email instead.
- **Losing the provider.** A person who signed up with GitHub and loses that account has no other way in, and there is no password reset. Mitigation: Settings offers "Add a password", and the page that lists connected accounts says plainly when a provider is the only way in.
- **Usernames.** Providers do not give a Commons username. The GitHub login or a slug of the Google name is suggested, and the person confirms or changes it before the account exists.
- **Email changes on either side.** If someone changes their email at Google or GitHub, Commons keeps matching on the provider's stable user id, not the email. Changing your Commons email does not affect connected accounts.
- **Branding and review.** Google shows an "unverified app" screen only for sensitive scopes; identity scopes don't need Google's verification, but the consent screen needs a name, logo and privacy link (the Privacy page exists). Both providers have rules for their sign-in buttons.
- **Setup the author must do.** Create a Google OAuth client and a GitHub OAuth app (free), register the callback URLs, and add the client ids and secrets to Vercel. The TDD lists the exact steps.
- **Open: library or hand-written?** Commons' auth has no library so far. A small, dependency-light OAuth helper (for example Arctic) would handle PKCE and the provider differences; hand-writing them is possible but riskier. The TDD decides, within the $0 and "Commons keeps its own sessions" constraints.
- **Photos (decided).** A provider photo can become the Commons profile photo on sign-up: shown on the username step with a "Use this photo" box ticked, so the person can untick it and start with initials; it can be changed later in Settings.
- **Horizon (decided).** H1 (above).
