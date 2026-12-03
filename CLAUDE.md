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
- **Columns:** To Plan → To Do → On Deck → In Progress → In Review → Done (plus On Hold)

**Old Jira keys.** Until Dec 2026 tickets lived in Jira as `MS-123`
(`methodllc.atlassian.net`, project `MS`). Commits, branches and `docs/` still cite
those keys. The open ones moved to Notion; each Notion card's `Jira` property links its
old issue. Jira is read-only history now: file nothing new there.

**The board carries level-0 tickets only.** Epics group them (never on the board);
sub-tasks are a checklist inside a card (never their own card).

**A ticket may not sit right of `To Plan` without a PRD on it.** `To Do` and `On Deck`
are a promise the thinking is finished.

**`On Deck` is the front of the queue, not a parking space.** It holds the one or two
tickets coming off `To Do` next — what gets built after the thing in `In Progress`. It
is further along than `To Do`, not to one side of it. So the columns read straight
through: everything specced waits in `To Do`, the next one or two move to `On Deck`, and
one at a time they go `In Progress`.

⚠ The shared `BOARD.md` in the skills config (`~/.claude/skills/tracker/BOARD.md`, from claude-config)
says to treat `On Deck` as `To Do` and never move a ticket into it. **This project does use
it, as above**, and where the two disagree, this file wins. A ticket here is never parked
in `On Deck` because it needs a decision; a ticket needing a decision stays in `To Do` with
the decision named in the sub-task that carries it.

**`On Hold`** is work deliberately paused by Jonathan. Agents don't pick it up or move
anything into it.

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
