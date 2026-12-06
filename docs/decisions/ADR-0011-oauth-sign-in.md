# ADR-0011: OAuth sign-in with Google, for invited users only

- Status: Accepted
- Date: 2026-12-06
- Decision owner: Product owner

## Context

AGOVA accounts are invite-only (ADR-0009). Users sign in with an email and password, and
email is now verified, recoverable and used for invitations (ADR-0010). The product owner
wants users to be able to sign in with an existing provider account as well, to make
onboarding easier (SAD §2, "simple onboarding"). No product requirement asks for a
particular provider.

Better Auth (ADR-0007) supports OAuth providers. Its behaviour in the version in use
(1.7.29), read from its source:

- **Automatic linking.** When a provider sign-in returns an email that an AGOVA user already
  has, Better Auth attaches the provider account to that user, but only if:
  1. the provider reports the email as verified, or the provider is on the
     `trustedProviders` list (which skips that check); and
  2. the AGOVA user's own email is verified (`requireLocalEmailVerified`, default `true`).

  Otherwise it redirects with `error=account_not_linked`.
- **Sign-up** through a provider is turned off per provider with `disableSignUp`. An email
  that matches no user then redirects with `error=signup_disabled`. Password sign-up being
  disabled (ADR-0009) does not affect providers.
- **Linking while signed in** (`/link-social`) also requires a trusted provider or a
  verified provider email, and the emails must match unless `allowDifferentEmails` is set.
- **Unlinking** a user's only sign-in method is refused (`FAILED_TO_UNLINK_LAST_ACCOUNT`).
- **Providers differ on email verification.** Google returns `email_verified`. Facebook
  usually reports `false`, so Better Auth will link it only if it is trusted. Apple and
  Microsoft report verification in their own ways.
- **Built-in protections.** OAuth state is stored in PostgreSQL (the default for
  database-backed sessions) and the flow uses PKCE. Callback URLs are checked against the
  trusted origins, which is only the web origin (ADR-0009).
- **Tokens.** Provider access and refresh tokens are stored in the `account` table,
  encrypted only when `account.encryptOAuthTokens` is set.
- **Defaults for Google.** Scopes are `openid email profile`, with no offline access unless
  configured.
- **Callback route.** The provider redirects to `<BETTER_AUTH_URL>/api/auth/callback/<provider>`,
  which is the web origin. The web app's same-origin proxy already forwards `/api/auth/*` to
  the API (ADR-0009), so no new routing is needed.

## Decision drivers

- Keep invite-only: provider sign-in must not create accounts.
- No account takeover through linking. A provider login may join an AGOVA account only when
  the provider has verified that the person controls the email.
- Start with the provider most AGOVA users already have and that verifies emails.
- Collect and store as little provider data as possible (Philippine Data Privacy Act).
- Reuse the existing same-origin proxy, rate limiting and log redaction.
- Small scope: no feature the pilot does not need.

## Options considered

### Providers

#### Option P1: Google only (selected)

Benefits: widely used by small businesses (Gmail, Google Workspace); reports
`email_verified`, so automatic linking stays safe; basic scopes need no special approval
from Google.
Trade-offs: users without a Google account keep using passwords.

#### Option P2: Google and Facebook

Benefits: Facebook is very widely used in the Philippines.
Trade-offs: Facebook does not report verified emails. It could only be linked if it were
trusted, and trusting it would let anyone whose Facebook account shows a matching email
into that AGOVA account. Meta also requires a data-deletion URL and app review steps.

#### Option P3: Also Apple or Microsoft

Benefits: covers iPhone users and Microsoft 365 businesses.
Trade-offs: Apple sign-in is only required for native iOS apps that offer other social
logins, and needs a paid Apple developer account. No pilot business has asked for
Microsoft. Each provider adds setup, secrets and tests.

### Account creation

#### Option S1: Providers sign in existing users only (selected)

Benefits: keeps invite-only; the operator still decides who has an account.
Trade-offs: a person without an invitation who tries Google sees an error.

#### Option S2: Providers create accounts

Benefits: self-serve sign-up.
Trade-offs: reverses ADR-0009's invite-only decision. Self-serve sign-up belongs with
organizations, onboarding and pricing decisions, which are not made.

### Invited users who have not accepted yet

An invited user exists with an unverified email and no password until they open the
invitation link (ADR-0010).

#### Option I1: They may accept with Google (selected)

Set `requireLocalEmailVerified: false`, so a Google login with a matching, Google-verified
email links to the invited user and marks the email verified.
Benefits: business owners can skip choosing a password.
Trade-offs: relaxes a Better Auth default. That default guards against someone signing up
with another person's email and a password, then having the owner's provider login join
that account. In AGOVA nobody can sign up: only the operator creates users, so an
unverified user has no password anyone else controls. (Since ADR-0012, organization owners and
admins can also invite people. Their invitations create the account without a password in the
same way, so the invariant still holds: no unverified user has a password someone else chose.) Google must stay off the trusted list,
so the Google-verified email check still applies.

#### Option I2: They must set a password first

