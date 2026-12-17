# ADR 0089 — A budget is a draft until it is published

**Status:** Accepted
**Date:** 2026-12-16
**Follows:** [ADR 0087](0087-finance-data-is-behind-a-closed-door.md)

## Context

The Budget tab (MOS-24) changed the church's budget as it was typed. Nothing
said whether a budget was the one the church had agreed to. Next year's budget
began counting in reports the moment "Start FY2028 from FY2027" was pressed. A
line could be added from the bottom of any list. And members could not see a
budget at all, though the church already hands them one on paper, with some
lines shown only as a sum (staff, for one).

## Decision

**Every change to a budget is made in a draft. Nothing uses a draft until
someone with `finance.full` publishes it.**

- **A draft is its own collection**, `finance_budget_drafts/{id}`. Reports, elders' totals and projections read `finance_budgets`, so no
  reader can count a draft by forgetting to check a flag.
- **Publishing is one write.** The draft becomes `finance_budgets/{year}` with
  `publishedAt` and `publishedBy`, its line work is done, and the draft is
  deleted. Everything is checked again first: money may have landed since.
- **One published budget a year.** Before that, a year can have several named
  drafts. Publishing one makes the others **obsolete**: still there to read or
  delete, never to edit or publish, and no new draft can be started for that
  year. A popup offers to delete them right then; closing it keeps them.
- **A published year can only be edited.** Its changes are a draft marked
  `edits`, one at a time, under the year as its id. The published budget stays
  in use until they are published. Edits opened and left unchanged are deleted.
- **A draft carries its line work** (`added`, `changes`): new lines, names,
  numbers, places and lines taken out. `finance_lines` is the church's one
  list, so a line being thought about must not appear in a picker.
- **A line with money in it for that year can't be taken out.** It can be
  renamed, given another amount, or moved under another line. One with money
  or a budget only in other years retires; one nothing ever touched is deleted.
- **A line with money on it can't take lines under it.** A parent shows only
  the sum of its children, so its own money would vanish. To group it, make a
  new line and move the old one under that.
- **Whoever publishes decides what members see.** Each budget keeps
  `membersSee` by line: whether members see the lines under it, or only its
  sum. Closed unless opened, except the top revenue line, which member reports
  already opened. The Budget report's Member view follows the same choice.
- **Members read through `publishedBudgets`**, which answers only published
  budgets and drops closed lines before they leave the server.

## Consequences

- Members now have a Budget tab. Anyone with `finance.member_report` can read
  every published year.
- A budget from before this has no `publishedAt`. Reports still use it, members
  can't see it, and the tab marks it **Not published**.
- Renaming or moving a line changes it in every year, as it did before. The
  publish screen says so.
- Reports already published keep the Member view they were published with.
- The year's start month is settled once a budget is published, not when a
  draft is started.

## Alternatives considered

- **A `status` field on `finance_budgets`**: rejected. Every reader, now and
  later, would have to remember to leave drafts out.
- **Lines kept per year**: rejected. Charges, gifts and QuickBooks all point at
  one list of lines; comparing years would need a map between copies.
- **Moving the money itself to another line**: rejected here. The Ledger can
  already refile a row; a budget change should not rewrite what happened.
