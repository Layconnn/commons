# FRD: Sign up and sign in with Google and GitHub

Status: draft for the author's approval (2026-12-07). Next: TDD.

## Summary

The [PRD](./PRD.md) (approved 2026-12-07, Horizon 1) adds Google and GitHub as ways to create a Commons account and to sign in, next to email and password. This FRD fixes what that means, testably:

- **Sign-up and sign-in** with either provider from the sign-in, sign-up and invite pages. A new person only confirms a username (and, optionally, the provider's photo).
- **No automatic linking.** If a provider's verified email already belongs to a Commons account, the person must prove they own that account (its password, and two-step if on) before the provider is connected. Commons never verifies emails itself, so an email match proves nothing.
- **Connected accounts** in Settings → Security, to connect and disconnect providers, and to add a password to an account that has none. The last way to sign in can never be removed.
- **Same safety as a password sign-in:** two-step, Sessions, the security log and rate limits all apply. Commons keeps identity only and stores no provider tokens.
- **Accounts without a password** confirm sensitive actions (changing email, closing the account, turning off two-step) by signing in again with a connected provider.

Words used here:
- **Provider:** Google or GitHub.
- **Identity:** a person's account at a provider, known by the provider's stable user id.
- **Connected:** an identity linked to a Commons account.
- **Ways to sign in:** the account's password, if it has one, plus each connected identity.

## Flows

**F1. Sign up with a provider (new person)**
1. On `/register` (or `/login`), the person chooses "Continue with Google" or "Continue with GitHub".
2. Commons sends them to the provider's consent screen, asking only for identity (name, email, photo).
3. They approve. The provider returns them to Commons.
4. Commons finds no Commons account connected to this identity, and no account using its verified email.
5. Commons shows **Choose your username**:
   - the provider's verified email, read-only;
   - a username suggested from the GitHub login, or from the Google name;
   - the provider's photo with "Use this photo" ticked, if the provider has one.
6. The person keeps or edits the username (availability is checked as they type) and chooses **Create account**.
7. The account is created with no password and this identity connected. The person is signed in and lands on Home, or on the page they came from (`next`, for example an invite).

**F2. Sign in with a provider (connected identity)**
1. On `/login`, the person chooses a provider and approves (or the provider returns at once if they approved before).
2. Commons finds the Commons account connected to this identity.
3. If two-step sign-in is on, Commons asks for a code, exactly as after a password.
4. The person is signed in and lands on `next`, or Home.
5. If the account is closed and inside its 30-day grace period, signing in restores it, as a password sign-in does.

**F3. The provider's email already has an account (no automatic link)**
1. As in F1 steps 1–3, but the identity is not connected and its verified email belongs to an existing Commons account.
2. Commons shows **You already have an account**:
   - the email;
   - "Sign in with your password to connect Google (or GitHub)";
   - a password field.
3. The person enters the account's password, and then a two-step code if two-step is on.
4. Commons connects the identity to that account, signs them in, and shows "Google is now connected. Next time you can continue with Google."
5. If the account has no password but has another identity connected (for example GitHub), the page offers "Continue with GitHub to connect Google" instead. Completing that flow connects Google.
6. "Use a different account" returns to `/login`. Nothing is created or connected.
7. A wrong password counts as a failed sign-in (rate limits, the security log) and connects nothing.

**F4. Connect a provider from Settings**
1. Signed in, in Settings → Security → Connected accounts, the person chooses "Connect" next to a provider.
2. They approve at the provider and return to Connected accounts.
3. The identity is connected, and the list shows it with its email and the date it was connected.
4. If that identity is already connected to another Commons account, nothing changes and the page says so.

**F5. Disconnect a provider**
1. In Connected accounts, the person chooses "Disconnect" next to a connected provider and confirms.
2. If the account would be left with no way to sign in, the button is disabled with the reason, and the server refuses too.
3. Otherwise the connection is removed. Signing in with that identity afterwards behaves like F1 or F3.

**F6. Add a password (account without one)**
1. In Settings → Account → Password, an account without a password sees "Add a password" instead of "Change password".
2. The person confirms it's them (F7), enters a new password twice, and saves.
3. From then on they can sign in with email and password too.

**F7. Confirm it's you (account without a password)**
1. The person starts an action that asks for the current password: changing email, closing the account, turning off two-step, or adding a password.
2. If the account has no password, Commons shows "Confirm it's you" with a button for each connected provider instead of a password field.
3. The person signs in again at the provider and returns to the same step. The action stays allowed for 10 minutes. Any two-step code the action needs is still asked.

**F8. Join a workspace from an invite with a provider**
1. A signed-out person opens an invite link and is sent to sign in or sign up, as today.
2. They choose a provider and complete F1, F2 or F3.
3. They land back on the invite and can join, as after a password sign-in.

**F9. Error and edge paths**
1. **Cancel at the provider, or an error from it:** the person returns to the page they started on with "Sign-in with Google was cancelled. You can try again or use another way." Nothing is created.
2. **No verified email at the provider:** for example, a GitHub account with no verified email. Commons shows "Your GitHub account has no verified email. Add one at GitHub, or sign up with email." Nothing is created.
3. **An expired or tampered attempt:** a return with an unknown or reused state, after 10 minutes, or in a different browser. Commons shows "That sign-in link has expired. Please try again." Nothing is created.
4. **Too many attempts:** the rate-limit message, as for password sign-in.
5. **A provider not set up in this environment:** for example, its keys are missing on a preview deployment. Its button is not shown. Email and password still work.
6. **Leaving the username step:** abandoning "Choose your username" for more than 10 minutes creates nothing, and the person starts again.
7. **An erased account:** an account erased after its 30-day grace period has no connections left. The same identity signs up as a new person (F1).

## Functional requirements

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-1 | Provider buttons on the sign-in, sign-up and invite sign-in steps. | 1, 2 | Given Google and GitHub are set up, when `/login` or `/register` loads, then "Continue with Google" and "Continue with GitHub" are shown above the email form, and choosing one sends the person to that provider's consent screen; given a provider is not set up, then its button is not shown. |
| FR-2 | Identity scopes only. | 5 | Given a provider sign-in starts, then the requested scopes are exactly `openid email profile` (Google) and `read:user user:email` (GitHub). |
| FR-3 | New person: choose a username, then the account is created. | 1 | Given a provider returns an identity that is not connected and whose verified email has no Commons account, when the flow completes, then "Choose your username" shows that email read-only and a valid, available suggested username. When the person chooses Create account, then an account exists with that email and username, no password and this identity connected, and they are signed in. |
| FR-4 | Username suggestion. | 1 | Given a GitHub login or Google name, then the suggestion is lower case, keeps only letters, digits and underscores, is 3 to 30 characters, and gets a numeric suffix if taken. The person can change it, and the field shows availability and the existing username rules. |
| FR-5 | Provider photo, offered and ticked. | 1 | Given the provider returns a photo, then the username step shows it with "Use this photo" ticked. When the account is created with the box ticked, then the photo becomes the profile photo, stored like an uploaded one. Unticked, the profile shows initials. |
| FR-6 | Sign in with a connected identity. | 2 | Given an identity connected to an account, when the provider returns it, then that account is signed in (a new session) and the person lands on a safe `next` path or Home. |
| FR-7 | Two-step applies to provider sign-ins. | 4 | Given an account with two-step on, when it signs in with a provider, then no session exists until a valid authenticator or recovery code is entered, exactly as after a password. |
| FR-8 | No automatic linking on an email match. | 4 | Given an identity that is not connected and whose verified email belongs to an existing account, when the provider returns it, then the person is not signed in and nothing is connected; "You already have an account" is shown. |
| FR-9 | Connect after proving ownership. | 3, 4 | Given F3, when the person enters the account's correct password (and a two-step code if on), or completes a sign-in with another identity already connected to that account, then the identity is connected and they are signed in. Given a wrong password or code, then nothing is connected and a failed sign-in is recorded. |
| FR-10 | Only verified provider emails are used. | 4 | Given Google returns `email_verified` false, or GitHub has no verified email, then the flow stops with the "no verified email" message and nothing is created or connected. Given GitHub has several verified emails, then the primary verified one is used. |
| FR-11 | Identities are matched by the provider's user id, not by email. | 4 | Given a connected identity whose email changed at the provider, when it signs in, then it still signs in to the same account. Given a Commons email change, then connections are unaffected. |
| FR-12 | One identity, one account. | 4 | Given an identity connected to account A, when someone signed in as account B tries to connect it, then it is refused with "This Google account is already connected to another Commons account" and nothing changes. An account has at most one identity per provider. |
| FR-13 | Connected accounts in Settings. | 3 | Given a signed-in person, when they open Settings → Security, then a "Connected accounts" section lists Google and GitHub, each as connected (with its email and the date connected) or not, with Connect or Disconnect. |
| FR-14 | Connect from Settings. | 3 | Given a provider not connected, when the person chooses Connect and approves, then they return to Connected accounts and that identity is connected (subject to FR-12). |
| FR-15 | Never remove the last way in. | 3, 6 | Given an account whose only way to sign in is one identity, then its Disconnect is disabled with "Add a password or connect another account first", and a direct request to disconnect is refused by the server. |
| FR-16 | Disconnect. | 3 | Given an account with another way to sign in, when the person disconnects a provider and confirms, then the connection is removed. Sessions already signed in stay signed in. |
| FR-17 | Add a password. | 6 | Given an account without a password, then Settings → Account → Password offers "Add a password". When the person confirms it's them (FR-18) and saves a valid new password twice, then the account has a password and can sign in with email and password. |
| FR-18 | Confirm it's you without a password. | 4, 6 | Given an account without a password, when the person starts changing email, closing the account, turning off two-step or adding a password, then they confirm with a connected provider instead of a password. The action is then allowed for 10 minutes in that session, and any two-step code it already asks for is still required. |
| FR-19 | Return to where you started. | 2 | Given a provider flow started with a `next` path (an invite, for example), when it completes, then the person lands on that path if it is a safe same-site path, else on Home. |
| FR-20 | Cancelled, failed, expired and tampered attempts create nothing. | 4 | Given the person cancels at the provider, the provider returns an error, or the returning state is missing, unknown, used before, older than 10 minutes, or from another browser, then no account, connection or session is created, and the matching F9 message is shown. |
| FR-21 | Closed accounts in their grace period. | 2 | Given an account closed less than 30 days ago, when it signs in with a connected identity, then it is restored and "Welcome back" is shown, as after a password sign-in. Given an erased account, then its connections no longer exist (FR-27). |
| FR-22 | Sessions show how you signed in. | 4 | Given a session created by a provider sign-in, then Settings → Security → Sessions shows it like any session, with "Signed in with Google" (or GitHub). |
| FR-23 | The security log records provider events. | 4 | Given a provider sign-in, a failed provider sign-in, a connection, a disconnection or a password added, then the security log shows it with time, device and place. A provider sign-in names the provider. |
| FR-24 | Live updates. | 3 | Given the person has Settings open in two tabs, when they connect or disconnect a provider, or add a password, in one tab, then the other tab's Connected accounts and Password sections update within 5 seconds without a refresh. |
| FR-25 | Rate limits. | 4 | Given more than 20 provider sign-in starts or returns from one address in a minute, or more than 10 F3 password attempts from one address in a minute, then further ones get the rate-limit message, and the event is recorded. |
| FR-26 | Landing pages and changelog. | 1 | Given the release, then the Security page says Commons supports sign-in with Google and GitHub with identity only, and the Changelog has an entry. |
| FR-27 | Closing and data export include connections. | 4 | Given an account is erased after its grace period, then its connections are deleted. Given a data export, then it lists connected providers and their emails, never tokens. |

## Non-functional requirements

| ID | Requirement | Measure |
| --- | --- | --- |
| NFR-1 | Standard, safe OAuth. | Authorization code flow with PKCE (S256) and a single-use `state` for both providers, plus a `nonce` and ID-token checks (issuer, audience, expiry) for Google. `state` and the code verifier live in an HttpOnly, Secure, SameSite=Lax cookie for at most 10 minutes. Tested: a reused, missing, expired or mismatched `state` is refused. |
| NFR-2 | Identity only, no tokens kept. | After a provider flow completes, the database holds no provider access, refresh or ID token. Stored per connection: provider, provider user id, the verified email used, a display name, and the time connected. Tested by inspecting what is stored. |
| NFR-3 | Secrets stay secret. | Client ids and secrets come from environment variables, are never sent to the browser or logged, and are not in the repository (the existing secret scan passes). |
| NFR-4 | Accessible. | The new buttons, pages and Settings section pass WCAG 2.2 AA in light and dark (the existing automated check: 0 violations). Provider buttons are real buttons with text labels ("Continue with Google") and are keyboard reachable. Errors are announced. |
| NFR-5 | Provider branding. | The Google button follows Google's sign-in branding (logo, "Continue with Google"). The GitHub button uses the GitHub mark. Both work in light and dark. |
| NFR-6 | Fast enough. | Commons' own handling of a provider return (excluding the provider's time) takes under 800 ms at the 95th percentile in production logs. The sign-in and sign-up pages load no provider script. |
| NFR-7 | Provider outages don't block email sign-in. | If a provider is down or times out (5 s), only that provider's flow fails, with the F9 message. Email and password sign-in is unaffected. |
| NFR-8 | Testable without real providers. | CI runs every flow (F1–F9) end to end against a stand-in provider that speaks the same protocol. No real Google or GitHub account is used in tests. |
| NFR-9 | $0. | No paid service or plan. Google and GitHub OAuth apps are free. |

