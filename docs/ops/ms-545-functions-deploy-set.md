# MS-545 — Standing Firebase deploy set

Locked **option B** (Jonathan via Helm): widen the standing Actions
target first, then ship through that path. No one-off
`firebase deploy --only functions:…` that leaves
`.github/workflows/firebase-deploy.yml` behind.

## Standing `--only` targets

```
hosting,functions:publicForm,functions:answerLink,functions:onAttendanceCreated,functions:syncAccountRankToPerson,functions:sendPrayerRequestNow,functions:sendPrayerRequestTexts,functions:notifyEldersOnPrayerComplete,functions:smsInbound,functions:mcp,functions:notificationOverview,functions:notificationHistory,functions:notificationRevokeToken,functions:notificationTestPush,functions:translateLiturgy,functions:oosUpdateLiturgy,functions:takeAssignment,functions:judgeCoverList,functions:answerAssignment,functions:inviteToTrade,functions:withdrawTrade,functions:refuseTrade,functions:offerTrade,functions:acceptTrade,functions:setCoverReach,functions:clearTradeNotice,functions:endTradesOnFilledPlace,functions:convertServiceInvolvement,functions:sendEventAnnouncementTells,functions:sendAssignmentNudges,functions:textNewAssignment,functions:sendHeldTradeInvitations,functions:tellTradeParties,functions:sendHeldTradeTells,functions:convertConfirmedAssignments,functions:reconcileCoverOnOccurrence,functions:updateOrderOfServiceUsageStats,functions:noticeLiturgicalRoles,functions:sendLiturgicalRoleNotices,functions:financeTotals,functions:financeScheduled,functions:financeGiver,functions:writeRepeatingTransfers,functions:financeEntry,functions:financeLinkDeposit,functions:financeStatements,functions:financeReport,functions:publishedReports,functions:publishedBudgets,functions:quickbooksStart,functions:quickbooksReturn,functions:quickbooksDisconnect,functions:quickbooksSync,functions:quickbooksRetry,functions:quickbooksNightly,functions:quickbooksWriteBack,functions:stripeConnectStart,functions:stripeConnectCheck,functions:stripeDisconnect,functions:givePortal,functions:stripeWebhook,firestore:rules,storage
```

