# Issue tracker: Notion (Mosaic Services)

Tickets live in the Notion teamspace for Mosaic Services, short name **`MOS`**. GitHub is
for code, PRs and CI only. Connection details (home page, data sources, columns) are in the
`tracker-config` block in [`CLAUDE.md`](../../CLAUDE.md).

How to read, create, move and comment on tickets: the `tracker` skill and its Notion backend
(`~/.claude/skills/tracker/backends/NOTION.md`, from claude-config). This file only adds what
is specific to Mosaic.

## Mosaic rules on top of the tracker skill

- **Columns:** To Plan → To Do → **On Deck** → In Progress → In Review → Done, plus **On Hold**.
  `On Deck` is the front of the queue and `On Hold` is paused by Jonathan; both are defined in
  `CLAUDE.md`, which wins over the shared `BOARD.md`.
- **Agents never move tickets to `Done`.** Stop at `In Review`; Jonathan moves to `Done`.
- **One branch per ticket**; sub-task work is commits on that branch.
- **Keys in code:** branch `MOS-12-short-slug`, commit `MOS-12 what changed`, PR title
  `MOS-12: what it does`. After opening the PR, set the card's `PR` property and move it to
  `In Review` yourself — nothing moves on its own.

## Old Jira keys (`MS-123`)

Until Dec 2026 the board was Jira project `MS` on `methodllc.atlassian.net`. Commits, branches,
`docs/ops/ms-*.md` and `docs/plans/ms-*.md` cite those keys.

- The open epics and tickets were copied to Notion. Each card's `Jira` property links its old
  issue, so search the Tickets or Epics database for the `MS-` key to find its new home.
- Done tickets stayed in Jira as read-only history. Read them there if you need the background;
  never create or edit anything in Jira.
- New work always gets a `MOS-` key. Never reuse an `MS-` number.

## Pull requests

PRs are not a triage surface: external PR triage (`/triage` PR flow) is disabled. PRs are
opened by agents implementing `MOS-*` work and link to the card by the key in their title.
