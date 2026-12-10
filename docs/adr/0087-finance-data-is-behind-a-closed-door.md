# ADR 0087 — Finance data is behind a closed door

**Status:** Accepted
**Date:** 2026-12-10
**Ticket:** MOS-23 (epic MOS-E-10, Giving & finance)
**Follows:** [ADR 0051](0051-a-public-form-is-served-and-answered-through-one-closed-door.md), [ADR 0077](0077-account-levels-are-presets-over-a-permission-catalog.md), [ADR 0082](0082-a-saved-permission-map-is-the-whole-answer.md)

## Context

The Giving & finance epic puts the church's money in Mosaic Manager: who gave
how much, every charge, the bank balance. Who gave what is the most sensitive
data the app will hold, and four different audiences need four different
slices of it:

- the treasurer (and super admins, his backup) need **everything**, names included;
- elders and pastoral assistants need **totals** by budget line and fund, never names;
- members need the **published** quarterly report and nothing live;
- a giver needs **their own** gifts and statements, and a visitor giving online
  needs a **payment portal** with no account at all.

Firestore rules cannot sum. A rule that lets an elder read the ledger so a page
can total it lets the elder read every name in it. A rule that lets a member read
their own gifts must match a gift to a Person through a Giver that may be linked
to two People, which rules can't do cheaply or safely. And a signed-out visitor
must never touch Firestore at all (ADR 0051).

## Decision

**Every finance collection is readable and writable only with `finance.full`.
Every narrower reader gets its slice from a Cloud Function that returns only
what that caller may see.**

- `firestore.rules` and `storage.rules` close every `finance_*` path (and the
  `finance/` Storage folder) to anyone without `finance.full`. There is no
  level-name fallback: finance is new, so the saved permission map is the whole
  answer (ADR 0082).
- **Totals** (`finance.reports`): a callable computes them from the ledger and
  returns budget lines, funds and sums. No giver name is ever in the reply.
- **Published reports** (`finance.member_report`): a callable returns frozen
  snapshots only.
- **My giving** (any account linked to a Person): a callable resolves the
  caller's own Givers on the server and returns only their gifts and statements.
- **Payment portals** (signed out): one callable serves a portal and starts
  checkout, exactly as a public form is served (ADR 0051).
- Credentials for QuickBooks and Stripe live in a server-only document no client
  can read, `finance.full` included.

## Consequences

- Pages for elders, members and givers call functions instead of reading
  collections; they can't be built with a live Firestore listener. That is the
  price of never shipping a name to a reader who may only see a total.
- The UI gates (`AccessCore`) mirror the three keys clause for clause, as
  ADR 0082 requires, but the rules and the functions are the boundary.
- A new audience means a new function, never a looser rule.

## Alternatives considered

- **Summary documents readable by elders** (totals written on every change):
  rejected. A second copy of the numbers that can drift from the ledger, for a
  page read a few times a quarter.
- **Field-level rules hiding names**: rejected. Rules can't hide fields from a
  read, only refuse it.
