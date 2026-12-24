# ADR-0009: Session verification through a same-origin proxy to the API

- Status: Accepted
- Date: 2026-12-06
- Decision owner: Product owner

## Context

ADR-0007 adopted Better Auth and required the Express API to verify the session on every protected request. It left the verification mechanism open until a spike. That spike ran on branch `spike/adr-0007-session-verification` and built a working slice:

- Better Auth inside the API, backed by PostgreSQL.
- `GET /api/v1/me` protected by a session check.
- Sign-in, account, and sign-out pages in the web app. Sign-up is invite-only: an operator command creates accounts.
- Rate limiting on the auth routes, enabled in every environment.
- Integration tests against PostgreSQL, plus end-to-end runs through the built servers and the Docker images.
- A security review (`security-reviewer` agent); its findings and their disposition are recorded below.

This ADR records the mechanism the spike validated.

Facts the decision rests on, checked against Better Auth 1.7.29 documentation and source:

- `toNodeHandler(auth)` mounts the auth routes in Express. It must come before `express.json()`.
- `auth.api.getSession({ headers })` looks the session up in the `session` table on each call unless `session.cookieCache` is enabled (it is off by default).
- Cookies default to `HttpOnly` and `SameSite=Lax`. `Secure` is added when the base URL is https or `NODE_ENV=production`.
- Origin/CSRF protection checks the `Origin` header against `baseURL` and `trustedOrigins`, and uses Fetch Metadata for cookie-less sign-in requests.
- **Better Auth disables its origin and CSRF checks by default when it detects a test environment** (`skipOriginCheck: isTest()` in `create-context.mjs`). The spike's first test run let an untrusted-origin sign-in through because of this.
- Rate limiting is enabled by default **only when `NODE_ENV=production`**. Storage defaults to in-process memory. Sign-in and sign-up have a built-in rule of 3 requests per 10 seconds per client IP and path.
- The rate limiter takes the client IP from `X-Forwarded-For` (configurable with `advanced.ipAddress.ipAddressHeaders`). A single value is used as-is. A multi-value chain resolves to no IP unless `advanced.ipAddress.trustedProxies` is set, and then the chain is read from the right. In production, requests without a resolvable IP share one bucket; in development and test they fall back to `127.0.0.1`.
- `emailAndPassword.disableSignUp` blocks the sign-up endpoint for server-side calls (`auth.api.signUpEmail`) as well as HTTP.
- Next.js 16 does not expose the client IP to `proxy.ts`. Its rewrite proxy forwards a client-supplied `X-Forwarded-For` unchanged and only fills in the socket address when the header is absent (verified in the spike).
- The JWT plugin documentation says it "is not meant as a replacement for the session". The bearer plugin is for clients that cannot use cookies, "use this cautiously".

## Decision drivers

- The API stays the single authority for authentication and authorization (ADR-0001, ADR-0007).
- Sign-out and revocation must take effect immediately.
- Keep cookies first-party: no cross-site cookies, no reliance on browser exceptions (Safari ITP).
- Minimize CSRF and CORS surface.
- Work identically on localhost and in production, without depending on undecided domains or hosting (PD-007).
- Stay within documented Better Auth and Next.js behaviour.

## Options considered

### Option A: Better Auth in the API; the browser reaches it through the web origin (same-origin proxy)

The web app's `src/proxy.ts` (Next.js 16 Proxy, Node.js runtime) rewrites `/api/auth/*` and `/api/v1/*` to `API_INTERNAL_URL`. The browser only talks to the web origin. Server components forward the incoming `cookie` header to the API.

Benefits:
- First-party, host-only cookie.
- No credentialed CORS.
- One trusted origin.
- The API remains the only verifier.
- Revocation is immediate (database lookup).
- The same setup works on localhost and behind any domain.

Trade-offs:
- One extra hop through Next.js for browser API calls.
- Next.js buffers proxied request bodies up to 10 MB (`proxyClientMaxBodySize`).
- The web app must stay up for browser API access.

### Option B: Better Auth in the API on its own subdomain, cookies shared across subdomains

The browser calls `api.<domain>` directly with `credentials: 'include'`. Better Auth sets the cookie on the parent domain (`advanced.crossSubDomainCookies`).

Benefits: no proxy hop.

Trade-offs:
- The cookie is sent to every subdomain.
- Requires credentialed CORS.
- Depends on domain decisions (PD-007).
- More configuration to get right on localhost.

### Option C: Signed tokens (Better Auth JWT plugin) for browser → API

