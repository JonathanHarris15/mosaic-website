# Issue tracker: Notion (Mosaic Services)

Work for this repo is tracked in **Notion**, in the teamspace `MOS - Mosaic Services`. GitHub is for code, PRs and CI only. The old Jira project `MS` is history: read an old key there, but file and move nothing.

## Connection

The addresses (home page, and the Tickets, Epics and Docs data sources) are in the `tracker-config` block in [CLAUDE.md](../../CLAUDE.md). They are kept only there.

Use the Notion connector. If it is not connected, stop and say so. Never fall back to Jira or GitHub Issues.

Claude Code's global `tracker` skill covers the same ground in more depth. This file is for agents that do not have it.

## Levels

| Level | Where it lives | Key | On the board? |
| --- | --- | --- | --- |
| Epic | A row in Epics | `MOS-E-10` | No, it groups tickets |
| Ticket | A row in Tickets | `MOS-23` | Yes |
| Sub-task | A checklist line in the ticket's body | `MOS-23(2)` | No |

One ticket is one branch. Its sub-tasks are commits on that branch.

## Columns

The `Status` property: `To Plan` → `To Do` → `In Progress` → `In Review` → `Done`.

- No ticket right of `To Plan` without a PRD. Notion does not enforce this, so check before you move one.
- There is no `On Deck` or `On Hold`.
- **Agents never move tickets to `Done`.** Stop at `In Review`. Jonathan moves it.

## Ticket properties

| Property | Use |
| --- | --- |
| `Name` | The title |
| `Type` | `Feature`, `Bug`, `Chore` or `Research` |
| `Priority` | `High`, `Medium` or `Low` |
| `Epic`, `Blocked by` | Links to other rows, set as page URLs |
| `PRD` | Link to the ticket's spec page in Docs |
| `PR` | The pull request's URL |
| `Jira` | The old Jira issue, on tickets that came from there |
| `ID` | The key, set by Notion |

Labels have no property. They are a `Labels:` line at the top of the body: see [triage-labels.md](./triage-labels.md).

## Reading

- **One ticket:** find the row in Tickets whose `ID` is the number in the key. Fetch its page for the body, its comments, and the page its `PRD` property links to.
- **A column:** read the Tickets database's default view and keep the rows with that `Status`. Prefer views to SQL queries, which share a small allowance across the workspace.
- Take `MOS-123` from PR titles, commit messages and branch names.

## When a skill says "publish to the issue tracker"

1. Create a row in Tickets with `Name`, `Type` and `Status` set to `To Plan`. Fetch it to get its key.
2. Write the PRD as its own page in Docs: `Name` is `MOS-23 PRD (Short title)`, `Kind` is `Spec`, `From` is `Claude`, `Date` is today.
3. Set the ticket's `PRD` property to that page. Keep the ticket body to a one or two sentence summary, the `Labels:` line and the sub-tasks. A trivial ticket's two-line PRD can stay in the body.

Read a page before you change it, and keep what you did not write.

Sub-tasks look like this. Never renumber them. Tick one by changing `[ ]` to `[x]`.

```md
## Sub-tasks

- [ ] **1. Add the token store** · afk
	- Done when: a stored token survives a restart.
- [ ] **2. Pick how the error reads** · hitl · blocked by 1
```

## Where docs go

The glossary and decisions stay in this repo (`CONTEXT.md`, `docs/adr/`): see [domain.md](./domain.md). Ticket and epic PRDs go in Notion Docs.

## Pull requests

Use the key everywhere: branch `MOS-23-finance-door`, commit and PR title `MOS-23: finance door`. Then set the ticket's `PR` property and move the ticket to `In Review` yourself. Nothing moves on its own.

**PRs as a triage surface: no.** External PR triage (`/triage` PR flow) is disabled.

## Wayfinder

`/wayfinder` uses an epic as the map and its tickets as the children, with `Blocked by` for order.
