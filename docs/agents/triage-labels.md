# Triage labels (Mosaic)

The `/triage` skill uses **category** and **state** roles. Canonical role names are below. On Notion, they go on the card's `Labels:` line (the tracker skill's shared text form).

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
| `ready-for-human` | `To Do` with the decision in a HITL sub-task |
| `wontfix` | Close with a comment |

## Mosaic-specific labels (in addition)

These are used across the project (not all are triage roles):

| Label | Meaning |
| --- | --- |
| `needs-jonathan` | Human decision required — see `## Open decisions` |
| `P0`, `P1`, `P2` | Priority (when used) |
| `afk` / `hitl` | Sub-task reachability (`to-subtasks`) |
| `trivial` | Fast-path ticket (`plan-ticket`) |
| `hold` | Paused by Jonathan. Stays in `To Plan`; agents don't pick it up |

When applying triage labels, read the card body first and edit only the `Labels:` line.

## Agent-ready briefs

For `ready-for-agent`, post an agent brief per the agent-brief format. On Mosaic, the **PRD on the ticket** is usually the brief after `to-prd`; triage briefs are for work entering before `plan-ticket`.
