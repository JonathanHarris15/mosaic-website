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

- New idea, however rough: file it in **To Plan**.
- **The board carries tickets only.** Epics sit in their own database and group tickets.
  Sub-tasks are a checklist inside the ticket, never their own card.
- **A ticket may not sit right of `To Plan` without a PRD.** Notion will not stop a bad move,
  so the agent moving the ticket must check.
- There is no `On Deck` or `On Hold` column. A ticket that needs a decision stays in `To Do`,
  with the decision named in the sub-task that carries it.

How to do each action: `docs/agents/issue-tracker.md`.
<!-- /tracker-config -->

## Old Jira board (history only)

Tickets lived in Jira project `MS` on `methodllc.atlassian.net` until December 2026. Look up an old
`MS-` key there when a commit, doc or test names one. File, plan and move nothing there. A Notion
ticket that came from Jira links its old issue in its `Jira` property.

## Agent skills

Matt Pocock engineering + productivity skills plus Mosaic overlays. See `.cursor/skills/README.md`, `MOSAIC-CONVENTIONS.md`, and `docs/agents/`.

### Issue tracker

Notion, teamspace **MOS - Mosaic Services**. See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical `/triage` roles + Mosaic labels (`needs-jonathan`, `P0`–`P2`, …). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: **`CONTEXT.md`** + `docs/adr/`. See `docs/agents/domain.md`.
