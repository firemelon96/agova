---
name: review-changes
description: Review current AGOVA changes before committing or merging. Focus on correctness, security, tenant isolation, and tests.
---

# Review current changes

Do not edit files unless explicitly asked to fix findings.

1. Inspect `git status` and the current diff.
2. Read relevant requirements and surrounding implementation.
3. Check correctness, edge cases, error handling, and scope.
4. Check organization membership, object-level authorization, and tenant scoping.
5. Check booking concurrency and payment state handling where relevant.
6. Check migration safety and secrets.
7. Verify tests added and identify missing cases.
8. Run read-only checks or tests only when useful and safe.

Report findings first, sorted Critical/High/Medium/Low, with file references. Distinguish verified bugs from risks or questions. State what was not checked.