| Target | Why it is in the set |
| --- | --- |
| `hosting` | Church site (`mosaic-hymn-database`). App Check collection lives here. |
| `functions:publicForm` | Public form door (ADR-0051). |
| `functions:answerLink` | Answer link door (MS-247 / MS-513, ADR-0067). Export name in `functions/index.js` (`onCall`). The signed-out `/a/<token>` path and the signed-in no-token path both go through this one callable. Without this target a Hosting merge that serves the Answer page would talk to a function that was never installed. |
| `functions:onAttendanceCreated` | Attendance rule (MS-425 / ADR-0066). Export name in `functions/index.js`. Create on `event_occurrences/{occurrenceId}/attendance/{personId}`. Without this target the Visitor → Regular Attender promotion never installs. |
| `functions:syncAccountRankToPerson` | Account Rank projection (MS-539 / MS-557). Export name in `functions/index.js`. Write on `users/{uid}` (link, unlink, permission change, delete). Without this target `people.accountRank` never updates; merging the Trade picker before it is live fail-closes existing Linked Users on non-public Trades. |
| `functions:sendPrayerRequestNow` | Service Builder "Send Prayer Request Text Now" (MS-598). Export name in `functions/index.js` (`onCall`). Without this target a Hosting merge that admits Pastoral Assistants on that button (MS-594 / #82) would show PA chrome against an elder-only deployed function. |
| `functions:sendPrayerRequestTexts` | Hourly pastoral-prayer sender. Export name in `functions/index.js` (`onSchedule`). A prayer's days-in-advance lives on the Liturgy Order; without this target the scheduler stays on the older five-and-three timing and ignores that field. |
| `functions:notifyEldersOnPrayerComplete` | Elder digest when every person a Sunday asks has answered. Export name in `functions/index.js` (`onDocumentWritten`). It reads the same subject list as the scheduler, including people named on a requesting prayer. |
| `functions:smsInbound` | Textbelt reply webhook (MS-806). Export name in `functions/index.js` (`onRequest`). A text reply becomes that Sunday's Prayer Request only when this function is the one deployed. `answerLink` ships the form path; it does not update `smsInbound`. Without this target, newest-wins never reaches a text reply. |
| `functions:mcp` | MCP HTTP surface (MS-598). Export name in `functions/index.js` (`onRequest`). Without this target a Hosting merge that admits PAs on `shep_` DECIDE tools (MS-594 / #82) would show PA chrome against a stale deployed MCP. |
| `functions:notificationOverview` | Push notifications tab (MS-682). Export name in `functions/index.js` (`onCall`). The tab's only opening read: the send-path constants, the registry with its counts, and **the device list**. **This is the only way masked Device tokens reach a browser** — `users/{uid}/push_tokens` stays owner-only in the rules (ADR-0036) and this reads it with the Admin SDK. Without this target the tab falls back to its offline registry and says so. |
| `functions:notificationHistory` | Push notifications tab (MS-682). Export name in `functions/index.js` (`onCall`). Paged, filtered read of `notifications`. |
| `functions:notificationRevokeToken` | Push notifications tab (MS-682). Export name in `functions/index.js` (`onCall`). Deletes one device token. Admin-gated, and refused without `confirm: true`. |
| `functions:notificationTestPush` | Push notifications tab (MS-682). Export name in `functions/index.js` (`onCall`). Pushes to the **caller's own** devices only; the address is `request.auth.uid` and the only payload field read is `confirm`. |
| `functions:translateLiturgy` | Liturgy translation. Export name in `functions/index.js` (`onCall`). The Order of Service switch and the Word import both call it. It asks Jev with `TYPESAFE_API_KEY`. Without this target those pages still translate, by kind and position. |
| `functions:oosUpdateLiturgy` | Order of Service liturgy writes (MS-262 / MS-695). Export name in `functions/index.js` (`onCall`). MCP `oos_update_liturgy` and any callable path that saves a Sunday's liturgy slots go through it. Without this target the MS-695 `services.builder.edit` gate fix (#203) and the #202 error message never reach production. |
| `functions:takeAssignment`, `functions:judgeCoverList`, `functions:answerAssignment` | Roles: taking a place, judging the cover list for its reader (who is asking, and which places they may take with the whole team in view), and answering one (MS-811, MS-817, MS-818, MS-820). Export names in `functions/index.js` (`onCall`). They decide who may act as a Person (both sides of the link), refuse a quiet decline or a gone Role or slot, and answer a one-off job on its own row. Without these targets those fixes stay off production. |
| `functions:inviteToTrade`, `functions:withdrawTrade`, `functions:refuseTrade`, `functions:offerTrade`, `functions:acceptTrade`, `functions:setCoverReach`, `functions:clearTradeNotice` | Roles Trades and cover (MS-811, MS-813, MS-816). Export names in `functions/index.js` (`onCall`). Accept reads the Trade inside its transaction, and an uninvited offer only goes against a place on the cover list. |
| `functions:endTradesOnFilledPlace` | Roles roster trigger (MS-819). Export name in `functions/index.js` (`onDocumentWritten`). It runs the cover sweep, which re-checks the roster in a transaction so a late trigger cannot delete a live cover entry. |
| `functions:convertServiceInvolvement` | Nightly serving-history conversion (MS-815). Export name in `functions/index.js` (`onSchedule`). A deleted Person is skipped and each Sunday is caught on its own, so one bad row no longer stops the whole run. |
| `functions:sendEventAnnouncementTells` | Hourly sender for told event announcements (MS-623). Export name in `functions/index.js` (`onSchedule`). Without this target a told announcement is saved and never sent. |
| `functions:sendAssignmentNudges` | Hourly assignment texts (MS-248, reworked): nudges every other day from 6 days out, the day-before reminder, and "assigned" / "taken off" texts held overnight. Export name in `functions/index.js` (`onSchedule`). Off until an admin turns `nudgeEnabled` on; without this target the switch does nothing. |
| `functions:textNewAssignment` | "You have been assigned new service roles" and "An Admin has taken you off" texts, on every roster write (`onDocumentWritten`). Off with the same `nudgeEnabled` switch. |
| `functions:sendHeldTradeInvitations` | Hourly sweep for Trade invitation texts held overnight (MS-249). Export name in `functions/index.js` (`onSchedule`). Without this target an invitation made after 8pm is never texted. |
| `functions:tellTradeParties` | Tells a Trade's parties with an account when it needs them or ends (MS-824). Export name in `functions/index.js` (`onDocumentWritten` on `trades/{tradeId}`). |
| `functions:sendHeldTradeTells` | Hourly sweep for Trade messages held outside the church's hours (MS-824). Export name in `functions/index.js` (`onSchedule`). |

There is deliberately **no** `functions:notificationDevices`. The device list
rides on `notificationOverview` because on the server both halves are the same
two reads — every Device token, and thirty days of the log. A second callable
meant opening the tab did each of them twice.
| `functions:convertConfirmedAssignments` | Nightly conversion of a past date's confirmed places into serve records (MS-151). Export name in `functions/index.js` (`onSchedule`). It sat outside this set, so the gate that stops a cancelled or moved date counting as served never shipped. Since the Roles audit it reads the shared conversion rule (`events-occurrence-core`), not a copy. |
| `functions:reconcileCoverOnOccurrence` | Keeps the cover list true when an occurrence changes (Roles audit). Export name in `functions/index.js` (`onDocumentWritten` on `event_occurrences/{occurrenceId}`). Cancelling or moving a date takes its places off the list; making an Event more private re-stamps every entry's `visibility`, which is all the cover rule reads. Without this target a tightened Event keeps advertising to its old rung. |
| `functions:updateOrderOfServiceUsageStats` | Keeps each hymn's and Bible reading's "Used N× · last <date>" true (`onDocumentWritten` on `services/{dateKey}`, export name in `functions/index.js`). Recounts what a save changed, reading each Sunday through its own Liturgy Order (`functions/liturgy-usage.js`). It sat outside this set, so the fix for hymns keeping a Sunday they were taken off — and for counting the old slot names a redone Standard order left behind — never shipped. `scripts/backfill-usage-stats.js` repairs the stored numbers. |
| `functions:noticeLiturgicalRoles` | Holds "You're on the booklet as …" and "You're no longer …" for a Sunday's liturgical Roles (MS-829) on `liturgy_notices/{personId}` (`onDocumentWritten` on `services/{dateKey}`, export name in `functions/index.js`). Sends nothing itself. Off with the `nudgeEnabled` switch. |
| `functions:sendLiturgicalRoleNotices` | Every 10 minutes, sends the liturgical Role texts that have done their 15-minute hold and are still true, one message per Person (MS-829). Export name in `functions/index.js` (`onSchedule`). Without this target the changes are held and never told. |
| `functions:financeTotals` | Serves the yearly budget to people with Finance reports but not full Finance, such as elders (MOS-24, ADR 0087). Export name in `functions/index.js` (`onCall`). Raw `finance_*` collections stay closed to them, so without this target their Budget tab cannot load. |
| `functions:financeScheduled` | Serves Scheduled payments and their paid or skipped marks to people with Finance reports but not full Finance, such as elders, without pay links or notes (MOS-36, ADR 0087). Export name in `functions/index.js` (`onCall`). Without it their Scheduled payments section cannot load. |
| `functions:financeGiver` | Saves, merges and moves Givers and decides each gift's line from the giver's People and their Membership Changes (MOS-26, ADR 0087). Export name in `functions/index.js` (`onCall`). The Pastoral Record is elder-only, so the line can only be decided here: without this target the Givers tab cannot save. |
| `functions:writeRepeatingTransfers` | Each morning at 5:00 church time, writes the repeating transfers between Funds that fell due (MOS-25). Export name in `functions/index.js` (`onSchedule`). Without this target a treasurer's monthly "General → Savings" never happens. Ids are `repeatingId_date`, so a re-run writes nothing twice. |
| `functions:financeEntry` | Checks & cash on the Ledger (MOS-27): add, fix, delete, and change a row's budget line or fund. Export name in `functions/index.js` (`onCall`). Without this target the treasurer can't enter a check: rules refuse every client write to `finance_ledger`. |
| `functions:financeLinkDeposit` | Deposit matching on the Ledger (MOS-29): link checks and cash to a Bank deposit, unlink them, add an Adjustment. Export name in `functions/index.js` (`onCall`). Each settles the deposit in one transaction, so an item can't land on two deposits; without this target no deposit can be explained, since rules refuse client writes to `finance_ledger`. |
| `functions:financeStatements` | Year-end statements (MOS-34): preview one, make a calendar year's PDFs into Storage, zip them, set the letter's logo. Export name in `functions/index.js` (`onCall`). Without this target the Statements tab can show the list and the letter but can't make or zip a statement. |
| `functions:financeReport` | The quarterly report (MOS-33): builds it for `finance.reports` and up, and lets `finance.full` publish a frozen copy. Export name in `functions/index.js` (`onCall`). Without it the Reports tab shows nothing to staff, and nothing can be published: rules refuse every client write to `finance_published_reports`. |
| `functions:publishedReports` | Published reports for members (MOS-33). Export name in `functions/index.js` (`onCall`). Without it a member's Reports tab is empty: every `finance_*` collection is closed to them. |
| `functions:publishedBudgets` | Published budgets for members, only the lines opened to them (ADR 0089). Export name in `functions/index.js` (`onCall`). Without it a member's Budget tab can't load. |
| `functions:quickbooksStart`, `functions:quickbooksReturn`, `functions:quickbooksDisconnect`, `functions:quickbooksSync`, `functions:quickbooksRetry`, `functions:quickbooksNightly`, `functions:quickbooksWriteBack` | The QuickBooks connection (MOS-28, ADR 0088). `quickbooksReturn` is `onRequest`: Hosting rewrites `/finance/connect/quickbooks` to it, so a Hosting deploy without it fails. They need `INTUIT_CLIENT_ID`, `INTUIT_CLIENT_SECRET` and `QUICKBOOKS_TOKEN_KEY` set on the project (see below). |
| `firestore:rules` | Live `firestore.rules` (MS-565). Without this target a Hosting merge that needs a rules hole (MS-530 / #69 Pastoral Assistant `lastNoteAt`) ships writers against the old rules. `firestore:indexes` stays out of this set. |
| `storage` | Live `storage.rules` (MS-693). The Firebase CLI storage target is the rules file and nothing else — it uploads no objects. It was missing from this set until MS-693, so **every change to `storage.rules` since the file existed has gone unshipped by this job**. The Resources library is the first surface whose read gate lives there: without this target members would be refused every file in it. |

### MS-682 did not need `firestore:indexes`, and did not take a rules hole

Worth saying plainly, because the ticket allowed for both. The Push
notifications tab reads `notifications` ordered by `createdAt` alone and
filters the page in the function, so every query it makes is served by
Firestore's automatic single-field indexes. Nothing was added to
`firestore.indexes.json`, and `firestore:indexes` stays out of this set.

`firestore.rules` is likewise unchanged: the owner-only rule on
`users/{uid}/push_tokens` is what the callables exist to work around, not
something to widen. The `firestore:rules` target above is the standing one
from MS-565.

Ship order still matters. The rules and the functions must be live **before**
the Hosting that calls them, which the single workflow run already guarantees.
The guarantee is the CLI's, not this list's: `firebase deploy` filters `--only`
through its own `VALID_DEPLOY_TARGETS`, which runs **storage → firestore →
functions → hosting**, so `hosting` being written first above changes nothing.
What the list decides is whether a target ships **at all**. Do not split a
deploy across two runs.

The CLI filter uses the **export name** (`publicForm`, `answerLink`,
`onAttendanceCreated`, `syncAccountRankToPerson`, `sendPrayerRequestNow`,
`mcp`), not a
renamed Cloud Console label. The functions codebase is `default`;
`functions:<export>` is enough. `firestore:rules` is the Firebase CLI
rules target (`firebase.json` → `firestore.rules`), not a function
export.

## App Check stays monitor

This workflow writes `PUBLIC_FORM_APP_CHECK_MODE=monitor` on every run
and never writes `enforce`. Enforce is an Atlas-escalated param flip:
`docs/ops/ms-508-app-check-break-glass.md`.

## Do not one-off around this list

Agents must not `firebase deploy` from a cloud box (AGENTS.md). Adding
another function — or `firestore:rules` — to prod means adding it here
(and to the agreement test), not a laptop CLI that skips the workflow.

## `translateLiturgy` and `TYPESAFE_API_KEY`

The secret is set on `mosaic-hymn-database`:

```bash
firebase functions:secrets:set TYPESAFE_API_KEY --project mosaic-hymn-database
```

The callable declares it with `defineSecret`. An empty value, or a Jev
call that does not answer, still translates by kind and position. The
ghost workflow writes a non-sending placeholder when that project has
no `TYPESAFE_API_KEY` yet, the same way it does for `GEMINI_KEY`.

## QuickBooks (MOS-28) is on only where its secrets exist

`firebase deploy` loads every function in `functions/index.js`, even with
`--only`, and stops on any `defineSecret` with no value. PR 408 declared
`INTUIT_CLIENT_ID` / `INTUIT_CLIENT_SECRET` unconditionally and broke every
prod deploy until the fix. Now they are declared only on the projects listed
in `QUICKBOOKS_PROJECTS` in `functions/index.js`. Off, the `quickbooks*`
functions still load, and Connect says "QuickBooks isn't set up for this
site yet".

⚠ The gate is the project id, not the functions dotenv. When the deploy
reads which secrets to attach, it gives `functions/index.js` only
`GCLOUD_PROJECT` and `FIREBASE_CONFIG`. A dotenv `QUICKBOOKS=on` switch
(Dec 2026) deployed every QuickBooks function with no secrets attached.

The church project has it on (Dec 2026, after Intuit approved the app). The
ghost does not yet: it needs the app's Development keys and its own token
key first. To turn it on for a project:

1. Set `INTUIT_CLIENT_ID`, `INTUIT_CLIENT_SECRET` and `QUICKBOOKS_TOKEN_KEY`
   (32 random bytes, base64) on that project. Changing the token key later
   makes every church reconnect.
2. Add the project id to `QUICKBOOKS_PROJECTS`.
3. For the church job, the seven `functions:quickbooks*` targets are in the
   list. `test/quickbooks-deploy-gate.test.js` fails if steps 2 and 3
   disagree.

## Stripe (MOS-30) is on only where its secrets exist

The same gate, by project id: the Stripe secrets are declared only on the
projects listed in `STRIPE_PUBLISHABLE_KEYS` in `functions/index.js`. To turn
it on for a project:

1. Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` on that project.
2. Add the project and its publishable key to `STRIPE_PUBLISHABLE_KEYS`
   (`pk_test_` anywhere; `pk_live_` on the church only).

Dec 17 2026: the church runs Stripe **test mode** (a `pk_test_` key and
`sk_test_` secret) while no church takes real gifts yet; the ghost stays off,
since its project has no billing for Secret Manager. Going live means a new
`pk_live_` key, new live secrets and a live-mode webhook.
3. For the church job, add the five Stripe functions to the targets and take
   them out of `NOT_SHIPPED_BY_THE_JOB`. `test/stripe-deploy-gate.test.js`
   fails if steps 2 and 3 disagree.

A new `defineSecret` anywhere else needs its value set on **both**
projects before it merges, or the same gate.

## Dry-run (MS-600) — Maintain CLEAR before live

Same B path as MS-545 / MS-557 / MS-565. Plan only, through the
**widened** workflow. Do not omit `-f dry_run=true`: `workflow_dispatch`
defaults to a live deploy. Operator sequence (proof shape, #82 unlock)
is `docs/ops/ms-600-prayer-mcp-first.md`.

From a machine with `gh` and Actions write on this repo:

```bash
gh workflow run "Deploy Firebase (hosting + publicForm)" --ref MS-598 -f dry_run=true
```

Then open the run under Actions and confirm the log prints
`targets=hosting,functions:publicForm,functions:answerLink,functions:onAttendanceCreated,functions:syncAccountRankToPerson,functions:sendPrayerRequestNow,functions:sendPrayerRequestTexts,functions:notifyEldersOnPrayerComplete,functions:smsInbound,functions:mcp,functions:notificationOverview,functions:notificationHistory,functions:notificationRevokeToken,functions:notificationTestPush,functions:translateLiturgy,functions:oosUpdateLiturgy,functions:takeAssignment,functions:judgeCoverList,functions:answerAssignment,functions:inviteToTrade,functions:withdrawTrade,functions:refuseTrade,functions:offerTrade,functions:acceptTrade,functions:setCoverReach,functions:clearTradeNotice,functions:endTradesOnFilledPlace,functions:convertServiceInvolvement,functions:sendEventAnnouncementTells,functions:sendAssignmentNudges,functions:textNewAssignment,functions:sendHeldTradeInvitations,functions:tellTradeParties,functions:sendHeldTradeTells,functions:convertConfirmedAssignments,functions:reconcileCoverOnOccurrence,functions:updateOrderOfServiceUsageStats,functions:noticeLiturgicalRoles,functions:sendLiturgicalRoleNotices,functions:financeTotals,functions:financeScheduled,functions:financeGiver,functions:writeRepeatingTransfers,functions:financeEntry,functions:financeLinkDeposit,functions:financeStatements,functions:financeReport,functions:publishedReports,functions:publishedBudgets,functions:quickbooksStart,functions:quickbooksReturn,functions:quickbooksDisconnect,functions:quickbooksSync,functions:quickbooksRetry,functions:quickbooksNightly,functions:quickbooksWriteBack,functions:stripeConnectStart,functions:stripeConnectCheck,functions:stripeDisconnect,functions:givePortal,functions:stripeWebhook,firestore:rules,storage`
and `dry_run=true`. App Check must stay `monitor`.

Live (push to `main`, or `workflow_dispatch` without `dry_run=true`) waits
on Maintain **CLEAR**. Do not merge this branch. Do not live-deploy. Do
not merge MS-594 / PR #82. Do not one-off CLI deploy.

## Backfill (after live function install)

`syncAccountRankToPerson` only sees future `users/{uid}` writes. Existing
Linked Users stay unprojected until a one-shot backfill. After the
function is live in Firebase — not before, and not from a cloud-agent
box:

```bash
node scripts/backfill-account-rank.js            # dry run (default)
node scripts/backfill-account-rank.js --commit   # apply
```

Note the result on MS-539. Unlock merge of #67 only after live install +
this backfill are recorded there.