## Permissions

Everything here is about a person's own account, not a workspace, so workspace roles don't change anything. Tenant scoping: a person can only see and change their own connections.

| Action | Signed out | Signed in (owner, admin or member of any workspace) |
| --- | --- | --- |
| Start sign-up or sign-in with a provider | Yes | No: already signed in (the buttons aren't shown) |
| Complete F3 (prove ownership and connect) | Yes, with the account's password or another connected identity | No |
| See Connected accounts | No | Own account only |
| Connect a provider | No | Own account only, subject to FR-12 |
| Disconnect a provider | No | Own account only, subject to FR-15 |
| Add a password | No | Own account only, after FR-18 |
| See another person's connections | No | No, including owners and admins |

## States and copy

- **Buttons:** "Continue with Google", "Continue with GitHub". The divider below them reads "or".
- **Choose your username:**
  - title "Choose your username";
  - the line "You're signing up with Google as maya@example.com.";
  - the checkbox "Use this photo";
  - the button "Create account".
  - While the name is checked: "Checking…". When it's taken: "That username is taken. Try maya_2."
- **You already have an account:**
  - title "You already have an account";
  - the body "maya@example.com already has a Commons account. Sign in with its password to connect Google. Next time you can continue with Google.";
  - the button "Sign in and connect";
  - the link "Use a different account".
  - With no password but another connection: "Continue with GitHub to connect Google".
- **Connected after F3:** "Google is now connected."
- **Connected accounts, empty:** "No accounts connected. Connect Google or GitHub to sign in with one click."
- **Connected accounts, a connected row:** "Google · maya@example.com · Connected 7 Dec 2026", with the button "Disconnect".
- **Disconnect confirmation:** "Disconnect Google? You won't be able to sign in with this Google account until you connect it again." The buttons are "Disconnect" and "Cancel".
- **Disconnect disabled:** "Add a password or connect another account first, so you can still sign in."
- **Already connected elsewhere:** "This Google account is already connected to another Commons account."
- **No verified email:** "Your GitHub account has no verified email. Add one at GitHub, or sign up with email."
- **Cancelled:** "Sign-in with Google was cancelled. You can try again or use another way."
- **Expired:** "That sign-in link has expired. Please try again."
- **Provider error:** "Google didn't respond. Please try again, or use another way to sign in."
- **Add a password:** the title "Add a password"; the help text "Add a password so you can also sign in with your email."; the success message "Password added."
- **Confirm it's you:** the title "Confirm it's you"; the body "Your account has no password, so confirm with an account you've connected."; one button per connected provider.
- **Sessions:** "Signed in with Google".
- **Security log:**
  - "Signed in with Google"
  - "Sign-in with Google failed"
  - "Connected Google"
  - "Disconnected Google"
  - "Added a password"

## Out of scope

Carried from the PRD:
- other providers;
- enterprise SSO;
- using provider data beyond identity;
- email password reset and email verification for password accounts, which need the sending domain;
- any change to sessions, tokens, CSRF or two-step once signed in.

Decided while writing:
- **Provider sign-in on Vercel preview deployments:** previews have changing URLs, and providers need registered callback URLs. Provider buttons are hidden on previews (F9.5), and CI covers the flows with the stand-in provider. The TDD can revisit this with a fixed callback.
- **Keeping the photo in sync:** a provider photo is copied once at sign-up when ticked, and never re-synced afterwards.
- **Choosing which identity to connect:** a person who has two Google accounts picks one at Google's own account chooser. Commons has no picker of its own.

## Traceability

| PRD goal | FRs and NFRs |
| --- | --- |
| 1. Create an account with a provider | FR-1, FR-3, FR-4, FR-5, FR-26, NFR-4, NFR-5, NFR-6 |
| 2. Sign in with a provider, including invites | FR-1, FR-6, FR-19, FR-21, NFR-7 |
| 3. Connect and disconnect without losing access | FR-9, FR-13, FR-14, FR-15, FR-16, FR-24 |
| 4. As safe as a password sign-in | FR-7, FR-8, FR-9, FR-10, FR-11, FR-12, FR-18, FR-20, FR-22, FR-23, FR-25, FR-27, NFR-1, NFR-3, NFR-8 |
| 5. Identity only | FR-2, NFR-2 |
| 6. Add a password as a fallback | FR-15, FR-17, FR-18 |
| Constraints ($0, testable) | NFR-8, NFR-9 |
