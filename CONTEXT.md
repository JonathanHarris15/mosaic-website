# Mosaic Domain Model

## Language

**Elder**:
A church officer with a shepherding role. The canonical term in code (the `elder` Permission Level).
_Avoid_: Shepherd (use only as UI-facing label, never in code identifiers)

**Pastoral Assistant**:
A [[Permission Level]], chosen the same way as editor, elder, admin, and super admin ([ADR 0076](docs/adr/0076-a-pastoral-assistant-is-a-permission-level.md)). They have an Elder's access and editorial permissions — the same pages, the same writes, the same shepherding decisions — and they are **never counted as an Elder**: no [[Elder Tag]], not in elder pickers, no [[Elder Digest]], not Task-assignee-as-elder, and not drawn as an elder on the [[Relations Viewer]].
_Avoid_: secretary, scribe, assistant elder, a checkbox grant beside the Permission Level

**Shepherding System**:
The set of features accessible to Elders, super admins, and a [[Pastoral Assistant]]. Surfaces in the UI as the "Shepherd Landing Page."
_Avoid_: Elder Dashboard, Elder System

**Elder Meeting**:
A formal gathering of Elders (e.g., a consistory or session meeting). Produces Meeting Minutes.
_Avoid_: Check-in, pastoral meeting

**Meeting Minutes**:
The official record of an Elder Meeting. An Elder Document stored in the `elder_documents` collection, organised within the Document Library. The `elder_meetings` collection is superseded by `elder_documents`.
_Avoid_: Notes, summary

**Shepherding Note**:
A typed, dated record attached to a Person's Shepherding Profile. Has a Note Type, an optional Subject Line, and a Note Body. Written by an Elder or a [[Pastoral Assistant]]. Visible to all Elders, super admins, and Pastoral Assistants. Any of them can edit or delete any note.
_Avoid_: Member note, pastoral note, check-in (use only as a Note Type value, not as the concept itself)

**Subject Line**:
An optional short plain-text field on a Shepherding Note. Serves as its human-readable identifier in the @-mention picker and in the note card header. Falls back to Note Type + date when absent.
_Avoid_: Title, heading, label

**Note Type**:
The category of a Shepherding Note. Known types: Elder Check-in, Elder Interview, Elder Meeting, Life Update, Prayer Request, Other. 'Elder Meeting' is the default type for notes created via a Person Panel inside an Elder Document. 'Prayer Request' is the type carried by a Shepherding Note generated from a Prayer Request. Extensible.
_Avoid_: Note category, note tag

**Note Body**:
The rich-text content of anything written in the Note Module — a Shepherding Note, Meeting Minutes, an [[Elder Document]] or an [[Event Document]]. Stored as TipTap JSON, everywhere, whatever it hangs off. Exports to Word and imports from it by a walk this codebase owns (ADR-0048). May hold headings, bold/italic/underline, highlights, fonts and sizes, bullet and numbered lists, tables, alignment, links and pictures — a picture rides INSIDE the body as a data URI rather than in Storage, so whatever rule governs the document governs the picture. May contain Cross-References, but only where the surrounding document is elder-only — see Note Module.
_Avoid_: Content, text, body (use Note Body as the full compound term)

**Note Module**:
The shared TipTap-based editor component used to author every Note Body. Mounted in different surrounding UIs depending on context (inline panel on Shepherding Profile; split-pane editor on Meeting Minutes page; the document editor on an [[Event Document]]).
- **The Cross-Reference picker is not part of every mounting.** An @-mention points at a Person, a Shepherding Note, an Elder Document or a Folder — all elder-only. A surface that anyone who can see an Event may read cannot offer a picker onto elder-only records, so the picker is on where the document is elder-only and off where it is not. The editor is shared; its extension set is decided per surface.
_Avoid_: Editor, rich text editor, text area

**Cross-Reference**:
An inline link embedded in a Note Body that points to a Person, Shepherding Note, Elder Document, or Folder. Triggered by typing `@` in the Note Module editor. Rendered as a styled chip. Stores the referenced entity's ID, kind (`person` | `note` | `elder_document` | `elder_folder`), and label at write time. The former `meeting` kind is superseded by `elder_document`. Reminders, tags, note types, and other metadata are not Cross-Referenceable.
_Avoid_: Link, mention, tag (tag refers to Shepherding Tag)

**Shepherding Status**:
The current pastoral attention level assigned to a Person, expressed as a combination of urgency (urgent, somewhat_urgent, not_urgent) and importance (important, somewhat_important, not_important). Can be set from the Shepherding Profile, the People list, or an Elder Document. Changing it generates a Status Change in the Pastoral Record. A Person with no status set has no assigned attention level.
_Avoid_: Priority, flag, alert level, severity

**Shepherding Profile**:
The shepherding view of an existing Person record, open to Elders, super admins, and a [[Pastoral Assistant]]. Three tabs: the Pastoral Record for that Person, the documents kept on their profile, and the [[Task]]s the elders have to do for them — the ones carrying them as [[Subject]] ([ADR 0061](docs/adr/0061-a-task-may-name-the-person-it-is-for.md)). The underlying Person is created and managed in the People Manager; the Shepherding Profile layers on top of it.
- **A tab is not a feed.** The documents and the tasks sit beside the Pastoral Record, never inside it: a document is a file and a tick is not a pastoral event.
_Avoid_: Member page, elder profile

**Pastoral Record**:
The chronological feed displayed on a Shepherding Profile. The single unified view of all shepherding activity for a Person, combining Shepherding Notes, Status Changes, and Tag Changes in reverse-chronological order.
_Avoid_: Activity feed, timeline, history log

**Status Change**:
A Pastoral Record entry that captures a transition in a Person's Shepherding Status. Records the previous and new status values, which Elder made the change, the source (Shepherding Profile, People list, or Elder Document), and an optional Explanation. Generated automatically whenever a Shepherding Status is set or cleared. An Elder, super admin, or [[Pastoral Assistant]] may set or clear a status (MS-594).
_Avoid_: Status update, status event, status history entry

**Tag Change**:
A Pastoral Record entry that captures a Shepherding Tag being added to or removed from a Person. Records the tag name, whether the action was an addition or removal, which Elder made the change, the source, and an optional Explanation. Generated when tags are changed from the Shepherding Profile or the People list. An Elder, super admin, or [[Pastoral Assistant]] may change tags (MS-594).
_Avoid_: Tag event, tag history entry

**Explanation**:
An optional plain-text annotation that any Elder, super admin, or [[Pastoral Assistant]] can add to a Status Change or Tag Change entry after the fact. Records the reason or context for the change. Distinct from a Shepherding Note — an Explanation is always scoped to a specific Status Change or Tag Change and carries no rich-text editor.
_Avoid_: Note (use Shepherding Note for standalone records), comment, reason

**Filtered View**:
A shared, elder-configured saved filter over the People list that appears as a table widget on every elder's Shepherd Landing Page. Any elder, super admin, or [[Pastoral Assistant]] can create, edit, or delete one (MS-594).
_Avoid_: Custom table, saved search, widget

**Task** — MS-79:
A piece of work an elder has to do, living on the [[Tasks & Reminders]] page and summarised on the Shepherd Landing Page. Carries a title, a rich body, a **due date** with an optional time, its **Assignees**, and optionally a [[Subject]] — the one Person it is *for*. Any elder, super admin, or [[Pastoral Assistant]] can write, edit, tick, skip or delete any Task, including one that is somebody else's — elders are few and trust each other, and a Task locked to a man on holiday is worse than an accidental tick. Replaces the former **Follow-up Reminder**, which was a title, a date and nothing else.
- **Finishing is the clock, not the date** ([ADR 0058](docs/adr/0058-finishing-is-the-clock-not-the-date.md)). An unfinished Task past its date does not disappear — it goes **overdue** and stays. A finished one draws struck through until the end of that day, then leaves the panel; it is **kept, never deleted**, so the page can still answer what the elders actually did. A **skip** stands one down without claiming it was done.
- **A date is required; a time on it is not.** "Ring Dave on Thursday" is what an elder means, and forcing 5pm onto it makes the list slightly false. Without a date there is no overdue, so there is no such thing as an undated Task.
- **It names who must do it, and may name who it is for** ([ADR 0059](docs/adr/0059-a-task-names-who-must-do-it-never-who-it-is-about.md), [ADR 0061](docs/adr/0061-a-task-may-name-the-person-it-is-for.md)). Two Person links answering two questions: the [[Assignee]]s do the work, the [[Subject]] is who it is for. People named in the **body** are still neither — an `@` cross-reference is prose, and nothing files a Task against them.
- **A tick is not a pastoral event.** Finishing a Task writes nothing to the [[Pastoral Record]], even one with a Subject. A [[Shepherding Note]] is what exists for the conversation that followed.
- **Nothing tells you one landed on you.** You find out by looking. Being told is the [[Notification]] path's job (MS-189), and this becomes one more caller of it rather than a second private way to reach a person.
_Avoid_: Follow-up Reminder (the entity this replaces), to-do, alert, and **reminder** as the entity — see below

**Reminder**:
Not a second entity. The everyday word for a [[Task]] that is just a date with nobody's name on it — which is why the page is called Tasks & Reminders and the elders are not wrong when they say it. There is one thing on the page, and its shape is the same whether or not anybody has picked it up.
_Avoid_: treating it as a type, a flag, or a separate collection

**Assignee**:
An Elder responsible for a [[Task]]. A Task can have **any number, including none** — and none is a real, visible state meaning nobody has picked this up, not a blank. Only Persons carrying the [[Elder Tag]] can be assigned: the page is shepherding-only, so assigning anybody else hands out work they cannot see. A [[Pastoral Assistant]] is never an Assignee — they do not carry the Elder Tag, and they are not counted as an elder.
- **Not the [[Subject]].** An Assignee does the work; the Subject is who the work is for. A Task assigned to John is John's workload and belongs on his dashboard panel; a Task about John is care toward him and belongs on his profile.
_Avoid_: owner, responsible party, subject, mentioned person (a Task has no mentioned people)

**Subject**:
The one Person a [[Task]] is **for** — `aboutPersonId`, at most one, and optional; most Tasks are for nobody in particular. It is what puts a Task on that Person's [[Shepherding Profile]], in the Tasks tab, the way an owner puts a document there ([ADR 0061](docs/adr/0061-a-task-may-name-the-person-it-is-for.md)).
- **Any member, not only an Elder.** An [[Assignee]] must be able to open the page or the work is lost; a Subject opens nothing, and being an ordinary member is the point.
- **It hides nothing.** A Task with a Subject is still on the [[Tasks & Reminders]] page, always. This is where a Task and a profile document part company — work the elders owe somebody is not filed away where only that person's profile can find it.
- **It belongs to the whole commitment.** A [[Task occurrence]] reads it through from the [[Task series]] and may not override it: "ring John monthly" cannot be about somebody else in March.
- **Not the [[Subject Line]]** of a [[Shepherding Note]], which is that note's short title. Two words that have to be told apart: this one is a Person, that one is text.
_Avoid_: about, owner, mentioned person, subject line (see above)

**Task series**:
The standing commitment behind a repeating [[Task]] — "check on the widows every month". Carries the recurrence rule and everything true of every occurrence: title, body, default [[Assignee]]s, and the [[Subject]]. Modelled on the [[Event series]] and using the **same rule vocabulary from the same shared core** — weekly, fortnightly, monthly, ending never / on a date / after a count ([ADR 0060](docs/adr/0060-a-repeating-task-is-a-series-and-its-dates-are-computed.md)). A one-off Task has no series, exactly as a one-off Event has none.
- **Deleting a series stops the future and keeps the past.** Stopping a commitment and erasing the record of the times you kept it are two different intentions, and only one of them was asked for.
_Avoid_: recurring task (the series is not itself a Task), schedule, rule

**Task occurrence**:
One dated instance of a [[Task series]]. **Sparse, exactly like an [[Event occurrence]]**: the dates are computed from the rule, and a document exists only once there is something to say about that date — a tick, a skip, a reassignment, or a nudge to another day. **A missed occurrence is computed, not stored**: a date the rule produced, now in the past, with no document, *is* an overdue Task. Nothing runs nightly to create it.
- **What is true of every date is edited on the series.** One occurrence may only be ticked, skipped, reassigned or nudged — "Rob takes this month" is a real need; "rename it, but only in March" is not, and neither is "about somebody else in March", so the [[Subject]] is read through from the series and refused on a date. The same rule as an Event, so elders learn it once.
- **Missed ones pile up.** March's unfinished check sits beside April's. Three red months is the news.
_Avoid_: instance, repeat, generated task

**Tasks & Reminders**:
The shepherding page the [[Task]]s live on, reached by a card on the Shepherd Landing Page beside Documents and People. Open to Elders, super admins, and a [[Pastoral Assistant]]. Shows **every** elder's Tasks with room to write properly, filters **by [[Assignee]]**, and the **last thirty days** of finished work. A Task with a [[Subject]] says who it is for and links through to them; the person-shaped view of tasks is that person's own profile tab ([ADR 0061](docs/adr/0061-a-task-may-name-the-person-it-is-for.md)), not a filter here. One web page carrying the mobile skin rather than a second native screen, the same trade the [[Forms library]] and the [[Roles Manager]] make.
- **The Shepherd Landing Page keeps a panel**, and it is a summary rather than a second home: **yours, the unassigned, and anything overdue**. Everything else, and everything you can do at length, is on the page.
_Avoid_: task manager, task board, the tasks pane

**Shepherding Tag**:
A label that can be applied to a Person. Tags are the primary filter criterion for Filtered Views and the People list. Elders and super admins are the primary managers — any of them can create, delete, Rename, Merge, or apply/remove tags on a Person — but tags are not elder-only-*visible*: some tags (e.g. the Member tag, and any Membership Tag) are surfaced to ordinary members in the People directory. Visibility is governed per-tag, not by the tag concept itself, and there are two separate flags: `hidePeople` hides the *people* carrying the tag, while `hiddenFromOthers` hides the *tag* — its name — from everyone below elder. A newly created tag starts with `hiddenFromOthers` on and `hidePeople` off: its name is private until someone who can see it chooses to show it, while the people carrying it stay visible. A hidden tag is therefore never offered as a serving rule in the [[Roles Manager]] and never named in one; an editor who meets a rule built on it is told only that it is private and still applies. Both flags are lifted for elders, super admins, and a [[Pastoral Assistant]], who are who the tag hides things from everyone else *for*. A Pastoral Assistant can read hidden tags and hidden people and, since MS-594, can create, delete, Rename, Merge, apply/remove tags, and toggle hide flags — the same software powers as an elder. They are still never counted as an elder. A tag has a stable identity that is independent of its name: renaming a tag changes only its display name, never which Persons carry it. Examples: "Red Flag", "New Member Follow-up", "Married". Membership Tags are a special, code-defined subset — see Membership Tag.
_Avoid_: Label, category, attribute (and "elder-only tag" — visibility is per-tag)

**Membership Track**:
The single ordered progression a Person moves along in their relationship with the church: **Visitor → Regular Attender → Prospective Member → Member → Moving Membership → Previous Member**. A Person sits at exactly one Membership Stage at a time. The Track is the church-relationship state machine — the one canonical replacement for the previously conflicting `membership.status` field, the ad-hoc "Member" tag, and any use of Permission Level to imply membership. It is deliberately **not** a Permission Level. A Person's stage on the Track is *not* self-editable. An editor moves it via the stage slider, and two rules move it forward on their own: the account sync to Member ([ADR 0026](docs/adr/0026-the-account-sync-moves-the-stage-not-the-tag.md)), and the attendance rule to Regular Attender ([ADR 0066](docs/adr/0066-the-attendance-rule-advances-a-visitor-to-regular-attender.md)).
_Avoid_: Membership status (as an enum synonym), member type, member level

**Membership Stage**:
One of the six code-defined positions on the Membership Track. The stages are baked into the code — their set, order, and names cannot be changed by any user. Moving a Person to a new stage is the only Track mutation.
_Avoid_: Membership state, status value

**Projected Tag**:
A Shepherding Tag that is **code-defined and projected from a source-of-truth field**, not hand-applied — its presence on a Person is written by the projection and never edited directly. Immutable: it **cannot be renamed, deleted, merged, or visibility-toggled** by anyone, because the code seeds and maintains it. Two families exist: **Membership Tags** (projected from a Person's Membership Stage) and the **Elder Tag** (projected when the Linked User's resolved access counts as an elder — `shep.count_as_elder` on the permission map). The generalisation of the previously membership-only "special code-defined immutable tag" idea.
_Avoid_: System tag, locked tag, derived tag (use Projected Tag)

**Membership Tag**:
A Projected Tag that *projects* a Person's Membership Stage onto them so the stage is filterable and searchable through the ordinary tag filter system (the reason the Track is represented as tags at all). Each Membership Stage maps to a **defined set** of Membership Tags — usually a single eponymous tag (Visitor→Visitor, Regular Attender→Regular Attender, Prospective Member→Prospective Member, Member→Member, Previous Member→Previous Member), but **Moving Membership projects two tags: its own Moving Membership tag *and* the Member tag**. This overlap is deliberate: it lets "the Members directory = every Person carrying the Member tag" stay a single trivial query while still distinguishing those mid-transfer. Advancing along the Track re-derives the whole set (removing tags the new stage doesn't project, adding the ones it does). Inactive projects the Inactive tag instead of any stage tag. Membership Tags are the membership family of Projected Tags. The Membership Stage field on the Person is the source of truth; the Membership Tags are its synced projection (written together, never edited independently).
- **Nothing writes a Membership Tag directly — not even the account sync.** A linked User at permission level `member` or above advances their Person's *stage* to Member and lets the projection follow ([ADR 0026](docs/adr/0026-the-account-sync-moves-the-stage-not-the-tag.md)); it refuses to touch a Person who is already a member, who is a **Previous Member** (they left — and that stage sits *later* on the Track than Member, so membership is always asked of the projection, never of a stage's position), or who is **Inactive**. The move logs a Membership Change to the Pastoral Record authored by "Account sync".
_Avoid_: Member tag (the legacy single "Member" tag this subsumes — the Member tag is now one of the code-defined Membership Tags), status tag

**Elder Tag**:
The Projected Tag that marks a Person as an Elder. Projected from the Person's Linked User **counting as an elder** on the account screen (`shep.count_as_elder` on the resolved permission map, or the builtin elder preset) — it is **not** hand-applied: linking/unlinking a User, or an access change that stops counting as an elder, adds or removes it. A [[Pastoral Assistant]] does **not** project it: that preset keeps `shep.count_as_elder` off, so a Pastoral Assistant is never tagged, never appears in the assignable-elder set, and is not drawn as an elder on the [[Relations Viewer]]. Like all Projected Tags it is immutable (no rename/delete/merge/hide). It is the canonical answer to "which Persons are Elders," and therefore supplies the assignable-elder set for Elder Assignment. Every Elder is also a Member, so an elder Person carries both the Elder Tag and their Membership Tags. Distinct from the elder **account level**, which grants the officers' shepherding *decisions*; the tag makes elder-ness a filterable, graph-visible Person attribute. Its visibility in the member-facing Membership Directory is **fixed and visible to ordinary members** (not toggleable, like all Projected Tags) — eldership is a public office.
_Avoid_: Elder role (that is the `elder` Permission Level), shepherd tag

**Membership Directory**:
The People directory as seen by the whole congregation, split into two tabs. The **Members tab** shows every Person carrying the Member tag (stage ∈ {Member, Moving Membership}). The **Non-members tab** shows the remaining active People who lack the Member tag (Visitor, Regular Attender, Prospective Member, Previous Member). Contact information is visible to members on both tabs (a member can look up a recent visitor). **Inactive** People appear on neither tab for a plain member. **The Track itself is editors-only reading**: a member sees one of two labels on a card, **Member** or **Non-member**, never a Membership Stage — where somebody sits between Visitor and Previous Member is pastoral, and the two tabs are already the whole of what the congregation is told. An editor reads the stage (and Inactive) in the same place, because moving people along the Track is their job; `ShepherdingCore.directoryMembershipLabel` is the one place that decides which of the two a viewer gets, on web and phone alike. On either tab, an editor can enter **Edit Mode** to manage People inline. Supersedes the former single filter that showed non-editors only the ad-hoc "Member"-tagged people.
- **It asks for an account, not for membership** ([ADR 0031](docs/adr/0031-the-directory-asks-for-an-account.md)). Every directory collection — the Person record, [[Family]], the tag vocabulary, [[Involvement]] and pastoral-prayer history — is readable by anybody signed in and by nobody else. Until MS-197 it was readable by the open internet, names, phone numbers and home addresses included. The floor is deliberately an **account** rather than a rank, because a brand-new user has no Person and no rank, and searching the directory for their own name is how they raise the [[Directory Request]] that gets them one — gating on membership would break the flow that makes people members. The *page* is still member-and-above: this is the lock, not the door. **An anonymous Firebase session does not count as an account** — anonymous sign-in is enabled on this project, so a bare `request.auth != null` would be satisfied by a token anybody can mint with the public API key; the rules ask `isSignedIn()`, which excludes it. Who may *hold* an account is a separate question, decided separately: sign-up stays open to anybody (MS-240).
- **A viewer gets it too, read-only.** The dashboard card, the drawer line and the page itself open for every account but the kiosk (`AccessCore.readsDirectory`), so a viewer sees both tabs exactly as a plain member does — no Inactive People, nobody a `hidePeople` tag hides, no Edit Mode. It is deliberately not `readsAsMember`: that would also hand a viewer Resources and the member [[Event visibility]] rung.
_Avoid_: People directory (ambiguous with the editor-facing People Manager), member list

**Edit Mode**:
A toggle available to editors (and above) on the Membership Directory that turns the read-only directory into an inline People manager — the same surface, switched from viewing to editing People attributes (contact info, Membership Track slider, tags). The **stage slider sits on the card itself**, so an editor walks somebody along the Track without opening anything; the person modal carries the same slider, and the two are one control writing through one path. Off by default; a plain member never sees the toggle. The phone Membership Directory keeps its own Edit Mode and does not open the computer directory inside the phone ([ADR 0068](docs/adr/0068-the-phone-directory-keeps-edit-mode.md)). That switch is off each time the directory is opened, stays on while a person is opened and the editor comes back, and is offered to an editor, an admin, an elder, a super admin, or a [[Pastoral Assistant]].
_Avoid_: Manage mode, admin mode

**Directory merge**:
Folding one Person in the [[Membership Directory]] into another who remains. The editor names which record is retired and which is kept. Not a [[Tag Merge]], and not joining two [[Family]] records.
_Avoid_: dedupe, combine people

**Linked User**:
The association between a User (an authenticated account with a Permission Level) and a Person record, stored bidirectionally (`users.personId` ↔ `people.userId`) and set by an admin. When a User is linked, their own `profile.html` surfaces the **self-editable** fields of their Person and writes straight to the Person record (one source of truth, no copy). Self-editable fields are the Person's contact info (email, phone, address), birthday, and **Directory Photo**, plus `sex` **only while unset** (a person may set their sex once; changing an already-set value is editor-only). The Membership Track, Shepherding Tags, Shepherding Status, involvement, and all shepherding data are **never** self-editable. From the Membership Directory, a Person viewing their own detail card gets an "Edit my info →" link to `profile.html` rather than inline editing. Anniversary is deliberately *not* self-editable — it belongs to Family structures (added later).
- **Whoever may connect an account may disconnect it.** Editors, elders and admins break a link from the Person's card in the Membership Directory's Edit Mode ([ADR 0028](docs/adr/0028-editors-can-break-a-link.md)) — both sides in one write, through the `unlinkDirectoryPerson` callable, because the `users` collection stays admin-only. Breaking a link undoes **nothing else**: the Person keeps their Membership Stage, tags, Family and shepherding record. The [[Elder Tag]] clears itself, because it is projected from the link. So does **Account Rank**.
- **Account Rank** (`people.accountRank`) is the Linked User's resolved [[Permission Level]] rung (`accessRank` from `users.accountLevelId` and `users.permissions`), projected onto the Person so surfaces that can read People but not other `users` docs (the Trade picker) can judge [[Event visibility]] the same way the server's `rankOf` does. Written on link and when the Linked User's access changes; cleared on unlink (`syncAccountRankToPerson` on `users/{uid}`). Existing links are backfilled once by `scripts/backfill-account-rank.js`. Not a Permission Level of its own, and not self-editable. The User document remains the source of truth for the server.
_Avoid_: Account link, member login (a User is not necessarily a member)

**Directory Request**:
Anything a person asks the church to change about **their own** directory record — the front door to a directory that is editor-authored on purpose and therefore cannot be corrected by the one person who knows it is wrong. Stored in `directory_requests`, with every document id namespaced `{uid}_…` (the security rules require it, which is how one person's requests stay out of everyone else's without trusting a field). Four **Kinds** share one queue and one inbox: a **Match Request** names an existing Person and says "that is me"; a **New Record Request** carries proposed details and says "I am not in the directory yet"; a **Name Fix** proposes a correction to the requester's own name, entered as a first name, a last name, and an optional suffix; a **Family Request** proposes one Family relation (add or remove a spouse, parent or child). A request is `pending` until an **Approver** — an editor, elder, admin or super admin, the same set as the directory's Edit Mode — resolves it. **Declining** closes it with an optional reason shown to the requester, who may withdraw it and ask again. Approval is a privileged act performed by the `resolveDirectoryRequest` callable, never from a browser: it writes `users/{uid}.personId`, `people/{id}.name` and the `families` collection on behalf of someone who may be a plain member. Decided in [ADR 0025](docs/adr/0025-link-requests-are-self-raised-and-editor-resolved.md), generalised in [ADR 0027](docs/adr/0027-a-directory-request-is-how-you-change-your-own-record.md).
- **A Match or New Record Request obtains a [[Linked User]]**, so only someone *without* a Person may raise one; a Name Fix or Family Request changes a Person you already have, so only a Linked User may. An Approver may **redirect** a New Record Request onto an existing Person they recognise, which prevents a duplicate rather than merging one later. A Person created this way starts at the **Visitor** Membership Stage — nobody self-declares onto the Membership Track.
- **A Family Request is replayed, not re-decided.** Approval runs the proposal through the same `planAddFamilyRelation` / `planRemoveFamilyRelation` planners the Membership Directory's write-through uses, against Families as they stand *at approval time*. Every household rule therefore lives in one place, and a proposal that has since become impossible is refused in the planner's own words.
- **A Name Fix is entered in parts.** It asks for a first name, a last name, and an optional suffix, with the same pass for a person who has no last name. The blanks open with the parts already remembered, or with a faithful reading of the full name when none are remembered yet. Approval writes the full name and remembers the parts. A Name Fix that was filed as one full name stays that spelling: it is not taken apart, and an older split does not stay beside the new spelling ([ADR 0070](docs/adr/0070-a-name-fix-is-entered-in-parts.md), [ADR 0074](docs/adr/0074-an-unsplit-name-is-taken-apart-only-when-the-parts-say-the-same-name.md)).
_Avoid_: Link Request (the original, narrower name this subsumes), invite (nothing is sent to the person; they start it), claim, application, join request

**Directory Photo**:
A Person's picture, shown on their card in the [[Membership Directory]] and on their own profile page. **Self-editable** — you set your own without asking, and an editor sets or clears anyone's ([ADR 0029](docs/adr/0029-a-directory-photo-is-self-editable.md)). It sits with contact details rather than behind a [[Directory Request]] because nothing else in the app reads it as an identifier and nobody else's record moves when it changes — the line that also keeps the *name* editor-only. Stored as `photoUrl` + `photoPath` on the Person, with the bytes at `people_photos/{personId}/{fileId}` in Storage. Carries a **Framing** — `photoCrop: {x, y, zoom}` — stored beside the image rather than baked into it, so a photo can be reframed later without the original file; `PersonPhotoCore.frameStyle` is the one place it becomes CSS, shared by the reframing preview and every card, which is what makes the preview honest. A new upload resets the Framing to centred. **It surfaces everywhere an avatar does** — the Membership Directory on web and phone, the person page, the Auto-Assign scheduler, the Calendar's assignment lists, the Relationships tab, and both drawers — each falling back to `PersonPhotoCore.initialsOf` when a Person has no photo. Every upload is resized in the browser to 800px on its longest edge and re-encoded as JPEG, and every upload gets a **new path** — overwriting one would leave the browser showing the old face from cache. Clients never delete from Storage (those rules cannot tell whose photo it is); the `cleanUpReplacedPhoto` trigger removes a blob once the Person stops pointing at it.
_Avoid_: Avatar, headshot, profile picture (use Directory Photo)

