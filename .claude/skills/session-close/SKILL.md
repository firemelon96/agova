---
name: session-close
description: Close an AGOVA coding session with a concise handoff and token-efficient next-session context.
---

# Close the session

1. Inspect Git status and diff summary.
2. Identify completed work and incomplete work.
3. Record exact commands/tests run and their actual results.
4. List blockers, assumptions, and decisions needed.
5. Identify the next smallest actionable task.
6. Update the project progress log only if it exists and meaningful progress occurred.
7. Do not duplicate the entire conversation or paste large code snippets into docs.

Output a handoff in this format:

## Session handoff
- Completed:
- Files changed:
- Verification:
- Not completed:
- Decisions/blockers:
- Next task:
- Suggested next prompt:

Do not commit, push, deploy, or modify production data unless explicitly instructed.