Trade-offs:
- Documented as not a replacement for sessions.
- Revocation lags by the token lifetime (15 minutes by default).
- Adds key management and JWKS fetching.

### Option D: Bearer tokens (Better Auth bearer plugin)

Trade-offs:
- Intended only for clients that cannot use cookies.
- Tokens become readable by JavaScript.

### Option E: Better Auth in the web app; the API reads a shared session store

Trade-offs:
- Both apps need database access.
- Authentication logic leaves the API, contradicting ADR-0001.

## Decision

**Accepted (2026-12-06, product owner):** Option A.

### Configuration

- **Auth server:** Better Auth runs only in the API (`packages/auth` `createAuth`), mounted at `/api/auth/*splat` before `express.json()`.
- **Verification:** `requireSession` calls `auth.api.getSession()` on every protected request. `session.cookieCache` stays **off** so revocation is immediate. Enabling it later needs a new decision.
- **Base URL:** `BETTER_AUTH_URL` is the **web app's public origin** (locally `http://localhost:3000`). It is also the only entry in `trustedOrigins`.
- **Origin/CSRF checks:** `advanced.disableOriginCheck: false` is set explicitly, so the checks run in every environment, including tests.
- **Cookie:** `better-auth.session_token`, `HttpOnly`, `SameSite=Lax`, host-only (no `Domain`), `Path=/`. `Secure` in production. Default lifetime 7 days, refreshed daily (Better Auth defaults).
- **CORS:** not needed for browser auth. The API's `CORS_ALLOWED_ORIGINS` allowlist remains for future direct callers (for example the booking widget), never with wildcards.
- **Server-side reads:** web server components call `API_INTERNAL_URL/api/v1/me` with the forwarded `cookie` header. The web app never parses or verifies tokens itself.
- **Credentials:** email and password only for now. Email verification is off until an email provider is chosen.
- **Sign-up: invite-only** (`emailAndPassword.disableSignUp: true`) until an email provider exists. An operator creates accounts with `pnpm --filter @agova/api user:create` (`node dist/create-user.js` in the image). It prints a generated 144-bit temporary password once and has no `--password` option. The command calls `createCredentialUser` in `packages/auth`, which mirrors Better Auth's sign-up through its internal adapter.
- **Rate limiting:** `rateLimit.enabled: true` in every environment, `storage: 'memory'` (single API instance), defaults of 100 requests per 10 seconds plus Better Auth's stricter sign-in and sign-up rule.
- **Client IP:** `advanced.ipAddress.ipAddressHeaders: ['x-forwarded-for']`, set explicitly. The app cannot tell a real value from a forged one. The edge reverse proxy must make the header trustworthy (production checklist).

### Local development origins

- Web: `http://localhost:3000`. This is the public origin, `BETTER_AUTH_URL`, and the trusted origin.
- API: `http://127.0.0.1:4000`. It is reached by the web app's proxy and server components, and is not used directly by the browser.
- `Secure` is off on plain http in development, as Better Auth determines automatically.

### Production checklist