**Family**:
A first-class entity (its own `families` collection) that groups a household for the Membership Directory: `{ husbandId?, wifeId?, childIds[], anniversary? }`. **Husband is exactly one male Person, Wife is exactly one female Person** (matching the `sex` enum); every field is optional, so partial families are allowed (a widow + kids, a childless couple, etc.). **Anniversary** (the couple's wedding date) lives on the Family, not the Person. Children are the shared `childIds` list — not duplicated onto each parent. **Multiple generations are emergent, not a nested tree:** a Person is a spouse in at most one Family (their marriage) and a child in at most one Family (their family of origin); a child who marries starts their own Family, and walking child → their-Family-as-spouse → that Family's children traverses the tree across any number of generations. **"At most one" is an invariant every writer owes, not a description:** the find-or-create planners always ask whose household a Person is already in before they write — naming a child's father seats the child in that father's *marriage*, never in a fresh Family — because a couple recorded twice is a couple married twice, and the Relations Viewer draws every copy. Joining two households that each already have a head is a restructure the quick-assign card refuses rather than guesses at.  **Editor-authored, not elder-only:** a Family is built and edited by an editor (or above) in the Membership Directory from *either spouse's card* — declaring who the spouse is and who the children are — never from the elder-only Shepherding Profile. On the Shepherding Profile it only **projects read-only** into the Relationships panel, as gendered Projected Relationships (Husband/Wife, Father/Mother, Son/Daughter, Brother/Sister; neutral fallback when sex is unset) covering spouse, parents, children, and siblings (siblings = the other children of the family of origin). Distinct from a Custom Relationship (the freeform, elder-authored edge model).
- **Household editor and Families tab (MS-709).** On screen, one `families` record is shown as a **Household**: husband and wife (either may be empty), children at home, and children who have their own Household because they married. A **Family** on screen is the tree of those records. It starts at a record whose father (or single parent) is nobody's child, and it takes in each married child's Household below. It is named "Surname family", or "Surname, First-name family" when two share a surname, using the top father. It is never stored. Households are edited inside a Family (Manage Tags and Relationships → Families), and with the same card on the Shepherding Profile and the Directory for editors. That card never edits the Family itself and draws no tree; its "See family tree" button opens the Families tab at that Household. The kiosk groups by these same records, so a [[Household]] at the foyer desk is this Household ([ADR 0075](docs/adr/0075-the-kiosk-groups-by-the-household-records.md)).
- **A serving rule can name a Family, and it reads the directory.** "No two people from the same Family" and "…the same Marriage" are the two [[Relationship Group]] types a Role may restrict on WITHOUT an elder sharing anything: they are projected from the `families` collection, not rostered by hand. `family` and `marriage` are reserved type ids for exactly this, and a Custom Relationship Type may not use them. Marriage is the two spouses; Family is the whole household — the narrower rule exists for the Role where a couple serving together is the problem but their teenager helping is not.
_Avoid_: Household for the whole tree (a [[Household]] is one record's parents and children at home; the Family is the tree of them), family tree (that is the emergent traversal, not a stored structure), relationship (that is the freeform shepherd concept)

**Person name**:
A Person's name is one full name. It is entered as a first name, a last name, and an optional suffix. When a last name was entered, that is what a [[Household]] is called after. A suffix is part of the name and is never the household's name. A full name that was never entered in parts is taken apart when those parts say the same name: a trailing suffix is not a last name, words before the last stay in the first name, and a single word is left as one name. A name that cannot be taken apart that way stays one full name, and a Household suggested from it still uses the last word until the parts are entered. A person who has no last name is still a person — nothing refuses them for lacking one ([ADR 0069](docs/adr/0069-a-persons-name-is-entered-in-parts.md), [ADR 0074](docs/adr/0074-an-unsplit-name-is-taken-apart-only-when-the-parts-say-the-same-name.md)).
_Avoid_: given name, surname (say first name and last name)

**Household**:
The people who live together: one `families` record read as its husband and wife (either may be empty) and the children still at home. A child who marries is a husband or wife in a record of their own, so they leave home in the data without anybody editing their parents' record. A Person in no record is a Household of one. A Household is named after the first parent's last name — entered, or remembered by taking a full name apart — never a suffix, and a full name that could not be taken apart still names it from its last word. It is never typed. Distinct from [[Family]] on screen, which is the tree of Households joined by children who married. Nothing about a Household is stored beyond the record itself.
- **The kiosk groups by the Household records** ([ADR 0075](docs/adr/0075-the-kiosk-groups-by-the-household-records.md), superseding ADRs 0043 and 0044 for the kiosk). Searching any member's name shows everyone in their Household. Each Person is placed once: in their marriage, otherwise in the record they grew up in. The kiosk's old `households` collection is no longer read, so a group that only ever existed there — guests filed under a family's name — groups nobody.
- **A Kiosk creates and edits Household records, and only their seats.** "Create household" and "Add someone" write the new People and the record that seats them: each row is a Parent (husband or wife by sex) or a Child. "Edit household" is a full edit — anybody's name, and the same Household card the directory uses, to seat and unseat the people in that Household. Its search offers only the people listed in the edit — the Household's members, and anyone taken out during it — never the directory, because the kiosk is a shared screen. The rules let the kiosk write a record's `husbandId`, `wifeId`, `childIds` and `anniversary`, delete an emptied one, and change a Person's `name` and `nameParts`. Contact details, sex, membership and everything else stay an editor's.
- **Households draw as bubbles in the [[Relations Viewer]]** — since MS-709 from the Household records (the `families` collection: parents and the children at home), the same groups the kiosk shows. One colour for the lot, and never a leader, because a Household has no head. **The toggle starts off** and no View Preset turns it back on: there is a bubble per household, and all of them at once buries the web the page exists to show.
_Avoid_: House, family (that is the kinship tree), household group, stored household or minted household (the kiosk's old `households` collection, no longer read)

**Relationship**:
A connection among Persons, surfaced on the Shepherding Profile's Relationships panel (never in the member-facing Membership Directory). Elder-gated, **except** for Types an elder has made a [[Shared Relationship Type]] — see ADR 0017; the panel itself remains closed below elder (a [[Pastoral Assistant]] can read it and, since MS-594, can edit it). Two kinds share the panel: a **Custom Relationship** (elder-authored, stored, deletable — a **Pairwise Relationship** or a **Relationship Group**) and a **Projected Relationship** (derived from Family). Elder Assignment is deliberately **not** shown in this panel — it is a relationship in the Relations Viewer graph only. Relationships can cross-cut households.
_Avoid_: Family (that is the tidy directory entity), tag (that is a Person label, not a Person-to-Person edge)

**Custom Relationship**:
An elder-authored, stored, deletable Relationship carrying a Relationship Type — the freeform, hand-built layer (vs. a Projected Relationship, which is derived from Family). Two shapes: a **Pairwise Relationship** — a typed edge between two Persons — and a **Relationship Group** — a named roster of a Group-kind type. Authored in the **Relationships tab** of Manage Tags and Relationships (where types are also defined), or quick-added from a Shepherding Profile into an **already-defined** type. Only Custom Relationships are deletable; Projected Relationships are not.
_Avoid_: Manual relationship, freeform edge (use Custom Relationship)

**Pairwise Relationship**:
A Custom Relationship that is a single typed edge between two Persons, stored in the `relationships` collection as `{fromId, toId, typeId}`. If its Relationship Type is **Prioritized**, `fromId` is the **priority holder** (shown with the type's Holder Label) and `toId` the Counterpart; if **Non-Prioritized** it renders symmetrically.
_Avoid_: edge, link, directional relationship (use Pairwise Relationship)

**Shared Relationship Type**:
A **Relationship Type** an elder has marked visible to **editors**, so serving restrictions can use it ("no married couple in this Role", "staff this Role from one house group"). Sharing is per Type and **off by default** — sharing Marriage says nothing about Discipleship — and only an elder can change it. Sharing a Type also shares the **Pairwise Relationships** and **Relationship Groups** carrying it; a shared **Group**-kind Type therefore exposes whole rosters, which is a larger disclosure than a shared pairwise Type. The floor is **editor**: members and viewers see none of it, shared or not. Writes stay elder-only. Fails closed — anything not explicitly shared is private. Decided in [ADR 0017](docs/adr/0017-shared-relationship-types-elder-controlled-editor-disclosure.md).
_Avoid_: Public relationship, visible relationship, exposed type (use Shared Relationship Type)

**Relationship Group**:
A Custom Relationship that is a named roster of a **Group**-kind Relationship Type — one record naming the group (e.g. "Tuesday Bible Study") and listing its member Persons. If its type is **Prioritized** it has a single **leader** (the priority holder, shown with the Leader Label) plus members; if **Non-Prioritized** it is a flat roster with no leader. A Person may belong to many. Distinct from a **Care Group** (an Elder's assigned People, derived from Elder Assignment) and from a **Family**.
_Avoid_: Care Group, small group, cohort (use Relationship Group)

**Projected Relationship**:
A relationship shown in the Relationships panel that is **derived at render time from Family** (spouse, parent, child — via FamilyCore) and never stored as an edge. Its display is always a synced view of the Family (the source of truth), but it **can be authored from the panel by write-through**: adding or removing a Family relation from the quick-assign card writes straight to the `families` collection (find-or-create / detach), never a parallel edge. Removal is scoped to the individual (e.g. pull from `childIds`); removing a **spouse** necessarily ends the mutual pairing. Full family restructuring still lives in the Membership Directory. (Elder Assignment is *not* a Projected Relationship — it never surfaces in the panel; it feeds only the Relations Viewer.)
_Avoid_: Auto relationship, derived edge (use Projected Relationship)

**Elder Assignment**:
The pastoral-care link marking which single Elder is responsible for shepherding a Person. A Person has **at most one** assigned Elder (their shepherding elder); an Elder may shepherd many People — their **Care Group** (the reverse set). Authored in a dedicated single-elder-picker section on the Person's Shepherding Profile — an Elder, super admin, or [[Pastoral Assistant]] may set it (MS-594). The picker itself still lists only Persons carrying the [[Elder Tag]]; a Pastoral Assistant never appears in it. It does **not** appear in the Relationships panel at all — it lives only in that dedicated section and supplies the "view by elder" axis of the Relations Viewer. Distinct from the Elder Tag (which marks who *is* an elder, not whom they shepherd) and from a Custom Relationship (freeform, deletable).
_Avoid_: Elder link, shepherd assignment (use Elder Assignment), care group (reserve for the reverse set — an Elder's assigned People)

**Relations Viewer**:
A shepherding visual tool on the Shepherd Dashboard — open to Elders, super admins, and a [[Pastoral Assistant]] — for exploring how People are connected. People are nodes; their relationships are edges, rendered in an **interactive force-directed graph** — an Obsidian-style physics simulation where nodes are draggable and their connected neighbours follow. There is **one layout** (the physics web); the different "views" are just **edge-type filtering**. A left-hand **Edge-Type Toggle List** switches individual edge types on/off — one entry per Relationship Type (the elder-defined vocabulary, growing automatically) plus **Family** and **Elder Assignment**. Three **preset buttons** — **Full Web** (all edge types on), **By Household** (only Family on — the Household lines of MS-709), **By Elder** (only Elder Assignment on) — set the toggles to common configurations; the elder can also set any combination by hand. A separate **Show-Isolated toggle** controls whether People with no *currently-visible* edges are hidden or shown. Clusters (households, Care Groups) are **emergent** from the filtered edges under the physics sim, not a separate layout mode. Clicking a person opens the **[[Detail Panel]]** down the right-hand side. Visual/layout/styling design is authored separately (Cloud Design); this entry fixes only the data-and-behavior contract.
_Avoid_: Relations Dashboard, relationship graph (use only as prose), view mode (there is one layout, filtered by edge type)

**Detail Panel**:
The scrollable aside the [[Relations Viewer]] opens down its right-hand side when a Person is clicked. It shows who they are, who shepherds them, and every Relationship they carry grouped by type — and it **edits three things**: the [[Membership Track]] (stage slider + Inactive toggle), the [[Shepherding Status]] matrix, and their [[Shepherding Tag]]s. Those three are the same sections the [[Shepherding Profile]] carries and they write through the same paths, stamping `relations_viewer` as the source on the [[Pastoral Record]] entry — an elder sweeping the web before a meeting never has to leave it. A change to the Track redraws the Person's node under the panel; marking somebody Inactive while Show-Inactive is off takes their node off the web but leaves the panel open on them, which is the only way to undo it. Everything else about a Person still lives on the full Shepherding Profile, one button away. Editing is **per control and immediate** — the panel is a page surface, not a dialog ([ADR 0032](docs/adr/0032-a-page-saves-itself-a-dialog-does-not.md)).
_Avoid_: Person Panel (that is the block inside an [[Elder Document]] — ADR 0004), profile pop-up, person card, modal (it is neither a pop-up nor a dialog)

**Relationship Type**:
A reusable, elder-defined definition for a kind of Relationship, saved once and re-appliable — the vocabulary grows as elders add types, parallel to how Shepherding Tags accrue. Every type has two axes. Its **kind** is **Pairwise** (connects two Persons) or **Group** (a roster of many Persons). Its **priority** is **Prioritized** or **Non-Prioritized**: a Prioritized type names two roles — the **Holder Label** and **Counterpart Label** for a Pairwise type (e.g. Discipler / Disciplee), or the **Leader Label** and **Member Label** for a Group type — and renders oriented; a Non-Prioritized type names a single symmetric **Label** (e.g. Friendship, or a group's Member Label) and renders unoriented. Defined in the **Relationships tab** of Manage Tags and Relationships — **never** created inline on a profile. Distinct from a Shepherding Tag: a Tag labels one Person, a Relationship Type labels a Relationship among Persons.
_Avoid_: Relationship tag, edge label, directional (**Prioritized** is its enriched successor)

**Role** (umbrella):
A type of participation a Person is assigned to for an **Event**, recorded as Involvement. Two families: **liturgical Roles** (preacher, service leader, worship leader…) are **locked** — code-defined, undeletable, and wired into the Service entity and the Service Guide — while **Servant Roles** are editable **Role Definitions**. Assigned to People on the **Roles tab** and in bulk from the **Roles Manager**. Distinct from **Permission Level** (a User's access) and **Membership Stage** (a Person's church relationship). Decided in [ADR 0016](docs/adr/0016-roles-as-events-locked-liturgical-editable-servant.md).
_Avoid_: using "role" for access (that is Permission Level) or for membership (that is Membership Stage)

**Servant Role**:
A non-liturgical service contribution — kids ministry, setup/teardown, coffee, sound, etc. — as opposed to the locked liturgical Roles. Unlike liturgical Roles, a Servant Role is an editable **Role Definition** authored in the **Roles Manager** and assigned to People per **Event**. Recorded as Involvement like liturgical Roles (the model is **role-open** — any `type` slug is accepted, no schema change). Groundwork laid by the People System (MS-81); the scheduling feature itself is MS-22.
_Avoid_: Ministry role, volunteer role (use Servant Role), duty

**Role Definition**:
What a **Servant Role** *is*, authored in the **Roles Manager**: its name and its **Role Description**. Who it needs, who may fill it, its rest and whether it uses up the morning are not the Role's — they are the [[Role Settings]] of each Event that runs it ([ADR 0085](docs/adr/0085-a-roles-needs-and-rules-belong-to-the-event.md)). A definition stored before that still carries slots, rules and rest; an Event reads them until it has given its own. Liturgical Roles are the locked, code-defined counterpart and have no editable Role Definition.
_Avoid_: Role template, role config

**Role Settings** (a Role on an Event):
What one Event says about one of its Servant Roles: how many people it needs, the rules about who may fill it, how much rest it owes, and whether it uses up the morning. Stored on the series (`roleSettings[slug]`) and read through `EventsCore.effectiveRole`, so the picker, [[Auto-assign]], [[Cover]], [[Trade]] and the server's take all see the same Role. Set on the Roles & rules tab of [[Recurring Events]]. Setup needs two men on a Sunday and one of anybody on a Wednesday; that is two Role Settings for one Role.
- **Its rules can say OR** — see [[Serving Rule]].
- **Fields**:
  - `slots`: Ordered `{ id }`, one per person needed. A person is pinned to a seat by its id, and ids are never re-issued (`nextSlotSeq`), since an Assignment points at one. A seat asks nothing of who sits in it: which men and women is a [[Line-up]].
  - `restrictions`: [[Serving Rule]]s, each an OR rule (`anyOf`) about each person or about the team. Its conditions are read against existing data:
    - `requireTag` / `excludeTag` — a **Shepherding Tag** the Person must, or must not, carry.
    - `notTogether` — a **pairwise Relationship Type**: two People joined by it may not fill the same Role on the same Event (no married couple in Kids).
    - `notSameGroup` — a **Group** Relationship Type: no two People from one **Relationship Group** may fill the same Role, so it staffs across the congregation.
    - `sameGroup` — the inverse: everyone filling the Role must share one Relationship Group, so they already know each other. The only **cohesive** rule — it constrains the combination rather than the individual, so the first Person seated is unconstrained and being in **no** group of that Type is disqualifying (unlike `notSameGroup`, where it is harmless).
    - `allowlist` — **only these named People**, for the handful who serve communion or run coffee. A fact about the *Role*, not about the person, which is why it is not a Tag: Shepherding Tags are a pastoral concept, and configuring one Role should not mean editing five Person records. **Absent is not empty** — no rule means everyone, an empty list means nobody and is refused at authoring time. Editor-facing only; nobody is ever told they are on one.
    - A relationship rule may only name a [[Shared Relationship Type]]; one naming an unshared Type is refused rather than left to evaluate to "nobody qualifies".
  - `intensity`: See [[Role intensity]]. Defaults to `1`.
  - `allowsAnotherRole`: whether it leaves the morning free for another Role ([[Role exclusivity]]).
_Avoid_: role config, role override, per-event role

**Serving Rule**:
A rule about who may fill a Role on an Event. All of a Role's rules hold at once; a rule may have **options**, any one of which will do, and each option is a list of **conditions** that must all hold. One level only — no options inside options.
- **About each person** (*who can do it*): tagged, not tagged, a man or a woman, one of these people.
- **About the team** (the people on it together): a **line-up**, at least n tagged, no two from the same group, all from the same group, cannot serve together if related.
- **Across Roles**: the same conditions, each naming the Role it is about — a [[Cross-Role Rule]].
- **Must, or Try to.** A Must rule is never broken by the rota, and an editor who breaks it is warned. A Try rule refuses nobody and warns nobody; the rota keeps it when it can.
_Avoid_: constraint, restriction (the stored field is `restrictions`, but the word for it is rule)

**Line-up**:
How many men and how many women a Role's team is made of on a date — "a man and a woman", "three men and a woman", "one man and one of either". **Unordered**: it never says which seat. How many people a Role needs is a plain number; the line-up is a [[Serving Rule]] about who fills them, and options give "a man and a woman, or two men".
_Avoid_: slot requirement, gender mix, composition

**Role Description**:
What the job actually is, in the editor's own words: *"Arrive by 9:15, put the urns on, and set out the mugs on the side table."* Written on the [[Role Definition]] in the [[Roles Manager]], and read at **every moment somebody meets that Role** — beside the date on their [[Commitment]]s page, on the row waiting for their answer, on the [[Cover]] list, when somebody asks them personally through a [[Trade]], and in both directions of a Trade's picker. A Role's **name is a label**, and a label is not an answer to "what am I meant to do?".

- **One field of plain prose**, never a checklist or a set of steps. The moment it has structure it wants a screen of its own; what is worth having is the sentence the Role's organiser would say if you asked them in the corridor.
- **Capped, and the cap is in the model** rather than in the text box — `/roles` is editor-writable by hand, and a wall of text would run down every Commitments row that shows it.
- **Shown plainly, not behind a "more".** The whole reason it exists is that somebody down for a Role should not have to ask what it involves, and a description you have to open is one you find out about after you needed it. The cap is what keeps that affordable.
- **It earns most where somebody is DECIDING, not reading.** Three of the places it appears are a choice — a place waiting on your answer, a [[Cover]] place you have never done, and picking which Assignment to take or hand over in a [[Trade]]. On the [[Cover]] list it shows on the rows you *cannot* take as well, level with the rest: the reason is already stated once, and hiding what the job is on top of that makes the row less of an answer, not more.
- **Absent and empty are the same thing** — there is nothing to show — so no surface has to tell them apart.
- A [[One-off Role]] has no definition and so has none; its label is all there is. **Liturgical Roles have none either**, and that is not a gap: they are code-defined with no editable definition at all (ADR-0016), and giving one a description would mean giving it a stored definition.
_Avoid_: instructions, notes, job description, role info

**Cross-Role Rule**:
A [[Serving Rule]] whose conditions name Roles — about a **pair** of Roles rather than one, or how several teams are made up together ("the Helpers are a woman and a man and the Leader is a man, or the Helpers are two men and the Leader is a woman") — "the Children's Ministry Leader and the Children's Ministry Helper cannot be from the same Marriage". Neither Role can state it, because neither is the thing being constrained: **the pair is**. So it belongs to the [[Event]] that runs both, which is also the only thing that knows they run together, and it is authored on [[Recurring Events]] rather than in the [[Roles Manager]].

Said in the **same words a Role's own group rule uses** — *must be from the same* / *cannot be from the same* — over the same Group Types (Family, Marriage, or any [[Shared Relationship Type]] of the group kind). An editor who has written one of these once should not have to learn a second phrasing to say it across two Roles.

- **It bites the second seat.** Whoever is placed first has nobody to conflict with; the pair's other Role is what gets refused. That is the answer a person filling the rota by hand reaches, and the [[Warning]] pass checks the finished lineup either way round.
- **It is a rule about the roster**, so it advises an editor and refuses a member, like every other (ADR-0021, ADR-0030).
- **A rule naming one Role twice is refused** — that is the Role's own rule, and two places to look for why somebody was refused is one too many.
- **Dropping a Role from an Event drops the rules naming it.** One left lying about is worse than absent: add the Role back a year later and a rule nobody remembers writing starts refusing people.
- A [[One-off Role]] and a one-off Event have no series, and so have none of these.
_Avoid_: Pair rule, role-to-role constraint, global rule (it belongs to one Event, not to the church)

**Event**:
A dated occurrence that carries **Roles** to be filled. A Sunday **Service** is one **locked, recurring** Event — always present, its liturgical Roles undeletable. Arbitrary Events (introduced with the Calendar, MS-99) can carry Servant Roles too. Fairness is scoped **per Event series**: a Person's serving history for a Role is counted within that recurring Event, not globally, so someone can be overdue for one Event's Role and fresh for another's at the same time.
_Avoid_: Meeting, appointment (use Event); do not conflate with Service (a Service is one kind of Event)

**Kiosk**:
A User on the **Kiosk** account level (`users.accountLevelId` with the `system.kiosk` permission) — a shared, unattended device account, signed in once and left running in a public room to mark [[Attendance]]. Reads like any other signed-in account at the rules layer ([ADR 0041](docs/adr/0041-a-kiosk-account-reads-like-any-signed-in-account.md)); the narrower promise ("only names and who is in which [[Household]]") is a property of its one screen, not of what its credential can technically reach. Every other page in the app refuses it, checked on load like any other permission gate. Never linked to a Person, never appears in the Membership Directory as an account holder.
_Avoid_: Device account, shared account (use Kiosk)

**Attendance**:
A record that a Person was physically present at a particular Event, marked live at a Kiosk. Stored on the Event occurrence (`event_occurrences/{id}/attendance/{personId}`), not on the Person — the reverse of Involvement, and deliberately so ([ADR 0042](docs/adr/0042-attendance-is-written-live-and-lives-on-the-event.md)): there is no plan behind it to confirm, no nightly conversion, just a tap that is true the moment it's made. Distinct from Involvement, which answers "did they serve," not "were they here" — a Person can have either, both, or neither for the same Event. It also feeds the attendance rule: a Visitor marked present on 4 distinct days in two calendar months is moved to Regular Attender ([ADR 0066](docs/adr/0066-the-attendance-rule-advances-a-visitor-to-regular-attender.md)).
_Avoid_: Check-in (already claimed by the "Elder Check-in" Note Type), presence, attendance record (use Attendance)

**Kid**:
A Person marked as a child for foyer name tags — they get a child tag and a matching guardian stub with a [[Pickup Number]], rather than a plain adult tag. Set when a Household is created at the Kiosk, or later by an editor on the Person in the Membership Directory. Distinct from being a child on a [[Family]] (that is kinship). A child at home in a Household record still counts as a Kid at the kiosk so existing directory children get the right tags on day one. **The mark lives on the Person, and the Person has the last word:** a Family's `childIds` is a snapshot of kinship, so it is the answer only for a Person nobody has marked either way. A Person whose Kid box has been ticked or unticked overrides it, everywhere, immediately; otherwise unticking it in the Membership Directory would leave the Kiosk printing a Pickup Number and a guardian stub for somebody who is not a Kid (MS-685).
_Avoid_: Child (use Kid for the tag mark; child stays the Family relation), minor, youth

**Name Tag**:
A 75mm × 50mm label printed at the Kiosk when an Event is marked as needing them. An adult gets one tag with their name. A Kid gets two: their own tag and a guardian stub, both carrying the same Pickup Number. Printed as HTML through the browser and the Zebra driver already on the kiosk machine — nothing extra to install. Attendance is written first; a print failure never undoes it.
_Avoid_: Label, badge, check-in tag

**Pickup Number**:
A short code unique to one Kid at one Event, printed on both the child's Name Tag and the guardian stub so they can be matched at pickup. Generated at the moment they are marked present. A second mark at the same Event reuses the same number; a different Event gets a new one.
_Avoid_: Pickup code (the printed thing is a number-like token, but call it Pickup Number), barcode

**Roles tab**:
The surface that puts named People into a single Event's Roles — every Role that date carries, its slots, each Assignment's state, and the picker that shows who was passed over and why. **One surface, two homes**: it is the Roles section of the Event detail screen, and it is a tab on the service page beside the Order of Service, because the Sunday is staffed every week and its order of service is edited elsewhere. Both mount the same markup and the same behaviour, so they cannot drift.

**It fills Roles; it does not decide which exist.** Which Roles an Event carries belongs to the **Event series** and is set there — deciding it from inside one date would change every date. So on the service page the tab has no way to add or remove a Role, only a way through to where that is decided. **Liturgical Roles are never cards on it**: they are fields on the Service that the printed guide reads, not [[Assignment]]s (ADR-0018 §2). On a Sunday's Event page they are a **Liturgy** section above the cards, set through the same writer as the Order of Service (MS-831); on the service page's own tab they are left to its order tab, which edits them in its own model.
_Avoid_: Roster tab, assignment tab, staffing screen

**Roles Manager**:
The editor+ dashboard card that lists every **Servant Role** as a ledger: its name, what it involves, and the Events it runs in — each a way through to that Event's [[Role Settings]], where who it needs, its rules and its rest are decided ([ADR 0085](docs/adr/0085-a-roles-needs-and-rules-belong-to-the-event.md)). Beside the ledger: the built-in Sunday Roles, and who is a [[Non-server]]. Distinct from the **Roles tab**, which assigns a single date by hand, and from [[Auto-assign]], which drafts a stretch of dates at once.
- **One Roles Manager, opened on both.** The phone opens the same page inside the shell (`?shell=mobile`), where each Role is a card.
_Avoid_: Scheduler page, role admin

**Auto-assign**:
The surface that staffs a **stretch of dates at once** — pick a recurring **Event** and a date range, and [[Fairness]] drafts a lineup for every managed Role on every date in it, which the editor reworks and then accepts (propose-then-approve). Its own screen, reached from the **Calendar**, because it is the one serving surface whose subject is a *run* of dates rather than one of them.
- **It also opens blank.** An editor who already knows who they want gets the same grid with nobody in it, and puts people in from the directory themselves — because a rota you have to undo is worse than no rota, and the long way round to an empty grid was to draft eight dates and then take everybody off them. A [[Blank draft]] is a *draft*, not a second screen: the grid, the drag, the [[Warning]]s and accepting cannot tell one from the other and must never have to. So the choice is made on this screen's setup step, beside the range — [[Recurring Events]] offers a single door, on its Rota tab, that always lands there. The choice is which picture gets drawn **first**, and by the time you are looking at the wrong one it has been drawn.
- What it produces is a **draft**: proposed, not committed. Nothing in it is an [[Assignment]] until the editor accepts, so nothing in it counts as serving or moves anyone's [[Fairness]] numbers.
- It fills **managed** Roles only — those with a [[Role Definition]], whose [[Role Settings]] give the seats and rules a solve can reason about. A [[One-off Role]] on a date in the range is **shown and left empty** for the editor to fill by hand: there is nothing to be fair about and nothing to check a pick against.
- **On a Sunday the liturgy is drafted by hand, and never by [[Fairness]] (MS-831).** Each [[Liturgical Roles (locked)|liturgical Role]] is a row of places a card is dragged onto like any other — Music Helpers can take one more place, and there is one Prayer place per prayer somebody else prays in that Sunday's [[Liturgy Order]] — with the double-booking [[Warning]] on the card. Drafting and redrawing never fill them. What the editor puts there is the draft's, and [[Fairness]] reads it: somebody dragged onto Preacher is busy for that Sunday's Servant Roles. They are [[Place]]s, but liturgical ones: not [[Assignment]]s, and not counted in the draft's places / empty tally. A Sunday whose service record could not be read offers no liturgical places rather than empty ones, and a liturgy write that fails on Accept is named and kept for a retry. Music Helpers go to the Sunday as who came off and who went on, applied to the list as it is stored when the write lands, so a helper somebody else added meanwhile is not lost. Accepting writes the roster **and** each changed Sunday's liturgy onto its `services/{date}` fields — the ones the booklet prints, never an [[Assignment]] (ADR-0018 §2) — and names any Sunday whose liturgy did not save. Changing them needs the Order of Service's own permission; without it they are read-only, with the way there.
- **Accepting an incomplete draft is allowed.** An empty place is a real answer — the editor can leave it and settle it nearer the day.
- **A decline stays in its place.** Somebody who said no is still down for it until somebody takes it ([[Cover]]), so the draft shows them there, marked **declined**, under every keep / replace / leave-out choice, and never counts it as serving. Drafting and filling gaps never draw over it; the editor's own hand may, which takes them off (they are told "no action needed") and asks the new person. Accepting with it standing leaves the decline exactly as it was, quiet or open. It used to read as an empty place, so a draft filled it unasked and accepting one that left it empty deleted the decline and the request for cover with it.
- **The range has no limit.** Past the [[Fairness]] window the later dates are balanced against drafted work rather than real history, which is not worth refusing or warning about: a draft that far out is a sketch, and the answer is to re-draft it nearer the time.
- **Editing one date does not redraw the ones after it.** They were balanced against the date as it was, and they say so; a *re-draft from here* redraws them on request. A table that rearranges itself while it is being reviewed cannot be reviewed — the same reasoning that kept the solve deterministic (ADR-0020 §6).
- **Desktop only.** Unlike the [[Roles Manager]], this screen does not open in the mobile shell. It is a wide grid of dates against Roles, and there is no honest phone reading of it — the phone says so rather than showing a broken one.
- **A draft lives in the browser, never on the server.** It survives a reload and a closed tab, keyed by Event and range, and is re-checked against current people, Roles and dates before it is offered back. It is not an [[Assignment]] and gains no document: the assignment states are three and stay three (ADR-0018).
- **It starts from what people have already said.** Anybody [[Away]] on a date is never seated on it. A solve overrides nothing and never leaves a [[Warning]], so placing somebody who said they would not be there is not a move it may make — unlike the editor's own hand, which may do it and be warned. Leaving somebody [[Out]] is the editor's separate, draft-only move.
- **Not knowing who is away is refused, never guessed.** If the Away read fails, nothing is drafted, re-drafted or gap-filled, and the screen says why; a draft picked back up from the browser reads Away again before it is offered. "Could not read" and "nobody is away" are different answers, and only one may be drafted on. Somebody already holding a place on a date they are away keeps it (ADR-0023 §4), but it is a [[Warning]] on the grid, so the draft cannot be accepted until the editor has looked.
_Avoid_: bulk assign, the scheduler, Future Schedule

**Blank draft** — MS-219:
An [[Auto-assign]] draft nobody solved — the range, every place empty, waiting for the editor's own hand. Identical in every respect to a drafted one except that its empty places **carry no reason**: a reason means the solve tried this place and could not fill it, and "nobody was free" written against a place nobody asked about is a lie the editor would act on. Whoever is already on a date **stays**, under exactly the same keep / replace / leave-out choice a draft offers — emptying a stretch is a separate move that belongs to [[Recurring Events]]. It is only how the **first** picture was drawn, so *re-draft* and *fill the gaps on this date* both still work on it: an editor may start by hand and hand the rest back.
_Avoid_: manual mode, empty draft, hand grid (the surface is Auto-assign either way; "by hand" describes the start)

**Out** (on a draft) — ADR-0023 §5:
Somebody the editor has left out of a stretch of an [[Auto-assign]] draft. **A drafting move, not a claim about the person** — it empties their places on those dates and keeps them out of anything drafted afterwards, and it dies with the draft. Emptying the places and filling them again are opposite answers to the same question ("I will sort this out" against "give me somebody"), so the control asks rather than assuming. Deliberately **separate from [[Away]]**, which is a fact about a Person's diary written on their record: an editor leaving Bob out of one draft is thinking aloud, and thinking aloud must not end up quoted as Bob's own word.
_Avoid_: away, unavailable, absent (on a draft it is Out; on a Person it is [[Away]])

**Displaced**:
Somebody turned out of a place on a draft, waiting to be put somewhere else. A displaced person carries the date **and** the Role they came from, and stays on screen until the editor places them or leaves them out — vanishing them would make the editor rebuild from memory who they just lost.
_Avoid_: orphan, bumped, unassigned

**Swap**:
Two people on a draft trading places — **an editor's move, on an unsaved draft, writing no record.** Not a [[Trade]], which is the congregation's and is a real document. Offered when a card is dropped on a taken place and the card itself came from one: the screen shows the exchange — the other person drawn into the place the card is leaving — before it happens. Holding the card still on the place turns the offer into a [[Displaced]] instead, so both outcomes are the editor's and neither is the app's. Refused, never quietly corrected, when the trade would leave somebody holding two places in the same Role on one date; the offer becomes a displace.
_Avoid_: exchange, switch, shuffle

**Load nudge**:
Weeks of rest owed that an editor adds to somebody by hand, for a claim on their week the church has no record of — a new baby, a parent in hospital, a fortnight abroad. Denominated in the same unit as [[Load]] and the window, so it lands on the burnout line with no second scale to learn. **Not a [[Seeded serve]], and the two must never be merged.** A serve says *they held this Role on this date* and moves both of [[Fairness]]'s dials; a nudge says only *they are carrying more than the record shows* and moves the load gate alone. It belongs to the **draft**, not to the Person: it is what the editor knows while planning this stretch, and it writes no record anybody would later find and wonder about. Never takes a load below zero.
_Avoid_: load override, penalty, handicap, manual load

**Away**:
Somebody an editor has taken off a draft because they will not be there — for one date, or from a date to the end of the range. Their places are emptied and they are kept out of anything drafted afterwards, so it survives a re-draft. Distinct from [[Displaced]]: a displaced person is waiting to be put somewhere, an away person is not there at all. Emptying the places and filling them again are **asked, never assumed** — they are opposite answers to the same question, and either one chosen on the editor's behalf is wrong half the time. Like a [[Load nudge]], it belongs to the draft and writes no record.
_Avoid_: unavailable, blackout, absent, holiday

**Seeded serve**:
An [[Involvement]] an editor typed in rather than one the church lived through, recorded so a Role that launched with no history has something to be fair across. Recorded as a **serve** — a Role and a date — never as a load figure: [[Fairness]] has two dials, and a figure would move load while leaving the solve believing the person had never held the Role. It is a claim about the **past**, so it saves at once rather than waiting for the draft to be accepted, and only a seeded record may be taken back on this screen.
_Avoid_: manual load, load override, starting load

**Permission Level**:
An authenticated User's access tier — the concept formerly called the User **role** (viewer → member → editor → pastoral assistant → elder → admin → super_admin). Renamed to free the word "role" for serving **Roles**; the tier labels are unchanged. **Stored shape:** `users.accountLevelId` (a builtin preset or a custom level id) and `users.permissions` (the saved permission map). Firestore rules, Storage rules, the client session, `rankOf`, and projections such as [[Elder Tag]] and Account Rank all resolve access from that pair only — legacy `users.permissionLevel`, `users.role`, and `pastoralAssistant` grant nothing ([ADR 0077](docs/adr/0077-account-levels-are-presets-over-a-permission-catalog.md), MS-776). Distinct from **Membership Stage** (church relationship) and **Role** (serving). [[Pastoral Assistant]] is one of these tiers. It has an Elder's access and is not counted as an Elder — [ADR 0076](docs/adr/0076-a-pastoral-assistant-is-a-permission-level.md).
_Avoid_: User role, access role (use Permission Level)

**Inactive** (a Person):
An off-Track state, toggled beside the Membership Stage slider. Marking a Person Inactive **removes their spot on the Membership Track** (they carry no Membership Stage while Inactive) and applies the Inactive Membership Tag in place of a stage tag. The Person's record stays **fully visible** — Inactive is *not* archival and does not hide the record; it is reserved for later use such as surfacing stale records that may warrant deletion. Distinct from **Previous Member**, which is a genuine Track stage (someone who was a Member and has since left but is still a tracked relationship). The prior Membership Stage is retained under the hood so that clearing Inactive restores the Person to where they were on the Track. Replaces the old `membership.status: 'inactive'` value; the existing "active people" filters (`status !== 'inactive'`) become "not Inactive."
_Avoid_: Archived, hidden, deleted, dormant

**Non-server** (a Person):
Somebody no rota ever offers a Role to — the youngest children, anyone too frail, anyone in a season of not serving. Held as a field on the Person (`doesNotServe`), **or** by carrying a Shepherding Tag or belonging to a Relationship Group an editor has marked as not serving ([ADR 0086](docs/adr/0086-a-whole-tag-or-group-can-not-serve.md)) — a tag or group covers whoever carries it, now and later. Managed from the [[Roles Manager]], because it is a fact about the **person** rather than about any Role: a Role's `allowlist` answers *who may do this one*, and copying "does none of it" onto every Role is how the two go out of step the next time a Role is added. Absolute, like [[Inactive]] — not a candidate who lost, so there is no reason to show and no [[Warning]] to leave. **Hides nobody**: the name stays everywhere else in Mosaic, which is what separates it from a tag carrying `hidePeople`. It applies to elders and super admins too, since it is not a privacy rule for anyone to see past.
_Avoid_: excluded, blocked, ineligible, banned, exempt

**Away** (a Person, on dates) — ADR-0023:
A stretch of **whole days** a Person has said they will not be there — a holiday, a term off, a weekend at a wedding. A Person may hold several stretches; one date is a stretch of one. Whole days because absence is physical: somebody in Spain on the 14th is in Spain for everything on the 14th, and asking which of the church's gatherings they will miss is asking them to hold the church's calendar in their head to answer a question about their own diary. **Authored by the Person themselves, or by an editor** who was told in the car park.
- **Not the same kind of thing as the other reasons somebody is passed over.** Every other one is a rule the church wrote about its own roster — no two spouses, must carry this tag, kept to a named few — and ADR-0021 lets the editor overrule those because the editor is the final word on the church's own rules. Away is **a fact a Person asserted about their own life**. Overruling it is not judgement, it is disbelief.
- So it is **shown as a reason and remains placeable** (mechanically like any other), but it is **worded as the person's words rather than the system's verdict** — "Sarah said she's away", never "Unavailable". That wording is the safeguard, not the block.
- **Absolute to the machine.** [[Fairness]] and [[Auto-assign]] treat it as a hard no and will not seat somebody over it — the asymmetry is the decision, and it is ADR-0023. They override nothing today — every draft they emit is clean by design — and a program placing somebody who said they are away is indefensible in a way a human knowingly doing it is not.
- Distinct from a [[Non-server]] (does none of it, ever, and is not offered at all) and from declining an [[Assignment]] (an answer about one Event, not a fact about a date).
- **Not a recurring pattern.** "Every third Sunday" is a real thing shift workers live, but it is a shape of availability rather than an absence, and it is deliberately not this.
- **Its own screen, reached from the [[Calendar]]**, on a desktop and on a phone. The **grid is the only input on every size**, and it works in **days**: tap a day to mark it away, tap it again to clear it, press and drag across days to mark a run (or clear one, if the drag starts on an away day). A date field and a calendar competing for the same tap made the common case look like a form. **The calendar is the record** — there is no list of ranges to manage and no button; each tap or drag is saved as it lands, and it is true from that moment. Nothing on it submits, approves or pends. Underneath, the days are still stored as stretches (merged when they touch), because that is what the picker, the solve and auto-assign read; clearing part of one trims or splits it and leaves the rest with its original author.
- **Seen by editors and above, and by the Person themselves — nobody else.** A member has no business knowing who is on holiday, and the dates somebody's house is empty are not directory data: the [[Person]] record is readable by anyone with an account ([ADR 0031](docs/adr/0031-the-directory-asks-for-an-account.md)), so an Away is deliberately kept off it. When this was decided the Person record was readable by the open internet; closing the directory moved the premise one rung and left the conclusion exactly where it was.
- **It carries no reason.** "Away" is the whole of what a rota needs. A *why* is pastoral, and pastoral information has one home in Mosaic — a [[Shepherding Note]], seen by elders. A note here would be a second, thinner-walled place for the same thing.
- **Said before scheduling it is prevention; said after, it is the Person's own to sort out.** Entered ahead of time, nothing ever puts them on those dates and no one does any work. Entered over a place they already hold, it writes nothing to the [[Assignment]] — the roster reports itself with a [[Warning]], because a warning is judged from the roster as it stands and so appears and clears on its own. The Person is told at the moment they enter it that they hold places inside the stretch, since **the expectation is that they find their own replacement** rather than handing the hole to an editor. The editor seeing it is the backstop, not the plan.
_Avoid_: unavailable, blackout, absence, out (use Away)

**Membership Change**:
A Pastoral Record entry that captures a Person's move along the Membership Track (including onto/off of Inactive). Records the previous stage, the new stage, which editor made the change, the source, a timestamp, and an optional Explanation — mirroring Status Change. Generated once per slider move, and also by the two rules that move a Person on their own — authored by "Account sync" or "Attendance rule" with no person ([ADR 0026](docs/adr/0026-the-account-sync-moves-the-stage-not-the-tag.md), [ADR 0066](docs/adr/0066-the-attendance-rule-advances-a-visitor-to-regular-attender.md)). The underlying Membership Tag swap is performed silently and does **not** generate Tag Changes; the Membership Change is the canonical record of the transition, and the Person's membership history is derived from these entries.
_Avoid_: Status Change (that is Shepherding Status), tag change, track change

**Assignment Change**:
A Pastoral Record entry that captures a change to a Person's Elder Assignment — being assigned to an Elder, reassigned to a different Elder, or unassigned. Records the previous Elder, the new Elder, which Elder made the change, the source, a timestamp, and an optional Explanation — mirroring Membership Change and Status Change. Generated once per change, made from the Assigned Elder section of the Shepherding Profile.
_Avoid_: Elder change, reassignment, care change (use Assignment Change)

**Red Flag**:
A Shepherding Tag (not a built-in field) used as the canonical example of elder-defined tagging. No special UI treatment beyond being a tag.
_Avoid_: Alert, priority, built-in status

**Rename** (a Shepherding Tag):
Changing a Shepherding Tag's display name while preserving its identity. Every Person who carried the tag still carries it, every Filtered View still targets it, and every Tag Change already recorded keeps referring to it. Distinct from deleting and recreating a tag, which would strip it from all Persons and lose its history.
_Avoid_: Retitle, relabel, edit tag

**Tag Merge**:
Folding one or more Shepherding Tags (the merged tags) into a single surviving Shepherding Tag. Every Person carrying a merged tag is left carrying the surviving tag instead, the merged tags are deleted, and the surviving tag's own flags are kept. Used to consolidate duplicate or superseded tags. A Merge is directional — the elder chooses which tag survives.
_Avoid_: Combine, collapse, deduplicate

**Tag Hold**:
The span of time a Person has continuously carried a Shepherding Tag: from the Tag Change that most recently added it (with no later removal) to now. Derived from the Pastoral Record, not stored as a field. A tag applied before Tag Changes were recorded has an unknown Tag Hold. When two tags a Person carries are merged, the surviving tag's Tag Hold reflects the earlier of the two applications (the longer hold).
_Avoid_: Tag age, tag duration, held-since

**Hold Duration**:
The length of a Tag Hold, expressed as a human-readable span (e.g. "3 months", "12 days"). The basis of the Hold-Duration filter, which narrows a Filtered View or the People list by how long each Person has held a tag. Each selected filter tag carries its own threshold, set by a slider on the tag chip — a dot on the chip's lower edge that slides from 0 (anyone carrying the tag) up to a year — and its own Hold Direction, which says which side of that threshold to keep.
_Avoid_: Tenure, elapsed time

**Hold Direction**:
Which side of a Hold-Duration threshold the filter keeps: **older** (held at least that long — the default) or **recent** (held less than that long). Set per selected filter tag by tapping the word on the tag chip. Stored as `gte` / `lt`; the words are always derived from the stored value, never saved alongside it, so a Filtered View saved before the words existed still reads as older. A Filtered View that stores no direction means older.
_Avoid_: At-least / less-than as the name of the concept — that is the scrubber tooltip's phrasing, not what the thing is called. (The stored field is `tagHoldCmp` and older code calls the value a `comparator`. Those are identifiers predating this term, not a second name for it.)

**Prayer Request**:
The specific thing a pastoral-prayer subject asks the church to pray about for a given Sunday. Captured against that Sunday's Pastoral Prayer (i.e. attached to the order of service) and, once captured, also recorded as a Shepherding Note of Note Type "Prayer Request" on the subject's Shepherding Profile (generated once, then independent). Three ways in: typed in by an Elder or super admin; supplied by the subject themselves by replying to an automated text message; or written on a page reached through an [[Answer link]] in that text, with no account needed. A subject's own later change on the page may refresh the generated note only while it still holds exactly the text it was generated with — Elder edits always win, and there is never a second generated note ([ADR 0007](docs/adr/0007-prayer-request-one-time-generation.md)). A reaction to one of our texts, which a phone sends as a text of its own (`Loved “Thank you…”`), is not a reply and changes nothing. Visible to Elders, super admins, and a [[Pastoral Assistant]]; an Elder, super admin, or Pastoral Assistant may write one or send the text (MS-594).
_Avoid_: prayer need, prayer ask, prayer text (prayer text belongs to the `prayer` role — praise/confession content led by a person, a different concept)

**Elder Digest**:
A text message sent to everyone carrying the Elder tag once every subject named on a requesting [[Liturgy Element|prayer]] that has the digest opted on has a filled Prayer Request, summarising who is being prayed for, the service date, and each request for that prayer. The opt-in sits on the prayer in the [[Liturgy Orders]] inspector beside Send prayer requests; turning requests on starts with the digest on, matching the older Pastoral Prayer. Sent only when the request that completed that prayer's set arrived as a texted reply **or a page answer through an [[Answer link]]** — if an Elder fills the last one in by hand, no digest goes out, since they are already seeing the requests. Its purpose is to surface requests that no Elder was watching for. A [[Pastoral Assistant]] does not carry the Elder Tag and is not sent the digest.
_Avoid_: elder alert, prayer summary, notification (unqualified)

**Answer link**:
A personal, single-purpose, expiring link that lets somebody with no Mosaic account answer one thing through one closed server door ([ADR 0067](docs/adr/0067-an-answer-link-is-a-personal-expiring-door.md)). URL shape `/a/<token>`. The token is 128 bits of randomness in base58, minted server-side only when a text that needs an answer is sent, and stored as a SHA-256 hash — the raw token is never kept. A link names one purpose, one Person, and one thing; the server takes those off the link document, never from the caller. It has no state beyond its expiry — whether it can still do anything is read from the thing it points at, every call. Two purposes: `prayer_request` (MS-247), and `trade_invitation` (MS-249), where the Person a Trade invites takes the place or says no, and nothing else. A forwarded link hands over only what that one link can do.
- **Not a Firestore rule opened to signed-out visitors** ([ADR 0031](docs/adr/0031-the-directory-asks-for-an-account.md)). The signed-out path is one callable, `answerLink`, the same v2 `onCall` shape as `publicForm` ([ADR 0051](docs/adr/0051-a-public-form-is-served-and-answered-through-one-closed-door.md)). `firestore.rules` stays shut on `answer_links`.
- **It does not rely on App Check.** Rate limits hold the door: 10 saves an hour per link, 30 unknown lookups an hour per hashed address. Unknown and expired tokens get the same closed message.
- **Expiry is per purpose, with a 21-day hard cap.** For a Prayer Request the purpose supplies the end of the service date in church-local time.
_Avoid_: magic link, signed URL, public token, form link (that is a public form's `/f/<token>`)

**Baptism Candidate**:
A Person who is baptized at a Service. A Service with `hasBaptism: true` carries a list of Baptism Candidates (Person references), replacing the former free-text baptism value. Being recorded as a Baptism Candidate sets that Person's `baptismDate` to the Service date. A candidate need not pre-exist as a Person — naming a new one creates the Person record.
_Avoid_: Baptizee, baptism name, candidate (unqualified)

## Service Guide Template System

> **Being succeeded by [[Printable]]s (MS-359).** Both service-guide systems stay in production until a Sunday guide has been printed from a Printable and handed out; MS-401 carries the gate and the removal. Nothing below is changed by the Printables work.

**Page Template**:
A reusable definition of a single printable page, authored by an editor in the Page Library. Consists of user-written HTML/CSS (optionally inheriting a Style Preset) with embedded Components. Pages are composed into Service Guide Templates. The current special pages (title page, hymn sheet, pastoral prayer, Mosaic Kids, announcements, sermon notes, the Order of Service list) are reborn as developer-seeded Page Templates rather than hardcoded element types.
_Avoid_: Page type, element, layout

**Component**:
A developer-authored preset embedded in a Page Template via a custom HTML tag. Every Component is ultimately informed by a person; the distinction that matters is **which party informs it, on which surface** — because two parties produce a Service Guide (Party 1 builds the Order of Service; Party 2 assembles and prints the guide). So a Component is either a **Builder Component** (informed on the Order of Service editor) or a **Generator Component** (informed on the Service Guide generator). All Components ship with the application — editors place them but do not author them. Casual synonym: "dynamic component." Components are placed as **hyphenated custom tags** (e.g. `<oos-list>`, `<input-text>`, `<hymn-sheet>`, `<preaching-schedule>`) — the hyphen is required so the engine can find them without a full HTML parser. One Component (`hymn-sheet`) is **multi-page**: on a Page Template marked `emitsPages: 'component'` it emits its own ordered list of physical pages.
_Avoid_: Bound Component, Input Component (both superseded by Builder/Generator Component), Service Element (that is a liturgy sub-element), widget, control

**Order of Service value Component**:
A family of fine-grained **Builder Components** that each render exactly **one** liturgy value — a single hymn name (`<hymn-1>`, `<hymn-preparatory>`…), one scripture reference (`<ref-call-to-worship>`, `<ref-sermon>`…), or one service role (`<preacher-name>`…). They let an editor lay out the Order of Service page **by hand** — static labels typed as page HTML on the left, these value tags dropped in on the right — instead of relying on the single `<oos-list>` master Component. This works without a template loop because the liturgy is a **fixed, named set of slots**, not a variable list; a tag's **presence on a page is itself the request** to the Order of Service editor, and structural variation between Sundays (a missing hymn, a baptism) is expressed as a **different Page/Template**, never a conditional inside one page. `<oos-list>` is kept as a one-drop convenience. Introduced with the designed booklet ([ADR 0008](docs/adr/0008-service-guide-template-system.md) implementation notes; the loop question is discussed there).
_Avoid_: liturgy field tag, OOS row component

**Builder Component**:
A Component informed on the Order of Service editor by Party 1. Two presence kinds: a **static** Builder Component is prompted on every week regardless of template (the legacy Order of Service editor *is* exactly this fixed prompt set — service leader, hymns, preacher, theme…); a **non-static** Builder Component is prompted **only when the selected Service Guide Template requests it** (e.g. **Baptism** candidates, or a **Congregational prayer** when a member leads in the pastor's absence). A Builder Component may be **prompted** (the user types the value directly) or **derived** (the user types a *key* — a hymn name, an ESV reference — and the Component populates richer content from it, e.g. sheet-music images or verse text); either way the Order of Service editor is its source. ⚠ The static/non-static split is history: since [ADR 0080](docs/adr/0080-liturgy-orders.md) the Order of Service editor prompts exactly the [[Liturgy Element]]s of the Sunday's [[Liturgy Order]], whatever template the guide uses.
_Avoid_: Bound Component, liturgy field

**Generator Component**:
A Component informed on the Service Guide generator by Party 2 — the weekly fill-in-the-blanks the person assembling the printed guide supplies (e.g. the Pastoral Prayer's **Nation** and **Capital**). Always prompted (it has no derived form).
_Avoid_: Input Component, manual component

**Entry Field**:
The per-week input a Component declares so a person can inform it — a hymn name or ESV reference for a derived Builder Component, the candidate list for a Baptism, the Nation/Capital for a Generator Component. Which surface an Entry Field appears on is fixed by its Component: Generator Components surface on the Service Guide generator; Builder Components surface on the Order of Service editor, and non-static ones only when the chosen Service Guide Template requests them.
_Avoid_: Custom field, blank, prompt

**Page Library**:
The collection of all Page Templates available to compose into Service Guide Templates.
_Avoid_: Template library, page store

**Style Preset**:
A reusable stylesheet (master CSS) that a Page Template can inherit application-wide styling from. Editors author Style Presets; a Page Template chooses which one to inherit.
_Avoid_: Theme, master CSS (use only as descriptive prose)

**Service Guide Template**:
An ordered, counted selection of Page Templates from the Page Library that defines the structure of a Service Guide. Each entry is a **page placement** — `{ pageTemplateId, role, params }` — so the same Page Template can appear several times bound to different data: the single Hymn page is placed once per liturgy slot, each placement's `params.field` naming the slot (e.g. `hymn1`). Specifies page order, repetition, and which placement is the Filler Page (`role: 'filler'`). Because a template fixes which Components its pages contain, it also fixes which **non-static Builder Components** the Order of Service editor prompts that week — e.g. a template whose pages include the baptism component prompts Party 1 for Baptism candidates. This is why distinct templates exist for the combinations of non-static components (e.g. {with, without} Baptism × {pastoral, congregational} prayer). One Service Guide Template is the church-wide default; any week's Service Guide generator can override it for that week only. Stored in `guide_templates`. ⚠ Since [ADR 0080](docs/adr/0080-liturgy-orders.md) a template no longer decides what the Order of Service editor asks for — the Sunday's [[Liturgy Order]] does.
_Avoid_: SG Template (use only as shorthand), guide layout

**Filler Page**:
The Page Template placement within a Service Guide Template designated to expand or contract in count to balance the booklet. It keeps at least one page and **auto-sizes the booklet to the next multiple of 4**: the booklet is the smallest multiple of 4 that holds every real page plus at least one filler, never below a floor (default 16). Extra content — e.g. a multi-page hymn — simply bumps the booklet up by four; it never overflows or drops content (the old "warn past target" behaviour was replaced, and the manual target-page control retired). For the designed booklet the Filler is the **blank continuation Sermon Notes page** (the "Main Idea of the Sermon" notes page is a separate, non-filler page so it always appears exactly once).
_Avoid_: Padding page, blank page, spacer, target page count

**Service Guide Manager**:
The editor+ authoring surface (`service-guide-manager.html`) for the Page Library, Style Presets, and Service Guide Templates. Carries the authoring guardrails — live validation, preview-before-save, and "reset to seeded default."
_Avoid_: Template editor (ambiguous), admin page

**Order of Service editor**:
The structured liturgy surface (`service-builder.html`) launched from [[Services]]. The editor fills it out **first**: preacher/hymn/person pickers and the Service Theme. It is the **first source** — the canonical structured Service that **Builder Components** are informed from. Its header's **Liturgy order** select is where this Sunday's [[Liturgy Order]] is chosen, with a manage button beside it through to the [[Liturgy Orders page]]; the rows below are that order's [[Liturgy Element]]s, in its order, and the progress is the same tally the home card shows: the theme, the key verse, the three leaders, then each element the order asks for. Choosing an order carries comparable filled elements onto the new one. The same element id stays. A slot with nothing comparable stays empty. What does not fit is a [[Liturgy leftover]] until an editor discards it. The Word import at the top of [[Services]] uses that same translation, so a bulletin does not have to be labeled in the old static shape. An editor composes that order here from the five kinds: drag a kind in, add it, or rearrange the rows. The gesture writes the shared [[Liturgy Order]] — which placements, in what sequence — and the page names the order, because every Sunday that follows it sees the change. It does not copy the order onto the Sunday and it does not start a per-Sunday list. The same moves are on the move-up and move-down buttons. A hymn and a scripture reading are filled on this Sunday. A prayer, a person event, and other are named on the [[Liturgy Orders page]], where a prayer's requests are set up ([ADR 0080](docs/adr/0080-liturgy-orders.md)). There is no legacy toggle and no "Include Baptism?" checkbox: baptism is the person event whose Sunday value is the candidates, and `hasBaptism` follows whether this Sunday's order carries it and somebody is on it. The week's Service Guide Template is picked on the [[Service Guide generator]]. The same page has a **Files** tab for that Sunday: the Printables linked to the Sunday Service, opened **from this date** or **before this date**, and the PDF snapshots filed on that date. It also has an **Announcements** tab: typed announcements for that Sunday, and the printed announcements from every public and members event — not only the Sunday Service — whose dates fall in that Sunday's window. Those printed words stay on the event. Beside them, a **Past Sundays** panel lists what was typed on earlier Sundays, newest first, a few weeks at a time; an editor copies one (or a whole Sunday's) into this Sunday's typed list, and it is kept only once this Sunday is saved. Printed event announcements are not offered there: they already reappear on their own.

**It steps Sunday to Sunday.** Arrows beside the date open the next or previous Sunday without going back to [[Services]] — the guide party works forward through weeks nobody has touched yet, so an untouched Sunday is a destination, not something to skip. The far ends (the project's first Sunday, two years out) grey the arrow rather than failing quietly. Stepping leaves **no trail**: the `‹ Services` link is the way out and one press of the browser's back means the same thing, never *undo my last arrow*. The phone gets the same two arrows — the app shell draws its own header there, and the page's arrow group is moved into it rather than drawn twice — and, for the first time, the date they sit beside, which that header had never shown.
_Avoid_: OOS Editor (ambiguous — historically pointed at the generator), Order of Service Builder, builder

**Service Guide generator**:
The weekly surface the editor fills out **second**, after the Order of Service editor, to produce the printable Service Guide. It is the **second source** — it prompts for the snapshot's Entry Fields (the manual fill-in-the-blanks the Input Components declare), renders the live booklet, and prints. It is `service-guide-editor.html`, driven by the week's Service Guide Template, which is picked here. The **legacy generator** (`service-guide.html`, the old hardcoded eight-page system) is no longer a destination: nothing links to it and "Generate Service Guide" always comes here. A week whose guide predates the template system (no `format: 'v2'`) is offered a rebuild on the template system ([ADR 0080](docs/adr/0080-liturgy-orders.md)).
_Avoid_: OOS Editor, Service Guide Editor, guide builder

## Core Entities

### Person
An individual whose involvement with the church is tracked. This is the primary container for all data related to a church member or affiliate.
- **Fields**:
  - `name`: Full name — the one name every screen reads. When it was entered as a first name, a last name, and an optional suffix, this is those parts in that order, skipping a blank. A person entered before that, or a person with no last name, still has this field and is not refused for the missing part ([ADR 0069](docs/adr/0069-a-persons-name-is-entered-in-parts.md)).
  - `nameParts`: Present when the name was entered in parts, or when an existing full name was taken apart because the parts say that same name. Holds the first name, the last name, the suffix, and whether the person has no last name, so the blanks can be reopened and a Household can be told the last name. Not a second name. Absent when the name could not be taken apart that way ([ADR 0069](docs/adr/0069-a-persons-name-is-entered-in-parts.md), [ADR 0074](docs/adr/0074-an-unsplit-name-is-taken-apart-only-when-the-parts-say-the-same-name.md)).
  - `totalInvolvements`: Total count of involvement records.
  - `contact`: (Nested Object) Contact information.
    - `email`: Email address.
    - `phone`: Phone number.
    - `address`: Physical or mailing address.
  - `sex`: Gender of the person ('male' or 'female').
  - `membership`: (Nested Object) Status and church relationship.
    - `status`: 'member', 'regular_attender', 'visitor', or 'inactive'.
    - `joinedAt`: Date they became a member.
  - `lastPastoralPrayerDate`: The newest date (YYYY-MM-DD) in this person's `pastoral_prayer_history`, denormalised so the prayer rotation can rank everybody without opening a subcollection each. A **cache, never the record** — the history is the record, and anything holding the history reads that instead (ADR-0022). A Sunday still ahead counts: being booked is already a commitment to pray for that person, so it must stop the rotation offering them. `null` means never prayed for; the legacy `'0000-00-00'` is normalised away on read.
  - `lastNoteAt`: The `createdAt` of this person's newest [[Shepherding Note]], denormalised so the People list (web + phone) can show and sort last-note dates without a notes collection-group. A **cache, never the record** — the notes are the record. Written on note create (set to now) and on note delete (recomputed from remaining notes; cleared to `null` when none remain). Absent or `null` means never noted.
  - `baptismDate`: The date (YYYY-MM-DD) this person was baptized, derived from the Service at which they were a Baptism Candidate. Absent if they have not been recorded as baptized.
  - `createdAt`: Timestamp when the record was created.
  - `updatedAt`: Timestamp of the last modification.
- **Sub-collections**:
  - `involvement`: Records of active participation in services (e.g., preaching, leading).
  - `pastoral_prayer_history`: Records of when the person was the subject of the pastoral prayer — one doc per Sunday, whose **doc ID is the service date**. That ID is how a save addresses the record it means to remove, so anything copying these records (a merge, a schedule shift) carries it across rather than reissuing it (ADR-0022).

### Service
A liturgical event (usually a Sunday service), identified by its date (YYYY-MM-DD).
- **Fields**:
  - `liturgyOrderId`: The [[Liturgy Order]] this Sunday follows. Absent means Standard, and so does an id whose order has since been deleted.
  - `liturgy.<elementId>`: The value of each [[Liturgy Element]], in that kind's shape. Switching orders moves a comparable value onto the new order's element and clears it on the old id. A value under an id this switch did not touch stays.
  - `liturgyLeftovers`: Filled elements, or bulletin lines, that did not fit the order this Sunday follows now. Each is `{ sourceId, kind, name, value, note, carriedBy, text }`. Shown in the leftover drawer and returned by the Order of Service read as `leftovers`. Discarding one removes it. The next switch offers what is still here.
  - `notes.<elementId>`: The per-slot note, for an element whose note is on.
  - `carriedBy.<elementId>`: Who carries an element, `{ id, name }`. On a prayer the order allows someone other than the service leader to pray, the field is present only once a prayer leader is added: unset while nobody is named, set when a person is. Absent, the service leader prays it and the tally leaves it out. Also still read when a Sunday from before the five kinds names who carried an element. A person event's person is the element's own value.
  - `isIrregular`, `irregularElements`: An Irregular Service from before Liturgy Orders. Still read and shown, read-only, under the Order of Service; nothing creates a new one ([ADR 0080](docs/adr/0080-liturgy-orders.md)). Until that Sunday is given a `liturgyOrderId`, the home tally does not score it — it is not a blank Standard — and the editor's progress says Custom order.
  - `serviceLeader`: Reference to a Person (historically a string).
  - `preacher`: Reference to a Person (historically a string).
  - `musicLeader`: Reference to a Person (historically a string).
  - `musicHelpers`: An ordered list of Person references who accompany the Music Leader (the Worship Helpers for this Service).
  ... (other liturgy fields)

### Service Guide
The printed document (output) handed to congregants. It is a persistent entity linked to a Service.
- **Components**: Includes the OOS plus "Guide-only" content:
  - **Title Page**: Date, theme, and key verse.
  - **Pastoral Prayer**: Specific prayer text/scripture for the week.
  - **Notes Pages**: Guided sections for sermon notes.
  - **Announcements**: Upcoming events and weekly schedule.
  - **Music Sheets**: Canonical hymns rendered as sheet music.
  - **Mosaic Kids**: Parent discussion and lesson details.
- **Persistence**: Configuration (element order, custom text, visibility) is stored in Firestore.
- **Editing**: Managed via a Split-View Editor with a Draggable Table of Contents and Live Preview.

### Order of Service (OOS)
The sequence of liturgical elements for a specific Service. 
- **Source**: The Sunday's [[Liturgy Order]] walked element by element, each reading `liturgy.<elementId>`. An Irregular Service from before Liturgy Orders also shows its own `irregularElements`, read-only.
- **Purpose**: Defines the sequence of events for the Sunday gathering. It is a core part of the Service Guide.

### Primitive
Historical. Older elements stored one of four shapes — **song**, **scripture**, **text**, **people** — and a reader still derives that shape from the element's kind so a Sunday and a printable already bound to it keep resolving. The word for an element now is its kind.
_Avoid_: type (the old Irregular word), field type

### Liturgy Element
One of five kinds, hardcoded. A [[Liturgy Order]] is a sequence of placements of those kinds. The same kind can be placed more than once, and each placement has a stable `id` that Sundays, notes, [[Element authorship]] and Printable bindings hold.

- **Hymn.** A hymn chosen on the Sunday, `{ id, name }`, through the hymn picker. It takes no name on the order.
- **Scripture.** A name on the order, and a reference chosen on the Sunday through the reference picker.
- **Prayer.** A name on the order. The order can say it sends prayer requests: one line per person, each a man, a woman, or anyone, and the days ahead they are told by text or push, as a list. An empty list sends nothing on its own. The message and the response are written on that prayer. Blank uses the built-in wording, and a value already saved in `app_config/prayer_request_sms` still fills a blank. A requesting prayer can also opt into an [[Elder Digest]] when all of its requests are in. On the Sunday each line is chosen from the members, longest since their last prayer request first, in that row's panel, filtered to that line, and the request text sits under them with Send Now and the scheduled text dates from those days. The order can also say the prayer can be prayed by someone other than the service leader. When it does, the Sunday may name that person in the same panel, kept at `carriedBy.<id>`. Until a prayer leader is added, the service leader prays it and the Sunday is not short a person. An added prayer leader with nobody named yet is unfinished. When the order does not allow it, that prayer has no person to name, and the service leader prays it. Requesting prayers on the order are the only path for who is prayed for, the ask texts, and the Elder Digest — the older `prayerMale` / `prayerFemale` / `prayerLabel` fields are no longer read or edited.
- **Person Event.** A name on the order, and one person on the Sunday through the person picker. Baptism (`baptism`) is the one whose Sunday value is the candidates list ([ADR 0006](docs/adr/0006-baptism-candidates-as-person-references.md)). A Person Event an editor names "Baptism" is still one person; the baptism is placed from its own **Baptism** tile on the Liturgy Orders page, which keeps the id `baptism` and can go on an order once.
- **Other.** A name on the order, and nothing on the Sunday. A printable order-of-service row still prints the name.

Each placement has a note toggle. When it is on, the note is `notes.<id>`, the same note an order of service already attaches. Printables read these placements: the Sunday value is the id, and the facts the Liturgy Order sets on that placement are `id.name`, `id.message`, `id.response`, plus `id.carriedBy` and `id.note` when the order toggles those on. A prayer with request lines also exposes `id.person.0`, `id.message.0`, `id.response.0` (and so on) — one person and that line's filled message and response, never a joined list. The drawer's A Sunday walk follows the order, one group per placement. There is no separate Prayer heading field — that title is the prayer element's name on the order. The five kinds are code. Placements live on the order. An older `liturgy_elements` document is still read and joined, and the next save of the orders deletes it. ⚠ Not the service leader, preacher, or music leader — those stay fields on the Service, and every Sunday has them whatever its order. People prayed for live on requesting [[Liturgy Element|prayer]] slots of that Sunday's order.
_Avoid_: slot (fine in prose), Service Element (the Irregular word), Element alone (that is the Printables word for a box on a page), Component (the Service Guide Template word)

### Liturgy catalog
A church's own [[Liturgy Order]]s and the [[Liturgy Element]]s they place, read as one (`LiturgyOrderStore.loadCatalog`). It is what says which prayers a Sunday has, and so which prayer places it offers; without it a reader falls back to Standard, which has none.

### Liturgy Order
A named sequence of [[Liturgy Element]] placements — the shape a kind of Sunday follows. A congregation has as many as it needs (a communion Sunday, a baptism Sunday, Advent), and a Sunday names one with `liturgyOrderId`. **Standard** (`standard`) is the seeded one, the fourteen placements every Sunday had before, under their old ids; it is what a Sunday with no order reads as, and the one order that cannot be deleted. Stored in `liturgy_orders`, each order holding its placements; editor writes, anybody reads, like `guide_templates`. `elementIds` is that same sequence, kept so an older reader still walks it. An optional **`printableId`** names the [[Printable]] that order uses as its Service Guide: the Service Guide button on the Order of Service and the Service Calendar opens that Printable's fill-in view as of the Sunday, and stays greyed out when none is linked. The link is set on the [[Liturgy Orders page]] and saves with the order draft. Changing the combination or the sequence changes it for every Sunday that follows it. That happens only on the [[Liturgy Orders page]], which keeps a draft until Save. The Order of Service shows the order already locked and fills its values. A placement with nothing to fill on that Sunday does not open.
_Avoid_: template (the guide's word), Order of Service (that is one Sunday's filled-in result), service type

### Liturgy leftover
A filled [[Liturgy Element]], or a line from an imported bulletin, that has no comparable place in the [[Liturgy Order]] this Sunday follows now. Kept on the Sunday as `liturgyLeftovers` and listed on the Order of Service until an editor discards it. Switching orders again offers leftovers as something to place. Discarding one removes it.
_Avoid_: orphan, unmatched slot

### Liturgy Orders page
`liturgy-orders.html`, where an editor places the five kinds into a [[Liturgy Order]], names the ones that take a name — a scripture, a prayer, a person event, and other — and sets a prayer's people one line at a time, the days those people are told, the message and the response, and whether someone other than the service leader prays it. That card replaces the prayer-request messages that used to be edited on the admin dashboard. The kinds are a panel to the left of the order, with a **Baptism** tile after them that places the baptism itself (greyed out once the order has it). Which order is open is a dropdown above its list, and a plus beside that dropdown makes a new empty order. Dragging a kind's row in, or Add, places a new instance. Rows already in the order move by the grip or with the move-up and move-down buttons. Each open order can also **link one Printable** as its Service Guide (or clear that link); the choice waits for Save with the rest of the draft. Reached from the Order of Service's manage button (it comes back to that Sunday) and from the Services table's **Manage orders**. A **shared definition**, so it holds a draft and writes it with **Save**; **Discard** throws the draft away. It does not autosave.
_Avoid_: order editor, liturgy settings

### Service Element (Irregular Only)
A sub-element of an Irregular Service's liturgy. (Distinct from a **Component**, which belongs to the Service Guide Template System, and from a [[Liturgy Element]], which is the congregation's.) ⚠ Historical since [ADR 0080](docs/adr/0080-liturgy-orders.md): an old Irregular Service is read and shown, read-only, as `irregularElements`; the variation it existed for is now a [[Liturgy Order]].
- **Fields**:
  - `key`: The label for the element (e.g., "Preacher", "Historic Confession").
  - `value`: The content or Person reference.
  - `type`: 'person', 'text', or 'hymn' (to determine the editor UI).
- **Syncing**: If `key` matches a **Canonical Role** or **Liturgy Field**, it syncs with the standard `Service` fields.

### Hymn
A hymn in the church's book: the catalog entry people open on the Hymns page. Distinct from a [[Hymn Entry]], which is one Sunday's choice of a hymn. A Hymn has a title, who wrote the words, who wrote the music, an attribution, tags, and one or more [[Version]]s.
_Avoid_: song, tune (a tune is one [[Version]])

### Version
One named way of singing a [[Hymn]], with its own sheet-music pages in order. A Hymn may have several. The order they are kept in is the order an editor arranged, and that order is not what decides which one prints.
_Avoid_: arrangement, variation

### Default version
The one [[Version]] of a [[Hymn]] that prints. Exactly one. An editor marks it with a star. A Hymn that has never been starred still prints its first Version — that is what the book already did. A Sunday does not pick a version of its own; it names a Hymn, and the default is the sheets. ([ADR 0073](docs/adr/0073-a-hymn-has-one-default-version.md))
_Avoid_: primary version, preferred sheet

### Hymn Entry
A hymn selection within a Service's liturgy — not the [[Hymn]] in the book, but this Sunday's choice of one.
- **States**:
  - **Canonical**: Linked to a document in the `hymns` collection (has a valid `id`). This is the preferred state as it enables music sheet generation.
  - **Literal**: An unlinked name (has a `name` but `id` is null). These typically arise from docx imports where a match wasn't found. They must be resolved (linked to a Canonical hymn) to enable full functionality.

### Involvement
A record that a Person **did serve** in a specific Role at an Event. The single serve log — there is no separate one (ADR-0016). It records the past: an Involvement is never written for an Event that has not happened yet (ADR-0018 for Servant Roles, ADR-0019 for the liturgy).
- **Fields**:
  - `serviceDate`: The date of the event (YYYY-MM-DD).
  - `type`: The Role slug (see Roles). **Role-open**: any slug is accepted, so a new Servant Role needs no schema change.
  - `seriesId`: The **Event series** this serve belonged to (e.g. `sunday_service`). Fairness is counted per series, so this is what lets a Person read as overdue for one Event and fresh for another.
  - `metadata`: Optional extra data (e.g., prayer type, prayer text; the label of a [[One-off Role]]).
- A record written before `seriesId` existed **reads as** the Sunday Service (`EventsCore.seriesIdOf`). Without that fallback every historic serve would drop out of fairness the moment the field appeared. `scripts/backfill-involvement-series.js` makes it explicit, because a Firestore query cannot fall back.
- **An [[Assignment]] is not an Involvement.** The Assignment is the plan and is mutable; the Involvement is the fact and is written only once the date has passed. Only a **Confirmed** Assignment converts automatically.
- **The two families convert on different terms** (ADR-0019). A Servant Role's Assignment needs a **Confirmed** state, because somebody had to say yes and silence is never read as one. A **liturgical Role has no state** — it is a field on the Service, not a record of a conversation — so it converts **unconditionally** and raises no "did they serve?" question: being on the printed booklet is the commitment. Corrections use the manual Involvement add/delete on the Person's record.

## Roles
A Role is a type of participation assigned on an Event and recorded as Involvement. Two families (ADR-0016) — `RolesCore.allRoles()` composes them into the one list every surface renders.

### Liturgical Roles (locked)
Code-defined in `RolesCore.LITURGICAL_ROLES`, undeletable and uneditable, and still wired into the Service entity and the Service Guide. They have **no** editable definition and are **not** stored in `/roles` — storing copies would create a second source of truth and, since `/roles` is editor-writable, would make "locked" Roles editable. (`RolesCore.allRoles` refuses a stored definition carrying a liturgical slug, and the Roles Manager quarantines any that appears rather than rendering it.)
- **The one tunable thing about them is [[Role intensity]]**, which is a fairness weight and not part of the definition — preparing a sermon and reading a prayer are not the same work, and a church has to be able to say so. It lives in a `liturgicalIntensity` map on the [[Event series]] document, never in `/roles`, so the invariant above holds. A slug absent from the map reads as the default `1`.
- They are **exclusive** ([[Role exclusivity]]) and hold no toggle: you cannot preach and run the sound desk. The exceptions, between two liturgical Roles only, are Prayer and Service Leader with Preacher (below).
- **Two exceptions between them (MS-830).** Leading a prayer on top of preaching or leading the service is normal, so a prayer leader who also holds another liturgical Role is not warned about. Leading the service you also preach at is normal too, so Service Leader with Preacher is not warned about (2026-12-08). Any other two liturgical Roles on one Person are, and every liturgical Role still clashes with a Servant Role: you cannot be at the sound desk and at the lectern at once.
- `service_leader`: The primary facilitator of the service.
- `preacher`: The person delivering the sermon.
- `worship_leader`: The person leading the musical worship. Surfaces in the UI as the "Music Leader."
- `worship_helper`: A person who accompanies the Music Leader (e.g. an accompanist or additional musician). A Service may have several. Surfaces in the UI as a "Music Helper." Distinct from `worship_leader` so helpers are separable in participation history and analytics.
- `prayer`: The person leading a specific prayer (praise or confession).

**`sermonette` used to be one of these and no longer is** ([ADR 0033](docs/adr/0033-a-sermonette-is-an-event-not-a-liturgical-role.md)). A sermonette is a shorter message given at a members meeting — a different gathering on a different day — so modelling it as a field on the Sunday Service meant recording it against a Sunday it did not happen on. It is now an [[Event]] with a [[Servant Role]] like every other non-Sunday serving. Involvement already written under the slug stays; the slug itself is deliberately free, so a Servant Role named "Sermonette" inherits that history rather than starting from nothing.

Related, but not Roles in the registry:
- `baptism`: A liturgical event marked by `hasBaptism: true`. The people being baptized are the Service's Baptism Candidates. Displayed as a read-only badge in the calendar views.
- `pastoral_prayer`: The person being prayed for in the weekly pastoral prayer (subject). Note: These are tracked in the `pastoral_prayer_history` collection, not the `involvement` collection.

### Role Definition (a Servant Role, editable)
The stored specification of a Servant Role, authored in the Roles Manager. Lives in the `roles` collection; editor-writable.
- **Fields**:
  - `name`: What the church calls it ("Kids Ministry").
  - `slug`: Derived from the name **once, at creation**, then fixed. Renaming the Role must not change the slug, or the Involvement already written under the old one would be orphaned. May not take a liturgical slug.
  - `family`: Always `servant`. A stored definition claiming `liturgical` is rejected — it would forge an undeletable Role.
  - Who it needs, who may fill it and its rest are **not** here: they are each Event's [[Role Settings]] (ADR 0085). A Role stored before still carries old copies until they are stripped, and nothing reads them.
  - `allowsAnotherRole`: See [[Role exclusivity]]. Absent or `false` means exclusive, which is the default.
  - **A Relationship Group's leader counts as being in the group** for every serving rule. The leader is deliberately *not* inside `memberIds` (ADR-0014 §5), so the plain reading of the roster is wrong here — `RolesCore.inGroup` is the check to use.
- Eligibility (`RolesCore.candidatesFor`) returns every candidate with a **reason** when ineligible, never a silent omission — the Roles tab and auto-assign both have to explain who they passed over. An **Inactive** Person is never proposed; their Involvement history is untouched.

### Role intensity
**How much rest a Role owes the person who does it, measured in weeks.** Sound is `1` — someone can do it every week and stay fresh. Setup/teardown is `4` — a month before they should be asked again. Coffee is `1.25`: nearly every week, with the occasional break.

- A float, **at least 0**, defaulting to **1**. Every Role has one, including [[One-off Role]]s (set on the Event, not in the Roles Manager, since a one-off has no stored definition).
- **`0` means the job is free.** It is still serving, it still writes [[Involvement]], and it still moves the person's recency for that Role — it simply costs them nothing and never makes them look busy. For greeting at the door, or a job somebody actively wants, that is the honest number.
- Intensity is what makes different jobs comparable: it is the exchange rate between "sound every week" and "setup once a month". Without it, [[Fairness]] counts a morning of hauling tables as one job and a morning at the sound desk as one job, which is the thing every rota gets wrong.
- **Where it is stored depends on the family.** A [[Role Definition]] keeps its own. A [[Liturgical Role]] has no stored definition and may never have one, so its intensity lives in a `liturgicalIntensity` map on the [[Event series]]. A [[One-off Role]] keeps its own on the Event.

### Role exclusivity
Whether doing a Role uses up your morning. **Exclusive is the default and the assumption**: filling a Role means you fill no other at that Event. A Role whose `allowsAnotherRole` is checked does not tie you down — you can hold it *and* one other Role, provided that one is also permissive.

- A person may hold **at most two** Roles at one Event, and only when **every** Role they hold permits it. Holding any exclusive Role means holding nothing else, because that Role itself says so.
- Set in the Roles Manager for a [[Role Definition]]; set on the Event itself for a [[One-off Role]], which has no stored definition to hang it on. [[Liturgical Roles (locked)]] are always exclusive and offer no toggle.
- **Distinct from [[Role intensity]], and the two are easy to confuse.** Intensity says *this job tires you out*; exclusivity says *this job occupies you*. Greeting at the door is plausibly neither. Sound is plausibly intensity `1` but exclusive — easy work, but you are stuck at the desk all morning.
- [[Fairness]] never proposes a roster that breaks it. An editor may, and gets a [[Warning]] rather than a refusal (ADR-0021).
- A member taking [[Cover]] or settling a [[Trade]] is judged by each Role's **own** setting, read through the Event — the same answer the editor's picker gives. A same-morning [[Trade]] is not a clash: each person gives up the place the other takes, so neither ends up holding two.

### Fairness
How the app decides who should fill a Role, so that nobody has to remember who did it last time and the same few people do not carry everything. Counted **per [[Event series]]** — someone can be overdue for Sunday setup and fresh for a midweek Role at the same time (ADR-0016 §5, ADR-0020).

**It solves one [[Event occurrence]] at a time.** A ten-week roster is the same step run ten times, each reading a history window that has rolled forward to include the weeks already drafted. There is no separate notion of "planned" work: last week's pick is simply part of this week's history.

Two measures, doing different jobs:

- **Load** — how much a Person is carrying this season. The sum of the [[Role intensity]] of everything they did inside the **window**, so it is denominated in weeks, and `load ≥ window` means they are over their rest budget. Load decides **who is considered at all**.
- **Recency** — how long since that Person last did *this particular* Role, capped at the window, so never having done it reads the same as not having done it all season. Recency decides **who gets which Role** among those considered.

The **window** is the last 12 occurrences of the series — a season for a Sunday. Measured in occurrences rather than weeks, so a fortnightly Event is judged on the same amount of its own history as a weekly one.

Who is considered:

- Every **active** Person, less anyone the Role's own rules exclude. Membership is not a fairness concept — a church that wants a Role kept to Members says so with a `requireTag` rule on that Role, since Kids and coffee should not share one answer.
- **Not** anyone holding a [[Liturgical Roles (locked)|Liturgical Role]] at this occurrence, and **not** anyone who has held one in at least half the window. The first is because you cannot preach and run the sound desk; the second is a guarantee where load alone would only be a tendency.
- The least-loaded are taken with room to spare, and the pool **widens** rather than failing when the Role's rules make a roster impossible. A spot that still cannot be filled is **left empty with the reason given**, never quietly dropped.

**It starts cold, and that is fixed by recording serving rather than by typing a number.** A Role that has just been created has no history, so everyone reads as equally fresh with no load and the first draft is settled almost entirely by the tie-break. An editor seeds it by adding the [[Involvement]] that already happened — the same manual add/delete the [[Membership Directory]] has, offered on [[Auto-assign]] where they are looking. Never a stored load figure: load has one source and must keep it, and a figure would move only the load dial while leaving [[Fairness]] still believing the person has never held the Role. It is not a blocker either — an unseeded first draft is arbitrary but still even, and it corrects itself from the second date, because the loop carries its own picks forward.

Fairness **proposes; it never forbids**. Everything it decides is a draft an editor approves ([[Auto-assign]]). Fairness itself will not propose a roster that breaks a Role's rules — a draft that starts by breaking the editor's own rules is not worth reviewing — but the editor may place whoever they need to, and gets a [[Warning]] rather than a refusal (ADR-0021).

### Event series
The recurring thing that carries Roles, in the `events` collection. The Sunday **Service** is one **locked** series (`sunday_service`): always present, undeletable, its liturgical Roles fixed to it. Servant Roles can be added to a series and removed again — locked protects the liturgical Roles, not the whole roster.
- **Fields**: `id`, `name`, `locked`, `roleSlugs` (ordered), `lockedRoleSlugs` (the ones that cannot be removed), the **recurrence rule**, and the series' [[Event visibility]].
- An occurrence of the Sunday Service resolves to the date-keyed `services/{date}` document that already exists — no shadow record — so the Service Guide keeps reading what it always read (`EventsCore.occurrenceRef`).
- `scripts/seed-events.js` reconciles the Sunday Service series: it restores what must be true and leaves alone what the user owns, so a second run is a no-op.

### Event occurrence
One dated instance of an [[Event series]], or a **one-off Event** that belongs to no series. What an [[Assignment]] attaches to (ADR-0018).
- **Sparse**: a document exists only once there is something to say about the date — an assignment, a cancellation, a changed time. The Calendar computes the dates from the series' recurrence rule and merges in whatever documents exist. An untouched date still appears; it is simply empty.
- **Deterministic id** (`{seriesId}_{date}`), so two editors cannot create the same occurrence twice. A one-off Event has no series and takes an auto-id.
- Carries its own [[Event visibility]], copied down from the series, and `participantIds` — the denormalised list of People holding a Role on it, which is what makes `participant` visibility checkable in a security rule.
- **One date decides WHO; the Event decides WHAT.** A **Sunday** is the same rule taken furthest: its pattern is settled by definition, its visibility by rule, and its liturgy lives on its own service record — so one Sunday offers no pattern controls and no *Skip this one*, only who is serving (its liturgy included, MS-831) and its own [[One-off Role]]s.
   Which Roles an Event carries, who may see it, and what colour it draws are true of every date, so they are set once in [[Event series management]]. One date of a repeating Event sets only who is standing in those Roles that day, plus its own [[One-off Role]]s. A control on both would change every date from a screen that looks like it is about one of them.
   - **The one exception is its `description`** (MS-288). Everything else true of a date is who is on it; a description is the one WHAT that can honestly differ week to week — "bring the trestle tables, we're eating after" is true of one gathering and wrong for the rest. So a date may carry its own, and it **adds to the Event's rather than replacing it**: an Event page draws **two descriptions**, the Event's words and then, under them, what is different about this date. They are also edited in two places and only two — the Event's in [[Event series management]], the date's on the Event page — because a box for the Event's words on a screen about the fifteenth of July would change every other week too. It used to override, which meant the week with the most to say showed the least. Cleared back to empty the date's stores `null`, and the Event's stands alone: `null` is "nothing is different about this one", which is not the same as saying nothing. Read by `EventsOccurrenceCore.eventDescriptionOf` and `dateDescriptionOf`, never stamped down — see **read through, never stamped** below.
- **Read through, never stamped.** A field a date reads off the series is resolved when it is drawn (`eventDescriptionOf`, `locationOf`), not copied onto the occurrence. Copied down it rides into the document on the next save and freezes that one date at the old answer, so changing the Event no longer changes it — the trap `time` and `seriesColour` were both pulled out of. [[Event visibility]] is the deliberate opposite and the only one: a security rule reads it off the document and cannot go and look at the series, so it *must* be stamped.
- **Roles come from two levels.** The [[Event series]]' `roleSlugs` apply to *every* date of it, minus the liturgical ones; `occurrenceRoleSlugs` are added to *this date alone*. Both draw as fillable cards with the full Assignment state machine, and neither can be added or removed from one date — `occurrenceRoleSlugs` is now legacy, read but no longer written.
- **`occurrenceRoleSlugs`** — which **managed** Roles *this date* needs, chosen on the Event detail screen. Deliberately **not** named `roleSlugs`: that is the [[Event series]]' field, saying which Roles the series carries. Two lists, two levels, two names — sharing one would read as a single field to anyone holding the series entry in their head. `oneOffRoles` sits beside it as `{ id, label }`, since a [[One-off Role]] exists only here.
- **The roster is a subcollection, not a field.** Firestore cannot hide a field from someone allowed to read the document, so "participants can't see who else is coming" only works if each [[Assignment]] is its own document under the occurrence. The occurrence itself carries only `participantIds` and the declined flag — both **derived** from the roster on every write, never maintained by hand.
- **`colour`** — which of eight palette colours it draws in on the Calendar. Kept on the [[Event series]] for a recurring Event, so one change moves every date; on the occurrence itself for a one-off, whose occurrence *is* the whole Event. Never copied down: unlike [[Event visibility]] (which a security rule reads off the document and so must be stamped), a colour is only ever read where the series is already in hand. Decoration only — **the red that means "needs sorting" is not in the palette and always overrides it**, so a chosen colour can never shout or stop something else shouting.
- **A Sunday occurrence is `services/{date}`**, which keeps its liturgical roles as the hardwired fields the Service Guide prints. Assignments sit *alongside* those fields and never over them. A Sunday's chip on the Calendar opens its **Event page** like any other date, where its **Servant** Roles are filled and, since MS-831, its liturgy too — as the Service's own fields, written by the one liturgy writer every door shares. **A liturgical Role is never an Assignment** — that, not the routing, is what keeps the printed booklet safe.
- **An Event may RUN OVER SEVERAL DAYS** — a half-term, a conference, a week away. `endDate` is the last day, **inclusive**, because "23rd to 27th" is five days and an exclusive end would make every Event read a day short to whoever typed it. Decided in [ADR 0024](docs/adr/0024-a-run-of-days-belongs-to-a-one-off.md).
   - **A span belongs to a one-off and to nothing else.** How long an Event runs is true of every date of it, so on a repeating Event it belongs beside the pattern on the [[Event series]] — the same trap `time` and `colour` were pulled out of. Refused on a date of a series, with a sentence saying where it does belong. No repeating Event here runs over several days; when one does, the span goes on the recurrence rule.
   - **A run is stored under its FIRST day, so the Calendar's read reaches back further than the window asked for.** A range query on `date` drops a break that started in December from January, which is an absence rather than a wrong date and so is never reported. The read widens by the longest span the model allows and settles the overlap in code. **The 60-day cap is what makes that affordable** — it bounds the overshoot, and it catches the wrong year on a last day.
   - **It moves as a whole.** A schedule shift that moved the first day and left the last would give a run ending before it starts, which the model reads as no run — so a five-day break would quietly become one day.
   - **One Event on five days, not five Events.** It draws in every cell it covers, quieter from day two, and appears **once** in the list with "23–27 November" beside it.
   - **Not an all-day flag.** A conference starting at 9am on the Friday has a `time` as well.
- **One instance can be MOVED to another date without touching the recurrence rule** — "first Sunday of the month, except in August when it is the fifteenth". It is the same instance on a different day and **it carries its roster**, not a cancellation plus a new Event. Two documents result: the new date carries `movedFrom`, and the original carries `movedTo` — the original cannot simply be deleted, because the rule still produces that date and an absent document would draw the Event straight back. Refused onto a date the pattern already produces, onto a date that already has an instance, and for the Sunday Service (whose order of service lives under its own date).
- **A date that is not happening** — skipped (`cancelled`) or moved away (`movedTo`) — draws struck through and quiet on the Calendar, never in the error red, because a gathering that is not taking place has nothing to chase.
- **Skipping a date usually CREATES its document, so the skip is stamped like any other write.** A flag written on its own leaves an occurrence with no [[Event visibility]] — refused to everyone by the rule, dropped by every list query — so the skip lands in the database and then vanishes: the Calendar rebuilds the date from the pattern and draws the Event as though nothing had happened. On a date that already has a document only the flag is written, because re-stamping would wipe the `participantIds` the people stood down need to keep seeing it.
- **A Sunday Service is always on.** It cannot be moved and it cannot be skipped. Its order of service lives in `services/{date}` — under the DATE, not under the Event — so marking the Event off would leave that order of service standing and one Sunday would say two things. Both refusals live in `events-store.js` (`cancelOccurrence`, `moveOccurrence`) rather than in the page that hides the buttons, because this is a fact about the Sunday Service and not about one screen's markup. Skipping is refused in **both** directions: a Sunday can never be marked off, so "put it back" has nothing to undo. If a Sunday ever genuinely does not happen, that is a feature — the [[Services]] lists and the order of service would all have to show it — and not something this refusal quietly allows.
- **A one-off is DELETED; a date of a series is SKIPPED, never deleted.** A one-off *is* its single occurrence document, so deleting the document deletes the Event, and its roster goes with it (children first, the document last). A date of a series has a pattern above it that still produces the date — deleting it would only remove the note saying otherwise. Serving already recorded on people is untouched either way: an [[Assignment]] is the plan, an [[Involvement]] is the fact, and deleting the plan afterwards does not un-happen it.
- **A one-off Event's details are edited on its occurrence**, because it has no series for them to live on — including its **date**, which is simply a field: a one-off's id is an auto-id, not the date. (One date *of a series* is [[Event series management]]'s move, which must rewrite the id.)
- **An [[Event Announcement]] on a one-off lives on that occurrence**, because the occurrence is the event. A date of a repeating event can read the event's announcements and cannot change them.
- **An untouched date has no document, and still opens.** The id carries the series and the date, so opening one rebuilds it rather than reporting it missing — but only if the series' rule actually produces that date.
- **Two readings of the same date, not one screen with things greyed out.** An **editor** gets the Role cards: numbered places, empty rows, and each person's state to set. A **member** the roster was shared with gets the roster flat — who is serving, at what — because they are answering "who else is coming", not administering. A member used to get both at once, which named the same people twice on one screen and offered controls they could never use.

### Event series management
Managing an [[Event series]] itself rather than one date of it — **everything true of every date**: its name, start time, place, description, recurrence pattern, [[Event visibility]], colour, which Roles it carries every time, and its [[Event Announcement]]s. The description set here is what every date says, and **the only place it can be set** — a date may add a line of its own about itself, which is the single carve-out to "the Event decides WHAT", but it cannot touch these words (see [[Event occurrence]]). Reached at `recurring-events.html?series=<id>` (moved there by MS-229; `calendar-event.html?series=` is no longer a page), and the only way into the **Sunday Service as an Event**. Distinct from the order of service, which is still built one Sunday at a time: a Sunday chip on the Calendar goes there, never here.
- **Liturgical Roles are shown and locked.** An editor needs to see the whole shape of a Sunday, but those Roles are filled per-Sunday through the Service entity and print in the booklet, so this screen can never drop one (`lockedRoleSlugs`, MS-13).
- **The time lives on the recurrence rule**, not beside it — one home for one fact — and a date carrying its own time still wins. Setting a Sunday time therefore ends the Sunday Service's reliance on its *implied* rule — so the rule written has to keep saying "every Sunday".
- Opening the Sunday Service **reconciles** it: created if it never existed, repaired if it drifted, untouched if it is already right.
- **Announcements are edited here**, including on the Sunday Service. Locked protects the liturgical Roles, not an announcement. One date links an editor back to this tab.

### Event Announcement
What the church should hear about an [[Event series]] or a one-off Event: a title, a short piece of plain prose, and exactly one way of going out. Printed in the Sunday service guide a whole number of weeks ahead, or told to the people who carry every chosen tag. A printed note and a tell are two announcements. The words belong to the event — a repeating event keeps them on the series, a one-off keeps them on its occurrence — and a date of a repeating event can read them and cannot change them. How it goes out, and who would be told, is not part of the words someone who can see the event may read. When the guide for a Sunday is opened, a printed announcement whose dates fall in its weeks is shown beside that Sunday's typed announcements, and it is not saved as one of them. A repeating announcement appears once. A skipped date contributes nothing. A date that was moved counts from the day it was moved to. The handed-out guide names a public event or a members event — it is handed out in the service, where members are gathered — and the Sunday Service, whoever is holding the copy. A participant, editor or elder event is never printed.
_Avoid_: weekly typed announcements (those belong to one Sunday's guide, not to the event); calling how it goes out a plan (a plan is an [[Assignment]]) or a slot (a slot is a place in a Role)

### Fill-in
A word in a printed [[Event Announcement]]'s prose that each Sunday fills from the event's date it is announcing: **Date** (`{date}`, "Sunday, January 3"), **On date** (`{on date}`, "on Sunday, January 3", or "today" when the event is that Sunday), **Time** (`{time}`) and **Place** (`{place}`). The prose stores the token, so the words stay plain text. A date stored with its own time or place uses it; otherwise the event's. On a Sunday's Announcements tab an editor taps one to fill it in or replace it for that Sunday only; that is kept in the Sunday's guide fill-ins (`printableInputs.{printableId}.announcementFills`, by announcement id), and a replaced date replaces On date too. One nobody knows prints **TBA**. A told announcement cannot carry fill-ins.
_Avoid_: pill, placeholder, variable (the pill is only how a fill-in is drawn)

### Assignment
A Person placed in one slot of one Role on an [[Event occurrence]] — **the plan, not the record**. Mutable, and never itself a serve record.
- A slot holds **one current** Assignment. Assigning a replacement overwrites it.
- **States** — every Assignment is in exactly one:
  - **Pending**: assigned, not yet heard from. The default. Reads as **Unconfirmed** to the Person themselves — the state is what the model stores, the label is what `stateLabel` renders, and only the second changes by who is looking.
  - **Confirmed**: they said yes.
  - **Declined**: they said no, and the slot is **flagged for reassignment** — visibly needing attention, not silently empty. Declining is how a Person asks for [[Cover]]; it does not hand the slot to an editor.
- Carries **who set the state and when**, so the state machine survives being handed to the congregation in MS-20.
- Only **Servant Roles** and [[One-off Role]]s get Assignments. Liturgical Roles keep their existing wiring into the Service entity (ADR-0018 §2).
- **Being *offered* is a different question from being *eligible*, and only the first is absolute.** An ineligible Person is shown with the reason, and **the editor** may place them anyway, leaving a [[Warning]] (ADR-0021). **A member may not** — taking [[Cover]] or settling a [[Trade]] is refused by the same reason that merely warns an editor, because nobody reviews what a member picks (ADR-0030). Somebody **Inactive**, a [[Non-server]], or hidden by a tag carrying `hidePeople` (or `shepherdingHidden`), is **not offered at all**: they are not a candidate who lost, and no rule about the roster can reach them. For a hidden Person even a warned row would print the very name the tag exists to hide. Elders, super admins, and a [[Pastoral Assistant]] still see them, since that is who the tag hides people from everyone else *for*.
- **On a Sunday, holding a liturgical Role should keep you out of a Servant Role on the same date.** You cannot preach and run the sound desk at once. Because the liturgy is stored as *fields on the Service*, not as Assignments, the picker reads that document to find out — and names the liturgical Role rather than hiding the person.
- **Once the date passes**: Confirmed becomes an [[Involvement]] automatically; Declined never does; Pending becomes an open question an editor resolves ("did they serve?"), and an unresolved question never counts as serving.

### Commitment
What a Person is **down for** — their own [[Assignment]]s across the dates ahead, in whatever state each one is. The member's word for what the model calls an Assignment, and the name of the screen they answer them on, reached from the "You in {month}" panel on the [[Calendar]]. The screen has four parts: **Waiting for your answer**, **Scheduled**, **Swaps** and **Away**. On a wide window all four are up at once as sections; on a phone they are tabs (the first reads *Pending*). [[Away]] is reached from here, not from the Calendar: it is part of what you have said about your own dates.
- **The one place a member acts.** Confirming, declining, asking for [[Cover]], sending and answering a [[Trade]] — all of it happens here. Every notification is a thin layer that lands you back on it and nothing else.
- **Liturgical Roles appear and cannot be answered.** They are fields on the Service rather than Assignments and carry no state at all (ADR-0018 §2) — being on the printed booklet is the commitment.
- A **Pending** Assignment is still a Commitment. It is what you are down for; whether you have answered yet is the state, not the noun.
_Avoid_: my roles, my places, my duties, upcoming serves

### Cover
Somebody else taking on an [[Assignment]] whose holder has **Declined** it. The decliner keeps the Assignment — and keeps sight of the Event (ADR-0018 §5) — until somebody actually takes it: **declining asks for cover, it does not hand the problem to an editor.**
- **Quiet or open, and the decliner chooses.** An open one joins the **cover list**, soonest first, readable by anyone the Event's [[Event visibility]] already admits. A quiet one is reachable only through a [[Trade]] its holder sends. A quiet one can be opened later — that is the escalation when nobody answers.
- **A `participant`-rung Event never reaches the list.** The list exists to reach people who are *not* in the Event, and at that rung there is nobody it could reach without leaking the very thing the rung protects.
- **Eligibility refuses here, unlike everywhere else** (ADR-0030). The list shows every open Assignment, including ones you may not take, with the reason and the button off — hiding them would make the list lie about how much the church needs. Your own [[Away]] is the exception: overruling it is you changing your mind, not the app disbelieving you.
- An editor filling the Assignment ends it, and every live [[Trade]] on it with it — and both people in each one are told why. The editor does nothing special: the cleanup hangs off the roster write, so it runs whichever door they filled the place through.
_Avoid_: the pool, pick-up list, open shifts, cover request

### Trade
An offer against an [[Assignment]] looking for [[Cover]], naming **one or more** of the offerer's own Assignments in return.
- **Two doors, one record.** The decliner invites up to **three** people at a time; anybody else may offer off the cover list uninvited, and inbound offers are **not** capped. Either way the holder accepts one of the Assignments offered, or refuses the lot.
- **Asking nothing in return is not a Trade — it is a take.** Taking needs no answer, and [[Cover]] already settles one in a single tap, so an uninvited offer must name something. The exception is a **reply to an invitation**: somebody who was asked and says "I will just take it" settles it there and then, because the holder already asked and the answer *is* the agreement. That reply still has to exist, since a **Quiet** Assignment is on no cover list and the invitation is the only way its existence reaches anybody.
- **Refusing is a button, never silence**, at both ends. The decliner may also withdraw an invitation.
- **The invitee is the Person a Trade invites.** One with a [[Linked User]] answers on [[Commitment]]s, and is sent a [[Notification]] saying so (MS-824). So is a holder when an offer waits on them, and each party with an account when a Trade ends, except whoever ended it. It says what their Commitments row says. Outside the church's hours it is **held** like an invitation text, and the hourly sweep drops it if the Trade has moved on, its date has passed, or they have already cleared the notice. One without is sent **one text** carrying an [[Answer link]], where they can take the place or say no and nothing else — never offer their own Assignments back, which would show the link holder what else they are down for. No reminder and no "never mind" text. The Trade records how that text went: **sent**; **held** until the church's hours open, when an hourly sweep sends it if the Trade still waits on them; **failed**; or **unreachable**, no phone. The holder sees it on their row, so they know when to ask in person.
- **Nobody is asked to take what they could never be given** (ADR-0030). The Role's own rules — and whether somebody serves at all ([[Non-server]]) — are checked when an invitation or an offer is made, not only when it settles. The picker greys out anybody the Role refuses, with the reason; the server refuses the invitation or offer and writes nothing. Settling still checks again, because a Role can gain a rule while an offer sits.
- **Nothing is reserved while an offer sits.** One transaction settles it and re-reads every Assignment involved; if one has moved it fails and says so. Settling kills every other live Trade touching either Assignment and tells everyone named — silence is what makes people stop using it.
- **An Assignment arrives with no history**: Confirmed, since its new holder chose it, and the previous decline evaporates (ADR-0018 §5). Two people who are each stuck may therefore swap two declined Assignments and both walk away fine.
- **What you put up may be a place you declined yourself**, so long as nobody has taken it — it is still yours to give. Both doors offer it: Offer a swap on the cover list and a reply to an invitation, each marking it *Looking for cover* in the picker. Settling it takes it off the cover list and ends every other Trade about it, the same as any place that moves.
- **A date put up that goes to somebody else leaves the offer at once** — taken off the cover list, swapped elsewhere, or moved by an editor. The rest of the offer stands. An offer left with nothing ends, and both people are told *the offer fell through*; it never turns into a take, because running out of dates is not saying "I will just take it". Hangs off the roster write, like the editor's cleanup.
- **An ended Trade is a notice, not a deletion.** It stays on the [[Commitment]]s page in the past tense, saying what happened and why — settled elsewhere, filled by an editor, kept after all, the place taken off the Event, or everything offered gone elsewhere — until the person it happened *to* has cleared it. Whoever caused the ending is never told their own news back; where nothing in the conversation caused it, both parties hear. An offer that silently stops existing is how somebody concludes the app loses what you put into it.
- **It dies with the date.** No expiry, no reminder, no chasing — the date is the only clock. That sweeps the notices up too: one about a Saturday that has gone has stopped mattering, so nothing has to expire them.
- Distinct from a [[Swap]], which is an editor's move on an unsaved [[Auto-assign]] draft and writes nothing.
_Avoid_: swap, exchange, shift trade

### Quiet
A [[Cover]] that never reaches the open cover list: only the people its holder invites to a [[Trade]] can see it. The opposite is **open**, which is where every declined Assignment went before Trades existed.
- **Chosen at the moment of declining**, which is the only moment anybody is thinking about it, and a property of the [[Assignment]] rather than of the answer — so confirming and declining again does not quietly re-advertise it.
- **It can be pushed open later**, and that escalation is what makes quiet safe to offer: without a way out, choosing quiet would be choosing a dead end. Going back the other way is refused while somebody has an uninvited offer live against it, since they answered an advertisement in good faith.
- **The rung still wins.** An Event at the `participant` rung can reach nobody who is not already in it, so it is quiet whatever anybody chooses, and no choice is offered there.
_Avoid_: private, hidden, secret

### Place
A fillable position in one Role on one date — the thing a card is dragged onto, a picker fills, and an empty one of which is a hole. A Servant Role's places are its [[Role Settings]] slots and hold [[Assignment]]s. A **liturgical place** (Service Leader, Preacher, Music Leader, each Music Helper, each prayer somebody else prays in that Sunday's [[Liturgy Order]]) is a place too, but what fills it is a field on the Service, never an Assignment (ADR-0018 §2), and it is never counted in a rota's places / empty tally. Every door that fills one writes the same fields through one writer (MS-831), and keeps serve history the way the Order of Service does.
_Avoid_: seat (the draft's internal word for a filled Servant place), slot (the Role Settings term)

### Clash
The double-booking a [[Warning]] reports: one Person in two places on the same Sunday that cannot both be held — a liturgical Role and a Servant Role, or two liturgical Roles (Prayer excepted, MS-830). Named for the person, not the rule ("Already Preacher · Already on Sound desk"). A clash advises; it never refuses (ADR-0021).

### Warning
A note that the roster on an [[Event occurrence]] breaks one of the Role's own rules, shown wherever that roster is shown — the [[Roles tab]] and [[Auto-assign]] alike. **The editor is the final word**: a rule about the roster advises and never refuses *them*, because a tool that will not record the rota the church is actually running is a tool the rota leaves (ADR-0021).
- **Advisory to the editor, absolute to everyone else** (ADR-0030). The same rule that warns an editor **refuses** a member taking [[Cover]] or settling a [[Trade]], and refuses [[Fairness]] outright. The line is not human-versus-machine: it is whether the actor is the person whose rules these are. An editor overruling a restriction is overruling themselves; a member doing it is overruling the church, in a path nobody reviews.
- So a Warning is only ever something an **editor** (or drift) produced. The congregation cannot create one — which is why a traded Assignment is always legal at the moment it settles.
- Covers everything an editor authored: the **restriction rules**, the **allowlist**, a [[Line-up]], [[Role exclusivity]] and the two-Role limit, and the liturgical clash — from both sides: putting a Person who leads the liturgy on a Servant Role, and, since MS-830, setting a liturgical Role on somebody already serving that Sunday. The Order of Service shows it in the picker and keeps it on the filled field, worked out afresh each time the Sunday is opened; the Services planning view and a Sunday's Event page show it in their pickers, and [[Auto-assign]] on the liturgy card (MS-831). It also covers the one thing a **Person** authored — somebody standing in a place on a date they said they were [[Away]] — which reads as their words rather than as a rule being broken. That includes a **liturgical** place: every door that sets one (the Order of Service, the planning view, the Event page, the [[Auto-assign]] liturgy card) leads its Warning with "Sarah said they're away", because a liturgical Role is only ever set by hand and nothing else would stop it. A page that could not read who is away says so instead of staying quiet. On a draft, a Warning on a liturgy card counts as a problem like any other.
- Does **not** cover who may be *shown*. An **Inactive**, [[Non-server]] or tag-hidden Person is not offered at all, and no roster rule reaches them — that is a rule about names on screens, not about rosters.
- **A property of the roster, not of the act.** It is judged from the roster as it stands, so a lineup that was fine when drafted and broke later — somebody married, a tag changed, a Role gained a rule — reports itself with nothing overridden. This is why it is not called an override.
- **Derived on read. Never stored, never dismissed.** The same warning returns every time the date is opened, which is deliberate: a warning you can wave away is one nobody reads by the third week.
- [[Fairness]] never creates one — it asks about eligibility and accepts the answer, so every draft it emits is clean. On [[Auto-assign]] a warning is always the editor's own edit.
- An **empty place is not a warning**. Leaving a place unfilled is a legitimate answer.
_Avoid_: override, violation, error, conflict

### One-off Role
A Role created for a single Event and living only on it — "someone to unlock the hall". Deliberately cheap: a **label and some people**, with no definition, no reuse, no slots, no restrictions and no eligibility checking. Forcing every ad-hoc job through the Roles Manager would make the Roles Manager a junk drawer.
- It still carries a [[Role intensity]] and a [[Role exclusivity]] toggle, both set **on the Event page** rather than in the Roles Manager, since there is no stored definition to hold them. Without them a one-off job would be free and unlimited, and the person who unlocks the hall would quietly absorb three more jobs the same morning.
- Its [[Involvement]] is written under **one reserved slug**, `one_off`, with the label in `metadata` — never an invented slug per job, which `RolesCore.roleBySlug` could not resolve to a name on any surface showing serve history.
- **Counts as serving** (the person who unlocks the hall every week is not someone who never helps), but is **never a Role to balance** — there is no rotating a job that happens once. So [[Fairness]] never *fills* one — but it always counts one, and the intensity set on the Event is what it counts. Anything less would record the hall-unlocker's serving and then hand them the coffee rota anyway.

### Event visibility
Who may see an [[Event occurrence]]. One of five rungs, set on the series or the one-off Event and **stamped onto every occurrence** — a security rule cannot afford a lookup per document (ADR-0018 §5, following MS-130).
- `public` — anyone, signed in or not.
- `member` — members and above.
- `participant` — only members holding a Role on **that** Event, plus everyone above. Checked against the occurrence's `participantIds`.
- `editor` — editors and above.
- `elder` — elders, super admins, and a [[Pastoral Assistant]].
- Changing a series' visibility restamps **all** its occurrences, past ones included.
- **Removed by an editor → sight of the Event is lost instantly. Declined by the person → sight is kept until someone else takes the slot**, so they can still see what they turned down and change their mind.
- Whether a participant sees the Event's full **roster** is an editor's choice per Event. Firestore cannot hide a field from a reader, so the roster lives in a subcollection with its own rule.
- **The Sunday Service is permanently `public`** and not editable — its occurrences are what the congregant-facing Service Guide reads.

### Event Attachment
A file attached to one [[Event occurrence]] — a flyer, a sign-up sheet, a floor plan, whatever the date needs on hand. Stored in our own Storage under `event_attachments/{occurrenceId}/{attachmentId}/{fileName}`, one Firestore record per file in the `attachments` subcollection, the same shape a Directory Photo's `photoUrl`/`photoPath` pair uses (ADR-0029) but one document per file rather than one field per Person. Any file type is accepted, up to a size cap; there is no content-type restriction, because the point was accepting many kinds of file, not one.
- **Read like the Event itself, written like the roster.** Anyone who can already see the occurrence can see what is attached to it — the gate is the occurrence's own [[Event visibility]], not a separate sharing toggle — but only an editor may attach or remove one. Shown on its own **Files** tab, apart from the Event tab and Attendance.
- **Fetched, never linked** (ADR-0046). The record holds the storage path; there is no URL anywhere, because a Storage download link serves the file to anyone holding it, signed out, forever. The browser downloads with the reader's own credentials, so the visibility rule is asked on every read — and the Storage rule reads the occurrence to answer it, rather than settling for "is anybody signed in".
- **Shown here, or saved — never handed to Google** (ADR-0047). Clicking an attachment opens it inside the Event page when the browser can draw it (a PDF, a picture, a Word file, a .csv, a sound or video file) and saves it when it cannot. It is drawn out of the same blob the reader already fetched, so no second read and no link. Docs, Sheets and Drive's own previewer are impossible here by construction: they open a file by fetching it from an address anyone could read, which is the one thing an Event Attachment must never have.
- **Deleting removes the pointer, not the bytes.** A client is never trusted to delete the blob directly — `cleanUpDeletedAttachment` removes it once the Firestore record is gone, mirroring `cleanUpReplacedPhoto`.
_Avoid_: file, upload, document (this app already uses "document" for an Elder Document — use Event Attachment for this concept)

### Event Document
A document WRITTEN in Mosaic and belonging to one [[Event occurrence]] — an agenda, a running order, a set of minutes — as opposed to an [[Event Attachment]], which is a file uploaded from somewhere else. Both are listed on the Event's **Files** tab, and the difference a person sees is what happens when they click: an Attachment is fetched and shown or saved, a Document opens in the editor.
- **The same Note Body as everything else** (ADR-0049). Stored as TipTap JSON in `event_occurrences/{occurrenceId}/documents/{documentId}`, the same shape an Elder Document uses, edited in the same [[Note Module]], exported to Word by the same walk. What differs between the two is where it hangs and who may read it — never the content shape or the editor.
- **Read like the Event, written like the roster.** Anyone who can see the occurrence can read its Documents; only an editor may create, rename or delete one — the same gate the Attachments subcollection uses, and for the same reason.
- **No Cross-References.** The Note Module's @-mention picker points at elder-only records, and an Event Document may be readable by any member. The picker is off here.
_Avoid_: Event note (Shepherding Note owns "note"), Event file (an Attachment is the file)

## Shepherding System

### Elder Document
A text document created and managed by elders, stored in the `elder_documents` collection. Replaces and generalises the former `elder_meetings` concept. Created either in the Document Library, where it belongs to no Person, or on a Person's Shepherding Profile, where it does (ADR-0015).
- **Fields**: `title`, `contentJson`, `authorName`, `authorUid`, `createdAt`, `updatedAt`, `updatedByName`, `docType` (optional, defaults to 'note'), `filterId` / `filterConfig`, `careListColumns` and `careListData` (for care-list type; one field per cell, person then column), `ownerPersonId` and `inLibrary` (profile scope only).
- `docType`: Can be `'note'` (standard TipTap document) or `'care-list'`.

### Author
The Elder or [[Pastoral Assistant]] an Elder Document is written by, recorded as `authorUid` and `authorName`. **Every Elder Document has one**: a document whose author cannot be resolved is refused rather than written, because an untraceable pastoral record is worse than a create that failed — it exists, it stands in the Pastoral Record, and nothing surfaces the problem. Distinct from `updatedByName`, which is whoever touched it last.

### Care List
A type of Elder Document that displays a filtered list of people. The first column shows the person's name (sticky); additional elder-defined columns scroll horizontally and allow editing person attributes inline — including applying or removing Shepherding Tags (`#` / `-#` triggers) and setting the Shepherding Status (`$$` trigger, which spawns the status matrix inline). Status changes made via `$$` generate a Status Change on the person's Pastoral Record. A filled cell **is shown on that person's Shepherding Profile**, in their Pastoral Record, as a read-only entry that links back to the Care List. It is not copied there and not a Shepherding Note: it lives in the Care List and is edited only there, so an empty cell shows nothing and a changed cell shows its new text.

### Care List Editor
The interface for a Care List document. It presents the filtered list of people and a dedicated rich-text editor for each. A single shared toolbar at the top provides formatting tools for the currently focused editor. Changes are saved automatically on edit.

### Document Library Access
All elders, super admins, and a [[Pastoral Assistant]] have equal create/read/update/delete access to all Elder Documents and the folder structure. The shared access core's *writes the record* answer (`isElder()` or the Pastoral Assistant grant) covers the entire Document Library — no per-author restrictions.

### Document Library
The collection of all Elder Documents together with their folder organisation. Consists of two things in Firestore: the flat `elder_documents` collection (one doc per document, keyed by ID) and a single `elder_document_structure` document that encodes the full folder tree. The tree node carries folder names, child folder nodes, and ordered lists of document IDs — it does not duplicate document content. Besides the Library's tree, each person has a tree of their own (`person_<id>`), which is what their [[Shepherding Profile]]'s Documents tab shows. **A tree change is one change** — create, rename, move, remove, file or prune (`applyTreeChange`), never a whole tree written back. The assistant applies it on the server inside a transaction. ⚠ The pages do not yet: a Form Document page applies one change to a fresh read of the tree and writes it back, and the Library page still writes back the tree it loaded. Two elders filing into one tree at the same instant can still lose one change until every page goes through the server (MS-493).

Two pages serve the Document Library:
- **`shepherding-documents.html`** — the file directory. Displays the current folder's contents (sub-folders and documents). Navigating into a folder updates the view in place (drill-down); a breadcrumb trail shows the path and allows navigating back up. Double-clicking a document navigates to the document page.
- **`shepherding-document.html?id=...`** — the document editor for a single Elder Document. Always in edit mode: the title is an editable input and the TipTap editor is always active. Saves automatically after a debounce (1–2 seconds of inactivity); a status indicator shows "Saving…" / "Saved". Contains a back link to return to the Document Library.

### Folder
A named node in the Document Library's tree. Folders can contain other Folders (arbitrary depth) and Elder Documents. Folders exist only inside the `elder_document_structure` tree — they are not separate Firestore documents. Moving a document or folder means updating only the structure document, not the document itself.

Reorganisation is supported two ways: drag-and-drop within the directory view (primary), and a "Move to…" dialog that presents a folder-picker (fallback, accessible from the hover action row on each item).

Renaming is inline for both folders and documents: clicking the rename icon (or double-clicking the name) turns the name into an editable input in place. Pressing Enter or clicking away saves the change.

Creating a new document or folder follows the same inline pattern: the item appears immediately in the current folder with its name field already in edit mode (text selected), ready for the elder to type the name. No modal, no navigation. The elder double-clicks to open a document only after naming it.

Deleting a non-empty folder requires a confirmation dialog that lists the count of affected documents. On confirmation, all contained Elder Documents (at any depth) are deleted from Firestore and the folder is removed from the structure tree.

### Status Change
A record in a Person's Pastoral Record capturing a Shepherding Status transition. Stored in a sub-collection under the Person. Fields: previous status, new status, author name and UID, source (`profile` | `people_list` | `document`), optional source document ID, timestamp, and an optional Explanation. The Person document retains a denormalized `shepherdingStatus` field for list/filter queries; that field and the Status Change sub-collection are always written together.

### Tag Change
A record in a Person's Pastoral Record capturing a Shepherding Tag being applied or removed. Stored in the same sub-collection as Status Changes. Fields: tag ID, tag name, action (`added` | `removed`), author name and UID, source (`profile` | `people_list` | `document`), optional source document ID, timestamp, and an optional Explanation.

### Shepherding Note
A rich-text note attached to a specific Person (stored in `people/{id}/shepherding_notes`). Distinct from an Elder Document — a Shepherding Note is person-scoped context; an Elder Document is board-level, standalone content.

A Shepherding Note may be created from within an Elder Document via a Person Panel. In that case it carries a `sourceDocumentId` back-reference to the originating Elder Document. The person it belongs to can be reassigned (re-associated) — when that happens the note moves to the new person's sub-collection; the old person's profile loses it.

Sync between a Person Panel and its linked Shepherding Note happens on Elder Document save (the existing 1.5s auto-save debounce). The profile page reads the note's latest Firestore value on load — no real-time listener is held across pages.

On the profile page, a panel-created note displays a subtle "From: [Document title] →" link in the note card footer, linking back to the originating Elder Document. This is the only visual distinction from a manually created Shepherding Note.

### Person Panel
An embedded block inside an Elder Document's TipTap editor that is linked 1-to-1 with a single Shepherding Note. Inserting a Person Panel creates (or links) the Shepherding Note immediately. Editing the panel's body syncs to that note on document save; editing the note on the person's profile is reflected in the panel on next document load. The panel's header shows the Person's name and is editable — changing it re-associates (moves) the linked note to the newly selected Person.

**Visual design:** A fully bordered card with a `surface-container` header background containing the person's name (editable, acts as person picker) and a note type selector (defaults to 'Elder Meeting'). The body is a `surface-container-lowest` (white) content area below the header — a TipTap sub-editor. No subject field.

**No subject field** — the person name and document title together provide sufficient context.

When a Person Panel is deleted from a document, a dialog asks whether to keep the linked Shepherding Note on the person's profile (it becomes a normal unlinked note) or delete it entirely.

The panel header contains: the Person's name (editable, re-associates the note on change) and a note type selector (same options as Shepherding Notes, defaulting to 'Elder Meeting'). 'Elder Meeting' is a new note type added to the existing set: `['Elder Check-in', 'Elder Interview', 'Elder Meeting', 'Life Update', 'Other']`.

Inserted via: slash command (`/person`) or a dedicated toolbar button. Both open a Person picker with two modes:
- **New note**: creates a fresh Shepherding Note linked to the panel.
- **Link existing note**: pulls an existing Shepherding Note for that Person into the panel; the panel body is populated with the note's current content and syncs from there.

Multiple Person Panels may exist in a single Elder Document, including multiple panels for the same Person — each is linked to its own Shepherding Note (new or existing).

### Mention
An `@`-prefixed inline reference inside a TipTap editor. The mention system spans three pages (shepherding profile, elder document editor). Mentionable kinds: Person, Shepherding Note, Elder Document, Folder. The autocomplete groups results by kind. Formerly referenced `elder_meetings`; that kind is replaced by `elder_document` and `elder_folder`.

## Editing together

**Service guide party**:
The evening the men of the church sit down together and write the orders of service for the next couple of months. The case the three conventions below exist for — many people editing Sundays at once, in one room. Everything here is judged against it: a dozen editors, a handful of documents, and the people concerned close enough to speak to each other.

**Element authorship**:
Who decided each element of a Sunday — a small tag under each row on the **Order of Service** page saying who chose that hymn, that call to confession, that benediction. Stored as `decidedBy`, keyed by the [[Liturgy Element]] id, the same key as the value itself. ⚠ **Recorded on every surface that can decide an element, shown on one**: a hymn picked in the [[Planning view]] is just as decided as one picked on the Order of Service page, so both stamp it, but only the Order of Service draws it — the Services page is for doing the work rather than reading who did it. Recording in only one place would make the tag a liar, and a *missing* tag reads as "nobody has chosen this yet" rather than "we did not write it down". The stamp rides in the **same write** as the value it describes, so a half-failure cannot leave a hymn nobody appears to have chosen or a name against a hymn that never saved. **Clearing an element clears its author** — and does so whether or not we can say who cleared it, because a tag left over an empty row claims somebody chose the emptiness. Not an [[Involvement]]: deciding a hymn is not serving.
- **A light touch keeps the credit.** Fixing somebody else's element is not choosing it, so a change that is plainly the same choice leaves the existing tag alone: the same hymn re-spelt or linked to the index entry it already named, text whose numbers are unchanged and whose letters differ by a slip ("Pslam 23"), or the same people re-spelt or reordered. A different hymn, chapter, verse, passage or person is a new decision and stamps whoever made it. Applied on every surface that stamps (`ServiceAuthorship.isLightTouch`).
- **Who wrote the order of service** is whoever decided the most of that Sunday's filled elements; a tie goes to whoever decided the earlier element (`ServiceAuthorship.writerOf`). Printables read it on **A Sunday** as **Order of service by** (`oosWriter`, with a first-name `oosWriterFirst`). Because a light touch never moves a tag, a proofreader is never counted for what they proofread.

**Box lock**:
One person per box, refused at the door ([ADR 0035](docs/adr/0035-one-person-per-box.md)). A box another editor holds does not open — it has no editor to click into, and carries their face and first name instead. Two people are therefore never in one box, so there is never a version to choose between; the conflict is prevented rather than resolved, which is what buys the absence of any merge, transform or "yours or theirs?" dialog. A claim is a **heartbeat, not a flag**: it expires after 30s and beats every 10, because a lock that outlives its holder would leave a shut laptop holding a hymn hostage on the one evening everyone is in a room to work. Held per **field path**, so a lock **crosses surfaces** — a hymn claimed in the [[Planning view]] is locked on the Order of Service page too. In **Shepherding** a box is one [[Care List]] cell, one question on a [[Form Document]], one heading, paragraph, list item or table cell in an [[Elder Document]], one whole [[Person Panel]], a document's title, and the open note, [[Task]] or person-details editor. Quick clicks — Care List columns, a [[Filtered View]] — are not boxes; they just update live. Unlike the Order of Service, **a Shepherding hold lets go after a minute without typing**, because elders are not in one room to ask ([ADR 0062](docs/adr/0062-a-shepherding-document-is-held-paragraph-by-paragraph.md)). The assistant (the MCP) is to be refused at a held box too, and told who holds it ([ADR 0063](docs/adr/0063-the-assistant-is-refused-at-a-held-box.md)) — decided, and not yet built (MS-433): until then it writes one field at a time, so it never overwrites anything but the box it names.

**Presence**:
Who else is on this page, drawn as a row of faces. Lives at `presence/{uid}` — one document per editor, named after them, which is what lets the rules say *write your own and nobody else's* and makes the [[Box lock]] enforceable rather than merely agreed. Scoped to **surface and page**: "also here" must mean *here*, or a man reading the Services page appears to be sitting on a Sunday he never opened, and a badge that is wrong is worse than one that is absent. ⚠ **Presence may remove a lock; it may never remove an editor.** It starts late, after sign-in, and both pages once started it from inside the handler that grants editing — so a throw inside it turned the application read-only and looked like a styling bug. Starting it cannot throw at its caller, editing rights are granted *before* it starts, and with it not running every box simply opens. **Shepherding keeps its own**, at `shepherding_presence/{uid}`, readable by elders only: a Shepherding claim says *which person* an elder is looking at, which an editor who is not an elder has no business learning (MS-477). A page has **one** presence, shared by every editor on it — a profile and the Tasks tab inside it claim through the same one, because a person has one record and two would overwrite each other.

**Live updating**:
The **Services** page, the **Order of Service**, the **Shepherding Profile**, **Tasks & Reminders**, the [[Care List]] (its cells, title, columns, and who is on it) and the [[Form Document]] listen to Firestore for as long as they are open, rather than reading once on load. Inside the phone app a listen stream that stays silent for five seconds is replaced by re-reading every few seconds — the page cannot tell the difference, and a stream the WebView refuses no longer leaves it blank. A change to a field nobody on this screen has touched is simply adopted; a field this editor has changed is left alone until it saves — which needs no merge and asks nobody a question, because the only case that could need a decision is the one the [[Box lock]] prevents. An adopted value moves the **saved snapshot** with it, or the next save reads it as a local edit and writes it straight back, turning something received into something claimed. A snapshot landing mid-edit never rewrites the box under somebody's hands. On the Order of Service every inline editor hides its cell and puts an input in its place, so **a hidden cell is somebody editing** — a signal that cannot drift out of step with what is on screen; a [[Care List]] cell and a [[Form Document]] question are edited in place instead, so those pages remember which box the cursor is in and hand over what arrived when it leaves — **catching up** that box. A [[Form Document]] page keeps two copies to do it: the **saved snapshot**, and the **latest copy** that arrived, which is what the box catches up to. A [[Care List]] saves **one field per cell**, and a column change is one change applied to the latest column list, so two elders' cells and column edits never undo each other; a row that leaves the list's filter while somebody is typing in it stays until they leave the cell.

## Reaching a Person

### Notification — MS-189
One message to one Person, sent by whichever channel can actually reach them. **The caller says who and what, never how**: a prayer ask, a [[Trade]] offer and a nudge all call one path, and none of them knows whether that person owns a phone with Mosaic on it. Push to the app if their [[Linked User]] holds a live [[Device token]]; a **text** through Textbelt if they hold none.
- **Push needs an account; a text does not.** A token belongs to a signed-in User, so a Person with no [[Linked User]] can only ever be texted. That is the fallback's ordinary cause, not its edge case.
- **Whether a push landed is not knowable, and nothing pretends it is** ([ADR 0036](docs/adr/0036-a-notification-picks-its-channel-and-delivery-is-best-effort.md)). A revoked permission and a flat battery look exactly like a delivered message. So delivery is **best effort**: no token means text now; a token the provider rejects is deleted and the message texted now; a token the provider accepts ends the matter. **The feature's own second chance is the escalation** — pastoral prayer already re-asks at three days if the request is still empty, so the first ask goes by push and the re-ask by text. An unanswered request is a truer signal than any delivery receipt, and it is already written.
- **It carries a URL, not a screen name.** One string that a push, a text and a browser all understand: the app parses its path into a route through the mobile shell's `nav()`, and a text carries the same link for a browser because a text has no shell to talk to. **A Mosaic link in a text opens the browser, not the app** — Universal Links and App Links are a **deliberate non-goal**, not a later phase.
- **Logged once per send, in `notifications`** — Person, channel, purpose, and whether the provider took it. This is what ADR-0009's `sms_messages` becomes now that a text is one channel rather than the only one. Correlating an inbound reply to the message that prompted it stays a *field* on the row and an SMS-only concern: a push has no reply.
- **Push has a church-wide switch, off until the app launches.** Off, somebody with the app is texted exactly as somebody without it.
- **It obeys the church's hours** — 8am–8pm church-local, the same window and the same code the prayer texts already use. A push at 6am is worse than a text at 6am, because a text waits quietly.
- **A Person with no Device token *and* no phone number cannot be told anything by anybody**, and an editor is shown so. Nothing else about delivery is surfaced: the Prayer Request already reads as filled or unfilled, and that is the honest signal.
_Avoid_: alert, reminder, message (unqualified), and **push** / **SMS** for the thing itself — each is one channel of a Notification

### Nudge — MS-248
A [[Notification]] to somebody who has not settled an [[Assignment]] as its date nears — still **Unconfirmed**, or **Declined** with nobody having taken it yet — landing them on their [[Commitment]]s. **From 6 days out, every other day** (the Monday, Wednesday and Friday before a Sunday), until they confirm or somebody else takes the place. Each Assignment's last nudge is remembered on the server, apart from the roster, and a nudge counts as sent whether or not it landed.
- **Any confirmation stops it, and so does the place changing hands.** A decline does not: declining asks for [[Cover]], and until somebody covers it the place is still theirs. An Assignment that goes to somebody else starts that person's own count.
- **Never on the day the Assignment was made or answered**, never on the date itself, never for a date that is skipped. A moved date keeps the count it had. Two places on one date are one message.
- **Only the Person who holds the Assignment is told.** No editor is sent a Notification about somebody else's silence.
- **Liturgical Roles are never nudged.** They are fields on the Service and carry no state to answer.
- **Off until an admin turns on Assignment texts**, the same switch as the rest of the family below.

**The rest of the family**, all off with the same switch:
- **Assigned** — the moment an editor puts somebody on a place, by any door, one text with a link to their Commitments. A burst (a whole auto-assign) is one text. A place somebody takes for themselves sends nothing. **A liturgical Role** (MS-829) gets its own words — "You're on the booklet as Music Helper on Sunday, December 6", with the same link — and tells only: there is nothing to accept or decline. Because the Order of Service saves every pick, it **waits 15 minutes** and goes only if it is still true then; a pick undone inside that time sends nothing to anybody. Everything one Person is told in a sitting is one message.
- **Taken off** — the moment an editor empties or refills somebody's place. Not for a take, a [[Trade]] or a moved date. **For a liturgical Role**, "You're no longer Music Helper on Sunday, December 6. No action needed.", after the same 15-minute wait. A move from Preacher to Service Leader is told only as the new Role: a taking off is dropped when the same message puts them on another liturgical Role that date. Losing Preacher while keeping Prayer is still told. A put-on undone before it was told is never told as a taking off; one undone while its message is already on its way is.
- **Day-before reminder** — the morning before, to somebody who has confirmed, naming the Role and who else is serving in it. **Liturgical Roles get it too**, each holder treated as a confirmed place.

**The switch** is Assignment texts on System tools. Its stored field is named for nudging (`nudgeEnabled`), but it covers the whole family, liturgical messages included.

**The liturgical messages are their own rows** on the Push notifications tab — "On the booklet" and "Off the booklet" — beside the Servant Role ones.

**`liturgy_notices`** keeps each liturgical change while it waits its 15 minutes, and while a message about it is on its way. It is not a log: what was sent is in `notifications`.
_Avoid_: chase, confirmation request

### Device token
The handle one signed-in device is reachable at, held in `users/{uid}/push_tokens/{id}` — on the **User**, never on the [[Person]], because it belongs to a phone somebody signed in on and one person has a phone *and* a tablet. A send addressed to a Person resolves through the existing `people.userId` link. Rewritten on every launch that has permission (the provider rotates them unasked), deleted when the provider rejects it, and **deleted on sign-out** — leave one behind and the next person to sign in on that phone gets the last person's pastoral prayer on their lock screen.
_Avoid_: FCM token, device id, registration, push subscription

### Notification permission
The one OS prompt asking whether Mosaic may notify this phone. **Asked once, and only after a Mosaic-owned explainer** on the phone's home once somebody is signed in and linked — never on first launch. iOS gives exactly one prompt: denied is denied, and the only way back is talking somebody through iOS Settings, so spending it on a stranger who has not yet seen what Mosaic does is spending it badly. A permanent toggle in settings is the way back afterwards. Mosaic keeps **no preferences of its own** on top of it — no per-kind opt-outs — because with one thing sending Notifications that is a settings screen with one row; revisit when there are genuinely different kinds to choose between.
_Avoid_: opt-in, subscription, notification settings

## Forms and Registrations — MS-173

### Form Template
The definition of a form: a title and **one ordered list of questions**, each carrying a response type and optionally **required**. Built and owned by **editors and above**, in the [[Forms library]]. A template is never the thing somebody fills in — it is what the filled-in thing is made from.
- **Every template has a [[Form Mode]]**, chosen when it is made: it either publishes a link and gathers [[Response]]s, or it makes [[Form Document]]s. Almost everything else on a template only means something for one of the two.
- ⚠ **A [[Section heading]] is one of those questions, not a structure around them.** This entry used to read "an ordered set of sections and questions", which suggested a grouping layer that has never existed and is not wanted. There is one list.
- **The title is capped at 90 characters.** Whoever opens the link reads it first, and it has to survive a phone. The cap is in the model, not in the text box.
- **Questions stay editable after publishing**, because a sign-up whose wording cannot be fixed is worse than one that changes under you. But editing a form that already has [[Response]]s **says so before it saves**, and a question carrying answers is never deleted — it is retired, so the tally it already gathered survives. There is no template versioning: an edit does not migrate answers already given.
_Avoid_: form (unqualified — the template is what is built, a [[Form Document]] and a [[Response]] are what it makes), survey, questionnaire

### Section heading
A [[Form Template]] entry that **asks nothing**. It carries text and renders as a heading on the fill-in page, marking where one part of a form ends and the next begins — which is what a form needs when it is acting as a structured document rather than a survey.

It is a **question type**, sitting in the same ordered list as every other question and reordering with them. It is deliberately **not** a grouping structure: nothing nests inside it, and adding one does not reshape a template.

Three things follow from asking nothing, and all three are enforced in the model rather than only hidden on the page:
- It can **never be marked required** — "Needed" on something that takes no answer is a form nobody can submit.
- It **produces no key in a [[Response]]**. Anything sent against one is dropped.
- It **never appears in the tally**. Left in, every form with a heading would report a question nobody answered.

It is also not numbered on the fill-in page, and does not count towards "9 questions" — a count that included headings would be a promise the form does not keep.

_Avoid_: section (unqualified — it names a structure this does not have), group, page break

### Form Folder
A named place a [[Form Template]] can be filed in, in the [[Forms library]]. Folders nest to any depth. Editors and above may make, rename, move and delete them; nobody below may read them.

**A form remembers its folder; a folder does not remember its forms** ([ADR 0054](docs/adr/0054-a-form-remembers-its-folder-a-folder-does-not-remember-its-forms.md)). This is the one place the Forms library deliberately parts company with the [[Document Library]] it is otherwise modelled on: that page keeps its whole folder tree in a **single record** and rewrites it whole, which is safe for a handful of elders and wrong here for two reasons.
- The Forms library is open to **editors**, who are many. Two filing at the same moment would both write the whole tree, and the second would silently discard the first.
- A form's id is a **public address**. A form that fell out of the shared tree would still be taking answers while nobody could find it to close it.

So the library lists the `forms` collection exactly as it did before folders existed. **Filing changes where a form is drawn, never whether it is**: a form nobody filed sits at the top level, and one whose folder has been deleted comes back there.

On screen it is the Document Library's behaviour, deliberately — inline creation with no dialog, drag to move with a **"Move to…"** fallback, rename in place, and the one confirmation on the page before a full folder goes, **naming how many forms go with it at every depth**. The count is what makes the question answerable.

_Avoid_: form tree, form structure (both name the storage this deliberately is not)

### Forms library
The page the [[Form Template]]s live on, and **a place you navigate into rather than a list you pick from** ([ADR 0053](docs/adr/0053-the-forms-library-is-a-place-you-navigate-not-a-pane-you-pick-from.md)). A full-width list; opening a form goes to the form's own page carrying its questions, its settings and its responses. Modelled on the [[Document Library]], which is the closest sibling this feature has — not on the [[Roles Manager]]'s split pane, which cannot hold a folder tree beside an editor and would have to be thrown away the moment folders arrive.
- **Folders arrived with MS-361.** The breadcrumb has depth, every level navigates, and every level takes a drop — dragging something onto `Forms` is how it comes back out of a folder. See [[Form Folder]].
- Carries a **search across every form**, and a **hide-closed** toggle that is **on by default** — a [[Closed]] form is a record, and this page is a working list. What is folded away says so, and says the links still work.
_Avoid_: forms manager, forms dashboard, the forms pane

### Form Mode
What a [[Form Template]] produces, chosen when the template is made and near-unchangeable afterwards — once answers or documents exist against it, switching would leave records nothing knows how to open, and the refusal names the count.
- **`document`** — filled in **once**, and the filled-in thing *is* the record. Lands in the [[Document Library]] like anything else written in Mosaic. The Elder Interview is the case. The same template is deliberately used many times, each use producing a separate [[Form Document]].
- ⚠ **A `document` template has no [[Answering rung]], no link, no closing date and no Responses tab**, and none of those are merely hidden — the model forces them, because a stored record claiming to be a document with a published link would be believed by everything downstream. The rung is stored as **null** rather than a plausible value nothing honours: a field that looks like it decides something while deciding nothing is what somebody later writes a permission check against.
- **`responses`** — **published** to a link, answered by many people, read as a tally. The church poll and the bible-study sign-up.
_Avoid_: form type, template kind, output type

### Response
One person's answers to a `responses`-mode [[Form Template]]. Counted on the **Responses tab**; never shown to the person answering (see [[Answering rung]]). Distinct from a [[Form Document]], which is a record rather than a data point.
- **A Response may be partial.** Only *required* questions must be answered, so "four of five questions" is an ordinary Response and not a broken one.
- **The Responses tab changes shape with [[Attribution]].** An anonymous form has no people to list, so it leads with the per-question tally. An attributed form leads with **who answered**, one row each, opened one at a time — two answers are a list of people, not a chart — and the tally sits a tab away.
- **An anonymous answer's handle is positional, never chronological** ([ADR 0052](docs/adr/0052-a-secret-ballot-keeps-two-lists-that-cannot-be-joined.md)). Answers are read back in a stable shuffle keyed by the form, so "answer 6" means the same thing to two elders reading at once and says nothing about when it arrived. **No timestamp is shown against an anonymous answer at all** — not a date, not "3 days ago". An attributed answer keeps its timestamps; it already says who gave it.
_Avoid_: submission, entry, result

### Form Document
What a `document`-mode [[Form Template]] produces: a form somebody fills in **once**, where the filled-in thing *is* the record. An Elder Interview, not a poll. Distinct from a [[Response]], which is one data point among many.

**It is an [[Elder Document]] with a third `docType`** ([ADR 0055](docs/adr/0055-a-form-document-is-an-elder-document-with-a-third-doctype.md)) — not a new kind of record and not a new place. A [[Care List]] already carries its own payload instead of a body of prose, so a document holding something other than TipTap was the existing idea used a third time. It follows that the [[Document Library]] lists, files, renames, moves and deletes it with no special case, and **no Firestore rule changed**.

**It keeps the form's structure rather than becoming prose.** A date question is still a date control; a multiple choice still shows **every** option with the chosen one marked, so it reads as a record of what was asked as well as what was answered; a [[Section heading]] is still a heading. Every answer stays editable — opening it a year later and changing one is ordinary. The controls are the same code the [[Form Template]]'s public fill-in page draws, written once.

**It carries a copy of its template's questions, not a reference.** Editing the template afterwards never reaches into documents already made — a record has to keep the question it was actually asked, the same reasoning that **retires** a question rather than deleting it on a `responses` form. A document whose template has since been deleted still opens.

**It saves one answer at a time, and updates live** (MS-431). Each answer is its own field and a save writes only the answers that changed — the whole answer is the unit, so a picked person's id and name, or a select-all list, travel together. Two elders on two questions never overwrite each other; each question that asks something, and the title, is a [[Box lock|box]]. Where a [[Personal shepherding document]] is filed is **settled from the stored record**: after saving who it is about, the writer (page or assistant) asks the stored document whether its subject and its filing agree and moves it if not — a step that can be repeated, so two writers settling at once end in the same place, and a move that was missed is repaired by the next save or opening.

⚠ **A Form Document is elder-gated today**, because it lives among the [[Elder Document]]s and that collection is open to Elders, super admins, and a [[Pastoral Assistant]]. Its template's [[Answering rung]] therefore governs nothing, which is why a `document` template does not have one. A non-elder Form Document is a real future ticket, not an oversight — ADR-0055 names the two routes.

**It is started from either place a document lives** — the [[Document Library]]'s *new document → form document*, or the **Documents tab of a [[Shepherding Profile]]**, which is where an elder is already standing when the interview is about the person in front of them (MS-405). The profile tab offers a Note and a Form Document and no [[Care List]]: a Care List is a list over the whole directory and means nothing scoped to one person. Both draw from one list of what may be made, so the two menus cannot drift apart.

⚠ **On a phone you can open one but not yet make one.** The native Documents screen opens a Form Document in the shell; the new-document flow there offers only a note and a care list, because it does not read the template list. Making one is done from the Documents page on the web or in the shell.

**Deleting the template deletes the answers, and only a function can.** `form_responses` is closed to every client — answers are written server-side, and a delete is a write — so the browser's delete could ask the question and never carry it out: a form that had ever been answered could not be deleted at all. It goes through `deleteFormTemplate`, which checks the rank itself, takes the [[Response]]s (and with them their uploads, through the cleanup trigger), clears the ballot ledger nobody else may even read, and then removes the template.

_Avoid_: form response (that is a [[Response]]), filled form, submission

### Personal shepherding document
A [[Form Template]] in `document` mode that is an interview **about somebody** — a membership interview, a first visit, an exit conversation. Ticked by an elder or super admin on the builder, stored as `shepherdingDoc`. Two things follow, and they are one thing said twice:
- **The first question is always the [[Directory Person picker]]** that names who it is for, at a fixed id, required, and not the author's to move, duplicate, retype or delete. The wording is theirs to change; the question is not. The model puts it back on the next save, and the builder refuses rather than letting it quietly reappear.
- **Every [[Form Document]] made from it lives in two places** — the [[Document Library]] and the **Documents tab of the [[Shepherding Profile]]** of whoever that first answer names. Started from the Library, it files itself onto their profile as soon as the picker is answered, and **moves** if the answer is changed. Started from somebody's profile, it opens already answered with them and files itself into the Library. Either way it is in both by construction, so there is nothing to opt into.
⚠ **The subject is read off the answers, never off the template.** A Form Document keeps a copy of its questions and never looks at its template again (ADR-0055), so the fact that it *is* one of these is **stamped on the record** and the subject is read under the fixed question id. That is what the fixed id is for.
_Avoid_: person form, profile form, subject question (fine in prose; the thing is the document, not the field)

### Response export
A form's [[Response]]s as a CSV an editor downloads. One row per Response, one header row, UTF-8 with a byte-order mark so a spreadsheet opens it as text rather than mangling accents.

**Deliberately wide.** A metadata block (`Form`, `Form ID`, `Exported on`, `Answer #`), then one or more columns per question in the order the form asks them. A [[Directory Person picker]] exports two columns — the id and the name. A [[Form upload]] exports three — the file's name, its size, and where it is stored. A [[Section heading]] exports none, because it asks nothing. **Retired questions keep their columns**, because they still hold answers.

⚠ **An anonymous form IS exportable, and its export carries exactly what the screen carries.** This was an open question and it is settled: an export is not a new disclosure, because the Responses tab already shows every anonymous answer to any editor, and the list of who answered is the ledger — which no client may read at all (ADR-0052). Refusing would have protected nothing already visible while pushing somebody towards retyping the answers by hand, which has none of these protections.

So an anonymous export carries **no name, no person id, no timestamp of any kind, and no Response id**. Its rows come out in the same **stable shuffle** the screen uses, never arrival order — a file keeps whatever order it was written in for ever. The row's handle is positional, the same "Answer 6" the screen shows.

**What a form does not hold, it does not export.** Those columns are absent rather than empty: an empty column invites somebody to go looking for what should fill it.

An upload's column carries its **storage path, never a link** — the same rule as everywhere else (ADR-0046). The file is assembled in the page from responses it has already read, so exporting reads nothing new.

_Avoid_: report, download (the verb, not the thing), spreadsheet

### Directory Person picker
A [[Form Template]] question answered by choosing somebody from the church directory rather than typing a name, so the answer joins up with the [[Person]] record instead of being a string to match by hand.

It carries a **scope** — anybody, members, people who are not members, or the carriers of one [[Shepherding Tag]].

⚠ **A picker cannot go on a `public` form**, and the model refuses to store one that does. Reading the directory needs an account (ADR-0031), so on a form anybody can open the picker could only ever be an empty list or a leak. The builder greys `public` and says why; adding a picker to a form already public moves it to Members and says so.

⚠ **The list of people is narrowed on the server**, and arrives with the questions through the `publicForm` function. The fill-in page has no Firestore at all — that is ADR-0051 and it is why a stranger can answer a form safely — so the picker could not read the directory even if it were allowed to. Filtering there is also the stronger version: people a scope excludes are **never sent**, so a tag's membership cannot be read out of a network response by somebody who was only shown a search box. Only an id and a name ever leave the server.

**A tag is offerable as a scope only if it hides neither itself nor its carriers.** `hiddenFromOthers` hides the tag; `hidePeople` hides who carries it. Both exclude a tag here — hiding a tag's name while handing its membership to whoever opens the form is the wrong half of the job.

The answer stores the Person id **and their name as it read at the time**, so a [[Response]] stays readable after somebody is renamed or leaves the directory.

It is drawn as **one box you type into with the matches dropping under it**, the same shape as the person picker on the [[Order of Service]], because it is the same act and people have learnt that one already. The markup is shared by the two pages that draw a question (`form-question-markup.js`) and so are its styles (`form-question.css`) — they were not, once, and the picker drew as bare HTML on both.

**Adding somebody from the picker (an editor's row).** When the name being typed is nobody the directory holds, an **editor or above** is offered a last row that opens a card and adds them then and there — name, sex, birthday and contact, the same fields the [[People Manager]] asks for when it creates a Person. Their family, tags and shepherding record are still added in the directory itself. Below editor there is no such row: the directory is editor-authored and the door for everybody else is a [[Directory Request]], which an editor approves. ⚠ **The rank is decided on the server**, which sends the page a yes or no; the page only decides whether to draw the row, and the `addPerson` call checks again on the way through. One card (`new-person-card.js`), two doors — the elder's [[Form Document]] writes `people` as a signed-in elder, the fill-in page goes through `publicForm` because it has no Firestore to write with.

_Avoid_: people picker, member picker (a scope, not the type)

### Form upload
A file or an image somebody sends with a form answer.

⚠ **The Cloud Function writes it, not the browser.** `storage.rules` requires an account for everything down to the catch-all, and somebody answering a public form has none — there is no rule that could let them upload without opening the bucket. So the bytes travel through the same closed door as every other public write (ADR-0051), and the upload path says `write: if false` for everybody, which needs no reasoning about who is asking and cannot be loosened by accident.

⚠ **It is fetched, never linked** (ADR-0046). `getDownloadURL()` mints a token that bypasses every rule and never expires, so one forwarded link would make an editors-only file public permanently. Uploads are written with that token emptied, a test bans the call outright, and the Responses tab downloads the bytes as the signed-in reader so the rule is checked every time.

**5MB per file**, which is smaller than an [[Event Attachment]]'s 25MB and is a consequence rather than a preference: a callable request is capped near 10MB and base64 inflates by a third. Raising it means minting a signed upload URL in the function — a different design with its own leak surface.

⚠ **A big photo is redrawn smaller rather than refused.** A phone camera makes 8 to 12MB pictures and the person holding the phone has no way to shrink one, so refusing would end the form there. A photo over 1.5MB is redrawn to 2000 pixels on its longest edge and saved as JPEG before it is sent — kept only if the result is actually smaller, and the original goes as it was if the browser cannot redraw it. **A GIF or an SVG is never touched**: a canvas keeps one frame of an animation and silently drops the rest, and it turns a vector into pixels at one size. What still meets the cap is a big *file* — a video, a long scan — and that is what the signed-URL ticket is for.

The stored path is built from the **question's** id, never the name the file arrived with: a path built from something a stranger chose is a path a stranger can aim. The original name is kept in the record, where it is data rather than an address. Deleting a [[Response]] deletes its uploads, server-side.

_Avoid_: attachment (that is an [[Event Attachment]], stored and ruled differently), download link

### Answering rung
Who may answer a [[Form Template]] — `public`, `member`, `editor`, `elder` — reusing the [[Event visibility]] ladder rather than inventing a second one. **`public` is the only rung that needs no account**, because proving you are a member requires one; "is sign-in required" is therefore not a separate switch, it is read off the rung.
- **A `public` form is link-only and unlisted** ([ADR 0051](docs/adr/0051-a-public-form-is-served-and-answered-through-one-closed-door.md)). You can open a form whose link you were sent; you cannot ask what forms exist, and an id is not guessable.
- **A signed-out person never touches Firestore.** One Cloud Function hands out the questions and takes the answer, and `firestore.rules` gains nothing — the public path is a door with somebody standing in it, not a hole in the wall. Public submissions pass an invisible bot check (App Check). **Today that check is in monitor** (MS-508): the answering page collects a token; `publicForm` logs missing or invalid ones and does not refuse them. Enforce is a documented, Atlas-escalated param flip (`PUBLIC_FORM_APP_CHECK_MODE`), not the committed default — turning it on in one step already locked the church out of its forms. Break-glass: `docs/ops/ms-508-app-check-break-glass.md`. The MS-364 rate limit is complementary, not a replacement.
- **A form's link carries a random token, never its title.** `/f/7bQm2xK9vRt4Lp8sYw3NcF` — 128 bits, base58, stable for the life of the form. A readable slug like `/f/monday-food` is a *guessable* slug, and derivable from the form's own name, which is the enumeration the closed door exists to prevent. The form page carries a **copy-link row**, because you come back on Thursday and want the link again.
_Avoid_: visibility (that is [[Event visibility]]'s word for an Event), audience, access level, slug

### Elders only
Separately from the [[Answering rung]], and above it: whether anybody below an elder may **see** the form at all — in the [[Forms library]], in the builder, and on the [[Responses tab]]. The rung says who may *answer*; `elder` there still leaves the template, its questions and every answer open to any editor, because the library and the Responses tab are the editor ladder. So this is the narrower thing, stored as `elderOnly` on the [[Form Template]].
- **Only an elder or a super admin may switch it on — and only they may switch it off.** An editor who could clear it could read the lot, so the rule refuses an editor whose write would leave *or* arrive at an elder-only form. An **admin is not an elder** here, the same way `isElder()` has always read.
- **It moves the [[Answering rung]] to `elder` with it**, forced in the model and refused again at the door. A form nobody below an elder may open, answerable by members, is a record that contradicts itself — and the link still works whatever the library shows. Being served an elder-only form you may not see answers **"there is no form here"**, not "not open to you": its existence is one of the things being kept.
- **The flag is stamped on every [[Response]] and written into every upload's path.** A rule cannot afford to read the form once per answer ([ADR 0018](docs/adr/0018-event-visibility-is-stamped-on-the-occurrence.md) §5, the same reason [[Event visibility]] is stamped onto each occurrence), and `storage.rules` cannot see a Firestore field at all — so an elder-only form's files live under `form_uploads_elder/`, chosen in one place (`uploadPath`). Whoever may read an answer may read what came with it, and shutting one has to shut the other.
- ⚠ **Every form and every answer carries the flag, false included.** A rule that narrows per document does not narrow a **query**: Firestore refuses the whole query unless it can see every row it could return is allowed, so a reader below elder asks for `elderOnly == false` by name — and that cannot match a document where the field is absent. Saves write it now; `scripts/backfill-form-elder-only.js` stamped the ones that pre-date it, and it must be run **before** the rules deploy or the library goes blank for every editor who is not an elder.
- **A [[Form Document]] template is not forced shut**, though the documents it makes are elder-only already by living among the [[Elder Document]]s. Forcing it would quietly take every existing document template away from the editors using it.
_Avoid_: private form, hidden form, elder rung (that is the [[Answering rung]]'s top value, which is a different question)

### Attribution
Separately from the [[Answering rung]], whether a [[Response]] records **who** gave it. On a signed-in rung that means stamping the [[Person]]. On `public` there is no Person to stamp, so a name is a *question on the form* like any other — the form asks, rather than Mosaic knowing.
_Avoid_: anonymous (as the field name — attribution is the setting, anonymous is one of its values), named, identified

### One Response Each
A [[Form Template]] setting: may a person answer more than once. **Only available on `member` and above**, because a `public` form has no account to key on and half-enforcing it with a browser cookie would be a promise the thing cannot keep. **Only meaningful in `responses` [[Form Mode]]** — a [[Form Document]] is filled in repeatedly by the same person on purpose. A member who has answered may go back and **change** their answer until the form closes; they never get a second one.
- **It combines with [[Attribution]] off to make a real secret ballot**, and the two lists that requires may never be joined ([ADR 0052](docs/adr/0052-a-secret-ballot-keeps-two-lists-that-cannot-be-joined.md)): the answers carry no person, the ledger carries no answers, and timestamps are coarse because millisecond ordering would line them back up. The form says so in its own words — *we record that you answered, we do not record what you said* — because the promise the church hears must be the one the storage makes.
_Avoid_: single submission, one vote, unique response

### Closed (a form)
A `responses`-mode [[Form Template]] that has stopped taking answers — pressed shut by an editor, or reached the **closing date** set when it was published. A closed form's link still works and shows the form's **title and when it closed**, never the questions and never the tally: a working link that renders as not-found reads as broken and generates a phone call, and showing the tally would hand every answer to whoever holds a forwarded link. Closing also ends a member's right to change their answer.
_Avoid_: expired, archived, disabled, locked

### Answering a form
What the person filling one in sees. They get the questions, and on submitting they get **a thank-you and nothing else** — never the running tally. Showing the split changes what later people answer, which quietly ruins the poll being run, and on a `public` form it would let a stranger holding a forwarded link read everybody else's answers.
- **Nobody is notified when an answer arrives.** The Responses tab is the inbox and an editor goes and looks. Pushing an answer at a named person is real and wanted — MS-271 needs it — but it is its own ticket, not part of proving a stranger can answer safely.

## User Interface Conventions

### Autosave
**A page editor saves itself; a dialog keeps its button** ([ADR 0032](docs/adr/0032-a-page-saves-itself-a-dialog-does-not.md)). The line is whether you are looking at a record or at a form proposing one: a page editor is already open on something that exists, so every edit is a further fact about it, while a dialog's Cancel is what makes it safe to open — and most dialogs here double as the way a thing is *created*, where there is no record to write into yet. Autosaving surfaces: the **Order of Service**, both **Service Guide** editors, your own details on the **profile page**, and — since [ADR 0004](docs/adr/0004-person-panel-sync-model.md) — **Elder Documents** and the **Care List**. The debounce is **1.5s** everywhere except the Order of Service, which waits **3s** because its save also settles [[Involvement]] and re-runs [[Fairness]]. The **Save button stays** on every autosaving surface and means "write it now" — it cancels the pending timer. A status chip carries the state (Unsaved changes → Saving… → Saved). A **failed autosave is silent** (the chip goes back to unsaved and the next edit retries); a save you pressed still reports its error, and never re-arms itself, because retrying a refused write on a timer is a loop with no end.

**A shared definition waits for Save** ([ADR 0080](docs/adr/0080-liturgy-orders.md)). The [[Liturgy Orders page]] is a page editor, and it still keeps a draft and writes it with **Save**, with **Discard** beside it. Everything there is read by other Sundays: an order halfway through being rearranged, or an element taken out on the way to putting it somewhere else, would be live on every Sunday that follows it for as long as the editor took. An autosave there publishes the steps, and only the result was meant. Save is disabled until something changed, and leaving with a draft asks first.

**A Sunday saves the fields you changed, not the Sunday** ([ADR 0034](docs/adr/0034-a-sunday-saves-the-fields-you-changed.md)). The Order of Service used to send its whole in-memory copy on every autosave, so with two editors on one Sunday the second timer to fire wrote a minutes-old blank over the other's hymn — silently, because from Firestore's side a stale blank is an ordinary field write. A save now diffs the loaded snapshot against the current one and writes dot-path updates for the difference only; a slot nobody touched is not in the write, so it cannot lose a race it never entered. The unit is the **liturgy slot**, not the leaf inside it, because a hymn's id and name are chosen as one act. Dot paths require `update()` — `set(merge)` would read `liturgy.hymn1` as a field *name* containing a dot and build a second liturgy beside the real one. Autosave made the old behaviour worse rather than better: a button fires when somebody decides they are done, a 3s timer fires while they are still thinking.

### Services
The week-by-week view of Sunday **Services** — the Sunday Service series and nothing else. **Renamed from "Service Calendar"** (MS-99): unchanged in function, renamed so it is not confused with the [[Calendar]], which is a different view.
- **Planning view**: the Table View opened out to every liturgy slot, for writing many Sundays in one sitting — the shape a [[Service guide party]] needs, where you fill one hymn slot down twelve weeks rather than opening twelve Sundays one at a time. A button bottom-right folds the **Directory** back to a rail and releases the page's reading width, so the liturgy columns have room. The liturgy columns are the same in both: the orders toggled on above the table, lined up. Standard's come first, in its order, then the others by name. A hymn lines up with a hymn, a scripture with a scripture, a prayer with a prayer, and the same element is always one column — so a row of a Standard Sunday reads the service left to right, and Liturgy 2 as baptism, hymn, prayer beside Liturgy 1 as hymn, hymn, prayer adds the baptism and nothing else. A differently named person event or other does not line up. What does not line up is its own column, and when more than one order is on that column is labelled with its order. One order on its own is not labelled. A cell shows the element that Sunday's own order lined up there. Standard alone is on until somebody changes it, and the choice is remembered on that device ([ADR 0080](docs/adr/0080-liturgy-orders.md)). A cell for an element the Sunday's own order does not carry still shows what the Sunday holds there. Hymn and scripture cells are inline-editable — hymn cells search the same index the Order of Service uses, scripture cells open the same verse picker. A person event shows the person in the cell. A baptism cell is read-only, because who is on it has side effects the Order of Service owns (a baptism writes the candidates' `baptismDate`). A Sunday that already names who carried an element still shows that name under the value. Date, Theme, Leader, Preacher, Music, Prayers and **Prayed For** (the two people the pastoral prayer is for) stay whatever is toggled. The rail's arrow swings the Directory out as a **drawer lying over the table** (pushing would shift every column sideways each time somebody checked a date) and shuts again on a click; the way out of the view is the button that says so. _Avoid_: Spread, Grand view, hyper mode.
- **Assigned**: who agreed beforehand to *write* a given Sunday's order of service — a badge at the leading edge of each row in the Planning view, showing their photo with their first name under it. Stored as `assignedWriter`. ⚠ **Not a [[Role]] and not an [[Involvement]]**: everywhere else on this page putting a person on a Sunday means they *served*, which writes an involvement record and moves their number in [[Fairness]]. Volunteering to fill in a planning row is not serving, and crediting it would make whoever takes the most Sundays look over-used and stop being asked. Deliberately short-lived — [[Element authorship]] is what replaces it, which is why the field is named for the writer rather than the vaguer "assigned to".
- **Baptism Indicator**: 
  - **List View**: A blue status badge with a `water_drop` icon.
  - **Table View**: The Standard order's Baptism element column, showing the Baptism Candidates' names.
  - **Editing**: Read-only in the calendar; Baptism Candidates are managed in the Order of Service editor (linked to Person records). `hasBaptism` is set on save: the Sunday's [[Liturgy Order]] carries the baptism element and somebody is on it ([ADR 0080](docs/adr/0080-liturgy-orders.md)).
- **Sermon passage**: shown in **both** views — the Sermon element's column in the Table View, and a `menu_book` line under the theme in the List View. It carries as much of "what is this Sunday" as the theme does, so a view that hides it is answering the question half-way. It reaches the phone's services list and both **Sunday at a Glance** panels for the same reason.
- **Editing Summary**: 
  - Baptism Candidates are linked to People and editable from the Order of Service editor (read-only in the calendar).
  - Which [[Liturgy Order]] a Sunday follows is chosen on its Order of Service. Choosing one translates what was filled in. The [[Liturgy Orders page]] is where the combination and sequence change. The parts are the five kinds.

### Calendar
The view over **every** [[Event occurrence]] the signed-in person is allowed to see, not just Sundays (MS-99). Editors and above create Events here; what each person sees is governed by [[Event visibility]].
- Distinct from [[Services]], which shows Sundays only and remains the surface for editing a Service's liturgy.
- Loads with **two queries merged client-side** — one filtered by the viewer's rank, one `array-contains` their Person id for `participant`-visible Events. Firestore cannot express that as a single filter, and an unconstrained query **errors outright rather than returning fewer rows** — a failure that looks exactly like "this church has no events". The same trap is documented in `firestore.rules` for the relationship collections.
- **Signed out is not an empty month, and the two look identical unless the page says so.** A signed-out Calendar still draws, because the Sunday Service is fetched **by id** regardless of who is asking while every other Event is filtered by the rungs the viewer's rank may see. So a lapsed session renders as a church that holds a service on Sunday and does nothing else all week. Both Calendar pages say when nobody is signed in and offer the way back; the phone app asks for a sign-in on launch rather than opening on a stranger's home screen (**"continue as guest" is remembered**, or the redirect would undo it).
- **On a phone it is a different screen, not a narrower one.** Inside the mobile shell the desktop grid, toolbar and rail panel stand down and the phone draws its own (MOS-41). Swapped on the shell rather than on a media query, because the same 390px window on a desktop still has a mouse and gets the desktop screen. One switch at the top flips between two views, and the device remembers which:
  - **List** — the week the picked day is in, as a strip of seven days (today a filled circle, ‹ › a week at a time, across month lines), then every day from the picked one on, each event with its time first. The two weeks before fold behind *Show N earlier*. The month's name opens the Grid.
  - **Grid** — the month, each day naming up to two events in their colour and *+N* for the rest, and the picked day's events right under it. Tapping a day never changes the view.
  - **Above both, in the same place: the door to [[Commitment|Your commitments]].** A banner counts the answers you owe from today on, across every month loaded rather than the one on screen, and names their Roles; with none it is a quiet link that claims nothing ("See everything you are down for"), because the phone cannot see the whole year. It always opens Your commitments — the phone Calendar never asks you to confirm. An editor's **Needs sorting** sits under it, on top in both views too: the same place in both wins over the tapped day sitting higher.
  - **The phone Event page puts *Your part* first**, above the tabs, with **I can do it** and **Can't make it** while the place is unanswered and the date is ahead — the same `answerAssignment` callable as Your commitments. Back names where it goes.
- **On a desktop the Calendar is two sections filling the window**, not cards on a page: the month (or the List) on the left, *You in {month}* on the right, each scrolling on its own. The page itself never scrolls. The List starts at this week, with the weeks before it folded behind one line.
- **Needs sorting is an editor's warning box, not a panel.** It sits in the toolbar only while there is something to sort, counts every month loaded rather than the one on screen, and opens a list of the places somebody declined. **A date already gone never counts**, declined or unanswered: nobody can fill it now. *Did they serve?* is still asked, quietly, on the past date itself. The **Show** ticks do not touch it, and a member is never shown it.
- **The personal card is *You in {month}*, beside the month — on a desktop only.** The phone has the banner above instead (MOS-41). It follows the month on screen and drops anything already past, so a serve already done never reads as something still to do. (It was briefly an *Upcoming* card at the top with a window of its own; the complaint that caused that was really about where the card sat, and next to the month, with the month in its heading, following the grid is the obvious behaviour.) It ignores **Only mine** and the **Show** ticks: those govern the grid, and a serve of your own is not something a display filter should be able to hide from you. Its rows come from the same model as [[Commitment]]s, so the two cannot disagree about one Sunday.
- **The liturgy counts as yours (MS-828).** A [[Liturgical Roles (locked)|liturgical Role]] you hold shows on the card, read-only, "on the booklet", never with Confirm/Decline. That Sunday also counts as **mine**, so it survives **Only mine** and its chip names the Role. It is read from the Sunday's service record, not from an Assignment.
- **A place still to fill is not the same alarm as somebody saying no.** An editor sees, on the grid and in the list, how many **places to fill** each date ahead still has — a place being open when nobody is in it *or* when the person in it declined. One rule covers both, so the warning comes back by itself when somebody pulls out, with nothing having to remember it was ever cleared. It is said **on the event and nowhere else** — an amber line under its name, "3 places to fill" — because the event is what you click to fix it. Amber, never the error red: **red is spoken for**, every future date has open places at some point, and in red the colour that means "somebody said no" would stop meaning anything. The amber is the same one an Event can be painted, which is not the clash it looks like: **a chosen colour only ever draws the bar down the side of an event, and what the app has to say is always words**. The "You: Coffee" line reads off `mine` rather than off the event's kind, so a place to fill on the same event never hides it. Editors only — a member cannot fill a place, and a count they can do nothing about is weather.
- **The count cannot be stamped on a date.** It depends on the Roles the [[Event series]] carries *today* and on each Role's slots, so a stored flag would go stale the moment a Role was added to the series — and the dates with the most to fill are precisely the [sparse](#event-occurrence) ones that have no document at all. So `loadCalendar` stamps `seriesRoleSlugs` at read time (stripped on the way back out, exactly as `seriesColour` is), and an editor's read brings back the rosters of the dates from today on that **already have somebody on them**. A date nobody is on needs no read: every place on it is open by definition.

### Recurring Events
The list of every [[Event series]] the signed-in person may see — the room the series live in, replacing the Calendar's old single "Sunday Service" button, which was the only door to the only series anybody had and did not survive the second one. Reached from the Calendar's header, at `recurring-events.html`.
- **One pane, two roles (MS-287).** Picking a series opens the same tabbed pane whoever is looking — it used to fork into an editor's four-tab pane and a plain member's separate flat list, which was how the editor's "The next few" card and the member's own list ended up saying the same thing on two different screens. Now `tabs` filters by role instead of the page forking:
  - **Dates** — everyone's. Each upcoming occurrence as its own card (styled like the [[Services]] page's List View), with a button through to that occurrence's own Event page. Fixed to today forward — it does **not** move when an editor pages the Rota tab's own window, which is a separate read (`upcomingOccurrences`, kept apart from the Rota's `occurrences` on purpose).
  - **The Event** — everyone's. The series' pattern, time, place, description and colour. Read-only for a member (plain text, no inputs, no save controls); an editor gets the same fields as editable, plus **Change pattern**.
  - **Rota, Roles & rules, Who can see it** — editor-only, unchanged. The rota grid ticks columns and carries the one door into [[Auto-assign]] (where drafting or a [[Blank draft]] is chosen) — that footer shows on the Rota tab only. On the Sunday Service the grid also draws each liturgical Role as a **read-only** row from that Sunday's service record (MS-831): several names in one cell for Music Helpers and prayer leaders, *Nobody yet* for an empty place, and never counted in a column's places; Roles & rules is where [[Cross-Role Rule]]s are written; Who can see it sets the series' [[Event visibility]] rung.
  - Both roles land on **Dates** by default now — a member's old effective default ("Coming up"), and, since review on the ticket, an editor's too rather than Rota.
- Each role sees only the events its own rank may see: the series read is constrained by [[Event visibility]] like every other, so a member's list simply does not contain the elders' meeting.
- **Almost read-only, deliberately** — everything on the grid has a screen that owns it, and a fourth surface that half-edits a roster is how two of them start disagreeing about the same Sunday. The one write over the *roster* is **emptying the ticked dates**, which earns its place because it is the only change that reads across a run rather than down a single date.
- **[[Cross-Role Rule]]s are written here, under the grid.** Not an exception to the line above: a rule about a pair of Roles is a fact about the **Event**, not about either Role and not about any one date, so this is the screen that owns it rather than a fourth screen borrowing it. The [[Roles Manager]] cannot hold it — a Role Definition travels to every Event that runs it, and this rule is only true where both Roles run together.
- **A series' page comes back here, not to the Calendar.** The Calendar draws dates, and a pattern is not a date, so it has no chip to arrive from — a series is only ever reached from this list, and sending it back to the Calendar ended the journey somewhere that could not show the thing just left. One **date** still belongs to the Calendar. Creating a recurring Event lands here too, opened on the one just made.

#### Month strip
The phone's month: seven columns of day numbers, each carrying up to **three dots** — one per Event on that day, in the Event's own `colour`, with the needs-sorting red overriding it exactly as a chip's bar does. A glance, not a list: the count lives in the cards underneath. Tapping a day shows that day; tapping into a neighbouring month's corner goes to that month, because those dates are not loaded and drawing "nothing on this day" for one of them would be a lie rather than an empty day.

### Service Analytics
The read over the whole history of the church's services — hymn usage, a Bible heat map, each Person's serving history, and who has been the pastoral-prayer subject and when. At `analytics.html`, reached from a dashboard card.
- **Editors and above.** It turns the service record into *who has served, how often, and when they last did* — a planning tool for the people who staff Sundays, and a different thing from a member reading the rota. The card is injected behind the same gate rather than sitting in the page, because a card in the markup is a card a member clicks and is refused on arrival.
- **The refusal lands before the read, not after the draw.** A page that assembles every Person's serving history and then declines to render it has already handed it to the browser.
- ⚠ **A door, and the lock behind it sits lower.** `people` and `involvement` need an account since [ADR 0031](docs/adr/0031-the-directory-asks-for-an-account.md), but this screen is editors-and-above — so a member who types the URL is stopped by the screen and by nothing else, and could still assemble the same picture with a query. (`services` stays world-readable: the congregant-facing Service Guide is on the other side of it.)
- People carrying a tag with `hidePeople` are filtered out of the People's Involvement table for anyone below elder — the same per-tag visibility the [[Membership Directory]] honours.

## Printables — MS-359

**Printable**:
A project the church lays out and prints — a membership directory, a service guide, an event handout. A name, the folder it is filed in, the [[Page template]] it was made on, and its **pages**. Stored in `printables` as a tree of elements, never as HTML ([ADR 0056](docs/adr/0056-a-printable-is-a-tree-of-boxes-not-a-template-of-tags.md)); it holds which field feeds which element, never the values ([ADR 0057](docs/adr/0057-a-printable-reads-live-data-the-snapshot-on-an-event-is-the-frozen-copy.md)). The successor to the [[Service Guide Template]] system, which stays in production until MS-401's gate is met.
_Avoid_: document (reserved — a Printable is not a [[Document]] and never appears in the [[Document Library]]), template (that is what it is made *on*), project (fine in prose; not the name)

**Printables library**:
The page (`printables.html`) where every Printable lives, filed in folders exactly the way the [[Forms library]] files forms — a place you navigate into ([ADR 0053](docs/adr/0053-the-forms-library-is-a-place-you-navigate-not-a-pane-you-pick-from.md)), flat records where a Printable remembers its folder and a folder does not remember its Printables ([ADR 0054](docs/adr/0054-a-form-remembers-its-folder-a-folder-does-not-remember-its-forms.md)). The folder walks are one shared module, `filing-core.js`, which the Forms library now reads through its old names. Editor and above. **Duplicate** is a library action: a guest directory is the members' directory copied and given one different filter.
_Avoid_: Printables manager, printables page

**Page template**:
What a Printable is made on: a paper size (Letter, Legal, Tabloid, Half Letter, A4, A5, 5×7, 4×6), an orientation, and a **pixel density** (96, 150 or 300 pixels to the inch). Chosen once in the picker when a new Printable opens and fixed for its life, because every measurement in it is written in those pixels. A page's size in pixels is inches × density. A **custom page template** is a page somebody built, saved with its paper, margins, stylesheet and elements (`printable_templates`) so the next Printable can start from it.
_Avoid_: paper (that is one part of it), layout, master page

**Element**:
One real HTML element on a page: a **box** (a div that holds others), a run of **text** (p, a heading, a span — one string with CSS; bold words are more elements, not rich text), an **image**, or a **page number**. A page number sits on top of the page and out of the flow: drag it anywhere, or snap it to a corner, an edge, or the middle, with an inset from the paper edge. It prints which sheet this is. **Start numbering from here** is off until someone turns it on. The first sheet with it on shows 1, sheets before that are left blank, and later sheets count up. Only the earliest one counts. **Mirror on the facing page** is off until someone turns it on; on, every other sheet reflects that place across the middle. It takes no [[Binding]] and no [[Repeat]]. The other kinds carry inline CSS, an optional name, and optionally a [[Binding]] or a [[Repeat]]. The **element panel** on the editor's left edits whatever is selected in plain words — size, position, spacing, border, background, font, alignment, how children are arranged — and a **custom CSS** box takes the rest. A parent in the **Elements** tree folds its children underneath it so a deep page is not a long list; picking an element on the canvas opens the folds that hide it. Who an [[Repeat]] stands for is the **query** in the [[Data drawer]], not this panel. The **code view** shows the page's elements as HTML and its stylesheet as CSS; an edit there is parsed back into elements, ids and wires intact, and refused by line when the markup is broken.
_Avoid_: node (the code's word, not the church's), component (the ADR 0008 word), widget, page-number connector (that chip is gone; a page number is an element)

**Sizing** (**Hug**, **Fixed**, **Fill**):
How an [[Element]] takes its width and its height, said the way the layout tools people already use say it: **Hug** is as big as what is inside it, **Fixed** is the number you typed, **Fill** is as big as the space its parent gives it — for a box straight on the page, margin to margin. The mode is never stored; it is read back off the element's own CSS (`printable-core.js`), so a page written by hand in the code view reads the same as one clicked together in the panel. What Fill has to write depends on what the parent does with its children — a share of a row, a stretch across a column, an auto width in a plain box — and **Align self** says how an element sits across that. Padding, margin and border width are each shown at whichever **fidelity** they need: all four sides the same, the two pairs, or each side on its own, the same three the page's margins offer.
_Avoid_: auto layout (Figma's word, and it names the parent's side of it), stretch (that is one align, not a size), hug contents

**Data drawer**:
The editor's right panel, and the one place a Printable asks the website for data. It has three parts — query builder, Fill-in library, general live data — and every source in the catalog has exactly one home among them. A selection wire lands on the query builder when the bind is a query source; otherwise no line.

The **query builder** is the first part and never folds. It offers every source this viewer may read, a **single** or a **list** together, in one **dropdown** grouped by region: People, Households, a Sunday and its lists (order of service as rows, hymn pages, announcements, Mosaic Kids questions, Sundays), event dates, who holds a role, and form answers. Each is marked **List** or **One**. Then come the filters this viewer may use, what it reads today (how many rows, their names, what could not be read), and the fields to drag. What the query belongs to depends on the selection. With nothing selected, or a text or picture, the pick is the drawer's: it decides what the next chip carries and changes no wire already drawn. On a box with a [[Repeat]], the query *is* that Repeat. Inside an iterated card, the fields are one row's. A list with a box selected that does not repeat offers **Iterate the selected box over this**. An unbound box inside an iterated card whose parent has a **related list** puts that list first and offers **Make this a sub-iteration** instead. **Children** is of a [[Household]] card, so each home lists its own children, not a second directory. A child that already has a [[Binding]] is a field of the parent row and is not offered a nested list, and a text or image cannot stand for a row. A Sunday shows its chips as **Service**, **Hymns**, and **Scripture**, named by the liturgy order that Sunday uses. Scripture rows carry **Reference** (the [[Citation]]) and **Words** (the [[Passage]]); scripture is in no other part.

The **Fill-in library** is a list of blanks **this Printable defines** (text, image, number, date, list). Drag one onto the page. A person types the value where the Printable is linked — any event, any date. It is not named for one kind of printable. Pamphlet fields that used to be [[Sunday booklet text]] migrate onto these fill-ins (`legacy_*` ids) on load. The third part, **general live data**, is the date and the Printable's brand files. A page number is an [[Element]], not a source in this drawer. **Not all data could be pulled** folds, and the count stays on its heading.

**Sundays** counts Sundays from a Sunday — last, this, next, or one picked — and lists every Sunday in the count whether or not anybody has written it yet, with any service written on a weekday inside the count as well. A Sunday nobody has written reads **TBA**, or whatever the editor types instead. So a preaching schedule is one iterated row over five Sundays, and a list of one Sunday from this Sunday reads this Sunday. **Order of service, as rows** walks every slot on that Sunday's liturgy order (empty slots stay unless turned off), with who carries it and any prayer message or response on the order. **Pastoral prayer subjects** (elders and pastoral assistants) are one row per person named that Sunday with what they asked the church to pray. **Announcements of a Sunday** is one row per announcement handed out that Sunday — the occurrence fill-in first, then printed [[Event Announcement]] lines — so a card can repeat the way the old guide listed them. **Event dates** count weeks from a Sunday the same way, or the **next few dates** of something (a monthly meeting is not missed because the window was a fortnight), and an editor may add who is down for a Role on each date — a rota; a member is never offered it. **Who holds a role** needs its event and role before it reads anything.

The catalog (`printable-data-core.js`) is still the first half of the permission boundary and holds no elder-only *source*. A *filter* on a source may sit higher (Membership stage, inactive people), and the query builder hides it from anyone who may not use it. A stored query still runs. `firestore.rules` is the second half. Those children can be kept to members or to non-members. Households themselves can be kept to those **with children**, or to those with a **non-member child** (or a member child). An elder may publish a Printable whose query another editor could not rebuild; that editor sees it locked.
_Avoid_: variables panel, connectors (the brief's word; a field is what you drag)

**Sunday booklet text**:
Prayer-country facts, the Mosaic Kids lesson, and announcements for one Sunday. They are fill-ins on the occurrence of the event the printable is linked to (`event_occurrences/{id}.printableInputs`, ids `legacy_*`). A cleared fill-in stays blank. Announcements and Mosaic Kids questions as rows read that same bag. Older copies on `services/{date}.typedContent` and on the week's guide are not read or written by the app. A prod copy moves a missing key onto the occurrence; deleting those old fields is a later step.
_Avoid_: guide values (that is the old editor's map), weekly copy (prose), putting a pamphlet form in the data drawer

**Binding** (a **wire**):
Which field feeds which element — the text of a text element, the picture of an image. Made by dragging a field chip from the drawer onto the element; a wire is drawn from chip to element while dragging and whenever the element is selected. A binding is either **global** (a single source with its params: "next Sunday's theme") or an **item** binding (a field of each row of the [[Repeat]] the element sits inside). Unwired on the element panel. A wire on a scripture slot is a [[Citation]] unless it is set to read the [[Passage]].
_Avoid_: connection, link (that is a Printable on an event), data-bind

**View date**:
The clock a [[Printable]] is resolved against ([ADR 0078](docs/adr/0078-a-printable-is-read-as-of-a-view-date.md)). It is not stored on the Printable. No date in the address means today; `asOf=YYYY-MM-DD` names one. The editor shows it in the header and steps it a week at a time, and the pages, the typed Sunday text, and a snapshot all read as of that day. **From this date** on a Sunday's Files tab sets the view date to that Sunday. **Before this date** sets it to the previous Sunday — the calendar day before a Sunday would still resolve as that Sunday.
_Avoid_: time travel (the brief's words), as-of date (fine in the control's label), stored clock

**Citation**:
How a scripture slot reads by default: the reference as typed on the Order of Service. The Sunday stores the reference and nothing else ([ADR 0079](docs/adr/0079-a-scripture-slot-stays-a-reference.md)). One citation may name any number of separate passages: "Proverbs 14:29; 15:5". A bare number after a verse is another verse of that chapter when it can be one (`ScriptureReference`).
_Avoid_: reference (fine in prose), full reference (that is a [[Passage]])

**Passage**:
The verses a [[Citation]] names, every separate passage of it in order, fetched when the Printable is resolved and not written onto the Sunday ([ADR 0079](docs/adr/0079-a-scripture-slot-stays-a-reference.md)). The wire chooses styled or plain, verse numbers, headings, footnotes, and whether the citation line is shown. Styled is drawn as scripture markup the page generates; the stored element stays one text run. A passage includes the short copyright line. A citation does not.
_Avoid_: ESV text (the publisher's file, not the choice), scripture block

**Repeat** (an **iterated element**):
A box that stands for one row of a list and is drawn once per row — pick a list in the [[Data drawer]]'s **query builder** with the box selected and **Iterate the selected box over this** (or right-click **Make this element iterated**), and the query there is the Repeat's (which list, which filters this viewer may use). A box inside an iterated card can query a **related list** of that row (the children of this household) instead of a second flat directory — the drawer's **Make this a sub-iteration**, only when that box has no [[Binding]] yet. Layout of the copies (down or across, per line, gap, a cap per page) stays on the element panel. An optional **from** / **to** row range (1-based inclusive; to 0 means through the end) keeps only that slice of the list before the per-page cap and overflow run — so one page can take the first half of a directory and another the rest. The query only offers sources and filters the signed-in viewer may use; a stored query an elder built still runs for everyone else. The first copy on the first page keeps the element's own id and is the one you edit — the seed. The rest carry the row number after a tilde and are drawn, never edited, including the first card on a continuation page. **Overflow** is either **Clip** (the list stops at the margin) or **Makes a new page**: the list stops before the margin and continues on **real pages** — each stored, each its own tree in the Elements panel, each editable (its own page number, header, footer). New pages start as a copy of the page the list started on, or a page chosen instead; after that they keep the design you give them. The rows stay live: the same list is sliced across the chain as today's data grows or shrinks. Extra pages stay if the list shrinks; delete them if you do not want them. How many rows fit is measured in the browser and decided by a pure bisection (`printable-render-core.js`). The Sunday hymns list is one row per **sheet-music page** (MS-481), and every page of one hymn shares that hymn's **index** (MS-772), so a from/to range counts hymns and cannot put one sheet of a hymn on either side of something else. A booklet page with **Makes a new page** and one copy per page still places every page of a multi-page hymn, in order. A missing image stays blank; nothing is invented.
_Avoid_: loop, list element, template row

**Stand-in**:
What an element shows when no data is loaded: its own typed text, its own picture. The editor's **Live / Stand-ins** switch shows either. A **live row** whose field has nothing today is **blank** — the seed's typed text is not copied onto the next card, which is how one address used to print on every person who had none. The gap is still listed under **Not all data could be pulled**. A source that has nothing (no Sunday planned, nobody holding the role) says so there too. The **TBA** on an unwritten Sunday is not a stand-in: it is text the editor chose for that Sunday, and blanking it hands those rows back to the stand-in and the list.
_Avoid_: placeholder (fine in prose), fallback, default value

**View-only page**:
`printable-view.html` — a Printable resolved as of its [[View date]] (today, when the address does not name one), laid out page by page, read-only, with **Print** and **Print folio**. The same renderer the editor and the snapshot use. Reachable by an editor always, and by a member when an editor has switched **Members may view** on for that Printable (the `memberVisible` flag the read rule checks). **Print** and the event PDF snapshot pad the flat page count to a **multiple of 4** (blank leaves at the end) on the Sunday booklet path, so a copier in booklet / saddle mode can fold that stack. **Print folio** imposes saddle-stitch spreads (`docs/ops/ms-481-printer-booklet-mode.md`); when the stack is short of a multiple of 4 it opens a temporary print-only pad board — brush a page, stamp it into a gap — that does not write the printable.
_Avoid_: preview, print preview, share page

**Folio**:
The print that lays a Printable the way the service guide editor prints. Two pages sit side by side on one landscape sheet, in saddle-stitch order (the same pairing as `GuideEngine.imposeSpreads`), padded with blank leaves to a multiple of 4. The sheet is twice the page width, so a half-letter page prints on letter landscape. Fold the stack, and leave the copier's booklet mode off — that mode would impose a second time. Any Printable can print this way; a directory is not switched onto it by itself. The flat **Print** path does not reorder.
_Avoid_: booklet mode (that is the copier setting for the flat stack), imposition (fine in prose)

**Linked Printable**:
A Printable an [[Event]] series carries (`events/{id}.printables`), so every date of it offers the Printable on its Files tab: open in the editor, view, **Members may view**, unlink, and **File a PDF snapshot**. A Sunday opens the editor **from this date** or **before this date**. The editor can also **Send snapshot to…** an occurrence in the week of the [[View date]], with that week's Sunday Service pinned. The snapshot is rendered as of the view date (from the Files tab, that is the occurrence's date), every page — overflow continuation pages included — with vendored html2canvas and jsPDF, and filed as an ordinary [[Event Attachment]] on that date, fetched and never linked ([ADR 0046](docs/adr/0046-an-event-attachment-is-fetched-never-linked.md)). It is the one frozen copy in a live system ([ADR 0057](docs/adr/0057-a-printable-reads-live-data-the-snapshot-on-an-event-is-the-frozen-copy.md)); unlinking keeps both the Printable and the snapshot.
_Avoid_: attached Printable, event printable

## Resources — MS-693

**Resource**:
One thing on the church's shelf: a **file** the church keeps its own copy of (a PDF, a Word document, a picture, a slide deck) or a **link** out to something that lives somewhere else, nearly always a Google Doc. The two are one record in `resources` and differ in one field. A file's bytes are in Cloud Storage under the record's own id and the record keeps the **path**, never a download URL ([ADR 0046](docs/adr/0046-an-event-attachment-is-fetched-never-linked.md)); a link keeps the address and the church keeps no copy, so the Doc the church edits is the Doc the church reads. Uploading a Doc instead of linking it is the mistake the words are chosen to prevent.
- **Pointed at from an Event, never copied onto it.** Its address is `resources.html?open=<id>` — the id, not the name, so renaming or refiling it breaks nothing. An editor links one to a date's **Files** tab (`event_occurrences/{id}/resource_links/{resourceId}`, gated exactly like an [[Event Attachment]]) or drops its address into a description, where the page draws it as the Resource's name. The library's own rule still decides who may open it: a viewer or a guest who can see the Event is not shown the link at all.
_Avoid_: document (reserved — a Resource is not a [[Document]] and never appears in the [[Document Library]]), attachment (that belongs to an [[Event]]), file (fine for the file kind; it is half the word)

**Resources library**:
The page (`resources.html`) where every [[Resource]] lives, filed in folders exactly the way the [[Printables library]] and the [[Forms library]] file theirs — flat records where a Resource remembers its folder and a folder does not remember its Resources ([ADR 0054](docs/adr/0054-a-form-remembers-its-folder-a-folder-does-not-remember-its-forms.md)), walked by the one shared `filing-core.js`. **One shelf for the whole congregation**: every member reads all of it, and there is no per-folder audience. Filling it is the `resources.edit` permission, which the Editor rung and everything above it carries ([ADR 0083](docs/adr/0083-a-pin-is-a-rank-on-the-record.md)). Reached from the dashboard tile, so the page wears a back arrow rather than the drawer's menu button.
_Avoid_: files page, downloads, shared drive, Resource manager

**Pinned**:
The small card above the folders holding whatever the church wants to hand without going looking — this term's study notes, the current bulletin. A pin is a **rank on the record itself** (`pinRank`), not a list kept somewhere else, so pinning is one write and nothing can fall out of step ([ADR 0083](docs/adr/0083-a-pin-is-a-rank-on-the-record.md)). Pinning puts a thing at the BOTTOM of the card; where it sits is said separately, by dragging or by `resource_reorder_pins`. A folder can be pinned beside a file. The card is **not shown at all** when nothing is pinned — an empty box at the top of the page is a thing to read and dismiss every single visit.
_Avoid_: favourites, starred, featured, bookmarks

## The MCP — MS-262, MS-278

### MCP
The door an AI assistant knocks on to work in Mosaic. One server
(`functions/mcp-server.js`), behind the church's own sign-in, hosted on its own
origin because the OAuth discovery specs claim `/authorize` and `/token` at the
root of whatever serves them (ADR-0038). Built fresh per HTTP request and thrown
away after it, so nothing is remembered between calls.
_Avoid_: the API, the bot, the integration

### Capability group
A prefix on a tool's name marking what it is for: `oos_` the Order of Service,
`shep_` the Shepherding System, `cal_` the Calendar, `printable_` the
[[Printable]]s, `resource_` the [[Resources library]]. Not decoration — it is what
lets a later group be added without renaming anything a connected assistant
already knows, which is exactly what MS-278 did to MS-262's twelve tools.
_Avoid_: namespace, module, category

### Delegation (the MCP's one rule)
**No tool queries Firestore or decides anything.** Every tool calls the same
module the website calls, so an assistant and a page can never be told different
things about the same Sunday or the same Person. A query written inside a tool
file is a bug, not a shortcut. It is why MS-278's real cost was moving the
shepherding writes out of the browser rather than writing sixty tools.

### The elder gate
A **second** rank check, applied per call, on top of the one at the door. The
MCP admits anyone `editor` and up because that is right for the Order of Service;
every `shep_` and `cal_` tool then refuses anyone below `elder`. The tools are
still *listed* to an editor and refuse with a sentence naming the rank they hold
— a tool that cannot be seen answers "unknown tool", which reads as a broken
server rather than as a closed door.
_Avoid_: permission check, auth (both are the first gate)

### The key gate
The same idea one step finer, and what a `resource_` tool uses: not a rung but a
[[Permission]] key, `resources.edit`, read off the saved permission map this
caller's token was verified against. It answers exactly what
`editsWith('resources.edit')` answers in `firestore.rules`, which matters because
an MCP write goes through firebase-admin and **never meets those rules at all**.
So an editor whose saved map says no is refused here too ([ADR
0082](docs/adr/0082-a-saved-permission-map-is-the-whole-answer.md)).
_Avoid_: scope, role check

### Written via MCP
The provenance mark on any record an assistant wrote: `writtenVia: 'mcp'` on the
record, and `source: 'mcp'` on a Pastoral Record entry, which already recorded
where it came from. So an elder scrolling their own record can tell at a glance
what an agent wrote from what somebody typed. Distinct from the [[Author]], which
says *whose* name it was written in — an agent always writes as the elder whose
assistant it is.
_Avoid_: audit trail, bot flag

### Actor
Who an assistant is writing as, resolved fresh on every call from the connected
account: the Person behind it by name, falling back to the account name the
pages use. An account that resolves to neither is **refused** rather than written
— the [[Author]] rule, applied at the one place every write passes through.
_Avoid_: user, caller (those are the account; the Actor is the author)

### Printable guidance
The standing instructions an assistant reads before it changes a [[Printable]]
(`printable_guidance`). A directory is one list; a continuation page is not a
second copy; a delete waits for a reply that names the pages. Shipped with the
tools, so the words and the page stay in step. Distinct from the guidance files
an editor writes on the MCP Manager page, which are this church's preferences.
_Avoid_: prompt, system prompt


## Giving and finance — MOS-E-10

The church's money in one place: every dollar in or out has a **who**, a [[Budget line]] and a [[Fund]]. Planned in Notion under MOS-E-10 (tickets MOS-23 to MOS-39). The [[Finance permissions]] and the Finance page's tabs exist (MOS-23); the rest are the words the tickets use. All of it sits behind those permissions and a closed door ([ADR 0087](docs/adr/0087-finance-data-is-behind-a-closed-door.md)).

**Finance permissions**:
Three catalog keys, widest first. `finance.full` ("Keep the books") opens everything, names included, and is the only key the rules read. `finance.reports` ("See finance totals") shows [[Live totals]], never names. `finance.member_report` ("Read published finance reports") shows [[Published report]]s and [[Published budget]]s only. Super admin holds all three; Elder and Pastoral Assistant hold the last two; every other preset from Member up holds the last one; Viewer and Kiosk hold none. The **treasurer** is not a preset: they get `finance.full` on a custom account level of their own (for example Member plus Keep the books).
_Avoid_: finance role, finance admin

**Live totals**:
Sums by [[Budget line]] and [[Fund]] computed from the [[Ledger]] when asked, never with a giver's name. What the Reports tab shows a holder of `finance.full` or `finance.reports`; a member's Reports tab shows [[Published report]]s instead.
_Avoid_: live report, dashboard

**Budget line**:
One of the treasurer's numbered codes: 1000–4000 are spending (1000 Staff, 2110 Funeral Home Lease…), 5000 is the savings target, 6000s are revenue (6100 Membership Giving, 6210 Harvest Church, 6230 Parents of Members, 6500 Registration Fees). Each line is one of three **kinds**, spending, savings target or revenue, set by its number's range (5000s are all savings target), and a line is the same kind as the line it sits under. Lines form a tree; a parent is the sum of its children and only a bottom line takes money or a budget, so a line holding a budget can't take lines under it. Mosaic Manager holds the master list; QuickBooks accounts are matched to it **by number**. A line money or a budget has touched is **retired**, never deleted: it leaves the pickers but stays in past years. Only a line nothing ever touched (a typo) can be deleted. Lines are added, renamed, moved and taken out in a [[Draft budget]], never straight on the list; one with money in it for that year can't be taken out, only renamed, moved under another line or given another amount.
_Avoid_: account code, account, category, bucket

**Budget**:
The amount planned for each bottom [[Budget line]] for one **financial year**. The year starts in the month set in finance settings (January unless changed), and that month is settled once the first budget is published. A financial year is named by the calendar year it ends in: with a July start, FY2027 runs July 2026 to June 2027. A quarter's budget is a quarter of the year's, unless that line has its own four quarter amounts for spending that comes unevenly. A month's budget is a third of its quarter's; spare cents go to the earliest parts, so the parts always add back up. The **budget balance** is revenue less spending and the savings target. These are planned amounts, not [[Live totals]]. A new year starts as a [[Draft budget]], usually a copy of an earlier year.
_Avoid_: forecast (that is the projection, which is advice and never fills in a budget)

**Projection**:
Beside each [[Budget line]] on the Budget tab, for holders of `finance.full` and `finance.reports`: **last year's actual** and **this year's projected full year**. **Straight-line** (at the same pace as so far) until the line has a full year of history behind it with money on it; then **seasonal** (this year so far, measured against how much of last year had happened by the same date). History counts as a full year when it starts in that year's first month or earlier. A line with no money this year and no full year behind it has no projection. Reads the [[Ledger]] and [[Imported history]]. Parents show the sum of their children. Advice only: it never fills in a [[Budget]].
_Avoid_: forecast, estimate, suggested budget

**Imported history**:
Money from before Mosaic Manager kept the books, brought in once by a developer script (MOS-38): past Planning Center gifts, kept as [[Ledger]] rows marked imported, and past QuickBooks spending, kept apart from the Ledger. [[Projection]]s and My giving read it; no report, total, statement or deposit match counts it.

**Fund**:
An envelope inside the church's one bank account: what money is *for* (Member Benevolence, Savings). Made by the finance team; nothing is hard-coded. A fund may start with a **starting balance** on a date: money already set aside, which lowers [[General]] by the same. Every [[Ledger]] row carries one, **General** by default. Money moves between funds by a [[Transfer]], never by a fake expense. A fund is **closed** only at zero, with nothing dated later to refill it and no repeating transfer on it; a closed fund keeps its history, leaves the pickers, and can be opened again. A fund reaches givers only through a [[Payment portal]].
_Avoid_: account, bucket, designation, givable fund

**General**:
The [[Fund]] for everything not in another fund. **Its balance is never stored**: it is the **bank balance** (typed in by hand with the date it was true; every one typed is kept, and the latest date on or before the day asked is the one used) minus every other fund, so it always ties to the bank. Unknown until a bank balance has been typed in.

**Transfer**:
Money moved from one [[Fund]] to another on a date, with a note. Never a [[Ledger]] row: it is not revenue or spending, and moves only fund balances. A mistaken one is **taken back** (deleted), not edited. A **repeating transfer** makes one on a day of the month (1st to 28th, or the last day), every month or chosen months, written each morning as it falls due; stopping it keeps the ones already made.
_Avoid_: allocation, designation, journal entry, schedule (that word is for a [[Scheduled payment]])

**Ledger**:
Every movement of money, one row each, in date order: gifts, registrations, spending, bank deposits and adjustments. Each row has a date, a who, a [[Budget line]], a [[Fund]], where it came from (check, cash, Stripe, QuickBooks) and gross, fee and net in whole cents. **Every report, total and statement is a filter and a sum over it**, leaving out rows marked [[Imported history]]; nothing keeps a running total beside it. A line's sum is gross (what was given or spent); a fund's balance moves by net (what reached the bank). A line someone picked themselves is **changed by hand**: it is never [[Re-file]]d, and a QuickBooks row's new line is sent back to QuickBooks.
_Avoid_: transactions, register, journal

**Giver**:
Who a gift is from: a person, a couple or an organization (Harvest Church), with name, email and mailing address, linked to zero or more [[Person]]s. A Giver is what a [[Year-end statement]] is addressed to. Distinct from a Person: a parent who lives out of town is a Giver with no Person, and a couple is one Giver linked to two People.
_Avoid_: donor, contributor

**Member gift**:
A gift whose [[Giver]] was linked to someone carrying the Member tag **on the gift's date**. It lands on the church's line for Member gifts (6100 at Mosaic); any other gift lands on the Giver's [[Outside line]]. Decided when the gift comes in and **kept**: becoming a member never [[Re-file]]s older gifts. Whether someone was a Member on a date is read from their [[Membership Change]]s, on the day each was recorded; with none on file, from their stage now.

**Outside line**:
The revenue [[Budget line]] a [[Giver]]'s gifts land on when they are not [[Member gift]]s (Partner Churches, Parents of Members). Each Giver may have its own; otherwise the church's default outside line. The line for Member gifts and the default outside line are finance settings, chosen on the Givers tab, because each church numbers its own lines.
_Avoid_: external line, external giving

**Needs a look** (a Giver):
A Giver made for a gift whose email matched no Giver and no Person. Its gifts land on the [[Outside line]] until the treasurer links the right People and confirms it, or merges it into the Giver it really is.

**Re-file**:
Deciding a gift's line again because **who it is from** changed: the gift moved to another [[Giver]], two Givers merged, a Giver that needed a look was confirmed, or a Giver's linked People changed. A line someone changed by hand is kept, unless the gift itself moved. Nothing else re-files a gift: not a [[Membership Change]], not a new outside line.
_Avoid_: recategorize, reclassify

**Giver merge**:
Folding a duplicate [[Giver]] into the one that stays. Every gift moves and is [[Re-file]]d by its own date; the one that stays keeps its name and gains the other's People and any missing email or address. The merged Giver is kept, pointing at the one that stays, so a later email match still finds it.

**Checks & cash**:
The screen where gifts that came in by hand are entered: giver, amount, check number, check date, received date, fund. Cash may be anonymous; nothing else may. A gift is dated, and its [[Member gift]] question asked, on the day it was **received**, not the date on the check. Anonymous cash lands on the line for Member gifts unless the treasurer picks another. An entry can be fixed or deleted until it is linked to a [[Bank deposit]]; after that only its line and fund change, until it is unlinked.

**Undeposited**:
Checks and cash entered but not yet linked to a [[Bank deposit]], grouped by received date. The treasurer's to-do list.

**Bank deposit**:
One amount landing in the bank, read from QuickBooks. It is linked to the gifts it contained and is the bank event, never revenue: the gifts are the revenue. **Explained** only when its gifts add up to the cent; otherwise "Not explained · $X short" until fixed or an **Adjustment** with a note covers the difference. An Adjustment is a Ledger row of its own, on a [[Budget line]] a person picks, linked to the deposit. Sets of [[Undeposited]] items that add up to a deposit exactly are offered as suggestions; a person confirms them with **Link**. Once explained, the deposit's **split** (its gifts summed by Budget line) is written back to the QuickBooks deposit; unlinked, the deposit gets its old lines back. A Stripe payout's deposit links itself.
_Avoid_: batch (Planning Center's word for a set of entries)

**QuickBooks connection**:
The link between one church's QuickBooks company and Mosaic Manager, made by the treasurer's **Connect to QuickBooks** button in Finance → Settings and undone by **Disconnect** ([ADR 0088](docs/adr/0088-a-church-connects-its-own-accounts-with-a-button.md)). It brings every posted charge in as spending, one [[Ledger]] row per charge line, and every [[Bank deposit]] in as one row, each night and on **Refresh**. A charge lands on the [[Budget line]] whose number matches its QuickBooks account. When Intuit stops accepting the connection it shows **Reconnect** instead of failing quietly.

**Needs a look**:
A [[Ledger]] row nobody can place yet: a charge whose QuickBooks account has no number, or whose number matches no active bottom [[Budget line]], and that the [[Spending categorizer]] didn't file. The row carries the reason in plain words and, when there is one, a **pick** (a line and why) to accept in one click.
_Avoid_: unmatched, uncategorized

**Spending categorizer**:
What files a charge that would Need a look before a person sees it, in two steps, both only at or under the **auto-file limit** (a finance setting, \$150 to start): the vendor's [[Vendor history]] shows a **habit** (its last few filings, 3 to start, all on one line), or [[Jev]] picks a line and is sure enough (90% to start). Anything over the limit, and anything neither step is sure of, Needs a look with its **pick**: the best line, why, and why it wasn't filed, ready to accept in one click. A filed row says how: "auto · 17 past" (a habit), "auto · Jev 92%". A line it files is written back to QuickBooks like a person's; a person who changes it has changed it by hand.
_Avoid_: classifier, auto-categorize, suggestion (say pick)

**Jev**:
The app's AI assistant. It answers typed questions (which slot, which line) with how sure it is, and every place that asks it has an answer of its own for when Jev can't be reached.

**Vendor history**:
Where each vendor's charges were filed by a person: a line picked on the [[Ledger]], or an account chosen in QuickBooks. A line the [[Spending categorizer]] chose never counts, so it can't teach itself. Two spellings of one vendor ("Adobe Inc.", "ADOBE") are one vendor.

**Spending posted through**:
The latest charge date the [[QuickBooks connection]] has brought in (never a future date). Whoever posts charges in QuickBooks should be caught up past a quarter's end before that quarter is published.

**Write-back**:
A person or the [[Spending categorizer]] moving a QuickBooks charge to another [[Budget line]] here, sent back to QuickBooks as that line's account, so the two books agree. One that QuickBooks refuses is listed as **Not saved to QuickBooks** with Retry. A line the sync placed by account number is never written back. A code and planning word; the screen says "Not saved to QuickBooks".

**Payment portal**:
A public page people give through, with its own link, title and short text, set to one [[Fund]] (no picker) or several (the giver picks). The church's main Give link is a portal set to General. Served to signed-out visitors through one closed door, like a public form ([ADR 0051](docs/adr/0051-a-public-form-is-served-and-answered-through-one-closed-door.md)), at `/give/<link>`. A portal is **open** or **closed**; a closed one, or any portal while the church's Stripe can't take payments, tells the giver so and takes nothing. The giver picks card or bank account before paying, so ticking **cover the fee** adds exactly Stripe's fee for that method. A code and planning word; the screen says "Giving page".
_Avoid_: donation page, giving form, givable fund

**Monthly gift**:
A gift a giver sets to repeat through a [[Payment portal]]: Stripe charges it every month until the giver stops it, and each month's charge is a gift row of its own. The giver changes or stops it themselves through **Manage my monthly gift**, which emails them a one-time link to Stripe's own page.

**Stripe payout**:
Stripe paying a church's gifts, less its fees, into the bank. It lands as a [[Bank deposit]] from QuickBooks and links itself to exactly the gifts it carried when one deposit of the same amount is dated within four days of it. One that fits no deposit, or two, waits on Finance → Settings and is linked by hand.

**Refund** / **Failed bank payment**:
Money going back out for a Stripe gift: a Ledger row of its own, money out, on the gift's giver, line and fund, tied to the gift. A bank payment counts as a gift when it starts and is taken back if the bank refuses it days later.

**Registration payment**:
Money paid through a form's Stripe payment question. It can go to any [[Budget line]] and [[Fund]] but is always marked registration, so it is never a gift: never on a statement, in My giving or in giving totals.

**Scheduled payment**:
Money the church sends or is charged on a schedule (a missionary each month, an autopay), kept on a [[Budget line]], with its **payee** (who it goes to), how it's paid (pay link, autopay or check), an optional pay link and a note. Its dates come from the same rule as a repeating [[Transfer]] (a day of the month, every month or chosen months) and are **computed, never stored**, like a [[Task occurrence]]; a date has a **mark** only once something is said about it. A date is **paid** when a QuickBooks charge from the same vendor, within 10% or $5 of the amount (whichever is more), lands within 10 days either side of it (each charge pays one date), or when the treasurer marks it paid by hand; **skipped** by hand; otherwise upcoming, due, or **missed** (red) once those 10 days pass with no charge. The **Upcoming** list shows the next two months, missed and due dates from the last two, and paid or skipped ones for two weeks. A year's **commitments** add up every date in it, by payee and by line, except skipped ones. **Stopped** by giving it a last date, so past dates and their marks stay; only one with no marks can be deleted. Elders read them without pay links or notes.
_Avoid_: bill, subscription, recurring expense

**Draft budget**:
A [[Budget]] being worked on. Only holders of `finance.full` see it, and nothing uses it: not reports, totals or pickers. Every change to a budget is made in one, in the Budget tab's **editing mode**; a year can have several, each with a name, until one is published. The rest are then **obsolete**: there to read or delete, never to edit or publish. Changing a [[Published budget]] makes a draft of the changes, one at a time, and the published one stays in use meanwhile ([ADR 0089](docs/adr/0089-a-budget-is-a-draft-until-it-is-published.md)).
_Avoid_: pending budget, proposed budget

**Published budget**:
A [[Budget]] put into use by someone holding `finance.full`. A year has one, and from then on that year can only be edited. Reports and [[Live totals]] read it, and members can read it on their Budget tab. Whoever publishes decides, for each line with others under it, whether **members see those lines** or only their sum. A budget in use from before publishing existed is **Not published**: staff use it, members can't see it.
_Avoid_: approved budget, live budget, final budget

**Budget report**:
The quarterly report handed out at members meetings, for any quarter, month, year or two days: revenue (member giving first, then outside giving, then **Registrations** on a row of their own, whatever line they point at; a revenue line only registrations reach gives its plan to that row) and **expenses** (the report's heading for spending lines) by top-level [[Budget line]], each **actual** against **planned** for the range and for the **year to date** (from the first day of the financial year), then where things stand: **net** (revenue less expenses), money **set aside from General** (transfers out of [[General]] less transfers back into it, against the savings target), and cash in bank by [[Fund]] as of the range's last day. **Member view** shows top-level lines, and the lines under one only where the [[Published budget]] opened them to members; **Full detail** opens the lines under them. Prints on one letter page.
_Avoid_: quarterly statement, P&L

**Repeating charge**:
Three or more charges in a row from one vendor, a month or a year apart, each about the same amount as the newest, the newest still recent: spotted in QuickBooks spending and offered as a [[Scheduled payment]] ("Looks like PixelForge charges $19.99 every month. Track it?"). Tracking it makes an autopay from today; dismissing it means that vendor is never offered again. Two vendor names are one vendor when their **vendor key** matches: lowercase, punctuation and company endings (Inc, LLC, Co) dropped. The spending categorizer (MOS-34) is to learn from the same key.
_Avoid_: subscription, recurring expense, detected payment, suggestion

**Published report**:
A frozen copy of a [[Budget report]] the treasurer publishes for members. **Staff** (holders of `finance.reports` or `finance.full`) see [[Live totals]]; members see only published copies, in Member view, which later changes never alter. Publishing the same range again replaces what members read; the old copy is **superseded**: members no longer see it, staff still can. Each copy keeps the day it was published; staff are told when the live figures no longer match what was published. Staff pick a report on a board of the financial year that says where each quarter, month and the year stands: **Published**, **Figures changed**, **Not published** (over, no copy), **In progress** or **Not started**. Opened by `finance.member_report`.

**Year-end statement**:
The PDF letter for one [[Giver]] listing that **calendar** year's gifts and total, for taxes, even when the financial year starts in another month. Downloaded, never sent by Mosaic Manager. Anonymous cash, registrations and imported history are not on it. The amount is gross: what the giver gave. Its words are the church's own letter, kept once and filled in for each Giver. A statement **needs a correction** when a gift on it is added, removed, or changes date, amount or fund after it was made; making it again clears that.
_Avoid_: receipt (Stripe sends a receipt per gift), tax letter

## Environments

**Ghost**:
A non-production copy of Mosaic that agents may change freely. Its congregation is invented. The church's people, notes, and photos never go there, and nothing there is copied back.
_Avoid_: staging, preview channel, twin

## Flagged ambiguities

- **"Calendar"** meant the Sunday-only Service Calendar before MS-99. It now means the all-Events [[Calendar]]; the Sunday view is [[Services]]. Code, labels and docs saying "Service Calendar" refer to Services.
- **"Assignment" vs "Involvement"** were the same act before MS-99 — assigning someone wrote a serve record immediately, even for a future date. They are now distinct: [[Assignment]] is the plan, [[Involvement]] is the fact (ADR-0018).
- **"Event"** is used for both the recurring [[Event series]] and a single dated [[Event occurrence]]. Prefer the precise term in code; in the UI, "Event" means whichever the user is looking at.
- **"Fairness" was a ranking before MS-17 and is a solve after it.** ADR-0016 §5–6 and the original MS-17 described a module that ordered candidates for one Role, and MS-18 was to loop it across dates. It cannot work that way: no [[Involvement]] exists for a date that has not happened, so a ranking is identical for every date in the range. Fairness now staffs a whole occurrence at once and MS-18 is the loop around it (ADR-0020). Anything describing fairness as a score or a sorted list of candidates predates this.
- **[[Permission Level]] is not one straight line.** The tier list reads `viewer → member → editor → elder → admin → super_admin`, which suggests `admin` sees everything `elder` does. It does not, and never has: `firestore.rules` has always defined `isElder()` as `['elder', 'super_admin']` and `isAdmin()` as `['admin', 'super_admin']`, so shepherding data is closed to admins. [[Event visibility]] follows the rules rather than the list — an `elder`-visibility Event is invisible to an admin. **One consequence, surfaced in MS-99:** the week-shift tool now refuses for anyone who cannot see every rung, so it is `elder`/`super_admin` only. Reading the tier list as a hierarchy is the mistake; `admin` is an operational tier, not a pastoral one. A [[Pastoral Assistant]] is a tier with an Elder's access, and is still not an Elder ([ADR 0076](docs/adr/0076-a-pastoral-assistant-is-a-permission-level.md)).
- **A [[Shepherding Tag]] lives in `people_tags`, not `shepherding_tags`.** The domain term and the collection name disagree, and the collection is the one every page reads and writes. `shepherding_tags` exists in `firestore.rules` and nothing uses it. Reaching for the name that reads correctly returns an empty tag list and no error at all, which is how this was found (MS-278).
