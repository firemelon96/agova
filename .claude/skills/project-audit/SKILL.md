---
name: project-audit
description: Audit the AGOVA repository and project documentation before implementation. Use at project start or when returning after a long break.
---

# Project audit

Do not modify files.

1. Read root `CLAUDE.md`.
2. Inspect the repository tree at a shallow level.
3. Read only the relevant product brief, SAD, ADR index, and current backlog.
4. Inspect package manifests and existing scripts.
5. Identify what is implemented, partially implemented, missing, or inconsistent.
6. Identify unresolved product decisions that block safe implementation.
7. Check whether current instructions match the actual repository.

Output:
- Repository state summary.
- Confirmed architecture and deviations.
- Missing setup or documentation.
- Top blockers and risks.
- Recommended next 3 small tasks.
- Commands that should be run by the owner.

Do not scan every source file unless the audit question requires it. Do not generate code or scaffold the project.
