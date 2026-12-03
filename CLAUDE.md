<!-- tracker-config -->
## Tracker

This project's work is tracked in Notion, and the board is the spine of it. Read this
before any planning or ticket work.

- **Short name:** MOS (ticket keys look like MOS-12; epics like MOS-E-3)
- **Tickets:** notion
- **Docs:** repo (glossary `CONTEXT.md`, ADRs `docs/adr/`). PRDs are pages in the Notion Docs database, linked from each card's `PRD` property
- **Notion home:** https://app.notion.com/p/42b7da5cfe5c81ab9183feb7f4025071
- **Tickets data source:** collection://42b7da5c-fe5c-811c-af83-000be87e0295
- **Epics data source:** collection://42b7da5c-fe5c-81fd-a4cd-000bc1d4614f
- **Docs data source:** collection://42b7da5c-fe5c-81d1-ad68-000b5562ad5f
- **Types:** `Feature`, `Bug`, `Chore`, `Research`
- **Columns:** To Plan → To Do → In Progress → In Review → Done

**Old Jira keys.** Until Dec 2026 tickets lived in Jira as `MS-123`
(`methodllc.atlassian.net`, project `MS`). Commits, branches and `docs/` still cite
those keys. The open ones moved to Notion; each Notion card's `Jira` property links its
old issue. Jira is read-only history now: file nothing new there.

**The board carries level-0 tickets only.** Epics group them (never on the board);
sub-tasks are a checklist inside a card (never their own card).

**A ticket may not sit right of `To Plan` without a PRD on it.** `To Do` is a promise
the thinking is finished. The columns and levels mean what the shared `BOARD.md` says
(`~/.claude/skills/tracker/BOARD.md`, from claude-config); Mosaic adds no columns.

**Paused work** stays in `To Plan` with `hold` on its `Labels:` line. Agents don't pick up
a `hold` ticket; only Jonathan takes the label off.

- New idea, however rough → file it in **To Plan**.
- Plan it → `/plan-ticket <KEY>`, or `/plan-ticket ALL` for the whole To Plan column.
- Build it → `/implement <KEY>`.
- Board looking wrong → fix it by hand. Nothing sweeps the board; the integrity
  rule is upheld at the two doors (`/plan-ticket` won't land a ticket right of
  `To Plan` without a PRD, `/implement` won't build one that has no PRD).
<!-- /tracker-config -->

## Agent skills

Workflow skills (`plan-ticket`, `implement`, `tracker`, …) come from the global claude-config repo in `~/.claude/skills`. Mosaic-only skills live in `.claude/skills/`. Mosaic conventions: `docs/agents/conventions.md`; also see `docs/agents/`.

### Issue tracker

Notion, `MOS` (config block above). How to touch it: the `tracker` skill's Notion backend. Mosaic specifics: `docs/agents/issue-tracker.md`.

### Triage labels

Canonical `/triage` roles + Mosaic labels (`needs-jonathan`, `P0`–`P2`, …). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: **`CONTEXT.md`** + `docs/adr/`. See `docs/agents/domain.md`.
