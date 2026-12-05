---
paths:
  - "apps/**"
  - "packages/**"
---

# Architecture rules

- Preserve the modular-monolith architecture unless an ADR approves a change.
- The Express API is the authoritative boundary for business rules and persistence.
- Frontend apps and the widget call API contracts; they do not implement independent booking/payment rules.
- Keep domain packages independent from app-specific UI and provider SDKs.
- Avoid circular dependencies and unnecessary shared abstractions.
- Before adding a package, explain its responsibility and why an existing package is insufficient.
- Treat the proposed repository layout in `CLAUDE.md` as a target; inspect the actual repository before creating or referencing paths.
- Update the SAD and add an ADR when changing a foundational architectural decision.