Benefits: keeps the default.
Trade-offs: a user who clicks "Continue with Google" before opening the invitation gets an
error and must go back to the email.

### Managing linked accounts

#### Option M1: "Connected accounts" on the Account page (selected)

Users can connect Google (same email only) and disconnect it unless it is their only sign-in
method.
Benefits: users control their sign-in methods; a password user can add Google.
Trade-offs: one more card, and tests for it.

#### Option M2: Linking only through sign-in

Benefits: less UI.
Trade-offs: no way to disconnect Google.

## Decision

**Accepted by the product owner on 2026-12-06:** options P1, S1, I1 and M1.

1. **Google is the only provider.** Facebook, Apple and Microsoft are deferred (see Options
   for why).
2. **Providers sign in existing users only.** Google is configured with `disableSignUp: true`.
   A Google email with no AGOVA account returns to sign-in with: "No AGOVA account uses this
   email. Ask your administrator for an invitation."
3. **Linking rules:**
   - Automatic linking on sign-in stays on, for Google-verified emails only.
   - Google's verification counts only where Google is authoritative for the address: Gmail
     addresses and Google Workspace accounts (the `hd` claim). Other addresses are checked by
     Google only when the Google account is created, so a recycled mailbox or a re-registered
     domain could still carry `email_verified`. Those users sign in with a password or accept
     through the invitation link. (Owner decision, 2026-12-06, after the slice 2 security
     review.)
   - `trustedProviders` stays empty.
   - `requireLocalEmailVerified: false`, so an invited user can accept by signing in with
     Google. That marks their email verified.
   - Different emails are never linked (`allowDifferentEmails` stays `false`).
4. **Account page:** a Connected accounts card to connect and disconnect Google. Removing
   the last sign-in method is refused. A user with only Google can add a password through
   "Forgot password", which creates the credential (ADR-0010).
5. **Data minimization:**
   - Request only `openid email profile`, without offline access.
   - Set `account.encryptOAuthTokens: true`.
   - A Google sign-in does not overwrite the user's name (`overrideUserInfo` stays off).
   - AGOVA does not call Google APIs.
6. **Configuration:**
   - Google is enabled only when both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set.
     Setting one without the other fails startup.
   - The secret lives only in environment variables.
   - Nothing becomes required in production.
   - The authorized redirect URI is `<BETTER_AUTH_URL>/api/auth/callback/google`
     (locally `http://localhost:3000/api/auth/callback/google`).
7. **Errors:**
   - Provider errors return to `/sign-in?error=<code>`, and the page maps each known code
     (`signup_disabled`, `account_not_linked`, `email_does_not_match`,
     `account_already_linked_to_different_user`, cancelled consent) to a plain message.
   - Unknown codes get a generic message.
8. **Logging:**
   - The API's log redaction already blanks query values, including the callback's `code`
     and `state`.
   - `next dev` request logging also ignores `/api/auth/callback/`.

### Prerequisites outside the code

- **Development:** the owner creates a Google Cloud project, an OAuth consent screen
  (external, Testing mode, test users added) and a web OAuth client. The client ID and
  secret go in `.env`.
- **Production is blocked until both exist:**
  - AGOVA's own domain, verified with Google as an authorized domain;
  - a published privacy policy, and a homepage, on that domain.

  Google needs both to publish the consent screen. The privacy policy is also an open Data
  Privacy Act item (ADR-0010). The exact current Google console requirements are confirmed
  while writing the setup guide.

## Consequences

### Positive

- Faster sign-in for users with Google accounts, and an invitation can be accepted in one
  click.
- No change to who can have an account.
- A Google-verified email counts as verified, so those users skip the verification step.

### Negative / trade-offs

- A second sign-in path to test and support.
- One Better Auth default (`requireLocalEmailVerified`) is relaxed. Revisit it if self-serve
  sign-up is ever added (see Risks).
- Users without Google gain nothing until another provider is added.

### Risks

- **Account takeover through linking.** Limited to Google-verified Gmail and Google Workspace
  emails, with no trusted providers. A Workspace administrator of the user's domain still
  controls that user's Google account; that is the domain's own trust boundary. **If password sign-up is ever enabled, `requireLocalEmailVerified` must return
  to `true` in the same change.**
- **A typo in an invitation email** sends access to whoever owns that address. This is the
  same risk as the password invitation (ADR-0010). The operator must check the address.
- **Lost Google account.** The user can still recover by email (password reset).
- **Third-party processing.** Google processes sign-in data. Add it to the Data Privacy Act
  review alongside Resend.
- **Lockout through Google.** A Google outage or suspended account blocks Google sign-in.
  Password reset remains available.

## Follow-up actions

- [x] Owner: create the Google Cloud project, consent screen (Testing) and OAuth client for
      local development.
