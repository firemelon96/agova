# ADR-0010: Account lifecycle over email: verification, password reset, and invitations

- Status: Accepted
- Date: 2026-12-06
- Decision owner: Product owner

## Context

ADR-0009 made sign-up invite-only because AGOVA could not send email. Today the operator command creates an account with a generated temporary password that the operator hands over out of band. Consequences of that:

- Nobody proves they control their email address.
- A forgotten password needs an operator.
- Invited users keep the temporary password, because there is no change-password screen.

The product owner chose **Resend** as the email provider, sending from the **palawanwebsolutions.com** domain (2026-12-06). That domain is **temporary**: the owner will buy AGOVA's own domain and move sending to it. The comparison is summarized under Options. This ADR decides how accounts are verified, recovered, and invited once email exists. OAuth sign-in is a separate decision (ADR-0011).

Facts this ADR relies on, checked against the Better Auth 1.7.29 source:

- **Email verification:** `emailVerification.sendVerificationEmail` sends the link. With `emailAndPassword.requireEmailVerification: true`, an unverified user cannot sign in. `sendOnSignIn` re-sends the link on such an attempt. Links expire after `expiresIn`, 3600 seconds by default.
- **Password reset:** `emailAndPassword.sendResetPassword` sends the link, which is `<baseURL>/api/auth/reset-password/<token>?callbackURL=…`. The token is in the URL **path**.
- **Reset tokens:** single-use, valid for `resetPasswordTokenExpiresIn` (3600 seconds by default). One setting covers every reset link.
- **Unknown emails:** a reset request for an unknown email returns the same response as for a known one.
- **Sessions after a reset:** `revokeSessionsOnPasswordReset` is off by default.
- **Completing a reset does not set `emailVerified`.** `onPasswordReset` runs afterwards and can set it.
- **Built-in rate limit:** 3 requests per 60 seconds per IP for `/request-password-reset` and `/send-verification-email` (enabled in every environment since ADR-0009).

## Decision drivers

- Users can recover their own accounts without an operator.
- No passwords handed over out of band.
- Prove email ownership before an account is usable.
- Keep the provider replaceable: Better Auth only needs a send callback, so the rest of the code should not depend on Resend.
- Never log tokens, links, or passwords (CLAUDE.md principle 15, ADR-0009 review item L4).
- Stay within pilot cost and operations: a single API instance and no job queue yet.

## Options considered

### Email provider (owner decision, 2026-12-06)

| | Resend | Postmark | Amazon SES | Brevo |
|---|---|---|---|---|
| Free tier | 3,000 per month, at most 100 per day | 100 per month | None for new customers since July 2026 | 300 per day |
| First paid plan | $20 per month for 50,000 | $15 per month for 10,000 | About $0.10–0.16 per 1,000 | About $9 per month |
| Fit | Simple API and Node SDK; Tokyo sending region | Strong transactional reputation | Cheapest at scale; most setup | Marketing-first |

Resend was chosen: lowest setup for the pilot, a free tier that covers account email, and a sending region near the Philippines. Prices were taken from vendor and third-party pages on 2026-12-06 and must be re-checked before a paid plan.

### Invitations

**A. Keep temporary passwords (status quo).**
- Benefits: already built.
- Trade-offs: a password travels out of band; the email is never verified; a change-password screen becomes urgent.

**B. Invite by email with a set-password link (recommended).** The operator command creates the account, then triggers Better Auth's password-reset email. The invitee chooses a password through the link.
- Benefits:
  - No password is handed over.
  - Following the link proves inbox control.
  - It reuses Better Auth's single-use tokens.
- Trade-offs:
  - Better Auth has one reset-link lifetime. Superseded during slice 3: AGOVA creates the invitation token itself, so invitations last 72 hours while reset links keep 1 hour (owner decision, 2026-12-06).
  - The email must read as an invitation, not a reset, so the send callback needs to know which one it is sending.

**C. Better Auth magic links or email OTP for invitees.**
- Trade-offs: adds a plugin and a second way to sign in that we do not otherwise need.

### Public sign-up

**A. Stay invite-only for the pilot (recommended).** Pilot businesses are onboarded by us (PD-001).
- Benefits: no open registration to abuse; no email-quota exhaustion from sign-up spam.
- Trade-offs: no self-serve onboarding.

**B. Reopen public sign-up with required verification.**
- Benefits: self-serve.
- Trade-offs:
  - Needs bot protection (for example a CAPTCHA) and abuse monitoring.
  - Sign-up spam could exhaust the free tier's 100 emails per day.
  - This is a product decision about self-serve onboarding, which belongs with pricing (PD-008).

### Calling Resend

**A. Plain `fetch` to Resend's REST endpoint (`POST /emails`) (recommended).**
- Benefits: no new dependency; we only need one endpoint.
- Trade-offs: we write and test the small request and error handling ourselves.

**B. The official `resend` SDK.**
- Benefits: typed client; maintained by the vendor.
- Trade-offs: one more dependency, plus its transitive dependencies, for a single call.

## Decision

**Accepted (2026-12-06, product owner).** Owner decisions:

