# Phone calendar audit and round 1 prototypes

2026-12-15. No ticket yet.

Every calendar screen on the phone, checked for readability, ease of use and style. Then three directions to fix them: `docs/design/prototypes/calendar-phone-round-1.html`.

## How it was checked

- The phone opens these as desktop pages with `?shell=mobile` (`MOBILE_SHELL_PAGES` in `public/dashboard-nav.js`).
- Drawn at iPhone 13 size (390 × 844) against the Firestore and Auth emulators. The seed is an invented congregation: twelve people, five Servant Roles, six Event series, three one-offs, and rosters in every state.
- Seen as a member and as an editor. Screenshots are in `docs/design/prototypes/calendar-phone-screens/now/`.
- Measured against `docs/design/design-language.md`.

## Screens checked

| Screen | Page | Shot |
| --- | --- | --- |
| Calendar, list | `calendar.html` | `m01-list`, `e01-list` |
| Calendar, month | `calendar.html` | `m02-month` |
| Event page | `calendar-event.html?id=` | `m04`, `m05`, `e04` |
| New event | `calendar-event.html?new=1` | `e05-new-event` |
| Your Commitments | `commitments.html` | `m07-commitments` |
| Away | `away.html` | `m08-away` |
| Needing somebody | reached from "Something needing somebody" | `e03-sorting` |
| Recurring events | `recurring-events.html` | `e06-recurring` |
| Services | `service-calendar.html` | `m09-services` |

## Findings

Severity: **High** = wrong or blocks the job. **Med** = slows the job or reads badly. **Low** = polish.

### Calendar (list and month)

| # | Sev | Finding |
| --- | --- | --- |
| 1 | High | **Your Role shows as its slug.** The list chip reads "You · welcome · Pending", while the card above reads "Welcome Team". Likely a load race: `loadRoleDefinitions()` is not awaited (`public/calendar.js:254`), and `myRoleOn` falls back to the slug (`public/calendar.js:450`). Needs a check against real data. |
| 2 | High | **The day you tapped is below the fold.** In month view the "You in December" card sits between the grid and the tapped day's events. You tap a day and nothing on screen changes. |
| 3 | Med | **About 200px of controls before any content.** The arrows, Month/List toggle, title and Today button sit on three rows. The arrows sit apart from the month they move. |
| 4 | Med | **The list starts two weeks back.** It opens on the week of 29 November, not today. On a desktop it starts this week, with earlier weeks folded behind one line (`CONTEXT.md`, Calendar). The phone doesn't. |
| 5 | Med | **The month shows dots only.** Seven colours of 5px dot, no names, so you can't read the month without tapping each day. Today is a pale square, nearly the same as a tapped day. |
| 6 | Med | **"Today" looks switched off.** It is greyed out when you are already on this month, so it reads as broken, not "you're here". |
| 7 | Med | **Two kinds of name type in one list.** "Sunday Service" is EB Garamond. Every other event is Libre Franklin. Sunday rows also carry a lone "Sunday" line that says nothing. |
| 8 | Low | **Tick and cross have no words.** The tick and cross in "You in December" have labels for screen readers only. Your Commitments uses "Confirm" and "Decline", so one action looks two ways. |
| 9 | Low | The header's calendar-with-arrow icon has no visible label. Nothing says it opens Recurring events. |

### Event page

| # | Sev | Finding |
| --- | --- | --- |
| 10 | High | **A member can't see their own part.** On a Sunday where Mo is down for Welcome Team, the Event tab says "Sunday is public" and nothing about Mo. Their part is one tab over, under Roles. |
| 11 | High | **A one-off's Event tab is blank** (`m05`). No description, no empty state, just white space under the tabs. |
| 12 | Med | **Tabs are tracked capitals** ("EVENT ROLES FILES ANNOUNCEMENTS"), against rule 1. For an editor a fifth tab is cut off ("ATT…") with nothing to show it scrolls. |
| 13 | Med | **The header says "Event", not where Back goes.** The title is Cinzel small caps, but Cinzel is for places and an Event is a record, so it should be EB Garamond (rule 8). Long titles take three lines. |
| 14 | Med | **Cramped cover card for editors.** "One place is out for cover" squeezes into a column ~120px wide, beside a button that takes half the card. |
| 15 | Low | "Individual description" is the first field an editor sees on a Sunday. It's a rare edit, and it sits above everything that matters. |

### New event

