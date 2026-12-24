# ADR-0007: Better Auth with an explicit API session-verification boundary

- Status: Accepted
- Date: 2026-12-05
- Decision owner: Product owner

## Context

Business users sign in to the Next.js dashboard, but the Express API is the authoritative business-logic boundary (ADR-0001). Because the dashboard and the API are separate applications, the API must independently verify the caller's identity on every protected request rather than trust the web app. SAD v1.1 §8.1, §13.3, and §22 name Better Auth as the candidate and require a documented session-verification design. Guest customers book without an AGOVA account (SAD Appendix B), so they are out of scope for this ADR.

## Decision drivers

- The API must authenticate every protected request itself (CLAUDE.md principle 4).
- Avoid building authentication from scratch (password hashing, sessions, email verification, OAuth).
- Self-hosted, with user and session data stored in our own PostgreSQL.
- Secure cookie, CORS, and CSRF posture across the web origin, the API origin, and local development.
- Must support organization switching and cross-tenant denial tests.

## Options considered

### Option A: Better Auth (self-hosted library, data in our PostgreSQL)

Benefits: TypeScript-first; stores users and sessions in our database through Prisma; no per-user vendor cost.
Trade-offs: we own the integration between two apps and the security configuration; the library is younger than older alternatives.

### Option B: Hosted identity provider (for example Auth0, Clerk)

Benefits: managed security features and UI; less to build.
Trade-offs: per-user cost; identity data held by a vendor; still needs API-side token verification; adds vendor dependency.

### Option C: Custom authentication

Benefits: full control.
Trade-offs: high security risk and effort; not justified.

### Session-verification mechanism (sub-decision, still open)

1. **The API hosts Better Auth and validates the session cookie.** The API owns the auth routes and session table, and the web app calls the API with credentials. This needs a shared parent cookie domain or a same-site deployment.
2. **The web app hosts Better Auth, and the API verifies against the shared session store.** Both apps read the same session table.
3. **Signed tokens.** The web app exchanges a session for a short-lived signed token (for example a JWT), and the API verifies the signature on each request.

Which mechanism Better Auth supports cleanly, and how, must be verified against its current documentation during a Phase 2 spike. This ADR does not assume a capability that has not been verified.

## Decision

**Accepted (2026-12-05):** adopt Better Auth (Option A) as the authentication framework. The Express API independently verifies the session or credential on every protected request and derives organization membership server-side. The verification mechanism (options 1–3 above) stays open until a Phase 2 spike documents the choice, then this ADR is updated or followed by a new one.

## Consequences

### Positive

- Identity data and sessions stay in our PostgreSQL.
- The trust boundary is explicit: the web app is never trusted to assert who the user is.

### Negative / trade-offs

- Cookie domain, SameSite, Secure, CORS, trusted origins, and CSRF must be configured deliberately for production and local development.
- The deployment topology (domains and subdomains) influences the mechanism, and hosting (PD-007) is still open.

### Risks

- Misconfigured cookies or CORS could allow session leakage or CSRF. Mitigation: integration tests for authentication, organization switching, and cross-tenant denial (roadmap Phase 2 exit criteria); `security-reviewer` review.
- Library maturity or breaking changes. Mitigation: pin versions; isolate auth configuration in `packages/auth`.

## Follow-up actions

- [x] Phase 2 spike: choose and document the session-verification mechanism, including the cookie, CORS and CSRF configuration and local development origins. Done; decided in ADR-0009 (same-origin proxy), accepted 2026-12-06.
- [x] Decide organization roles (PD-010) for membership and authorization checks. Decided 2026-12-06 (ADR-0012).
- [x] Design guest booking access separately (SAD §13.4): non-enumerable references and verification for sensitive actions. Done: signed view-only links and lookup by reference with phone or email (ADR-0004 slice 2).

## References

- SAD v1.1 §8.1, §13.2–13.4, §22 (`docs/architecture/SAD.md`)
- Related ADRs: ADR-0001, ADR-0002, ADR-0009 (session-verification mechanism)
