# AGOVA — Claude Code Starter Kit

This starter kit configures Claude Code for disciplined, token-conscious development of AGOVA.

## 1. Install into your repository

Copy the contents of this folder into the root of your AGOVA repository. Preserve the `.claude/` directory.

Expected top-level structure:

```text
agova/
├── CLAUDE.md
├── .claude/
│   ├── agents/
│   ├── rules/
│   └── skills/
└── docs/
    ├── product/
    ├── architecture/
    ├── decisions/
    ├── planning/
    └── templates/
```

If you already have a `CLAUDE.md`, merge the instructions instead of overwriting it.

## 2. First-time setup

1. The AGOVA Product Development Plan and SAD lives in `docs/architecture/SAD.md`. The original Word document is kept alongside it for reference only.
2. Review `docs/product/PRODUCT_BRIEF.md` and fill in the unresolved decisions.
3. Initialize Git and commit this setup before allowing Claude to modify application code.
4. Open a terminal at the repository root and run `claude`.
5. Start with `/project-audit` and ask Claude to report what exists. Do not ask it to scaffold the entire application until the audit and plan are reviewed.

## 3. Recommended first prompt

```text
Read CLAUDE.md and the relevant docs. Do not create or modify application code yet.
Audit the repository, identify missing project decisions and inconsistencies,
and propose a phased implementation plan for AGOVA. Distinguish confirmed
decisions from assumptions. Keep the report concise and cite file paths.
```

## 4. Included skills

- `/project-audit` — inspect repository and identify gaps without coding.
- `/plan-feature` — turn a feature request into an implementation plan.
- `/implement-feature` — implement one approved vertical slice.
- `/review-changes` — review the current diff for correctness, security, and tests.
- `/session-close` — summarize work and prepare a handoff.
- `/create-adr` — document an architecture decision.

## 5. Included agents

- `product-planner` — requirements and acceptance criteria.
- `architecture-reviewer` — architecture and boundaries.
- `database-reviewer` — schema, migrations, tenancy, and integrity.
- `security-reviewer` — auth, tenant isolation, payments, and web security.
- `code-reviewer` — read-only review of diffs and implementation.

Use agents selectively. Do not launch every agent for every small task.

## 6. Important

This kit is a project instruction framework, not a substitute for tests, code review, or human approval. Claude's instructions are guidance; use Git, tests, permissions, and review to protect the repository.

Do not add real API keys, passwords, database credentials, or production secrets to Markdown files.
