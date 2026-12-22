# Mosaic page language

The token sync names colours and classes. This document is the design: how a page reads, how a person is shown, how a control behaves. A new page inherits it. It does not re-state it in a `<style>` block.

The look stays Modern Liturgy: parchment, navy ink, Cinzel for a place, EB Garamond for a record, Libre Franklin for chrome. The step above is craft. Type is large enough to read, words are sentence case, a person is a name before they are a label, and a control moves when it can be pressed.

Classes live in `build/design-components.mjs` and ship in `public/mosaic.css`. A restyle of a page that already exists lands on that page, on a test branch. A lightweight HTML prototype is only for a feature that has no page yet.

This file grows with the site. When a page update settles a choice another page could follow — spacing, a type role, how a person is shown, how a control moves, what stays on screen, empty and error — that convention is added here in the same change, and the class that carries it is named. A one-off wording change is not a convention.

Every convention here also passes the another-church test in `AGENTS.md`. It works for another case of the same kind, and for another church within ordinary variation. A heading, a field list, or a workflow that only fits this congregation is not a convention.

## Where this came from

Mobbin does not carry Planning Center, Subsplash, Pushpay, or Church Center. These five are the closest jobs, and the structure is what transferred. Their grey canvases, black sidebars, and purple accents did not.

1. [Workable — People directory](https://mobbin.com/screens/d1b37b21-53ef-4518-b344-854c0bf7639e). The name is the headline of the row. The role is the second line. Mail and phone sit quietly beside. Filters are ordinary controls, and the active one is a chip you can clear.
2. [folk — a person](https://mobbin.com/screens/0154da86-4bbd-44fb-a38e-455f6d0e1a22). The record opens with the name, a short row of actions, then labelled facts. Notes are the work, not a panel of identical inputs.
3. [Fresha — a week and a person](https://mobbin.com/screens/8efc25e9-bef8-4514-b874-e5d62a83f6b3). The calendar is the page. The selected person is a column of a few facts with icons. Services are a grouped list you can search.
4. [HoneyBook — a list of services](https://mobbin.com/screens/a01c45ac-97dc-422f-bf2e-9be5d27fbf89). Each row is a name, a quiet description, and an overflow. One primary action. The sentence they put under the page title did not transfer: a second line in the header makes every bar a different height.
5. [Squarespace — funds](https://mobbin.com/screens/ae6d6939-d97a-4ac6-add9-9359ce214eae). A church-admin table: sentence-case headers, air, one solid primary, a sidebar that does not compete with the list.

## Decisions

A page that draws its own button, its own sticky `top`, or its own 10px tracked label has left the language.

1. **Words are sentence case.** Buttons, field labels, section names, crumbs, and status say “Save my info”, not “SAVE MY INFO”. `.m-label` is 13px and untracked. A hand-rolled control that still carries `uppercase` or `tracking-widest` is quieted by `.m-craft` until it is rebuilt as `.m-btn`. Nothing on a page is 8px or 9px.

2. **A control that can be pressed lifts.** Hover raises a button or an icon button by 1px and shifts its colour, over 200ms, on the standard ease. Pressing settles it. There is no bounce and no scale. `prefers-reduced-motion` keeps the colour and drops the lift. A row you can open does not lift — it tints. A finished control is `.m-btn` or `.m-icon-btn`, at least 36px tall, 14px type.

3. **A person is a name, then how to reach them.** `.m-person`: face, name in EB Garamond, one line of role or household, then mail and phone in the quiet colour. A stage such as Member is `.m-status`, a short tinted word beside the name, never a stamp in place of it.

4. **The header is one line, and one height.** The title names the place or the record. Nothing sits under it. A count, a template name, a date, or an event range lives in the body, or in the header’s action cluster, where it stays vertically centred and cannot change the bar’s height. `.m-header--tall` is not used to make room for a second line. A page reached from more than one place may keep `.m-header__crumbs` above the title; that trail replaces the back link and still fits the standing 64px bar. The body does not open with an eyebrow and a fading rule. A `.m-lede` belongs in a document (a policy), not under a dashboard title.

5. **One primary action.** It is `.m-btn.m-btn--primary`, and it lives in the header when the page has one. Everything else is quieter. A destructive action is an outline until deleting is the whole screen.

6. **One group is one surface.** The name sits above the card (`.m-section`), not inside a stack of cards that all say the same thing. Rows that belong together share one `.m-card-list`. A setting is `.m-setting`: the name and one sentence of help, the control on the right. A list with real columns is `.m-table`, headers in sentence case, rows tall enough for a name.

7. **A side card stays on screen.** Facts beside the work are `.m-side` inside `.m-with-side`. From 1024px the card sticks under the header, never grows taller than the viewport, and scrolls inside itself. The title stays; `.m-side__scroll` moves. The card holds a title and about six facts. Below 1024px it stacks.

8. **Type has a job.** Cinzel names a place. EB Garamond names a record, including a person. Libre Franklin is every control, label, and meta line. Nothing else. Work Sans and Noto Serif are not chrome. Home place cards are the exception: the name is Libre Franklin, because the card is a control in a grid of them. Cinzel on that page stays on the wordmark and the Sunday date.

9. **Flat and warm.** A hairline, not a shadow, except the primary button. No gradient washes, no photographic heroes. Colour comes from parchment, navy, and one tint for status. Home is the one place with corner rings: `.dash-ambient` draws the seal’s rings on the window, bleeding off its edges, behind the page. They drift and follow the pointer. A faint hexagon (`.dash-ambient__cursor`) turns slowly and trails the pointer by about 0.4 seconds. `prefers-reduced-motion` holds them still. The window itself does not scroll. This Sunday (`.dash-sunday`) keeps its natural height and stays on screen, including the control that opens it. Your Places (`.dash-rest`) is what yields: the tiles scroll there, and that scrollbar is a thin thumb on a clear track. A card does not grow rings of its own.

10. **Empty, waiting, and failed are components.** `.m-empty` says what to do. `.m-spinner` waits. `.m-notice` says what failed, without an apology. A filter that is on is a chip you can clear, not a second copy of the sidebar.

11. **Chrome is the header, once.** Back link, the place or the record, up to three actions, the account. Tools (the service builder, the printable editor, the guide editor) may fill the window, and they still use these controls. They do not invent a second button language.

12. **The two desks do not match.** Home is the congregation's door. Shepherd is the elders' blotter. They share the header and the tokens, and they do not share a layout. Home (`m-page m-page--app m-dense`) leads with this Sunday (`.dash-sunday`): the date in Cinzel, the theme in EB Garamond, the other facts beside that, and — for someone who can fix the Order of Service — whether it is ready. That readiness is one tally, the same “N of M set” on this card, on the phone, and as the service editor’s progress: the three leaders, then each element of this Sunday's Liturgy Order. A song counts once it is linked to the book, and a song pulled out of the order does not count. A people element (a baptism) is in the tally once somebody is on it. An element somebody carries is blank until that person is named. A Sunday that still has an old irregular list, and has not been given a Liturgy Order, is not in the tally: the editor says Custom order, and the home card does not call it unfinished. Theme and the key verse are readings on the service, not part of the tally. A prayer the order allows someone else to pray stays out of that tally until a prayer leader is added; the added leader counts, and an empty one is unset. Place cards (`.dash-tiles`) sit under that, five across from 1100px, three from 720px, two below. Each card is a filled primary medallion, a Libre Franklin name, and one description; the description hides below 720px. They stay reorderable. Under the cards, a commitments line and a this-week line (`.dash-strip`) appear only when there is something to say. The seal’s rings (`.dash-ambient`) sit on the window, run off its edges, and follow the pointer; a faint hexagon (`.dash-ambient__cursor`) turns slowly and trails the pointer by about 0.4 seconds. The window does not scroll. This Sunday stays fully on screen at its natural height; Your Places (`.dash-rest`) scrolls when the tiles do not fit under it. The shepherd desk is one even band of smaller Cinzel place names — four across from 1100px, two across below that — then, for accounts that read as editor, a quieter **Insights** strip (`.shep-insights`) linking to Service Analytics, then a to-do ledger the full width of that band. Service Analytics is not a home tile. Saved views of people live on the People page. The People side panel swaps from the search to the tag vocabulary and back; it does not open a second page. On that page the one primary action sits in the header (`.m-header__actions`). Search, sort, and the count are one row (`.people-toolbar`), and the filter card starts in that same band. Sort words are sentence case. The segmented sort is **Name**, **Date added** (newest `Person.createdAt` first), **Tag date** (only when exactly one tag is filtered — newest tag hold first, from Tag Change history per ADR-0011), and **Needs attention** (`lastNoteAt`, oldest first). Tag-date sort loads hold history on demand, like the Hold-Duration filter. Relationship types and families are tabs on the Relations viewer, under that viewer's own bar, and that viewer is their only home. The blotter ground is `--surface-container`. Home stays on `--background`.

## Pick a recipe

Every page is `<body class="m-page">` plus at most one modifier, then `<header class="m-header">`, then `<main class="m-page__body">`.

| Recipe | Body | When |
| --- | --- | --- |
| List | `m-page` | A list, a dashboard, a form index. Column is `--container-max` (1200px). |
| Wide | `m-page`, main also `m-page__body--wide` | A directory or a month that needs 1600px. |
| Full | `m-page`, main also `m-page__body--full` | A working surface that uses the whole screen, gutter only. The Order of Service. |
| Reading | `m-page m-page--reading` | Settings, a policy, the sign-in card’s quieter cousins. Column is 720px. |
| Tool | `m-page m-page--tool` and header `m-header--tool` | The page fills the window and scrolls inside its own panes. |
| Sections | `m-page m-page--panes` with `.m-panes` | Side-by-side sections that fill the window, such as the Calendar and Your Commitments. Told apart by ground, heading band and a 2px rule, never a shadow or a rounded corner. Each scrolls on its own. Below 1000px, and on a phone, they stack and the page scrolls. |
| Door | `m-page m-page--door` | One card, centred. Sign-in. |
| Home | `m-page m-page--app m-dense` | The congregation's door only. Sunday across the top (`.dash-sunday`) stays at its natural height. Reorderable place cards (`.dash-tiles`) sit in `.dash-rest`, which scrolls when they do not fit under the card. |

The gutter is `--space-margin` (32px), the same inset as the header. Do not set a page width with `max-w-6xl`, `max-w-7xl`, `max-w-[760px]`, or an inline `max-width`.

Two pages are allowed to break the header rule, and both already say so in the file: the kiosk (a foyer desk, seal and welcome, no account) and the Relations Viewer (its own bar). A new page is not a third exception.

### List

```html
<body class="m-page">
  <header class="m-header">
    <div class="m-header__inner">
      <div class="m-header__lead">
        <a class="m-back" href="index.html">
          <span class="material-symbols-outlined">chevron_left</span>
          <span class="m-back__label">Home</span>
        </a>
        <div class="m-header__titles">
          <h1 class="m-header__title">People</h1>
        </div>
      </div>
      <div class="m-header__actions">
        <button type="button" class="m-btn m-btn--primary m-btn--sm">Add person</button>
      </div>
      <div class="m-header__rule"></div>
      <div class="m-header__auth" id="auth-container"></div>
    </div>
  </header>
  <main class="m-page__body">
    <div class="m-toolbar">
      <span class="m-search">
        <span class="material-symbols-outlined">search</span>
        <input type="search" placeholder="Search people" />
      </span>
    </div>
    <div class="m-card-list">
      <a class="m-row m-row--interactive" href="#">
        <span class="m-avatar">AL</span>
        <span class="m-row__main">
          <span class="m-row__title">Ada Lowell</span>
          <span class="m-row__sub">Member</span>
        </span>
        <span class="material-symbols-outlined">chevron_right</span>
      </a>
    </div>
  </main>
</body>
```

### Reading (settings)

```html
<body class="m-page m-page--reading">
  <header class="m-header">…<h1 class="m-header__title">Profile</h1>…</header>
  <main class="m-page__body">
    <section class="m-section">
      <div class="m-section__head">
        <h2 class="m-section__title">Security</h2>
        <p class="m-section__hint">Change the password on this account.</p>
      </div>
      <form class="m-card">
        <label class="m-field">
          <span class="m-label">Current password</span>
          <input class="m-input" type="password" autocomplete="current-password" />
        </label>
        <button type="submit" class="m-btn m-btn--primary">Update password</button>
      </form>
    </section>
  </main>
</body>
```

### Door

```html
<body class="m-page m-page--door">
  <header class="m-header">…</header>
  <main class="m-page__body">
    <div class="m-door">
      <img class="m-door__mark" src="assets/mosaic-logo.png" alt="" />
      <h1 class="m-door__title">Log in</h1>
      <form class="m-card">…</form>
    </div>
  </main>
</body>
```

## Building a control

- Back link names where it goes: `Home`, `Calendar`, `People`. Never `Back`. In the phone shell a page sets `MOBILE_HEADER.backLabel` to put the word beside the chevron (`‹ Calendar`); a page reached from more than one place names the one you came from, or shows the bare chevron rather than guess.
- **The phone Calendar (MOS-41).** One List/Grid switch with words, remembered on the device. The door to Your commitments is a banner on top of both views, the same in each: navy with the count and the Roles when answers are owed, a quiet bordered link when none are. The week strip and the month are `MonthStrip` (`m-strip`, and `m-strip--named` for the month's two named pills a day). Today is a filled circle; the picked day is shaded. Event names on phone rows and the phone Event page are EB Garamond (an Event is a record); tabs and tags there are sentence case. Phone header actions are words (`Cover`, `Away`), not bare glyphs.
- A field is `.m-field`, a `.m-label`, and `.m-input` or `.m-select`. 48px tall, 16px type. The focus ring is the steel wash. Do not draw another one.
- `.m-label` is the tracked overline on a field. A section title is `.m-section__title`. Do not invent a third.
- Button copy is sentence case and names the result: “Log in”, “Update password”. The confirmation uses the same verb. Domain words come from `CONTEXT.md`.
- Icons are Material Symbols Outlined. `.m-btn--block` only inside a narrow card such as the door.

## Named shapes

Some records follow one of several named shapes the congregation keeps. A Sunday and its Liturgy Order is the first ([ADR 0080](../adr/0080-liturgy-orders.md)); `service-builder.html`, `liturgy-orders.html` and the Services table are the example. A second record like this uses the same pieces.

- **Picking the shape.** A labelled `<select>` on the record, and beside it a manage `m-icon-btn m-icon-btn--sm m-icon-btn--ghost` with the `tune` icon and an `aria-label` that says what it manages. The default shape comes first and reads “(default)”. The rest follow by name. Changing the select carries comparable filled values onto the new shape: the same id stays, a slot with nothing comparable stays empty, and what does not fit is listed on the record until it is discarded. The list is a card titled “Didn't fit this order”, one row per leftover with its value and a Discard button. Discard all appears when there is more than one.
- **Composing the shape.** The parts are a fixed set of kinds. A shape is a sequence of instances of those kinds, and the same kind can be placed more than once. Composing happens on the shape's own page, and only there. The record shows the sequence already locked, and fills each row's value. The kinds are a panel to the left of the sequence. The tiles sit inset from the panel edge, in line with the tabs above them. Below 1024px that panel stacks above it. Each kind is a tile. Dragging the tile into the sequence places a new instance at that spot — a drag indicator on the tile is the cue, and the tile is the handle. Clicking the tile adds it after the selected element, or at the end when nothing is selected. A kind that takes a name is named on the shape. A kind that takes a value is filled on the record. A row with nothing to fill does not open. A prayer can say it sends requests. Each person is one line — a man, a woman, or anyone — and a plus adds a line. The days they are told are a list on that prayer. Clicking the prayer opens a card for the message that goes out and the response that comes back. The prayer's name keeps its own line, and its settings sit under the name, so they stay readable beside that card. A prayer can say it can be prayed by someone other than the service leader. On the record, that person is named in the row's panel, and only when the prayer says so. The tally counts that leader only once one is added; until then the service leader prays it. The row offers Add prayer leader until one is added. Clearing a named leader leaves the empty slot, which stays unset. Removing that empty slot takes the leader back out. The people a prayer asks for are filled in that same panel, with the request text under them. Older leader and pastoral fields, from before a shape had those prayers, are filled in the panel of the row the shape already uses for that moment. Each instance can take a note. Rows already in the shape rearrange by the grip, with move-up and move-down beside it. Taking an instance out leaves the record's values. The page names the shape, because the combination changes for every record that follows it. That write is the shape page's Save, and it is separate from the record's own fields. A failed read of the shapes shows the default and does not offer the gesture, so the stand-in cannot be written back.
- **Editing the shapes.** Their own page fills the window (`m-page m-page--tool`). The header and the kinds panel stay put. The sequence scrolls on its own. Selecting a prayer that sends requests opens a card to the right of the sequence, holding the message and the response, and that card scrolls on its own. Below 1280px the card sits under the sequence. Below 1024px the kinds panel keeps its own height and the sequence scrolls in what is left. The kinds are the left panel. Which shape is open is a labelled select above the sequence; the default reads “(default)”. An `m-icon-btn m-icon-btn--lg m-icon-btn--outline` with the `add` icon sits to the right of that select. Its `aria-label` names the new shape (“New order”). It makes an empty one and focuses the name. Beside the open shape’s name, a quiet **Duplicate order** (`content_copy`) makes a draft copy of that shape’s sequence under `{name} copy` (then `{name} copy 2`…), selects it, and focuses the name. The copy keeps the same part ids as the source so a record that switches onto it keeps those values; taking a part out of the copy does not take it out of the source. The default shape can be duplicated even though it cannot be deleted. Other records read every edit, so this page is the exception to autosave. The header holds an `m-btn--primary` **Save**, disabled until something changed, and an `m-btn--quiet` **Discard**, shown only when there is a draft. Leaving with a draft asks first. A delete confirmation says what stays: “Sundays that follow it will read as Standard. Nothing they hold is deleted.” A failed read is an `.m-notice.m-notice--error` with **Try again**, and the sentence names the cause. The default shape stays on the page under that notice, and it is not a draft: Save and Discard stay off until the read succeeds, so the stand-in cannot be written back.
- **Reordering a list.** Each `.m-row` leads with `.m-row__handle` (`drag_indicator`, `aria-hidden`) and ends with move-up and move-down `m-icon-btn`s whose labels name the row (“Move Sermon up”). The buttons are the keyboard and screen-reader path. The grip is never the only way. After a move, focus stays on the same button in the moved row, or on its other move button at the end of the list. The first row's up and the last row's down are disabled, not hidden.
- **Columns from named sets.** A table whose columns come from several shapes has a quiet `m-toolbar` over it. On the Services table the sets are a compact **Orders** `m-btn--quiet m-btn--sm` with a count badge; it opens a popover of `m-check` rows (same pattern as the Calendar **Show** filter). Ops or test shapes (`ops: true` or `hidden: true` on the order) stay out of that list and out of ordinary pickers; the management page still shows them. At the end of the toolbar, a quiet `m-btn--sm` goes through to the editing page. The columns are the lined-up union. The default set comes first, in its own order, then the others by name. A part lines up with a column already there when it is the same part, or the same repeating kind in the same place in the sequence — a hymn lines up with a hymn, a prayer with a prayer. A differently named one-off does not. What does not line up is its own column, placed where it sits beside the parts the sets share. When more than one set is on, a column only one of them uses is labelled with that set in front of the part (`Communion · Lord's Supper`). A shared column keeps the part's name. One set on its own is not labelled. A cell shows the part that record's own set lined up there. A cell for a column the record's set does not use is quiet (`.liturgy-cell--gap`), and still shows a value the record holds. The default set alone is on until somebody changes it, and the choice is remembered on that device. Identity columns (the date, who leads) stay whatever is ticked.

## Do not

- A sticky `top` written on the page. That is `.m-side`.
- A hover transition written on the page. That is `.m-btn`.
- A long body class instead of `m-page`.
- A hero band, a gradient wash, or a ring in the corner.
- `text-[10px] uppercase tracking-widest` on a button.
- A title in both the header and the body.
- Raw hex or `rgb()`. `npm run check:design-drift` keeps that honest.

## Hymn book

The hymn book is a tool (`m-page m-page--tool`) with a standing header, not a tool header. The bar keeps the words on Copy attribution and Cancel. The title in that bar is the place, **Hymns**. The hymn’s own name is the record, set in the reading rail in EB Garamond.

On a wide window the book is two panes that scroll on their own.

- **The list.** A tag rail (220px) of checkbox rows, each with how many hymns that tag would leave in the list. Chosen tags also read “Tagged with all of” above the cards, and a tag narrows by AND. The cards are the sheets: the printing version’s first page, or a staff when the hymn has no scan, then the name and the words writer.
- **A hymn.** The chosen version’s pages sit on the warm pane. The rail (320px) holds the name, the words and music credit, the tags, the versions, and the attribution. Picking a version changes which pages are open. Which version prints is set in the editor, with the star.
- **The editor.** The same split. Pages and versions on the warm pane; the hymn’s fields on the rail. Delete stays on the rail, and only for a hymn that already exists.

Below 1024px the reading and the editor stack, sheets first. On a phone the tag rail gives way to the tag menu, and the frame around a sheet goes so the staves get the width of the phone.

## A shelf you browse (MS-693)

The Resources library (`resources.html`) is the first of these. A **shelf** is a library whose point is finding one thing fast among many, as against a library you *navigate into* one folder at a time ([ADR 0053](../adr/0053-the-forms-library-is-a-place-you-navigate-not-a-pane-you-pick-from.md)) — Forms and Printables are those. Pick the shelf when somebody usually arrives knowing the name but not the folder.

- **Two panes, one card, and the card fills the window.** A folder tree on the left (240px), the contents on the right, both inside a single bordered card — the tree is a way of looking at the list, not a second subject. The page is a tool (`m-page--tool`): the card grows into the space under the header, inset by `--space-sm`, rather than sitting in the reading column with a field of cream around it. Below 720px the panes stack, tree first, and the tree keeps its indented shape rather than becoming a select. On that stack the tree caps at about a third of the window so the list keeps the rest. Each pane scrolls on its own.
- **The folder tree collapses.** A folder that contains other folders has a disclosure control (`.fm-tree__twist`). Collapsed, its descendants are not drawn; the control does not change which folder is open. The tree starts expanded. Opening a folder from the list or from search expands whatever was hiding it, so the open folder is visible in the tree.
- **The folder's menu is on the tree row too.** Rename, move, pin and delete — the same menu as the row in the list — sit on each folder in the tree (`.fm-tree__more`), for someone who can edit. "All resources" has no menu. The menu is placed on the window (`.fm-menu--fixed`) so the narrow tree does not clip it, and it closes if the tree scrolls.
- **Dense, not roomy.** A row is 44px: a kind icon, the name at 12px, and one line of 10px quiet meta. A shelf is read by scanning, so it is tighter than a `.m-card-list` of `.m-row` even when the page around it is not.
- **Search crosses every folder, and says where each hit lives.** The box searches the whole library, not the open folder, and while a search is live every matching row appends its folder path to its meta line and the "you are here" label goes. Narrowing a search to the folder you happen to be standing in is the failure this avoids: the thing is always somewhere else. Choosing a folder clears the search, because the two are different questions.
- **Pinned is its own card, above the browser, at the root only, and is not shown when empty.** It goes while you are inside a folder or reading a search, because both of those are a narrower question than "what does this church want to hand". The pin is a rank on the record, so pinning is one write and the card cannot fall out of step with the shelf ([ADR 0083](../adr/0083-a-pin-is-a-rank-on-the-record.md)). An empty "nothing pinned yet" box at the top of a page is a thing to read and dismiss on every single visit; hide the card instead. Reordering follows **Reordering a list** above — grip plus move-up and move-down, with the buttons as the keyboard path.
- **Row actions live in one menu.** Rename, move, delete, pin and the two nudges are one `more_vert` menu per row, not five squares. Only the kind icon and the name are the row's own click target.
- **Editor actions collapse to icons on a phone.** Upload, Add link and New folder keep their words at desktop width and become `m-icon-btn`s below 640px, with the word in the `aria-label`. A member sees none of them, and sees no disabled ghosts of them either.

The `fm-*` classes carrying this are page-local to `resources.html` on purpose: one shelf is not yet a shape two pages share, and the honest moment to lift them into `build/design-components.mjs` is when a second page needs them. Until then the convention is here and the CSS is there.

## A permission says what it opens (MOS-23)

On Admin → Accounts a permission is its label, then its key. A key whose label alone could be misread (anything that opens money, names, or another person's record) also carries one plain sentence of what ticking it opens, from `PermissionCatalog.DESCRIPTIONS`, shown under the label (`.perm-row__desc`). Say what the person will see and, where it matters, what they will not ("Never shows who gave."). Do not add a sentence that only restates the label.

## Money on a finance screen (MOS-24, MOS-25)

An amount is right-aligned in tabular figures (`.budget-money`); below zero it reads `−$180` in `--error` (`.budget-neg`), never in brackets. An amount the screen can't know yet (General before a bank balance is typed) says **Not known** in muted italic, never `$0`. A form that moves money shows, under the amount, what both sides will be after it ("General goes to $30,805.17, Member Benevolence to $4,500."). A list of things with balances puts the one that is worked out (General) first on a tinted row with what it is worked out from as its second line. A finance tab acts through the same side card as the budget lines: one thing at a time, closed with ×.

## A page reached only from a tile wears a back arrow

The dashboard tiles and the desktop drawer are built from one list (`dashboard-nav.js`), so a new tile is in both by default and `classifyPage` gives its page the hamburger. A tile may set `drawer: false`, which keeps it on the dashboard, keeps it out of the drawer, and gives its page the `.m-back` arrow instead.

Use it for somewhere you **go and come back from** — a shelf, a one-off tool — as against a standing destination you move between (People, Calendar, Services). The drawer is a list of places you live in; the dashboard is everything you can reach. Do not hand-write a back arrow onto a page that is in the drawer, and do not hand-write a hamburger onto one that is not: both answers come from the tile.

## A gated page carries its own way in on localhost

A page that shows nothing until it knows who you are cannot be reviewed, photographed or smoke-tested from the outside: a signed-out visitor is redirected before any of it renders, and the one screen that matters most — the same page seen by a member and by an editor — is exactly the one nobody can reach.

So load `emulator-connect.js` before `auth.js` and `emulator-signin.js` after it, and in the page's `onAuthStateChanged`, before the redirect, call `window.MosaicEmulatorSignIn()` when it exists. Both files are inert unless the host is localhost **and** `?emulator=1` is present, so this costs the deployed page nothing. `?emulatorUser=` names the account level, so `resources.html?emulator=1&emulatorUser=member` and `&emulatorUser=editor` are two URLs for the two screens. Seed the matching accounts with a script that refuses to run without `FIRESTORE_EMULATOR_HOST` and `FIREBASE_AUTH_EMULATOR_HOST` set (`scripts/seed-resources-emulator.js`).

Review a gated page this way rather than describing what it would look like.

## A long list you pick from (MOS-42)

Choosing from a long set of names, such as the books of the Bible, is a plain list, not a wall of buttons. Each name is a full-width row in EB Garamond with a chevron: 40px tall with a mouse, 48px on a phone. A row opens, so it tints and does not lift. What is inside it opens in place, underneath, and the row goes bold.

- **Halves sit side by side.** Two kinds of thing (Old and New Testament) are two lists with a heading and a ground colour each. On a phone they are two tabs over one list.
- **Each level is quieter and further in.** Testament: 18px, bold, navy. Group: 13px, bold, `--secondary`, with a hairline running on from it, and it stays at the top while its books scroll. Book: 18px EB Garamond, indented. The open one is the exception: a bordered panel holding its larger name and its chapters. How often a book has been used is a small tinted pill, in the same three tints as the numbers.
- **It moves from where it was.** A press redraws the list, and each row slides from its old place to its new one, an opened book uncovers its chapters, a range fills in outwards, and a step slides in from its side. 140 to 320ms on `--ease-standard`, no bounce, no scale. A press never waits for a movement to end, and `prefers-reduced-motion` turns all of it off. `public/passage-picker-motion.js` does this for anything carrying `data-move`.
- **Numbers are a grid.** Chapters and verses are equal squares. Navy is what is chosen. A pale steel tint, in three steps, is how often it has been used, and never competes with navy.
- **Typing narrows the same list.** The field is the search box. There is no second one.
- **The popup is one size.** 720 × 488 from a field, or a sheet at the foot of the screen below 760px. What does not fit scrolls inside it.

`public/passage-picker.js` and `.css` are the worked example.

## States

Every list and every reading page has four states, using the same components:

- **Empty** — `.m-empty` with the action that fills it, when there is one.
- **One** — the same row or section the many-state uses. Do not design a special case for a single record.
- **Many** — `.m-card-list` of `.m-row`, or `.m-section` groups.
- **Error** — `.m-notice.m-notice--error` with a sentence and, when a retry exists, the button.

Waiting is `.m-loading` with `.m-spinner`, not the word “Loading…” in 13px grey.

## Printable folio print

**Print folio** (editor File menu, view-only header) lays two pages on one landscape sheet, the same saddle-stitch order as the service guide editor. The sheet class is `.pr-folio-sheet`; each page sits in a `.pr-folio-leaf` at the page's own inch size. A half-letter page therefore prints at letter landscape. Flat **Print** stays the one-page-per-sheet path.

The two actions must read apart without a banner. **Print folio** uses the `menu_book` icon; flat **Print** uses `print`. On the compact view header both keep a short label via `.m-btn--named` (**Folio** / **Print**) so twin icon-only squares never appear. Titles and `aria-label`s name the full action.

**Print folio** opens **Fill the folio fold** whenever there are pages: every page is laid out as a thumbnail with insert gaps between them. Click a page to set the **brush**; click a gap to stamp a copy there; × on a page drops it from this print only. A side rail counts how many insertions are left to the next multiple of 4 (e.g. **3 left to 16 pages**). Gaps inside an overflow run stay closed. The temporary stack never writes the printable. Page numbers are restamped for the print order. Print folio stays disabled until the stack is a multiple of 4 and has at least one page.

## Printable editor — pages filmstrip and elements tree (MS-760)

The editor chrome is four columns: **Pages** (`.pe-pages`), the element panel, the canvas, and the data drawer. **Pages** is a fixed filmstrip of every sheet top-to-bottom (Google Slides style): thumbnail, number, name, move / duplicate / delete. Selecting a card scrolls the canvas to that page and drives the element panel. Insert gaps sit between runs; an overflowing list's continuation pages (`continues.from`) share one `.pe-pages__run` with a vertical rail and the label **Overflow run**, and the UI does not offer insert between those sheets. Reorder moves a whole run as a block. Dragging a page lands in a gap. The gap shows a line (`.pe-pages__insert.is-drop`). The card under the pointer is not the landing, and it does not take an outline for that drag. Dropping an element from the tree onto a page still outlines that card. A thumbnail shows the whole page, scaled to the card: `.pe-pages__thumb` uses the page's own ratio, not a fixed letter frame.

The **Elements** tree shows only the selected page's elements. Page management does not live in the tree.

## Printable editor — a page number

A page number is an element, added from the tools with **Number** (`.pe-tool`, icon `numbers`), the same way as a box, text, or an image. It is not a data chip and it is not in General live data. Omit it and the page prints with no number. The digit is which sheet this is, counting sheets that are drawn (1, 2, 3).

**Start numbering from here** (a `.pe-check` in `.pe-pagenum`) is off until turned on. The first sheet with it on shows 1. Sheets before that one are blank. Later sheets count up from 1. A later copy can stay checked; only the earliest one counts. **Mirror on the facing page** still follows the physical sheet — every other sheet — not the restarted digit.

It sits in `.pr-pagenums` (absolute, inset 0, above the page) as a `.pr-pagenum`. It does not take part in the flow, a repeat, a wrap, or a wire. Drag it to place it. The element panel (`.pe-pagenum`) offers **Mirror on the facing page** — off until turned on, so the place stays put; on, every other sheet that carries this number reflects it across the vertical middle. A 3×3 `.pe-place` snaps it to a corner, an edge, or the middle. **Inset** is how far a snap sits from the paper edge, in the page's pixels. **Use the page margin** sets that inset from the margin on the edge the snap uses. Dragging clears the snap.

## Printable editor — the data drawer (MS-730)

The data drawer has three parts, in this order, above **Not all data could be pulled**. Catalog sources go in the query builder by default, or in General live data when marked `scalar`. A source marked `noDrawer` is not offered to author. The Fill-in library is not a catalog region — it is the printable's own list of blanks. Nothing in the drawer is named for one kind of printable (no Sunday-booklet card). Old `sunday_typed` wires rewrite to event fill-ins (`legacy_*`) on load. A selection wire runs from the element to the specific **data pill** (`[data-chip]`) for that bind when the bind is a query source; fill-ins and page inserts draw no line. When that pill is scrolled out of the drawer body, a **ghost chip** (`.pe-wire-ghost`) appears in the canvas margin beside the page — same icon, name, and value — and the wire lands on the ghost instead of disappearing off the edge of the screen.

**Query builder** (`.pe-query`) is the drawer's main job and never folds. One `.m-dropdown` (`.pe-query__pick`) lists every source this viewer may read, single and list together, grouped by region (People, Sunday, Events, Forms). Each option carries an `.m-badge.m-badge--neutral` reading **List** or **One**. **Find data…** filters the menu. Below the pick: the source's blurb, the filters this viewer may use, then what it reads today — `.pe-query__count` (“3 rows today”), up to eight names in `.pe-query__preview`, and what it could not read in `.pe-query__notes`. The fields to drag come last.

When the selected box repeats, **Rows on this page** (`.pe-query__range`) sits above that count: **Start** and **Stop**, positions in the list counting from 1. Stop left empty runs through the end. The count then reads how many rows this page draws, and each name in the preview is numbered from Start (`.pe-query__idx`). The same two fields are **Start** and **Stop** under **Layout of the copies** on the element. That slice runs before the per-page cap and overflow — one page can take the first hymn and the next page the second, without a second query. Start and Stop count hymns: every sheet of a multi-page hymn shares one index, the preview number (`.pe-query__idx`) repeats that index on each of its sheets, and a later range cannot begin on the hymn's second sheet.

One `.pe-hint` under the heading says whose query it is:

- **Nothing selected, or a text or picture selected** — “Anything the site keeps that you may read. A field you drag onto the page carries the settings below.” The pick is the drawer's. Changing it changes what the next chip carries, never a wire already drawn.
- **A repeating box** — “This box repeats over the list below. Its filters are saved on the box.” The query *is* the box's Repeat. Picking another list re-points it.
- **Inside an iterated card** — “Inside *Card*. Drag a field of one row onto an element inside it.” The chips are fields of one row.

A list with a box selected that does not repeat offers one button, **Iterate the selected box over this** (`.pe-src__iter`). An unbound box inside an iterated card puts the card's related lists first in the menu (“Of this household”) and the button reads **Make this a sub-iteration**. A list with no box selected says how to get one. A query the viewer may not rebuild is locked with one sentence, and its rows still draw.

On an iterated element's panel, **Layout of the copies** includes **Start** and **Stop** beside **Max per page**. They are the same fields as **Rows on this page** in the query builder.

**A Sunday** in the builder follows that Sunday's Liturgy Order, not kind buckets. `.pe-sun__group`s are: **Service** (the Sunday's own facts — date, preacher, theme, leaders), then **Key verse** as a scripture row, then one group per placement in the order. Each placement lists every field the Liturgy Orders page sets on it (Name, and for a prayer Message and Response) and every field the Order of Service fills (Hymn / People / Person, Prayer leader when the order allows it, Note when the order takes one). A prayer that sends request lines offers **one chip per line** for the person, and for Message and Response with `{name}` filled — never one comma-joined People pill. There is no **Prayer heading** chip and no legacy Prayer (man) / Prayer (woman) chips — bind the prayer element's **Name** and its per-line people instead. Scripture rows are `.pe-scripture-row`, with the live citation and two chips: **Reference** (the citation) and **Words** (the verses, styled, citation line on, short copyright on). Scripture appears only here. It is part of what a Sunday holds, so it is not a separate card, not a fill-in, and not a page insert. Plain text, verse numbers, and copyright off stay on the element panel after the wire lands.

**Fill-in library** (`details.pe-part.pe-part--fill`, open) is a list of blanks this printable defines, summarised **Blanks filled where this printable is linked**. Add **Text**, **Image**, **Number**, **Date**, or **List** (editors only). Drag a chip onto the page. A list iterates the selected box; its columns are `.pe-event-col` chips. The names live on the printable. The values are typed on the linked event for that date — any event, any printable. There is no pamphlet-specific form in this drawer. Migrated booklet fields (`legacy_prayerNation`, and the rest) appear here as ordinary fill-ins. An empty fill-in prints blank. Each blank is its own `.pe-event-field` block inside `.pe-fill-list` (border, radius, surface, 10px gap) — not a hairline stack.

**General live data** (`details.pe-part.pe-part--general`, shut) is summarised **Date · brand files**. Its **Date** and **Brand assets** cards belong to the page, not to a source. A page number is an element on the page, not a card here.

The cards in both folds are `.pe-typecard`s. Each configures inline (segmented mode controls, compact `.pe-in` fields) and ends with `.pe-typecard__foot`: a live preview (`.pe-typecard__live`) and one draggable `.pe-chip`. Brand assets are upload only, with no pre-seeded church constants, and list rows use `.pe-asset-row`. Dense desktop type (10–12px labels, 6px gaps) matches the rest of the printable drawer.

A secondary part of a side panel is a `<details>` whose `<summary>` is the part's heading (`.pe-part__head`), with a one-line digest of what is inside right-aligned (`.pe-part__sum`). The panel's main job is never inside a fold. A picker that mixes one-value and many-row sources marks each option **List** or **One** with `.m-badge--neutral`; it does not split into two pickers.

## View date

The clock a printable is read as of sits in the editor header, always visible: a week-earlier control, an **As of** date, and a week-later control (`.pe-asof`). It is not only in the File menu. The fill-in / view-only page keeps that clock out of the sticky header — no As-of chip, paper strip, or gaps warning there. **Send snapshot to…** stays in the editor File menu, next to Print.

On a Sunday's Files tab, a linked printable offers two text buttons, **From this date** and **Before this date**. A date that is not a Sunday keeps the edit icon and opens as of that date. A scripture wire offers **Citation** and **Passage** in the element panel; a passage then offers **Styled** / **Plain** and the verse-number, heading, footnote, citation-line, and copyright-line checks. The same Reference and Words chips live on each scripture placement (and Key verse) in a Sunday's query-builder walk.

## Filled on the event

A printable is linked from the recurring event's **Printables** tab, and from a Sunday's **Files** tab. The button is **Link a printable**. The link is stored on the series, so every date of that event opens it. The same button stays on a single date's page.

Where a printable is linked, the row opens the preview. An editor — and anyone who writes as an editor — types on that preview, in the spot the blank already occupies. Below editor the same page is static: no boxes and no count. Print and folio stay static either way.

The preview header stays on screen (`.m-header--sticky`) while the pages scroll under it. **Folio** always opens the folio pad first. When the fold is a multiple of 4 and the preview was opened with a linked occurrence, the pad offers **Print folio** and **Save PDF to event files** — the save is a folio-imposed PDF (two pages per landscape sheet), after a **Name this PDF** step. **Print**, when linked, opens a short menu for flat print or a flat Save PDF (same shape as the event Files tab snapshot, ADR 0057), also after naming the file. With no linked occurrence, Folio pad → Print folio and Print → print dialog. Zoom sits in the bottom-right corner (`.pv-zoom`): minus, the percent, plus. The percent fits the page again. Control-scroll, or command-scroll, zooms the same way, and so do Control-plus, Control-minus, and Control-zero. A zoom someone chose stays until they fit the page again.

A blank is a value a person supplies on the linked event: a fill-in (text, image, number, date, or one cell of a list). A live Sunday, a hymn, scripture, and announcements from the query builder are not blanks. Announcements stay on the Announcements tab. The same blank placed twice is one blank. An empty list that drew no rows is one blank, with **Add a row** or **Add a question** on the list itself.

Text is typed in the line it will print in (`.pv-fill.pv-fill--text`, a textarea). It inherits the element's font, size, weight, line height, letter spacing, and colour, and it wraps at that element's width, so a long sentence breaks where the printed sheet breaks. A long word breaks rather than running past the box. A cream wash marks the blank and does not add padding or a border. An empty blank keeps one line of height and the field's name; a name longer than that line clips with an ellipsis. The name does not widen the row: the blank uses the width the row already has, whether the row is empty or only partly filled. A value that fits that width stays on one line. A longer value wraps, and the blank grows in height so the words stay visible. A number stays one line. A date stays a date. Print and folio draw the words, not the blank.

A filled image keeps its own shape inside the box (`object-fit: contain` on the picture, sized on the page). The PDF paints that same picture into that same box, and a list marker in the shape the page already drew. The box stays where the page put it. A picture marked `object-cover` still crops to the frame. A list prints its markers in the line, so a sheet with `overflow: hidden` cannot clip them: an ordinary list draws a dot, a repeated `li` is not wrapped in a flex box, and a question list (`.m-qlist`) draws its hexagon with `clip-path`. Those rules live in `public/guide-preview.css`.

A row added there is a place to write. Each column already placed on the row is typed where the page put it. A column that was never placed still gets a blank on the row (`.pv-fill-extra`), so the row is not empty space. Each row has **Remove row** (`.pv-fill-remove`). Removing the last row leaves the list empty, with **Add a row** or **Add a question** again. Print and folio do not draw those controls.

A card on the preview (`.pv-go`, `role="status"`) reads **16 left to go** or **1 left to go**. It is hidden when the page has no blanks. The words are a button: they open the next blank. Arrows on the card move through the blanks still empty, wrapping. The blank you land on is scrolled into view and focused. When the last blank is filled, the card becomes a green check (`.pv-go--done`) and the check pops once; a page that was already full shows the check still, without the pop. `prefers-reduced-motion` skips the pop. Typing saves when the box loses focus. The words stay on that occurrence. The Files tab does not list the blanks again.

## Sunday announcements

The Announcements tab on a Sunday (`service-builder.html`) is two lists. **This Sunday** is what an editor types for that date and saves on the Sunday. **From events** is every printed announcement the handed-out guide would include — any public event, and the Sunday Service — each card linking to the event where those words are edited. The printed lines are not copied onto the Sunday. Empty uses `.m-empty`. One card and many cards are the same `.m-card`. A failed read is `.m-notice.m-notice--error` with **Try again**.
