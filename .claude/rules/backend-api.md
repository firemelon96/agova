---
paths:
  - "apps/api/**"
  - "apps/worker/**"
  - "packages/booking/**"
  - "packages/availability/**"
  - "packages/payments/**"
  - "packages/notifications/**"
---

# Backend and API rules

- Validate all external input at the boundary using the established Zod schemas.
- Keep controllers/route handlers thin: authenticate, validate, call application/domain logic, map response.
- Apply authorization on the server for every protected operation.
- Derive tenant access from verified identity and membership; never trust an organization ID supplied by the browser by itself.
- Use consistent error codes and avoid leaking stack traces, secrets, or provider internals.
- Use idempotency for retryable operations that could create duplicate bookings or payment attempts.
- Keep provider-specific webhook routes isolated; verify signatures before processing events.
- Do not use browser redirects as authoritative payment status.
- Add tests for success, validation failure, unauthorized access, cross-tenant denial, and relevant retry behavior.
- Do not add caching until invalidation and correctness requirements are understood.
