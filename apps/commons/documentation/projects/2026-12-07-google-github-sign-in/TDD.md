# TDD: Sign up and sign in with Google and GitHub

Status: approved by the author on 2026-12-07; issues #313 to #317.

## Context

- [PRD](./PRD.md) (approved 2026-12-07, Horizon 1) and [FRD](./FRD.md) (approved 2026-12-07).
- **Code involved:**
  - `server/services/auth.service.ts`:
    - `startSession` creates every session: a Redis session, a `UserSession` row, a `SecurityEvent`, and the grace-period restore;
    - `register`, `login` and `verifyTwoStep`.
  - `server/services/two-step.service.ts`: `createChallenge` and `completeChallenge`, which use Redis challenge tokens (`CHALLENGE_TTL_SECONDS`, five attempts).
  - `server/middleware/auth.ts` (`persistSession`, access tokens, the session fallback) and `server/utils/auth-cookies.ts` (`buildAuthCookies`, `serializeCookie`).
  - `server/services/session.service.ts`: `recordSecurityEvent` emits the `session.changed` live notice; `recordSessionStart`.
  - `server/services/account.service.ts`: `exportData`, `eraseClosedAccounts`, `restoreIfClosed`.
  - `server/services/profile.service.ts` (`setPhoto` and the avatar pipeline) and `server/services/email-change.service.ts`.
  - The routers `auth`, `security` and `profile`; the shared rate limiter (`server/middleware/rateLimit.ts`, Upstash, issue 304).
  - Validators: `packages/validators/src/auth.ts`, where `disableTwoStepInputSchema`, `closeAccountInputSchema` and `requestEmailChangeInputSchema` require `password`.
  - Client:
    - `components/auth/LoginForm.tsx`, `RegisterForm.tsx` and `AuthLayout.tsx`, using `safeNextPath`;
    - `app/(auth)/login`, `register` and `join/[token]`;
    - `app/(workspace)/settings/security/page.tsx` and `settings/account/password/page.tsx`.
  - `lib/live/rules.ts`: `session.changed` refreshes `security.*` and `auth.me`.
  - The landing page `app/(marketing)/security/page.tsx` and `components/marketing/changelog.ts`.
- **Facts the design rests on:**
  - `User.passwordHash` is already optional.
  - `User.email` is unique and never verified.
  - There is no password reset.
  - Email reaches only an allowlist.

## Design overview

Commons keeps its own sessions. A provider only answers one question: who is this person, and what is their verified email? Two small pieces do the protocol work:

