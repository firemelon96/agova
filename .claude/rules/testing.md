---
paths:
  - "**/*.ts"
  - "**/*.tsx"
  - "**/*.test.*"
  - "**/*.spec.*"
---

# Testing rules

- Add or update tests for every meaningful behavior change.
- Prefer focused tests first, then broader workspace checks.
- Test both allowed and denied authorization paths.
- Test tenant isolation using two organizations and users with different memberships.
- Test concurrency-sensitive booking allocation against a real PostgreSQL test database.
- Test duplicate, invalid-signature, delayed, and out-of-order webhook events where relevant.
- Do not mock the exact behavior the test is intended to verify (for example, transaction semantics).
- Report exact commands and outcomes. Never state that tests passed if they were not run.
