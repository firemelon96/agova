---
name: plan-feature
description: Create a bounded, testable implementation plan for an AGOVA feature before writing code.
---

# Plan a feature

Do not edit code.

1. Read the request and identify the user/business outcome.
2. Locate the relevant product requirement and architecture docs.
3. Inspect only the source modules likely to be affected.
4. Separate confirmed behavior from assumptions.
5. Ask a concise clarification if a missing decision changes data model, payment behavior, tenant access, or booking state.
6. Define acceptance criteria and edge cases.
7. Identify API, database, UI, background-job, and integration impacts.
8. List files likely to change, tests to add, migration needs, risks, and dependencies.
9. Break work into small ordered tasks that can be reviewed independently.

Output a concise plan. Do not implement until the user approves the plan.
