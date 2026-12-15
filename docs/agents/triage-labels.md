# Triage labels (Mosaic)

The `/triage` skill uses **category** and **state** roles. Canonical role names are below. Notion tickets have no label field, so write them on the `Labels:` line at the top of the ticket body. `bug` is also the `Type` property (`Bug`).

## Canonical roles (`/triage`)

**Category (one):**

- `bug`
- `enhancement`

**State (one):**

- `needs-triage`
- `needs-info`
- `ready-for-agent`
- `ready-for-human`
- `wontfix`

## Mosaic board vs triage

Mosaic's **primary** workflow is the Notion **board** (`plan-ticket`, `implement`), not GitHub-style triage queues. Use `/triage` for **incoming** items (new bugs, vague requests, support echoes) before they enter `To Plan`.

Rough mapping when both apply:

| Triage state | Board hint |
| --- | --- |
| `needs-triage` | New or unprocessed — often still `To Plan` |
| `needs-info` | Stay in `To Plan` until answered |
| `ready-for-agent` | Spec'd — target `To Do` after PRD + sub-tasks |
| `ready-for-human` | `To Do`, with a HITL sub-task naming the decision |
| `wontfix` | Comment why, then leave it for Jonathan to close |

## Mosaic-specific labels (in addition)

These are used across the project (not all are triage roles):

| Label | Meaning |
| --- | --- |
| `needs-jonathan` | Human decision required — see `## Open decisions` |
| `P0`, `P1`, `P2` | Old Jira priorities. Use the `Priority` property (`High`, `Medium`, `Low`) |
| `afk` / `hitl` | Sub-task reachability (`to-issues`) |
| `trivial` | Fast-path ticket (`plan-ticket`) |

When changing labels, **read the `Labels:` line first** and keep the ones you are not changing.

## Agent-ready briefs

For `ready-for-agent`, post an agent brief per [triage/AGENT-BRIEF.md](../../.cursor/skills/triage/AGENT-BRIEF.md). On Mosaic, the **PRD linked from the ticket** is usually the brief after `to-prd`; triage briefs are for work entering before `plan-ticket`.