| # | Sev | Finding |
| --- | --- | --- |
| 16 | Med | The header says "Event", then the body repeats it as "NEW EVENT" in small caps, then a three-line lede. That breaks rule 4 (no title twice, no lede). |
| 17 | Med | "Reads as" shows the raw date "2026-12-30" under the sentence. |
| 18 | Low | "Create event" sits at the bottom of a ~1,700px form and starts greyed out. Nothing says what is missing. |

### Your Commitments, Away, Needing somebody

| # | Sev | Finding |
| --- | --- | --- |
| 19 | Med | **Needing somebody is drawn as a desktop page.** It has a Cinzel all-caps title, profile and sign-out icons where the phone header goes, a title-case empty state ("Nothing Needs Covering"), and the emulator banner over the content. |
| 20 | Med | The calendar says "2 need sorting" while "Something needing somebody" opens "Nothing needs covering". These are two neighbouring ideas, worded alike, with opposite answers. |
| 21 | Med | **Your Commitments header icons have no words.** A hand-with-heart and a suitcase. Tabs are tracked capitals. Rows say "Wednesday · Wednesday Bible Study". |
| 22 | Low | **Away uses a third style of month title** (Cinzel small caps). The calendar uses EB Garamond and Services uses a big serif year. The dots under days aren't explained. |

### Services and Recurring events

| # | Sev | Finding |
| --- | --- | --- |
| 23 | High | **Services is a desktop page squeezed onto a phone.** The card column leaves a 120px empty strip on the right for three floating buttons that cover content. It loads every Sunday from 2026 to 2028 in one ~54,000px scroll. Buttons are tracked capitals. The disabled "Service Guide" looks the same as an enabled one. |
| 24 | Low | Recurring events reads well. "The events" as a section title adds nothing. |

### Across every screen

- **Four name fonts for one idea.** An Event's name appears in Cinzel caps, EB Garamond, Libre Franklin bold and Libre Franklin regular, depending on the screen.
- **Tracked capitals** on tabs (Event, Commitments) and buttons (Services). Rule 1 says no.
- **Unlabelled icon buttons** in four headers.
- **What needs your answer is spread out.** It appears on the Calendar card, the list chips, Your Commitments and the event's Roles tab, each with its own words ("waiting on your yes", "Pending", "Unconfirmed", "want an answer").

## Round 1: three directions

Open `docs/design/prototypes/calendar-phone-round-1.html`. Switch direction, screen (Calendar or Event page) and member or editor at the top. Taps work: pick a day, answer, change tab. Screenshots are in `calendar-phone-screens/round-1/`.

| | A · This week first | B · Month that names | C · You, then the rest |
| --- | --- | --- | --- |
| Opens on | A week strip and a list from today | A month with event names in it | What you're down for, with big buttons |
| Your answers | One dark banner with a count | A "You" tab under the month, and a bar fixed to the bottom of the event page | A card each, top of the page |
| Event page | Your part first, sentence-case tabs with counts | The event's colour across the top; answer in a bar at the bottom | No tabs: sections with jump chips |
| Fixes | 1–9, 10, 12, 13 | 1–3, 5, 6, 8, 10, 12, 13 | 1–4, 8, 10–13, 20 |
| Risk | The month view still needs designing | Names cut to ~9 characters per day; busy weeks show "+1" | Members who come to browse take one more tap |

All three: sentence case, Role names (never slugs), time first on each row, one name font (EB Garamond), and tap targets of at least 44px.

Not in this round: New event, Your Commitments, Away, Services. Their fixes are listed above. Services (#23) needs its own pass.

## Round 2: list and grid

After reviewing round 1: keep A as a **List** view and B as a **Grid** view, and make "Waiting on your answer" always open Your commitments.

Open `docs/design/prototypes/calendar-phone-round-2.html`. Screenshots are in `calendar-phone-screens/round-2/`.

- A two-icon switch in the header flips between List and Grid. The choice is remembered on the device. Tapping the month name in List opens Grid.
- **Waiting on your answer** is one banner, at the top of both views. It always opens Your commitments. With nothing waiting, it stays as a quiet "Your commitments" link, so the way in never moves. Round 1 B's "You" tab is gone.
- The Event page is round 1's A.
- Your commitments is drawn for the first time. Tabs are sentence case with counts (Waiting, Scheduled, Swaps, Away). Answers are words. Away is a tab, not an unlabelled suitcase icon.

Decided: in Grid, an editor keeps both banners (waiting on your answer, and places that need somebody) on top, even though they push the tapped day down by about 180px. Same place in both views wins.

Open questions:

- Grid names are cut to about nine characters.
- Should the view switch stay in the header or move under the month name?