- Resend as the provider.
- `mail.palawanwebsolutions.com` as the temporary sending subdomain (configured by the owner).
  Replaced on 2026-12-18 by `mail.getkumpas.com`, Kumpas's own domain (owner).
- Invitations by email (option B).
- Invite-only sign-up for the pilot (option A).

The rest of this section is the accepted design.

### Sending

- **Domain (owner decision, temporary):** a dedicated subdomain, `mail.palawanwebsolutions.com`, so AGOVA's sending reputation and DNS stay separate from any mail the root domain already handles. When AGOVA's own domain is bought, sending moves to `mail.<agova-domain>` with the same setup. The code reads the sender only from `EMAIL_FROM`, so the move is a DNS and configuration change, not a code change. **Moved 2026-12-18:** `Kumpas <no-reply@mail.getkumpas.com>`, verified in Resend with SPF, DKIM and DMARC (`p=none`). The move needed a new Resend API key: the old one had sending access for the old domain only, and Resend answered HTTP 400 until it was replaced.
- **DNS:** SPF and DKIM records as Resend provides them. DMARC on the subdomain, starting at `p=none` with reports, then moving to `quarantine` after delivery is verified.
- **Region and sender:** sending region Tokyo (`ap-northeast-1`), if the plan allows it; otherwise the default region. Sender `AGOVA <no-reply@mail.palawanwebsolutions.com>`.
- **Configuration:** new API environment variables `RESEND_API_KEY` (a secret; a key restricted to sending access) and `EMAIL_FROM`. Both are validated at startup like the existing variables. `.env.example` gets placeholders only.
- **Code location:** `packages/notifications` (the target layout in CLAUDE.md) holds:
  - an `EmailSender` interface;
  - a Resend adapter, using plain `fetch`;
  - a test adapter that captures messages in memory;
  - a development adapter that writes messages to a git-ignored `.outbox/` folder, not to the logger.
  - since 2026-12-08, one shared HTML layout (`composeEmail`, React Email components rendered with React's own `renderToStaticMarkup`; owner decision). An email is written once as blocks; its plain-text part, kept for every email, and its HTML part are both built from them. Seven emails use it: invitation, verification, password reset, member added, the two ownership emails, and new online booking. The security warnings saved in the email outbox (admin and PayMongo changes) stay plain text (owner decision). The header is a text wordmark, with no images or remote resources. It adds about 1.8 MB to the API bundle, 40 ms to startup and 2 ms per email.

  `packages/auth` receives the sender through `createAuth` options and never imports Resend.
- **Sending without blocking:** the request does not wait for the send, as Better Auth recommends, to avoid timing differences. Failures are logged without the recipient's link or token. There is no retry queue yet (Redis and BullMQ are later); the user can request again.

### Email verification

- `requireEmailVerification: true`, `sendOnSignIn: true`, `expiresIn: 3600`, `autoSignInAfterVerification: false`.
- Existing unverified accounts get a verification link the next time they try to sign in. Today only test accounts exist.
- Better Auth sends the link only after a sign-in with the **correct** password. The email says so, and tells the reader to reset their password if it was not them.
- The sign-in form sends `callbackURL: /sign-in?verified=1`, so the link returns the user to sign-in with a confirmation, or with an error for an expired or invalid link.
- **`/send-verification-email` is disabled** (`disabledPaths`, owner decision 2026-12-06, slice 4). Otherwise anyone could email any unverified address, for example invitees who have not accepted, and use up the quota. Signing in with the correct password re-sends the link.
- **The verification link is a signed token (JWT) valid for 1 hour, not a stored single-use token.** Reusing it only verifies the same email again; it never signs anyone in (`autoSignInAfterVerification: false`).
- Invitations and resets already set `emailVerified`, so in practice this step applies to accounts created before slice 3 and to accounts seeded with `createCredentialUser` (which now defaults to unverified).

### Invitations (owner decision: option B)

- `pnpm --filter @agova/api user:create` (and `node dist/create-user.js` in the image) creates the account **without a password record**, so nobody can sign in until the invitee sets one.
- It then creates a reset token the way Better Auth's own route stores it (`reset-password:<token>`, valid for **72 hours**, owner decision 2026-12-06) and emails an invitation link to Better Auth's `/api/auth/reset-password/<token>?callbackURL=/reset-password?invite=1`.
  - Better Auth validates the link.
  - Its reset endpoint creates the credential account when the invitee chooses a password.
  - `inviteUser` in `packages/auth` waits for the send, so a failure reaches the operator.
- Completing the flow sets `emailVerified: true` through `onPasswordReset`, because the user proved inbox control. Ordinary resets do the same.
- `user:create --resend --email …` deletes the user's outstanding reset and invitation tokens and sends a new link. It refuses users who already have a password; they use "Forgot your password?".
- An invitee who misses the 72 hours can also use "Forgot your password?", which gives a 1-hour link.
- The temporary-password output is removed.

### Password reset and change

- **Forgot password:** web pages `/forgot-password` (request) and `/reset-password` (choose a new password). The response is the same whether or not the email exists.
- **Reset links:** `resetPasswordTokenExpiresIn: 3600`, single-use (Better Auth's default).
- **Sessions:** `revokeSessionsOnPasswordReset: true`, so a reset signs out every device.
- **Change password:** a screen on `/account` using Better Auth's `/change-password` with `revokeOtherSessions: true`.

### Public sign-up (owner decision: option A)

- `disableSignUp` stays `true` for the pilot. Reopening it is a separate product decision, together with bot protection.

### Logging (ADR-0009 review item L4, required in the same change)

- Request logs must not contain the reset token or the verification token. This means redacting:
  - the path segment after `/api/auth/reset-password/`;
  - the `token` query parameter on every route;
  - the `callbackURL` query parameter where it carries a token.
- An integration test asserts that no token from a captured email appears in the logs.

## Consequences

### Positive

- Users verify their email, recover access, and change passwords without an operator.
- No password is ever handed over; the temporary-password gap from ADR-0009 closes.
- Resend sits behind one interface, so switching to SES or Postmark later means rewriting one adapter.

### Negative / trade-offs

- **Sender name versus domain (temporary):** until AGOVA's own domain exists, emails say AGOVA but come from palawanwebsolutions.com, which some recipients may find confusing. The move needs new DNS records and starts a new sending reputation, so do it before the pilot widens.
- **Invitation tokens follow Better Auth's internal reset-token format.** An upgrade could change it silently. Mitigation: exact version pin, plus integration tests that follow the invitation link through Better Auth's own routes.
- **Longer-lived invitation tokens (72 hours)** are a longer exposure than reset links. They work once, only for an account without a password, and setting the password ends them.
- **No queue:** a failed send is not retried automatically.
- **Personal data at Resend:** recipient names and email addresses are processed by Resend, a US company. The Philippine Data Privacy Act's requirements for outsourced processing apply (see follow-ups).

### Risks

- **Email quota exhaustion:** someone triggers many reset or verification emails and uses up the free tier's 100 per day, which also blocks legitimate emails. Mitigations:
  - Better Auth's 3-per-60-seconds limit per IP;
  - invite-only sign-up;
  - quota alerts in Resend;
  - moving to the paid plan before a wider pilot.
- **Spoofable rate-limit IP:** the per-IP limit depends on the edge proxy overwriting `X-Forwarded-For` (ADR-0009 production checklist).
- **Tokens in logs:** if the redaction above regresses, tokens leak. Mitigation: the integration test that scans logs for captured tokens.
- **Known gap: Next.js proxy errors.** When the API is unreachable, Next.js prints `Failed to proxy <full URL>` to the web server's output, including a reset token in the path. There is no setting for this message. The exposure needs an API outage while a link is being opened; the token is single-use and expires within an hour. Revisit if web logs are shipped to a third party. (`next dev` request logging is configured to skip token URLs.)
- **Delivery to spam:** a new domain has no sending reputation. Mitigations:
  - SPF, DKIM, and DMARC;
  - plain, short templates;
  - a test send to Gmail and Outlook before the pilot.
- **Upgrade risk:** the invitation flow relies on Better Auth's reset flow and `onPasswordReset`. Mitigation: exact version pin, plus integration tests for invite, verify, reset, and change.

## Follow-up actions

- [x] Owner: confirm the sending subdomain, invitation option B, and invite-only sign-up (option A). Confirmed 2026-12-06.
- [x] Owner: accept or revise this ADR. Accepted 2026-12-06.
- [x] Configure `mail.palawanwebsolutions.com` in Resend with its DNS records (owner, 2026-12-06).
- [x] Buy Kumpas's own domain; set up `mail.<domain>` in Resend (SPF, DKIM, DMARC); switch `EMAIL_FROM`; send a test email (owner, 2026-12-18: `getkumpas.com`, test email delivered).
- [ ] Send test emails to Gmail and Outlook and check SPF, DKIM and DMARC pass; then, after about a week, remove `mail.palawanwebsolutions.com` from Resend and delete the old API key.
- [x] Create a Resend API key with sending access only and store it outside the repository (owner, 2026-12-18, for `mail.getkumpas.com`).
- [ ] Review the Philippine Data Privacy Act obligations for Resend as a processor: Resend's data processing agreement and AGOVA's privacy notice.
- [x] Implement in slices (all done 2026-12-06):
  1. `packages/notifications` and the log redaction (L4).
  2. Password reset and the change-password screen.
  3. Email invitations replacing temporary passwords.
  4. Email verification.
- [ ] Re-check Resend pricing and region availability before moving to a paid plan.
- [x] ADR-0011: OAuth sign-in (providers and account-linking rules), which builds on verified emails. Accepted and built (2026-12-06).

## References

- ADR-0007 (Better Auth with an explicit API session-verification boundary)
- ADR-0009 (Session verification through a same-origin proxy), including review item L4 and the production checklist
- SAD v1.1 technology table: Email, Resend (`docs/architecture/SAD.md`)
- Better Auth 1.7.29 source: `api/routes/password.mjs`, `api/routes/email-verification.mjs`; `@better-auth/core` `types/init-options`
- Resend documentation: domains and regions, pricing