- [ ] `BETTER_AUTH_URL` is the https public origin of the web app; `trustedOrigins` contains only that origin (no localhost).
- [ ] `BETTER_AUTH_SECRET` is at least 32 random characters, stored in the deployment's secret store, and has a rotation procedure. Rotating it also invalidates every guest booking link: their key is derived from it (ADR-0004 slice 2); guests find their booking again by reference and phone or email.
- [x] `BETTER_AUTH_SECRET` is rejected at startup if it equals the `.env.example` placeholder (review M3). Done 2026-12-06, in every environment (`apps/api/src/env.ts`).
- [ ] The edge reverse proxy **overwrites** `X-Forwarded-For` with the connecting client's address (for example nginx `proxy_set_header X-Forwarded-For $remote_addr;`), never appends to a client-supplied value (review H1). If the chosen proxy can only append, set `advanced.ipAddress.trustedProxies` to the proxy addresses instead, and test that a forged value does not get its own bucket.
- [ ] Only the edge proxy can reach the web app, and only the web app can reach the API (private network or `127.0.0.1`). Otherwise, clients bypass the edge and choose their own `X-Forwarded-For`.
- [ ] The edge's access logs drop the query string on `/b/*/bookings/*` and `/api/v1/public/*/bookings/*`: guest booking links carry their token in `?t=` (ADR-0004 slice 2). The app's own logs already redact query values. Browser history keeps the link by design (accepted: the link is view only).
- [ ] `SUPPORT_CONTACT_NAME` and `SUPPORT_CONTACT_EMAIL` name a support address people can write to about a security email (ADR-0005). Locally the owner's personal address is used for now; production should use one on AGOVA's own domain.
- [ ] Resend open and click tracking are off on the sending domain (security review, 2026-12-08). Emails have an HTML part since 2026-12-08, and click tracking would send reset, invitation and verification links, tokens included, through Resend's redirect, where link scanners can use them up; open tracking adds a remote image. The layout itself loads nothing remote (tested).
- [ ] Rate-limit storage is shared (database or secondary storage) if the API runs more than one instance; the default is in-memory. The same applies to the public booking page's own limiter (`apps/api/src/public/rate-limit.ts`, ADR-0004 slice 2), which also keys on `X-Forwarded-For`. It keys IPv6 clients by /64, and requests without a usable `X-Forwarded-For` share one bucket, so the web app's server-side reads must forward the guest's header. The limit of 30 new-online-booking emails per organization per hour is in the same memory. The security email outbox (`email_outbox`, ADR-0005) is in PostgreSQL and safe with several instances; it stores recipients and message text until 7 days after sending (30 days if given up), so include it in backups and data-retention notes, and watch the logs for `email.failed`. Booking emails share the Resend key and sender with sign-in emails; consider a separate sending key or domain before scaling.
- [x] Web security headers, including a Content Security Policy, are set on the Next.js app (review L3). Done 2026-12-06 (owner decisions on the plan):
  - `proxy.ts` sends a Content Security Policy with a fresh nonce on every page: scripts only from this origin and only with the nonce (`'strict-dynamic'`), `'unsafe-eval'` only under `next dev`; `default-src`, `connect-src`, `font-src` and `form-action` `'self'`; `base-uri 'none'`; images also from `data:` and `blob:`; `object-src` and `frame-ancestors` `'none'`. Enforced, not report-only.
  - Styles allow `'unsafe-inline'`: Radix dialogs lock scrolling with an injected `<style>` tag that has no nonce. Inline styles cannot run code.
  - Every page renders per request (`connection()` in the root layout), because a page prerendered at build time has no nonce for its scripts.
  - Zod runs `jitless` in the browser: its eval probe is otherwise reported as a violation.
  - `next.config` adds `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` (`no-referrer` on the reset page), `X-Frame-Options: DENY`, a `Permissions-Policy` turning off camera, microphone, geolocation and payment, `Cross-Origin-Opener-Policy: same-origin`, and in production `Strict-Transport-Security: max-age=31536000` (no `includeSubDomains` or preload until AGOVA's own domain is settled).
  - `/api/*` responses keep the API's own helmet headers; `next.config` does not add its headers there, so no header arrives twice. Helmet's HSTS is off: it would add `includeSubDomains` (security review of L3).
  - `upgrade-insecure-requests` is not sent: every source is this origin, and HTTPS comes from HSTS and the edge redirect.
  - **Rule for new code:** no inline `<script>`, no third-party scripts, frames, fonts or API calls from the browser without changing the policy in `apps/web/src/lib/content-security-policy.ts` in the same change. Payment provider pages, Sentry and analytics will each need an entry. Because of `'strict-dynamic'`, any script given the nonce can load further scripts without the origin list applying, so a provider SDK or `next/script` needs a security review before it is added.
  - Before the pilot: add CSP violation reporting (`report-to`), likely through Sentry, so a broken policy does not fail silently for users.
  - `frame-ancestors 'none'` and `X-Frame-Options: DENY` block embedding. Embeddable booking pages, if chosen, need their own per-route policy.
- [ ] If online payments are on (ADR-0005): `PAYMENT_KEYS_SECRET` is at least 32 random characters in the secret store and backed up. It encrypts every business's PayMongo secret key and webhook secret; losing or changing it means every business connects again (there is no re-encryption tool yet). `WEBHOOK_BASE_URL` is the https public origin (enforced at startup), and the edge forwards `/api/v1/webhooks/*` to the web app's `/api` proxy unchanged, body included. `PAYMONGO_API_URL` is unset (enforced). The API can make outbound HTTPS calls to `api.paymongo.com` (connect, checkout, and the hold sweep every minute), and the server clock is synced (holds end on it). The hold sweep runs in every API instance; each hold is locked with `FOR UPDATE SKIP LOCKED`, so more than one instance is safe. Logs: the `paymongo-signature` header is redacted, and booking links (`?t=`) are dropped from request logs; keep edge and proxy access logs from recording query strings too, since PayMongo returns guests to their booking link. `NODE_ENV=production` is set (the Docker images do; unset means development, which accepts PayMongo test keys and skips the other production checks); the startup line "Online payments configured" shows `liveKeysOnly: true`. Setup: [paymongo.md](../paymongo.md).
- [ ] TLS terminates at the reverse proxy; HTTP redirects to HTTPS.
- [ ] No shared cache (CDN or proxy) stores responses that carry `Set-Cookie` or come from `/api/*`; the API already sends `Cache-Control: private, no-store` on signed-in responses (L2 review).
- [x] ~~For the pilot on a subdomain of palawanwebsolutions.com (ADR-0013): the owner controls every subdomain; delete the WordPress test site, or move it to another domain, before go-live (owner, 2026-12-09).~~ No longer applies: the app moved to `getkumpas.com` on 2026-12-18; the old subdomain only redirects.
- [x] The web app runs on a domain where nobody else controls a sibling subdomain (`getkumpas.com`, Kumpas's own registrable domain, 2026-12-18). Otherwise a planted parent-domain cookie for another account could be refreshed into a 7-day session for the victim (L2 review).
- [x] Email verification is enabled once an email provider is chosen. Done (ADR-0010).
- [ ] The privacy policy (`/privacy`) and terms (`/terms`) are reviewed, their "[to be confirmed]" details (operator, address, privacy contact, hosting provider, retention, liability cap, venue) filled in, and the draft notice replaced by an effective date (owner decision, 2026-12-09). `CONTACT_EMAIL` is set to an address on AGOVA's own domain.

### Before specific features (security review backlog)

- [x] **Before the first state-changing `/api/v1` route:** add Origin/CSRF protection to `/api/v1` (Better Auth's check covers only `/api/auth/*`) and test it (review M4). Done 2026-12-06 (`apps/api/src/origin-check.ts`):
  - POST, PUT, PATCH and DELETE must carry an `Origin` equal to `BETTER_AUTH_URL`, the web app. `Origin: null` is refused.
  - Without `Origin`, a request is refused if it carries a cookie or has `Sec-Fetch-Site: cross-site`. A request with neither is not a CSRF risk and still needs a session where a route requires one.
  - Refusals return `403` with the `FORBIDDEN` error code.
  - **Rule for server-side callers:** web server code that forwards the user's cookie to an `/api/v1` write route must also send `Origin: <BETTER_AUTH_URL>`.
  - GET and HEAD are not checked, so they must never change state (Express also sends HEAD to GET handlers).
  - The trusted origin is `BETTER_AUTH_URL` only, not `CORS_ALLOWED_ORIGINS`, on purpose: the cookie belongs to the web app, so only it may send cookie-authenticated writes. A future cross-site caller, such as the booking widget, needs its own decision; it is not covered by this check.
- [x] **Before relying on long sessions:** the daily session refresh reaches the browser (review L2). Done 2026-12-06; sessions end 7 days after last use (owner decision):
  - `requireSession` passes on the session cookies Better Auth sets: the refreshed cookie, or the one that deletes an expired session. Only `better-auth.session_*` cookies are passed on.
  - Pages ask the API who is signed in from the web server, where a cookie cannot reach the browser. So `proxy.ts` calls `GET /api/v1/session` (204, no body) first on signed-in page requests (`/account`, `/o/...`), including link prefetches and client-side navigations, and copies the session cookie onto the response. It gives up after 3 seconds and the page loads as usual.
  - `session.expiresIn` (7 days) and `updateAge` (1 day) are set explicitly in `packages/auth`. Do not enable `cookieCache` without re-checking this and ADR-0012's recent sign-in check.
  - Cost: one extra internal request and session lookup per signed-in page request, link prefetches included. Skipping prefetches does not work: a prefetch renders the page on the server, which uses up the day's refresh.
  - Responses from routes that require a session send `Cache-Control: private, no-store`, because they may carry the session cookie.
  - If a session is deleted while Better Auth refreshes it (signed out in another tab), the API answers 401.
- [x] **Before email flows (verification, password reset):** redact query strings from request logs, because those links carry tokens (review L4). Done in ADR-0010 slice 1.
- [x] **Soon after merge:** a change-password screen. Invited users currently keep their temporary password (Better Auth's `/change-password` endpoint exists). Done (ADR-0010 slice 2); invitations replaced temporary passwords.

## Security review (2026-12-06)

| Finding | Disposition |
|---|---|
| H1: rate-limit key spoofable through `X-Forwarded-For` | Partly fixed in the app: header pinned explicitly; tests show a forged entry in a chain gets no fresh bucket. The remaining fix is at the edge (production checklist). |
| M1: rate limiting off outside production and untested | Fixed: enabled in every environment, with integration tests (429, per-IP buckets, forged chain). |
| M2: open sign-up without email verification | Fixed: invite-only sign-up and an operator command (owner decision). |
| M3: placeholder secret accepted | Fixed 2026-12-06: the API refuses to start with the `.env.example` placeholder, in every environment. |
| M4: no Origin/CSRF check on `/api/v1` | Fixed 2026-12-06: Origin check on `/api/v1` writes (backlog above). |
| L1: path traversal through the proxy | Not reproduced (`%2e%2e` returns 404 from Next.js; `..%2f` stays encoded under `/api/v1`). |
| L2: refreshed session cookie not forwarded | Fixed 2026-12-06 (backlog above). |
| L3: no web security headers or CSP | Fixed 2026-12-06 (production checklist above). |
| L4: query strings in request logs | Fixed in ADR-0010 slice 1 (token-bearing URL parts redacted). |

## Consequences

### Positive

- The trust boundary is simple: browser ↔ web origin ↔ API. Only the API verifies sessions.
- Sign-out is effective immediately, as the spike tests show.
- No credentialed CORS and no cross-site cookies.
- No dependency on the hosting or domain decision.

### Negative / trade-offs

- Browser API calls pay one extra hop through Next.js.
- Proxied request bodies are buffered in the web process (10 MB default limit).
- Every protected request costs a session lookup in PostgreSQL. This is acceptable at pilot scale and indexed on `session.token`.

### Risks

- **Better Auth's test-environment default** silently disables origin/CSRF checks. Mitigation: `disableOriginCheck: false` is set explicitly, and integration tests assert 403 for untrusted origins and cross-site navigation.
- **`X-Forwarded-For` spoofing** lets an attacker rotate rate-limit buckets if the edge proxy does not overwrite the header or the web app or API is reachable directly. Mitigation: the production checklist above.
- **Shared fallback bucket.** If no client IP can be resolved in production (for example an appending edge without `trustedProxies`), all clients share one sign-in bucket of 3 requests per 10 seconds, and anyone can lock everyone out. Mitigation: the edge configuration in the checklist, verified before launch.
- **`createCredentialUser` uses Better Auth's internal adapter**, not a public API. An upgrade could change it silently. Mitigation: exact version pin; integration tests sign in with an account it created; re-check it against Better Auth's sign-up route on upgrade. Better Auth's admin plugin would be the public alternative, but it adds roles to the user table, which waits for PD-010.
- **Temporary passwords** are handed over out of band and stay valid until changed. Mitigation: a change-password screen soon after merge; the command prints the password only once and never logs it.
- **The `auth generate` CLI overwrites `schema.prisma`.** Mitigation: a header comment instructs generating into a scratch file and merging by hand.
- **Library upgrades** may change defaults. Mitigation: exact version pins, and the integration tests cover the security-relevant behaviour.

## Follow-up actions

- [x] Owner review: accepted 2026-12-06; spike branch merged into `main`.
- [x] Decide organization roles (PD-010) before the membership and organization schema (ADR-0002). Evaluate Better Auth's organization plugin against our tenancy rules at that point. Decided 2026-12-06 (ADR-0012).
- [x] Add Playwright end-to-end tests for sign-in, account, and sign-out when Playwright is introduced. Done (2026-12-24): `apps/e2e`, run on a development machine.
- [x] Choose an email provider; then enable email verification and password reset, and decide whether to reopen public sign-up. Done: Resend, with verification and password reset (ADR-0010); sign-up stays by invitation.
- [x] Add a change-password screen for invited users. Done (ADR-0010 slice 2).
- [ ] Revisit the session lifetime (7 days, refreshed daily) with pilot businesses.

## References

- ADR-0007 (Better Auth with an explicit API session-verification boundary)
- ADR-0001, ADR-0002, ADR-0003
- SAD v1.1 §8.1, §13.3 (`docs/architecture/SAD.md`)
- Spike code: `packages/auth` (`index.ts`, `create-user.ts`), `apps/api/src/auth/session.ts`, `apps/api/src/cli/create-user.ts`, `apps/api/test/integration/{auth,rate-limit,create-user}.test.ts`, `apps/web/src/proxy.ts`
- Better Auth docs: Express integration, cookies, session management, rate limiting, security reference
