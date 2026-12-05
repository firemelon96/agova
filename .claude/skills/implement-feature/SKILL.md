---
name: implement-feature
description: Implement one approved AGOVA feature or vertical slice with focused tests and minimal scope.
---

# Implement an approved feature

Precondition: a plan or explicit user-approved task exists.

1. Confirm the acceptance criteria and scope.
2. Inspect the relevant code and existing patterns; do not assume the plan's file paths exist.
3. State a short implementation checklist.
4. Implement the smallest complete vertical slice.
5. Keep business rules in the correct domain/API layer.
6. Add/update focused tests, including negative authorization cases where relevant.
7. Run the narrowest useful tests first, then typecheck/lint for affected workspaces.
8. Inspect the diff for unrelated changes, secrets, migration safety, and tenant isolation.
9. Update docs only if behavior, contract, setup, or architecture changed.

Do not:
- expand scope without approval,
- add packages/services without justification,
- rewrite unrelated modules,
- claim tests passed without running them,
- run destructive database or Git operations.

Final report: summary, files changed, tests/commands and actual results, risks, and next step.