- **`server/auth/providers.ts`** describes Google and GitHub: endpoints, scopes, and how to read the identity from each. The endpoints can be overridden only outside production, for the test stand-in.
- **[Arctic](https://arcticjs.dev)** (MIT, no runtime dependencies beyond `@oslojs/*`, a few KB) does PKCE, `state` and the code exchange through its generic `OAuth2Client`. Using the generic client, rather than Arctic's per-provider classes, is what lets tests point at the stand-in provider.

A flow has three steps:

1. **Start, through tRPC.** `auth.providerStart({ provider, intent, next })` creates `state`, a PKCE verifier and, for Google, a `nonce`. It stores them in a signed, HttpOnly `oauth_flow` cookie (10 minutes, scoped to the callback path) and returns the provider's authorization URL; the browser goes there.
   - The intents are `signin`, `connect` and `reauth`.
   - `signin` is a public procedure. `connect` and `reauth` are protected, so they need the session and CSRF.
2. **Callback, through a route handler.** `GET /api/auth/callback/[provider]` checks `state` against the cookie and deletes the cookie (single use), exchanges the code, reads the identity and keeps only the verified email. Then it decides:
   - **`signin`, identity connected:**
     - two-step off → `startSession(…, method)`, set the auth cookies, redirect to `next`;
     - two-step on → create a two-step challenge, store it as a *pending* record, redirect to `/login/continue`.
   - **`signin`, not connected, email free** → pending `signup`, redirect to `/register/continue` (Choose your username).
   - **`signin`, not connected, email taken** → pending `link`, redirect to `/login/connect` (You already have an account). Nothing links automatically (FR-8).
   - **`connect`** → connect the identity to the signed-in account, unless FR-12 refuses it. Redirect to Settings.
   - **`reauth`** → the identity must already be connected to the signed-in account. Set `auth:reauth:<sessionId>` for 10 minutes and redirect back to the step.
   - **Any failure** → redirect to the start page with an error code that becomes the F9 copy. Nothing is created (FR-20).
3. **Finish, through tRPC.** The continue pages read the pending record through `auth.providerPending` (a safe view, with no ids or secrets) and finish with:
   - `auth.completeProviderSignUp`;
   - `auth.connectWithPassword`, which uses the existing two-step challenge when needed;
   - `auth.providerTwoStep`.

The pending record lives in Redis under a random id, held in an HttpOnly `oauth_pending` cookie for 10 minutes. It's single use: finishing deletes it.

```mermaid
sequenceDiagram
  participant B as Browser
  participant T as tRPC (auth.providerStart / finish)
  participant P as Google or GitHub
  participant C as /api/auth/callback/[provider]
  participant R as Redis
  participant D as Postgres
  B->>T: providerStart(provider, intent, next)
  T-->>B: Set-Cookie oauth_flow(state, verifier, nonce, intent, next) + authorization URL
  B->>P: consent (identity scopes, PKCE S256, state)
  P-->>B: redirect with code + state
  B->>C: GET callback?code&state (cookie oauth_flow)
  C->>P: exchange code (+ verifier), read identity (Google ID token / GitHub /user + /user/emails)
  C->>D: find OAuthAccount (provider, providerUserId); else User by verified email
  alt connected, no two-step
    C->>D: startSession (UserSession.signInMethod, SecurityEvent SIGNED_IN method)
    C-->>B: auth cookies, redirect next
  else needs a step (sign-up, link, two-step)
    C->>R: auth:oauth:pending:<id> (10 min)
    C-->>B: Set-Cookie oauth_pending, redirect /register/continue | /login/connect | /login/continue
    B->>T: providerPending → page → completeProviderSignUp | connectWithPassword | providerTwoStep
    T->>D: create user / OAuthAccount, startSession
  end
```

## Data model

One additive migration, `20261208_connected_accounts`:

```prisma
enum OAuthProvider { GOOGLE GITHUB }
enum SignInMethod { PASSWORD GOOGLE GITHUB }

// A provider identity connected to an account (FRD FR-11, FR-12). Identity
// only: no provider tokens are stored (NFR-2).
model OAuthAccount {
  id             String        @id @default(cuid())
  userId         String
  provider       OAuthProvider
  providerUserId String
  email          String
  name           String?
  createdAt      DateTime      @default(now())
  user           User          @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([provider, providerUserId])
  @@unique([userId, provider])
}
```

- `User` gains `oauthAccounts OAuthAccount[]`.
- **`UserSession.signInMethod SignInMethod?`:** set for new sessions (FR-22). Existing rows stay null and show as today.
- **`SecurityEvent.method SignInMethod?`:** set on `SIGNED_IN` and `SIGN_IN_FAILED` (FR-23).
- **`SecurityEventKind` gains `PROVIDER_CONNECTED`, `PROVIDER_DISCONNECTED` and `PASSWORD_ADDED`:** with `method` naming the provider for the first two.
- **Tenant scoping:** every query on `OAuthAccount` is filtered by the signed-in `userId`. There is no workspace dimension.
- **No backfill.**
- **Production migration:** runs through `migrate-production.yml` at release, with the usual approval. The enum `ADD VALUE`s come first in the file, and nothing in the same transaction uses them.

## APIs

Validators go in `packages/validators/src/auth.ts`:
- `providerSchema = z.enum(["google", "github"])`;
- `providerStartInputSchema { provider, intent: z.enum(["signin", "connect", "reauth"]), next: z.string().max(512).optional() }`;
- `completeProviderSignUpInputSchema { username: usernameSchema, usePhoto: z.boolean() }`;
- `connectWithPasswordInputSchema { password }`;
- `providerTwoStepInputSchema { code: twoStepCodeSchema }`;
- `disconnectProviderInputSchema { provider }`;
- `addPasswordInputSchema { password: passwordSchema }`.

`password` becomes **optional** in `disableTwoStepInputSchema`, `closeAccountInputSchema` and `requestEmailChangeInputSchema`. The services require it whenever the account has a password, and otherwise require a fresh confirmation (`auth:reauth:<sessionId>`) (FR-18).

| Procedure / route | Access | Does | Errors | Rate limit (per address unless said) |
| --- | --- | --- | --- | --- |
| `auth.providers` (query) | public | Which providers are configured here (FR-1, F9.5) | none | none |
| `auth.providerStart` (mutation) | public for `signin`; session and CSRF for `connect` and `reauth` | Sets `oauth_flow`; returns the authorization URL | `BAD_REQUEST` (provider not configured) | 20/min (FR-25) |
| `GET /api/auth/callback/[provider]` | public; trusts only the `oauth_flow` cookie | Steps above | Redirects with `?error=cancelled\|expired\|unverified_email\|provider\|taken\|rate` | 20/min |
| `auth.providerPending` (query) | public; reads `oauth_pending` | `{ kind: "signup" \| "link" \| "two-step", provider, email, suggestedUsername?, photoUrl?, linkWith: { password: boolean, providers: Provider[] } }` | `NOT_FOUND` (expired) | none |
| `auth.completeProviderSignUp` | pending `signup` | Creates the user (no password), the `OAuthAccount` and the photo if ticked; `startSession(ACCOUNT_CREATED, method)`; deletes the pending record | `CONFLICT` (username taken: the page suggests another) | 10/min |
| `auth.connectWithPassword` | pending `link` | Checks the password with argon2. Two-step off: connects and signs in. On: returns `{ challengeToken }` and the existing `verifyTwoStep` finishes, then connects | `UNAUTHORIZED` (records `SIGN_IN_FAILED`) | 10/min (FR-25) |
| `auth.providerTwoStep` | pending `two-step` | `completeChallenge`, then `startSession(SIGNED_IN, method)` | as `verifyTwoStep` | as `verifyTwoStep` |
| `security.connections` (query) | session | `[{ provider, email, connectedAt }]` and `hasPassword` | none | per user 60/min |
| `security.disconnectProvider` | session and CSRF | Refuses if it would leave no way in (FR-15), else deletes the row; `PROVIDER_DISCONNECTED` | `FORBIDDEN` with the FR-15 copy | per user 10/min |
| `security.addPassword` | session, CSRF, and a fresh confirmation | Only when `passwordHash` is null: hashes and stores it; `PASSWORD_ADDED` | `FORBIDDEN` (needs confirmation), `CONFLICT` (already has one) | per user 5/10 min |

For F3 with no password, `/login/connect` offers "Continue with GitHub" for the account's other connected provider. That runs `providerStart({ intent: "signin" })` on that provider, and the callback sees the pending `link` cookie. If the second identity belongs to the same account, it signs in and connects the first one (FR-9).

**Reading the identity:**
- **Google:** the token response's `id_token`. It's decoded with Arctic; the checks are `iss` is `https://accounts.google.com`, `aud` is the client id, `exp` hasn't passed, `nonce` matches the cookie, and `email_verified` is true.
  - The ID token comes straight from Google's token endpoint over TLS to a confidential client, which OIDC Core 3.1.3.7 allows in place of checking the signature.
  - Fields used: `sub`, `email`, `name`, `picture`.
- **GitHub:** `GET /user` (`id`, `login`, `name`, `avatar_url`) and `GET /user/emails`. The email used is the one marked both `primary` and `verified`; if there isn't one, the flow fails with `unverified_email`.
- **Afterwards:** the access token is used for those calls and then dropped. Nothing is stored (NFR-2).

**Usernames (FR-4):** lower case; anything outside `[a-z0-9_]` becomes `_`; runs of `_` are collapsed; trimmed to 30 characters; padded to 3 with `_1`. If it's taken, try `_2`, `_3` and so on, up to 20 tries, then add four random digits.

**Photos (FR-5):** the server fetches the provider photo URL. Only `lh3.googleusercontent.com` and `avatars.githubusercontent.com` are allowed, with a 5 s timeout and at most 5 MB, and the image types the avatar pipeline already accepts. The photo then goes through the same pipeline as `setPhoto`. A failure is ignored, and the profile keeps its initials.

## Background work and caching

- **Redis keys:**
  - `auth:oauth:pending:<id>`: the pending record, 10 minutes;
  - `auth:reauth:<sessionId>`: a fresh confirmation, 10 minutes;
  - the existing two-step challenge keys;
  - the limiter's keys (Upstash).
  - Nothing is cached, so nothing needs invalidating.
- **Erasing:** `eraseClosedAccounts` deletes the account's `OAuthAccount` rows with the rest of its personal data (FR-27). The user row is kept as "Former member", so the cascade alone isn't enough.
- **Exporting:** `exportData` adds `connectedAccounts: [{ provider, email, connectedAt }]`.
- **Live (FR-24):**
  - connect, disconnect and add-password all call `recordSecurityEvent`, which already emits `session.changed`;
  - `lib/live/rules.ts` adds `security.connections` to that notice's list;
  - `auth.me` gains `hasPassword` and is already on the list.

## Client

- **`components/auth/ProviderButtons.tsx`:**
  - shows "Continue with Google" and "Continue with GitHub" for the providers `auth.providers` returns, followed by an "or" divider;
  - used by `LoginForm`, `RegisterForm` and the invite sign-in step, passing `next` through `safeNextPath`;
  - on click, calls `auth.providerStart` and sets `window.location.assign(url)`; the button shows a spinner and is disabled while that runs;
  - the brand marks are inline SVG: Google's multicolour "G" on a white or neutral button per Google's guidelines, and GitHub's mark in the current text colour (NFR-5).
- **The three continue pages** are `app/(auth)/register/continue`, `app/(auth)/login/connect` and `app/(auth)/login/continue`, all in `AuthLayout`:
  - each loads `auth.providerPending`; an expired record sends the person to `/login?error=expired`;
  - forms use the existing `AuthField`;
  - the username field reuses the `usernameAvailable` check, debounced, with "Checking…" and the FR-4 suggestion.
- **Errors:** `/login` and `/register` read `?error=` and show the F9 copy in the existing error area, announced with `role="alert"`.
- **Settings → Security** gets a "Connected accounts" card:
  - each provider row shows Connect, or the email, the date and Disconnect;
  - Disconnect opens the existing confirm dialog, and is disabled with the reason when FR-15 applies.
- **Settings → Account → Password** switches to "Add a password" when `auth.me.hasPassword` is false.
- **A "Confirm it's you" panel** replaces the password field on the email change, close account and turn off two-step forms when the account has no password. It calls `providerStart({ intent: "reauth", next: <this page> })`, and when the person returns, the form continues with no password.
- **Sessions and the security log** map `signInMethod` and `method` to "Signed in with Google", and the new kinds to the FRD copy.
- Glass, motion and focus follow the existing auth and settings components. Nothing new is animated.

## Security and privacy

| Threat | Handling |
| --- | --- |
| Account pre-hijacking through an unverified email (PRD risk) | No automatic link on an email match (FR-8). Linking needs the account's password and two-step, or another identity already connected to it (FR-9). |
| Login CSRF, or code injection into another browser | `state` is a random 32-byte value held only in the HttpOnly `oauth_flow` cookie, compared in constant time, and deleted after one use. With PKCE S256, a stolen code is useless without the verifier. |
| A replayed or forged Google ID token | It's taken only from the token-endpoint response, with `iss`, `aud`, `exp` and `nonce` checked. |
| Open redirect through `next` | `safeNextPath` on start and again at the callback: same-site paths only. |
| Unverified provider emails | Only Google's `email_verified` and GitHub's primary verified email count (FR-10). |
| Taking over through a reused identity | `@@unique([provider, providerUserId])`, with FR-12 refusing a second account. |
| Locking yourself out | FR-15 checked on the server, in the same transaction as the delete. |
| Abusing the flows | Upstash rate limits per address and per user (FR-25). A failed F3 password records `SIGN_IN_FAILED`. |
| Leaking secrets or tokens | Client secrets come only from `env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, optional in the schema). Provider tokens are held in memory for the callback only. Nothing is logged except provider names and error codes. |
| Pointing endpoints elsewhere | The endpoint override variable `OAUTH_TEST_ISSUER` is refused when `VERCEL_ENV` is `production` (startup check and a unit test). |
| Fetching the photo (SSRF) | A fixed host allowlist, HTTPS only, a size and time cap, and image type checks. |

Privacy: per connection, Commons stores only the provider, the provider user id, the email, a name and the time connected. Disconnecting deletes the row, and erasing an account deletes all of its rows.

## Performance

- **NFR-6:** the callback makes at most two provider calls (Google's token call; GitHub's token call plus `/user` and `/user/emails` in parallel) and one or two database queries.
  - Provider calls time out after 5 s (NFR-7).
  - Commons' own time is logged as `auth.callback.ms`, with the 95th percentile read from Vercel logs after release.
- **Page weight:** the sign-in pages gain two buttons and two inline SVGs, with no provider SDK or script.

## Alternatives considered

- **Auth.js or Better Auth:** they would take over sessions, cookies and the database schema. Commons keeps its own sessions, CSRF and two-step (PRD constraint), and adopting either would mean a rewrite.
- **A managed service (Clerk, Auth0):** this breaks $0 and puts identities with a third party.
- **A fully hand-written OAuth:** possible, but PKCE, the encodings and the error cases are where subtle bugs live. Arctic is small and audited by use, and its generic client keeps us in control.
- **Linking automatically on an email match:** rejected (PRD decision), because Commons never verifies emails.
- **Provider sign-in on previews through a fixed relay callback:** more moving parts and a new trust boundary. Previews hide the buttons; CI covers the flows (FRD out of scope).

## Test plan

| Requirement | Suite | Test |
| --- | --- | --- |
| FR-2, NFR-1 | unit (`server/auth/providers.test.mjs`) | Authorization URLs carry exactly the scopes, `code_challenge_method=S256`, `state` and (Google) `nonce`; the callback refuses a missing, mismatched, reused or expired `state` |
| FR-10, FR-11 | unit | Google `email_verified:false` and GitHub with no primary verified email are refused; matching by `providerUserId` survives an email change |
| FR-4 | unit | Username suggestions: characters, length, collisions |
| FR-3, FR-5, FR-6, FR-7, FR-8, FR-9, FR-12, FR-15, FR-16, FR-17, FR-18, FR-21, FR-23, FR-27 | real database (`server/api/oauth.integration.test.mjs`), with the stand-in provider's responses stubbed at the HTTP layer | One test per FR Given/When/Then, including what is stored (NFR-2: no token columns, only the listed fields) |
| FR-25 | real database plus the Upstash REST stand-in | 21st start in a minute from one address is limited; 11th F3 password |
| FR-1, F1, F2, F3, F8, FR-19, FR-20, FR-22, FR-24, NFR-8 | Playwright (`e2e/oauth.spec.ts`) against the stand-in provider (`e2e/helpers/oauth-provider.ts`, a small HTTP server speaking OAuth 2.0 + OIDC for "google" and the GitHub API shape for "github", started by Playwright's web server config) | Sign up with each provider to Home; sign in with two-step; the existing-account case with the password; join an invite; cancel, expired and no-verified-email messages; two tabs in Settings update live |
| FR-13, FR-14, FR-15, FR-16, FR-17, FR-18 | Playwright | Connect, disconnect, disabled last way in, add a password, confirm it's you before an email change |
| NFR-4, NFR-5 | `e2e/a11y.spec.ts` | Adds `/register/continue`, `/login/connect` and Settings → Security with a connected account, light and dark: 0 violations |
| NFR-3 | CI secret scan plus a unit test | Secrets are never part of `auth.providers` or the start response |
| NFR-7 | unit | A provider timeout gives `?error=provider`, and password login still passes |
| FR-26 | Vitest (`SecurityChangelogRoadmap.test.tsx`) | The Security page names Google and GitHub sign-in; the Changelog entry exists |

## Rollout

1. **Merge into `dev`.** The PRs merge one at a time. Without the four client variables, `auth.providers` returns none and no button shows, so `dev` and previews stay as today.
2. **One-time setup by the author (free):**
   - **Google:** in Google Cloud Console, open APIs & Services → OAuth consent screen and choose External.
     - App name: Commons. Support email: yours. Privacy policy: `/privacy`. Scopes: `openid`, `email`, `profile`.
     - Then go to Credentials → Create OAuth client ID → Web application. Authorized redirect URIs: `https://collab-platform-web.vercel.app/api/auth/callback/google` and `http://localhost:3000/api/auth/callback/google`.
   - **GitHub:** in Settings → Developer settings → OAuth Apps → New. Homepage: the production URL. Callback: `https://collab-platform-web.vercel.app/api/auth/callback/github`.
     - GitHub allows one callback per app, so make a second app for local development, with callback `http://localhost:3000/api/auth/callback/github`.
   - **Vercel:** add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` for **Production only**. Mark the secrets Sensitive.
3. **Release (author's go):** the migration runs through `migrate-production.yml` with approval, then the deploy. The Changelog entry is "Sign in with Google or GitHub".
4. **Backing out:** remove the four variables, so the buttons disappear and existing connected accounts can still sign in with a password if they added one. The migration is additive and stays.

## Delivery plan

Each pull request is small, tested and merged into `dev` once all checks pass. The buttons stay hidden until the variables exist.

| # | Pull request | Covers |
| --- | --- | --- |
| 1 (#313) | `Commons: Identity and Access: connected accounts data and the provider sign-in core (FR-2, FR-6, FR-7, FR-10, FR-11, FR-20)`: the migration; `server/auth/providers.ts` with Arctic; `providerStart`, the callback, pending records and `providerTwoStep`; the stand-in provider; unit and real-database tests | FR-2, FR-6, FR-7, FR-10, FR-11, FR-20, FR-21, FR-25 (start and callback), NFR-1, NFR-2, NFR-3, NFR-7 |
| 2 (#314) | `Commons: Identity and Access: sign up and sign in with Google and GitHub (FR-1, FR-3)`: `ProviderButtons` on sign-in, sign-up and the invite step; Choose your username with the photo; `next`; Playwright flows | FR-1, FR-3, FR-4, FR-5, FR-19, FR-22, NFR-4, NFR-5, NFR-6, NFR-8 |
| 3 (#315) | `Commons: Identity and Access: connect a provider to an existing account safely (FR-8, FR-9)`: `/login/connect`, `connectWithPassword`, the other-provider path, FR-12, rate limit | FR-8, FR-9, FR-12, FR-25 (password) |
| 4 (#316) | `Commons: Identity and Access: connected accounts in Settings (FR-13)`: the card, connect, disconnect, add a password, confirm it's you, Sessions and log labels, live rule | FR-13, FR-14, FR-15, FR-16, FR-17, FR-18, FR-23, FR-24 |
| 5 (#317) | `Commons: Identity and Access: export, erasure and the landing pages for provider sign-in (FR-26, FR-27)`: export and erase, the Security page, the Changelog, the canvas Built boards (sign-in, sign-up, the continue pages, Settings; desktop, tablet, phone; light and dark) | FR-26, FR-27 |

One issue per row, created on approval.
