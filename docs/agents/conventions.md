# Mosaic agent conventions

Repo-specific rules for agents working on Mosaic Services (`MS`). The global workflow skills (claude-config, `~/.claude/skills`) defer here when they conflict.

## Target workflow

```
grill-with-docs → plan-ticket (to-prd → to-subtasks) → implement (+ tdd / diagnose) → review → adversarial review (fresh subagent, `Adversarial review: PASS`) → jev smoke test (user-visible only) → merge on green CI
```

**UI work** is gated by [ui-prototype-first](../../.cursor/rules/ui-prototype-first.mdc): standalone HTML in `docs/design/prototypes/`, draft PR with htmlpreview link, stop for Jonathan's approval before landing in `public/`.

## Grilling and spec questions (team-lead mode)

In this repo, **product and design questions during grilling, `to-spec`, `to-prd`, and planning are answered by the agent acting as project team lead on Jonathan's behalf** — using `CONTEXT.md`, `docs/adr/`, the PRD on the Jira ticket, `docs/design/design-language.md`, and standing rules (`AGENTS.md`, `CLAUDE.md`).

- **Do not stop** for Jonathan to answer routine grill/spec questions. State your recommended answer, **adopt it**, and record **question + chosen answer + brief rationale** in the spec or ticket (e.g. `## Implementation Decisions` or a `## Decisions log` section) so it is reviewable.
- **Escalate only** rare, irreversible calls: billing/payments, public app-store or listing publish, destroying or migrating real production data, or genuine product-strategy forks. Put those in **`## Open decisions`** at the top of the PR and/or spec/ticket; do not guess.

When `grilling` would "wait for the user's answers", **Mosaic mode** means: run one round with recommendations, **apply the recommendations**, append to the decisions log, recompute the frontier, repeat until empty — then summarize for review in the artifact (ticket/PR), not in chat.

Facts (code, docs, Jira fields) are still looked up, never invented.

## Jira vs GitHub Issues

- **Tracker:** Jira project `MS`, site `methodllc.atlassian.net`, cloud ID in `CLAUDE.md`. Use **Atlassian MCP** (`GetDynamicTools` / `CallDynamicTool`, namespace `Atlassian`). See [issue-tracker.md](issue-tracker.md) and the `tracker` skill.
- **Board spine:** `To Plan` → `To Do` → `On Deck` → `In Progress` → `In Review` → `Done` (plus `On Hold`). **`CLAUDE.md` wins** over the `tracker` skill's `BOARD.md` for `On Deck`.
- **Levels:** Epic → level-0 ticket (`Feature` / `Task` / `Bug`) → sub-task. `to-subtasks` slices a specced ticket into sub-tasks; `create-epic` splits a project into sibling tickets.
- **Agents never transition tickets to `Done`.** After ship, leave **`In Review`**; Jonathan moves to `Done`.
- **One branch per ticket**; sub-task work is commits on that branch (not separate branches per sub-task).

## PRs, merge, deploy

- **Merge:** Coordinating agent (**Mosaic Dev**) merges on **green CI** (`npm test`, `npm run lint --prefix functions`) after a new subagent's pull request comment `Adversarial review: PASS` for that head. Skills must **not** tell agents to wait for Jonathan to merge.
- **PR body:** Use `.github/PULL_REQUEST_TEMPLATE.md`. User-visible changes: **Smoke test** section per [jev-smoke-test](../../.claude/skills/jev-smoke-test/SKILL.md).
- **Deploy:** Agents **never** `firebase deploy` from the VM. Church deploy is GitHub Actions `.github/workflows/firebase-deploy.yml` on `main`. Ghost sandbox: `ghost-main` only (`docs/ops/ghost-main.md`).

## Domain docs

- **Glossary:** `CONTEXT.md` (not `GLOSSARY.md`). ADRs: `docs/adr/`.
- **Desktop UI:** dense, professional-tool scale (`docs/design/design-language.md`).
- **Another church:** build the tool another church can use, and another case of the same kind. Ordinary variation is in scope. The rule is in `AGENTS.md`.

