<!-- tracker-config -->
## Tracker

- **Short name:** MOS (ticket keys look like MOS-23; epics MOS-E-10)
- **Tickets:** notion
- **Docs:** repo (`CONTEXT.md`, `docs/adr/`; ticket PRDs are Notion Docs pages linked from each card)
- **Notion home:** https://app.notion.com/p/42b7da5cfe5c81ab9183feb7f4025071
- **Tickets data source:** collection://42b7da5c-fe5c-811c-af83-000be87e0295
- **Epics data source:** collection://42b7da5c-fe5c-81fd-a4cd-000bc1d4614f
- **Docs data source:** collection://42b7da5c-fe5c-81d1-ad68-000b5562ad5f
- **Columns:** To Plan → To Do → In Progress → In Review → Done

Plan a ticket with `/plan-ticket <KEY>`. Build one with `/implement <KEY>`.
<!-- /tracker-config -->

<!-- jira-config -->
## Jira

> Superseded for new work: tickets moved to Notion (block above). Old `MS-` keys and the Jira board stay for history.

This project's work is tracked in Jira, and the board is the spine of it. Read this
before any planning or ticket work.

- **Site:** `methodllc.atlassian.net`
- **Cloud ID:** `68876fc2-c674-4750-9610-e4c9bb834d8d`
- **Project:** `MS` — Mosaic Services
- **Epic type:** `Epic` · **Ticket types:** `Feature`, `Task`, `Bug` · **Sub-task type:** `Subtask`
- **Board:** To Plan → To Do → On Deck → In Progress → In Review → Done

**The board carries level-0 tickets only.** Epics group them (never on the board);
sub-tasks live inside a card (never their own card).

**A ticket may not sit right of `To Plan` without a PRD on it.** `To Do` and `On Deck`
are a promise the thinking is finished.

**`On Deck` is the front of the queue, not a parking space.** It holds the one or two
tickets coming off `To Do` next — what gets built after the thing in `In Progress`. It
is further along than `To Do`, not to one side of it. So the columns read straight
through: everything specced waits in `To Do`, the next one or two move to `On Deck`, and
one at a time they go `In Progress`.

⚠ The shared `BOARD.md` in the skills config (`.cursor/skills/plan-ticket/BOARD.md`)
defines `On Deck` the other way — "ready, but the next step in it needs you."
**This project does not use it that way**, and where the two disagree, this file
wins. A ticket here is never parked in `On Deck` because it needs a decision; a
ticket needing a decision stays in `To Do` with the decision named in the sub-task
that carries it.

- New idea, however rough → file it in **To Plan**.
- Plan it → `/plan-ticket <KEY>`, or `/plan-ticket ALL` for the whole To Plan column.
- Build it → `/implement <KEY>`.
- Board looking wrong → fix it by hand. Nothing sweeps the board; the integrity
  rule is upheld at the two doors (`/plan-ticket` won't land a ticket right of
  `To Plan` without a PRD, `/implement` won't build one that has no PRD).
<!-- /jira-config -->

## Agent skills

Matt Pocock engineering + productivity skills plus Mosaic overlays. See `.cursor/skills/README.md`, `MOSAIC-CONVENTIONS.md`, and `docs/agents/`.

### Issue tracker

Jira project **MS** on `methodllc.atlassian.net` (Atlassian MCP). See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical `/triage` roles + Mosaic labels (`needs-jonathan`, `P0`–`P2`, …). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: **`CONTEXT.md`** + `docs/adr/`. See `docs/agents/domain.md`.
