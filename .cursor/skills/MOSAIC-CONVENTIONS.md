# Mosaic agent conventions

Repo-specific rules that adapt [mattpocock/skills](https://github.com/mattpocock/skills) to Mosaic Services (`MOS` in Notion). Upstream skills defer here when they conflict.

## Target workflow

```
grill-with-docs → to-spec (or to-prd via plan-ticket) → to-tickets / to-issues → implement (+ tdd / diagnosing-bugs) → pr / code-review → adversarial review (fresh subagent, `Adversarial review: PASS`) → jev smoke test (user-visible only) → merge on green CI
```

**UI work** is gated by [ui-prototype-first](../rules/ui-prototype-first.mdc): standalone HTML in `docs/design/prototypes/`, draft PR with htmlpreview link, stop for Jonathan's approval before landing in `public/`.

## Grilling and spec questions (team-lead mode)

In this repo, **product and design questions during grilling, `to-spec`, `to-prd`, and planning are answered by the agent acting as project team lead on Jonathan's behalf** — using `CONTEXT.md`, `docs/adr/`, the PRD linked from the ticket, `docs/design/design-language.md`, and standing rules (`AGENTS.md`, `CLAUDE.md`).

- **Do not stop** for Jonathan to answer routine grill/spec questions. State your recommended answer, **adopt it**, and record **question + chosen answer + brief rationale** in the spec or ticket (e.g. `## Implementation Decisions` or a `## Decisions log` section) so it is reviewable.
- **Escalate only** rare, irreversible calls: billing/payments, public app-store or listing publish, destroying or migrating real production data, or genuine product-strategy forks. Put those in **`## Open decisions`** at the top of the PR and/or spec/ticket; do not guess.

When `grilling` would "wait for the user's answers", **Mosaic mode** means: run one round with recommendations, **apply the recommendations**, append to the decisions log, recompute the frontier, repeat until empty — then summarize for review in the artifact (ticket/PR), not in chat.

Facts (code, docs, ticket fields) are still looked up, never invented.

## Tracker

- **Tickets live in Notion**, keys `MOS-*`. The setup is in `CLAUDE.md`; how to do each action is in [docs/agents/issue-tracker.md](../../docs/agents/issue-tracker.md).
- **The ticket skills here still describe Jira** (`plan-ticket`, `create-epic`, `to-prd`, `to-issues`, `implement`, and [plan-ticket/JIRA.md](plan-ticket/JIRA.md)). Keep their judgment and steps, but do every ticket action the way issue-tracker.md says. If Notion is not connected, stop and say so. Never fall back to Jira.
- **Columns:** `To Plan` → `To Do` → `In Progress` → `In Review` → `Done`. There is no `On Deck` or `On Hold`: where a skill uses one, the ticket stays in `To Do`.
- **Levels:** Epic → ticket (`Feature` / `Bug` / `Chore` / `Research`) → sub-task, a checklist line in the ticket. [to-issues](to-issues/SKILL.md) slices a specced ticket into sub-tasks; [to-tickets](to-tickets/SKILL.md) is the upstream tracer-bullet graph (use for greenfield specs; prefer `to-issues` inside `plan-ticket`).
- **Agents never transition tickets to `Done`.** After ship, leave **`In Review`**; Jonathan moves to `Done`.
- **One branch per ticket**; sub-task work is commits on that branch (not separate branches per sub-task).

## PRs, merge, deploy

- **Merge:** Coordinating agent (**Mosaic Dev**) merges on **green CI** (`npm test`, `npm run lint --prefix functions`) after a new subagent's pull request comment `Adversarial review: PASS` for that head ([code-review](code-review/SKILL.md)). Skills must **not** tell agents to wait for Jonathan to merge.
- **PR body:** Use `.github/PULL_REQUEST_TEMPLATE.md` and the [`pr`](pr/SKILL.md) skill. User-visible changes: **Smoke test** section per [jev-smoke-test](jev-smoke-test/SKILL.md).
- **Deploy:** Agents **never** `firebase deploy` from the VM. Church deploy is GitHub Actions `.github/workflows/firebase-deploy.yml` on `main`. Ghost sandbox: `ghost-main` only (`docs/ops/ghost-main.md`).

## Domain docs

- **Glossary:** `CONTEXT.md` (not `GLOSSARY.md`). ADRs: `docs/adr/`.
- **Desktop UI:** dense, professional-tool scale (`docs/design/design-language.md`).
- **Another church:** build the tool another church can use, and another case of the same kind. Ordinary variation is in scope. The rule is in `AGENTS.md`.

## Skill name aliases

| Legacy / alias | Use |
| --- | --- |
| `diagnose` | `diagnosing-bugs` |
| `review` | `code-review` |
| `to-issues` | Mosaic sub-task slicer (keep for `plan-ticket`) |
| `to-tickets` | Upstream tracer-bullet ticket graph |
