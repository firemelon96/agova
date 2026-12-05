# AGOVA Implementation Roadmap

This is the canonical phase list; SAD §18 mirrors it. Do not start all phases at once. Meet each phase's exit criteria before moving forward.

| Phase | Goal | Exit criteria |
|---|---|---|
| 0. Product validation | Confirm pilot user, booking model, payment policy, and workflow | Product brief decisions approved |
| 1. Repository foundation | Monorepo, CI, lint, typecheck, env validation, DB, logging, app and deployment skeleton | Clean build and documented local setup |
| 2. Identity and tenancy | Auth integration with explicit API session verification, organizations, memberships, roles | Auth/API session contract tested; cross-tenant access tests pass |
| 3. Service catalog | Business profile, services, publish flow | Business can publish a valid service |
| 4. Booking core | One booking model, availability, guest booking | Concurrency tests prove no overbooking |
| 5. Payments and notifications | One gateway if required, verified webhooks, email | Sandbox flow and failure paths tested |
| 6. Public experience | Hosted booking page; widget if validated | Pilot customer can book on mobile and desktop |
| 7. Pilot readiness | Monitoring, backup/restore, support, privacy review, pricing test | Controlled pilot can be supported |
| 8. Expansion | Additional booking models, providers, subscriptions | Prioritized by validated demand |

## Working method

Each phase is decomposed into small issues. Each issue has a clear outcome, acceptance criteria, dependencies, and tests. Claude should plan first, implement one issue, verify, then hand off.