- [x] Slice 1: Google sign-in for existing users (2026-12-06).
  - Provider configuration, environment variables and the "Continue with Google" button.
    The web app learns whether Google is on from `GET /api/v1/auth/providers`.
  - Error messages and log handling.
  - Integration tests with Google's token response faked: a linked user signs in;
    automatic linking on a matching verified email; an unknown email is refused; an
    unverified Google email is refused; a tampered or reused `state` is rejected; no codes
    or tokens appear in logs; tokens are stored encrypted.
  - Added after the security review:
    - ID-token sign-in is turned off (`disableIdTokenSignIn`). That route skips state and
      PKCE and would accept any Google ID token issued for the client, with an optional
      nonce.
    - `/get-access-token`, `/refresh-token` and `/account-info` are disabled, so provider
      tokens never reach the browser.
    - The ID token is dropped on every account write (create, link, sign-in update), not
      only encrypted.
  - Notes:
    - Better Auth checks `Origin` only on requests that carry cookies. A cookieless
      cross-site start of `/sign-in/social` cannot read the response (CORS allowlist), its
      state is bound to a cookie in the starting browser, and return URLs are still checked.
    - Better Auth's own console logger prints the state value when a state is invalid or
      already used. Such a state cannot be used again. No codes or tokens are logged.
- [x] Slice 2: invited users accept with Google, and Connected accounts on `/account`
      (2026-12-06).
  - Owner answers (2026-12-06):
    - The invitation email mentions Google when it is enabled.
    - Connecting Google ends the user's open invitation and password-reset links (an
      `account.create.after` hook). `resendInvitation` refuses once any sign-in method exists.
    - Disconnecting Google keeps Better Auth's 24-hour fresh-session rule.
  - `requireLocalEmailVerified: false`; Google stays untrusted, so Google's own verification
    is still required.
  - `GET /api/v1/me` returns `signInMethods` (account id and `password` or `google`). The
    account page shows Connected accounts, and "Add a password" for Google-only users (the
    reset email flow) instead of "Change password". The invitation page offers Google.
  - Tests: accepting an invitation with Google (email verified, name kept, link ended, resend
    refused); a reset link ended by linking; a Google-only user adding a password; connect;
    different email, Google account owned by another user, and unverified Google email
    refused; `link-social` needs a session, the same site, and the redirect flow; disconnect;
    refusal to remove the last method, with a stale session, or another user's account.
  - Added after the security review:
    - Disconnecting Google signs the user out of their other sessions, which may have been
      started through that Google account (an `account.delete.after` hook).
    - `resendInvitation` checks again after storing the new link, so a link created while the
      user accepts with Google does not survive.
    - Unlink errors with Better Auth's internal wording show a generic message.
    - Only Gmail and Google Workspace accounts are trusted (decision 3), through
      `mapProfileToUser`. Tests: a verified non-Gmail address without `hd` is refused on sign-in
      and on connect; a Gmail address without `hd` is accepted.
    - Tests added: an invitee with an unverified Google email is refused and keeps the
      invitation; an unverified user who has a password is linked and verified (the reach of
      `requireLocalEmailVerified: false`); connecting through `/link-social` also ends reset
      links.
- [x] Slice 3: setup guide and a check against real Google (2026-12-06).
  - Setup guide: [docs/google-sign-in.md](../google-sign-in.md), checked against Google's
    help pages. Two findings: with only the basic scopes, Google needs no listed test users
    and does not expire their sign-in after 7 days; production needs a verified domain,
    homepage and privacy policy, but not Google's app verification.
  - Real check on `localhost:3000` with the owner's client and Gmail account:
    - Google sign-in links to the invited user and signs in again later; a real Gmail token
      passes the Gmail and Workspace rule.
    - An uninvited Google account is refused (`signup_disabled`).
    - Connect and disconnect work from `/account`.
    - A fresh invitee accepted with Google: the invitation link was ended at once. The
      account showed Connected accounts without Disconnect, and the "Add a password" card,
      whose button created a 1-hour password link. Setting a password through an emailed link
      (sent by Resend) was checked separately, through the reset flow.
    - The request log shows `state`, `iss`, `code` and `scope` as `[REDACTED]`; no codes or
      tokens appear in the API or web logs.
    - The Google account row has no ID token and no refresh token, the access token is
      encrypted, and the scopes are `openid`, `userinfo.email` and `userinfo.profile`.
  - Fixed while preparing the check:
    - `/account` read the server environment before the request, so `next build` tried to
      prerender it and the Docker build failed. It reads the request first again.
    - `email_verified` is also accepted as the string `"true"`, as in Google's documentation
      example.
- [ ] Before production: AGOVA domain verified with Google, privacy policy and homepage
      published, consent screen published, Data Privacy Act review updated.
- [ ] Later, separate decisions: other providers; self-serve sign-up.

## References

- SAD §2 (simple onboarding), §16 (security, privacy, and reliability)
- ADR-0007 (Better Auth), ADR-0009 (same-origin proxy, invite-only), ADR-0010 (email
  verification, invitations, password reset)
- Better Auth 1.7.29 source: `oauth2/link-account.mjs` (`handleOAuthUserInfo`,
  `linkOAuthAccount`), `api/routes/callback.mjs`, `api/routes/account.mjs`,
  `@better-auth/core/social-providers/{google,facebook}.mjs`
