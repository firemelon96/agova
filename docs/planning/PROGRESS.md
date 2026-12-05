# AGOVA Project Progress

Update this file only when meaningful project progress occurs.

## Current phase

- Phase 0 (product validation and decisions): open. Product decisions below are unresolved.
- Phase 1 (repository foundation): implemented and verified locally (2026-12-05). The owner approved starting it before Phase 0 exits. Its exit criteria are met locally. `main` was pushed to GitHub on 2026-12-06; the first CI result has not been checked yet (the repository is private and `gh` is not installed locally).

## Confirmed direction

- Brand working name: AGOVA.
- Product: multi-tenant booking and scheduling SaaS.
- Launch validation geography: Palawan, Philippines.
- Growth ambition: Philippines and potentially international.
- Architecture direction: modular monolith, TypeScript, Turborepo.
- Claude Code is the intended AI-assisted coding environment.
- SAD v1.1 approved as the architecture baseline; its open decisions remain open (2026-12-05).
- API contract: shared Zod schemas; OpenAPI/Orval deferred (2026-12-05).
- Canonical roadmap: phases 0–8 in IMPLEMENTATION_ROADMAP.md (2026-12-05).
- ADR-0001, 0002, 0003, 0007 accepted (2026-12-05). ADR-0007's session-verification mechanism is still open, pending a Phase 2 spike.
- Stay on ESLint 9 until the eslint-config-next plugins support ESLint 10, even though ESLint 9 is end-of-life (owner decision, 2026-12-05).
- Keep `apps/web/AGENTS.md`, the agent-rules file Next.js 16.5 generates and maintains during `next dev` (owner decision, 2026-12-06). CLAUDE.md still takes precedence for project rules.

## Open decisions

- First pilot customer segment (PD-001).
- First booking model (PD-002).
- Booking confirmation policy (PD-003).
- Payment policy and first gateway (PD-004, PD-005).
- Hosting/deployment choice (PD-007).
- SaaS pricing and pilot success criteria (PD-008, PD-011).
- Organization roles (PD-010).

## Completed

- Initial Product Development Plan and SAD v1.0 drafted.
- Repository initialized with the Claude Code starter kit (2026-12-05).
- SAD converted to Markdown (`docs/architecture/SAD.md`) and document conflicts resolved (2026-12-05).
- ADR-0001, 0002, 0003, 0007 drafted and accepted (2026-12-05).
- Phase 1 repository foundation (2026-12-05):
  - pnpm + Turborepo workspace, shared TypeScript/ESLint/Prettier config.
  - Local PostgreSQL 18 (docker compose, localhost only) and `packages/db` (Prisma 7, no models yet).
  - `packages/validation` with the error envelope and health contracts.
  - `apps/api`: env validation, pino logging with redaction, Helmet, CORS allowlist, standard errors, health and readiness endpoints.
  - `apps/web`: env validation, placeholder home page, `/status` page using the shared contract.
  - Dockerfiles for API and web, and a compose `app` profile.
  - GitHub Actions CI (checks, database, docker).
  - README local-setup guide.

## Phase 1 exit check (2026-12-05)

| Criterion | Status | Evidence |
|---|---|---|
| Clean install and build | Met | `pnpm install --frozen-lockfile`, format, lint, typecheck, test, build all pass in a clean copy without `.env` |
| Lint, typecheck, test at the root | Met | All pass; 30 unit tests, 2 integration tests |
| Local PostgreSQL | Met | `pnpm db:up`, healthy, bound to 127.0.0.1 |
| `pnpm dev` runs web and API | Met | Both served; `/status` reports Ready / OK |
| Health and readiness | Met | 200 when the DB is up; 503 / "Not ready" when it is stopped |
| Env validation | Met | API and web exit with code 1 and name the variable, never the value |
| Structured logging with redaction | Met | Unit test plus a manual run |
| Security baseline | Met | Helmet headers, CORS allowlist, 100 KB body limit, no stack traces in errors |
| Web uses the shared contract | Met | `/status` validates the readiness response with `@agova/validation` |
| CI | Partly met | Workflow passes actionlint and the database job was rehearsed locally; pushed 2026-12-06, first GitHub run result not yet checked |
| Documented local setup | Met | README; `.env.example` contains placeholders only |

## Technical constraints to remember

- Node 22.14 is the local version. Prisma 8, tsup 9, and tsdown need Node 22.18 or newer, so Prisma is pinned to 7.10.1 and tsup to 8.5.1.
- TypeScript is pinned to 6.0.x: typescript-eslint and eslint-config-next require TypeScript below 6.1.
- The API production build bundles every dependency (tsup `noExternal`). Otherwise @prisma/client's optional peers (the Prisma CLI and Studio) end up in the image. A dependency that cannot be bundled must be added to tsup's `external` list and copied into the image.
- Turborepo strict env mode: environment variables a task reads from CI must be declared in `turbo.json` (for example `DATABASE_URL` for `test:integration`).

## Next recommended task

1. Check the first CI runs at https://github.com/firemelon96/agova/actions (commits `e4256f3`, `d337811`) and fix any failure. Untested on GitHub: the new major action versions and the GHA Docker cache.
2. Decide PD-001 (pilot segment) and PD-002 (first booking model), or record the interview plan to reach them.
3. Decide whether Phase 2 (identity and tenancy) may start before Phase 0 exits. If yes, the first task is the ADR-0007 spike: choose and document how the API verifies Better Auth sessions. PD-010 (roles) is needed before the membership schema.
4. Optional: upgrade local Node to 22.18 or newer to remove the version pins above.
