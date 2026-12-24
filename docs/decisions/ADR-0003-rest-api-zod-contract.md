# ADR-0003: Express REST API with shared Zod schemas as the API contract

- Status: Accepted
- Date: 2026-12-05
- Decision owner: Product owner

## Context

The Next.js dashboard, hosted booking pages, and a later embeddable widget all call the Express API. The clients and the API need one shared, type-safe definition of requests, responses, and errors. SAD v1.0 proposed REST with OpenAPI as the contract. On 2026-12-05 the product owner chose shared Zod schemas as the contract and deferred OpenAPI and Orval (recorded in SAD v1.1). This ADR formalizes that direction.

## Decision drivers

- One TypeScript monorepo in which every client is internal.
- Zod is already the boundary-validation layer (CLAUDE.md principle 10).
- Avoid maintaining two sources of truth (Zod validators plus a hand-written or generated OpenAPI document).
- Keep the option to publish an external API contract later.

## Options considered

### Option A: REST + shared Zod schemas in `packages/validation`

The API validates with the same schemas the clients import, and TypeScript types are inferred from them.

Benefits: one source of truth; no generation step; validation and types cannot drift.
Trade-offs: no language-neutral contract for third parties; documentation must be written separately if needed.

### Option B: REST + OpenAPI as the source of truth (optionally with an Orval-generated client)

Benefits: language-neutral, standard tooling and docs; ready for external integrators.
Trade-offs: keeping the spec and the Zod validators in step adds overhead; a generation step in the build; unnecessary while all clients are internal.

### Option C: RPC-style typed API (for example tRPC)

Benefits: end-to-end types with minimal boilerplate.
Trade-offs: departs from the approved REST direction; less suited to a public widget and provider webhooks; couples clients to the TypeScript server.

## Decision

**Accepted (2026-12-05)** (formalizes the product-owner direction recorded in SAD v1.1): Option A. The API is REST with versioned routes (`/api/v1/...`). Request, response, and error schemas live as shared Zod schemas in `packages/validation`, which the API and its clients import. OpenAPI and Orval are deferred. A later ADR may adopt them, for example if external integrators need a published contract. If that happens, the spec should be generated from the Zod schemas so there is still one source of truth.

## Consequences

### Positive

- Validation and types come from one definition.
- Simpler build without code generation.

### Negative / trade-offs

- No machine-readable public API document until one is needed.
- `packages/validation` becomes a high-traffic shared package and must stay free of app or provider dependencies.

### Risks

- Shared schemas start carrying business rules. Mitigation: schemas describe shape and boundary validation only; business rules stay in domain packages and the API (CLAUDE.md principle 3).
- The widget bundle grows if it imports heavy schema modules. Mitigation: keep the public-booking schemas in a separately importable module.

## Follow-up actions

- [x] Define the standard error envelope and machine-readable error codes as Zod schemas (SAD §14). Done: `packages/validation/src/errors.ts`.
- [ ] Define pagination, filtering, and sorting conventions for list endpoints.
- [x] Define the idempotency-key convention for booking and payment-creating operations. Done: `idempotencyKey` in the booking and payment requests.

## References

- SAD v1.1 §8, §14, §22 (`docs/architecture/SAD.md`)
- `docs/planning/PROGRESS.md` (2026-12-05 decisions)
- Related ADRs: ADR-0001
