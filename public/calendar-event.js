// Event detail — one Event, one screen, two very different readers
// (MS-154 / MS-155 / MS-156 / MS-157).
//
// An editor sees the Roles, the picker, the state controls, the recurrence
// pattern and the visibility ladder. A member sees their own part, and the
// roster only if the editor chose to share it.
//
// Four things this screen is careful about:
//
//   • A slot holds ONE current Assignment. Assigning a replacement overwrites
//     it — which is what clears a decline and drops the decliner from the
//     participant list in a single write.
//   • A one-off Role stays structurally light. No slots, no rules, no counts.
//   • Changing a recurrence pattern NEVER migrates silently. The orphans are
//     computed, shown with who is on them, and acted on per-date.
//   • "Did they serve?" is scaffolding, so it is one row — never a banner, never
//     a modal, and never when there is nothing to ask.

(function () {
    'use strict';

    const Core = window.EventsOccurrenceCore;
    const Store = window.EventsStore;
    const View = window.CalendarView;
    const Roles = window.RolesCore;
    const Events = window.EventsCore;
    const Fairness = window.FairnessCore;
    const FamilyCore = window.FamilyCore;
    const Attachments = window.EventAttachmentsCore;
    const DocumentBody = window.DocumentBodyCore;
    const ResourcesCore = window.ResourcesCore;
    const ResourcesStore = window.ResourcesStore;

    // A library fetched only when somebody actually opens the kind of file that
    // needs it. mammoth reads exactly one thing — a .docx — and is 350KB of
    // parser, so putting it in the page head would slow every Event page down
    // for a file most of them do not carry. Everything on this site is vendored
    // locally (nothing loads from a CDN), so this works packaged in the phone
    // app as well as on the web.
    const loadingScripts = {};
    function loadScriptOnce(src) {
        if (loadingScripts[src]) return loadingScripts[src];
        loadingScripts[src] = new Promise(function (resolve, reject) {
            const el = document.createElement('script');
            el.src = src;
            el.onload = function () { resolve(); };
            el.onerror = function () {
                delete loadingScripts[src];
                reject(new Error('could not load ' + src));
            };
            document.head.appendChild(el);
        });
        return loadingScripts[src];
    }

    const params = new URLSearchParams(window.location.search);

    // ── Where "back" goes ────────────────────────────────────────────────────
    //
    // A SERIES is only ever reached from the Recurring Events list — the Calendar
    // draws dates, and a pattern is not a date, so it has no chip to come from.
    // Sending it back to the Calendar therefore ended the journey somewhere that
    // could not show the thing just left, and the way back to the list was to
    // find it again from the Calendar's header.
    //
    // One date still belongs to the Calendar. That is where a date is met.
    //
    // Read from the address bar rather than from loaded state, so the header is
    // right on the first paint rather than after the read that fills it in.
    const BACK = (function () {
        const seriesId = params.get('series');
        if (seriesId) {
            return {
                href: 'recurring-events.html?series=' + encodeURIComponent(seriesId),
                label: 'Recurring events',
                sentence: 'Back to recurring events',
            };
        }
        // Creating an event that REPEATS is a journey that starts on the
        // Recurring Events page — `?repeats=1` is that page's own doing.
        if (params.get('new') === '1' && params.get('repeats') === '1') {
            return {
                href: 'recurring-events.html',
                label: 'Recurring events',
                sentence: 'Back to recurring events',
            };
        }
        return {
            href: 'calendar.html',
            label: 'Calendar',
            sentence: 'Back to the calendar',
        };
    })();

    // This component is the Event detail SCREEN, and it is also the behaviour
    // behind the Roles panel wherever that is mounted (MS-16). The service page
    // mounts it for one Sunday, beside the order of service, so that staffing a
    // Sunday and building a Sunday are not two different pages.
    //
    // `config` is how a host says which occurrence and how much of it:
    //
    //   occurrenceId  the occurrence to open, instead of reading ?id= from the
    //                 address bar. A host that is already about one date knows
    //                 it without being told twice.
    //   rolesOnly     the host shows the Roles panel and nothing else, so the
    //                 controls that change WHICH Roles the Event carries are
    //                 absent. That is a property of the Event, decided on the
    //                 Event — changing it from inside one Sunday is how somebody
    //                 changes every Sunday by accident.
    window.eventDetailPage = function eventDetailPage(config) {
        const cfg = config || {};

        return Object.assign({
            loading: true,
            error: '',
            saving: false,

            // Filling Roles is always on offer; deciding which Roles exist is not.
            canEditRoleSet: !cfg.rolesOnly,

            // The one way out, said the same way everywhere it is drawn — the
            // header arrow, the button beside the title, and the create form's
            // Cancel. Three copies of a literal is three chances for one of them
            // to keep pointing at the Calendar.
            backHref: BACK.href,
            backLabel: BACK.label,
            backSentence: BACK.sentence,

            rank: null,
            personId: null,
            uid: null,

            /** @type {?Record<string, *>} */
            occurrence: null,
            series: null,
            /** @type {Array<any>} */
            assignments: [],
            storedAssignments: [],
            // Your own answer, given from the phone's "Your part" (MOS-41).
            answeringMine: false,
            answerError: '',
            attendance: [],
            // A file attached to this occurrence (MS-287) — a flyer, a sign-up
            // sheet, a floor plan. Visible to anyone who can see the Event,
            // same as its description; only an editor attaches or removes one.
            attachments: [],
            // Printables linked to this event's series (MS-400): the service
            // guide on a Sunday, the directory on a members' meeting.
            printables: [],
            linkFill: {
                loading: false,
                saving: false,
                error: '',
                status: '',
                hasFields: false,
                sections: [],
                drafts: {},
            },
            linkingPrintable: false,
            libraryPrintables: [],
            libraryFolders: [],
            libraryLoading: false,
            snapshotBusy: null,
            snapshotProgress: '',
            printableError: '',
            // A document WRITTEN here rather than uploaded (ADR-0049). Listed
            // on the same tab, read by the same people; the difference a person
            // sees is what happens when they click.
            documents: [],
            // Resources from the library linked to this date. The link is
            // the id; the name and the file are read from the library itself,
            // so a rename there is a rename here.
            /** @type {Array<Record<string, any>>} */
            resourceLinks: [],
            // The library, read once for anyone it lets in (members and up),
            // so a link can be named and opened. Folders only for the picker's
            // "where it is filed" line.
            /** @type {Array<Record<string, any>>} */
            library: [],
            /** @type {Array<Record<string, any>>} */
            libraryFoldersForResources: [],
            libraryRead: false,
            // The picker: 'files' links to this date, 'description' puts the
            // resource's address into the date's own words.
            /** @type {?('files'|'description')} */
            resourcePicker: null,
            resourceSearch: '',
            resourceError: '',
            creatingDocument: false,
            pendingDocumentRemoval: null,
            // Set when the Files tab could not be read at all. It used to
            // degrade to an empty list, which is indistinguishable from "there
            // is nothing here" — so a tab full of files read as an empty one
            // and nobody could tell the difference.
            filesError: '',
            uploadingAttachment: false,
            attachmentPhase: '',
            attachmentError: '',
            // The row whose bytes are on their way down, so it can say so.
            openingAttachmentId: null,
            // Set only when removing a file would need confirming.
            pendingAttachmentRemoval: null,
            // The file being shown on top of the page, or null for none. Holds
            // what the viewer draws — a blob URL, and the text, rows or markup
            // read out of it — never the bytes themselves: Alpine wraps state in
            // a proxy, and a proxied Blob is no longer a Blob to the browser.
            preview: null,
            // Whether the viewer has taken over the screen. Kept in step with
            // the browser rather than assumed, because Escape leaves full
            // screen without telling this page.
            previewFullscreen: false,
            // Which pane of the Event page is open. Editors get a second one —
            // who was actually here — so it starts on the Event either way.
            tab: cfg.filesOnly ? 'files' : 'event',
            people: [],
            // The Roles as stored. Read them through `roleDefinitions`, which is
            // this Event's version of each (EventsCore.effectiveRole).
            storedRoleDefinitions: [],
            nonServingOpts: window.NonServing ? window.NonServing.EMPTY : { nonServing: null, groups: [] },
            relationships: [],
            groups: [],

            // Who said they would not be here on THIS date, and the stretch each
            // of them said it in (MS-188). Editors only — the collection-group
            // rule closes it to everyone else, and a member does not need it:
            // nobody else's picker is theirs to open.
            awayPersonIds: [],
            awayUnknown: false,     // the Away read failed; the picker says so
            awayStretchBy: {},

            // What fairness knows about this occurrence: the serve history for
            // this series inside the window, and the window's own dates. Loaded
            // once per occurrence rather than per Role — load is per person per
            // date, and only recency changes from one Role to the next.
            serveHistory: [],
            fairnessWindow: [],

            // The screens that sit over this one.
            picker: { open: false, roleSlug: null, slotId: null, query: '', hideBlocked: false, picked: null, loading: false },
            pattern: { open: false, rule: null, orphans: [], choices: {} },
            tidyUp: { open: false, ticks: {} },
            // Set only when a Role being taken off would drop somebody.
            pendingRemoval: null,
            oneOffDraft: '',

            // ── Loading ──────────────────────────────────────────────────────

            async init() {
                const asked = new URLSearchParams(window.location.search).get('tab');
                if (!cfg.filesOnly && !cfg.rolesOnly && asked === 'announcements') {
                    this.tab = 'announcements';
                }
                await this.resolveViewer();
                await this.load();
                // After the page, never before it. A picker cannot be opened
                // until the Event is drawn, so this read has no business
                // holding the Event up — and a refusal here must cost a reason
                // on a row, not the whole screen.
                this.loadAway();
            },

            // A dropped read is not a broken page, it is a read that did not come
            // back — and the difference matters, because trying again usually
            // works. Without this the only way out of "could not be loaded" is a
            // full page reload, which on the service page means losing whatever
            // is unsaved in the order of service.
            async retry() {
                if (this.loading) return;
                this.error = '';
                this.loading = true;
                await this.load();
            },

            resolveViewer() {
                return new Promise(resolve => {
                    auth.onAuthStateChanged(async user => {
                        if (!user) { this.rank = null; return resolve(); }
                        this.uid = user.uid;
                        try {
                            const data = await getUserData(user.uid);
                            this.personId = (data && data.personId) || null;
                            Object.assign(this, AccessCore.pageFlags(data));
                            this.rank = this.currentPermissionLevel;
                        } catch (e) {
                            this.rank = 'viewer';
                        }
                        resolve();
                    });
                });
            },

            // ── Who is away on this date ─────────────────────────────────────

            // ⚠ AWAY IS NOT AN OPTIONAL NEIGHBOUR. This used to return quietly
            // when the page had not loaded away-store.js — and the Order of
            // Service, which hosts this module, never did. Its picker then
            // believed nobody was ever away, and somebody was put on a Sunday
            // they had marked (Dec 2026). Reached for unguarded, so the
            // page-script-deps test refuses any host that leaves it out.
            async loadAway() {
                this.awayPersonIds = [];
                this.awayStretchBy = {};
                this.awayUnknown = false;
                if (!this.isEditor || !this.occurrence || !this.occurrence.date) return;
                try {
                    const date = this.occurrence.date;
                    const stretches = await window.AwayStore.loadStretchesOn(db, date);
                    stretches.forEach(s => { this.awayStretchBy[s.personId] = s; });
                    this.awayPersonIds = stretches.map(s => s.personId);
                } catch (e) {
                    // A picker that cannot say "Sarah is away" is worse than one
                    // that can, but it is not a broken Event page — so it says
                    // it does not know, rather than staying quiet, which reads
                    // as "nobody is away".
                    console.error('Away load failed:', e);
                    this.awayUnknown = true;
                }
            },

            // Their own words, or the editor's if an editor entered it. The
            // attribution is the safeguard: overruling a rule is judgement,
            // overruling somebody's own word is disbelief, and the sentence has
            // to make the difference visible.
            awayNoteFor(personId) {
                const stretch = this.awayStretchBy[personId];
                if (!stretch) return null;
                const subject = this.people.find(p => p && p.id === personId) || null;
                const author = stretch.authorPersonId
                    ? this.people.find(p => p && p.id === stretch.authorPersonId) || null
                    : null;
                return window.AwayCore.awayNote(stretch, subject, author);
            },

            // ── Creating ─────────────────────────────────────────────────────
            //
            // A one-off Event is a single occurrence document. A repeating one is
            // a SERIES carrying a rule and NO occurrence documents — its dates
            // are computed, and a document appears the first time something lands
            // on one.

            creating: false,
            draft: {
                name: '', date: '', time: '', location: '', description: '',
                // The last day, for something that runs over several — a
                // half-term, a conference, a week away. Blank means one day,
                // which is nearly everything.
                endDate: '',
                visibility: 'member', rosterShared: false,
                recurrence: { freq: 'once', startDate: '', weekday: null, time: '', ends: { kind: 'never' } },
            },

            // What is wrong with the run of days, in a sentence, or empty. Shown
            // as it is typed rather than saved and rejected — "the last day is
            // before the first" is worth knowing before pressing the button.
            get draftSpanError() {
                if (this.draft.recurrence.freq !== 'once') return '';
                return Core.spanError({ date: this.draft.date, endDate: this.draft.endDate }) || '';
            },

            get draftSpanSentence() {
                return View.spanSentence({ date: this.draft.date, endDate: this.draft.endDate });
            },

            get draftSentence() {
                const rule = Object.assign({}, this.draft.recurrence, {
                    startDate: this.draft.date, time: this.draft.time,
                });
                // A run of days is not a pattern, so it does not belong in
                // `recurrenceSentence` — but it IS the thing the editor most
                // needs read back to them, because "once, on Monday" is a
                // truthful sentence about a five-day conference and a useless
                // one. So it replaces the sentence rather than trailing it.
                const span = View.spanSentence({ date: this.draft.date, endDate: this.draft.endDate });
                if (span) {
                    const days = View.spanLengthSentence({ date: this.draft.date, endDate: this.draft.endDate });
                    const at = this.draft.time ? ', from ' + View.formatTime(this.draft.time) : '';
                    return span + at + ' — ' + days + '.';
                }
                return View.recurrenceSentence(rule);
            },

            get draftDates() {
                if (!this.draft.date) return [];
                const rule = Object.assign({}, this.draft.recurrence, { startDate: this.draft.date });
                if (rule.freq === 'once') return [this.draft.date];
                return View.nextDates(rule, this.draft.date, 6);
            },

            get draftValid() {
                return !!(String(this.draft.name).trim() && this.draft.date) && !this.draftSpanError;
            },

            async createEvent() {
                if (!this.draftValid || this.saving) return;
                this.saving = true;
                this.error = '';
                try {
                    const rule = Object.assign({}, this.draft.recurrence, {
                        startDate: this.draft.date,
                        time: this.draft.time || null,
                    });
                    if (rule.freq !== 'once' && !Number.isInteger(rule.weekday)) {
                        // Derive the weekday from the start date rather than
                        // making the editor state it twice.
                        rule.weekday = window.DateUtils.parseDateStr(this.draft.date).getDay();
                    }

                    const made = await Store.createEvent(db, {
                        name: this.draft.name,
                        date: this.draft.date,
                        // Only a one-off can run over several days — a pattern
                        // says how often, not how long, and the store refuses
                        // the combination rather than half-honouring it.
                        endDate: this.draft.recurrence.freq === 'once' ? (this.draft.endDate || null) : null,
                        time: this.draft.time,
                        location: this.draft.location,
                        description: this.draft.description,
                        visibility: this.draft.visibility,
                        rosterShared: this.draft.rosterShared,
                        recurrence: rule,
                    });

                    // A one-off has a document to open. A series does not yet —
                    // nothing has landed on any of its dates — so it goes to the
                    // list of what repeats, opened on the one just made. The
                    // Calendar used to be the answer for both, which meant making
                    // a recurring event and then hunting the calendar for a date
                    // of it in order to see it had worked.
                    window.location.href = made.kind === 'occurrence'
                        ? 'calendar-event.html?id=' + encodeURIComponent(made.id)
                        : 'recurring-events.html?series=' + encodeURIComponent(made.id);
                } catch (e) {
                    console.error('Create failed:', e);
                    this.error = e.message || 'That event could not be created.';
                    this.saving = false;
                }
            },

            // Cancel one date without disturbing the rest of the series. The
            // series goes with it because this write is usually the one that
            // CREATES the date's document, and it has to stamp the series'
            // visibility onto it — handing over the series we already hold saves
            // a read, and saves being refused one we may not read.
            async skipThisOne() {
                if (!this.series || !this.occurrence) return;
                this.saving = true;
                try {
                    await Store.cancelOccurrence(
                        db, this.series.id, this.occurrence.date, !this.occurrence.cancelled,
                        { series: this.series }
                    );
                    this.occurrence.cancelled = !this.occurrence.cancelled;
                    this.occurrence.stored = true;
                } catch (e) {
                    console.error('Cancel failed:', e);
                    this.error = 'That date could not be changed.';
                } finally {
                    this.saving = false;
                }
            },

            // ── Deleting a one-off ───────────────────────────────────────────
            //
            // Only a one-off. One date of a repeating Event is skipped or moved,
            // never deleted: the pattern still produces the date, so deleting the
            // document only removes the note saying it is off, and the Calendar
            // draws the event straight back.
            pendingDelete: false,

            get canDelete() { return this.editsEvent && this.isOneOff && !cfg.rolesOnly; },

            // Named, and honest about the two things people ask when they hover
            // over a delete: does anyone find out, and what happens to the
            // serving already on the books.
            get deleteSentence() {
                const n = (this.assignments || []).length;
                if (!n) return 'Nobody is on it, so nothing else goes with it.';
                return n === 1
                    ? 'One person is on it. They are dropped, and nobody is told.'
                    : n + ' people are on it. They are dropped, and nobody is told.';
            },

            async deleteThisEvent() {
                if (!this.canDelete || this.saving) return;
                this.saving = true;
                try {
                    await Store.deleteOccurrence(db, this.occurrence.id);
                    // Nothing left to be on, so leave rather than showing the
                    // page for something that is gone.
                    window.location.href = 'calendar.html';
                } catch (e) {
                    console.error('Delete failed:', e);
                    this.error = (e && e.message) || 'That event could not be deleted.';
                    this.pendingDelete = false;
                    this.saving = false;
                }
            },

            async load() {
                this.loading = true;
                this.error = '';
                try {
                    // ⚠ Managing the EVENT itself moved out of this page in
                    // MS-229. Its time, pattern, colour, visibility and which
                    // Roles it carries are now tabs beside the rota on
                    // Recurring Events, because reading the rota and changing
                    // the thing the rota is of were two screens and one job.
                    //
                    // The route stays, as a redirect rather than as a page. A
                    // bookmark from before the merge is somebody trying to get
                    // to a real place, and the real place still exists.
                    const seriesId = cfg.occurrenceId ? null : params.get('series');
                    if (seriesId) {
                        window.location.replace(
                            'recurring-events.html?series=' + encodeURIComponent(seriesId)
                        );
                        return;
                    }

                    // A host that mounted this for one date said so; otherwise the
                    // address bar names it.
                    const id = cfg.occurrenceId || params.get('id');

                    // No id means this is a new Event, not a broken link.
                    if (!id) {
                        if (!this.isEditor) {
                            this.error = 'Only an editor can create an event.';
                            return;
                        }
                        this.creating = true;
                        // The Calendar's day menu puts the day you clicked in the
                        // link, so the form opens already on it. Today is only the
                        // fallback for "New event" pressed from the toolbar, where
                        // no day was named.
                        this.draft.date = params.get('date') || window.DateUtils.todayStr();
                        // Arrived from the Recurring Events page, which is
                        // entirely about the ones that come round. "Just once" is
                        // the right default from the Calendar and the wrong one
                        // from there — it makes the first act on that page
                        // creating something that will never appear on it.
                        if (params.get('repeats')) this.draft.recurrence.freq = 'weekly';
                        return;
                    }

                    const loaded = await Store.loadOccurrence(db, id);
                    if (!loaded) { this.error = 'That event could not be found.'; return; }

                    this.occurrence = loaded;
                    this.assignments = loaded.assignments || [];
                    // The roster as it was read, so a save writes only what
                    // this page changed and refuses to overwrite anybody
                    // else's answer since (MS-812).
                    this.storedAssignments = this.assignments.slice();
                    this.startOccurrenceDraft();
                    if (this.isEditor) {
                        try {
                            this.attendance = await Store.loadAttendance(db, loaded.id);
                        } catch (e) {
                            this.attendance = [];
                        }
                    }

                    // Read for EVERYONE who reached this far — unlike
                    // Attendance, the Files tab is not editor-only (MS-287's
                    // PRD: anyone who can see the Event can see what is attached
                    // to it).
                    await this.loadFilesTab(loaded);

                    // The rest in one wave. None of these three needs anything
                    // from the others — they were only sequential because they
                    // were written in the order somebody thought of them, and
                    // each `await` is a whole round trip.
                    //
                    // allSettled, NOT all. Reads on this transport get dropped —
                    // that is what the deadline in local-cache.js exists for —
                    // and with `all` a dropped read of the SERIES blanked the
                    // whole screen, roster and all, over a document the roster
                    // never needed. Only the people and the Role definitions are
                    // worth failing for, because without them there is nothing
                    // to draw.
                    const [series, core, liturgy] = await Promise.allSettled([
                        loaded.seriesId
                            ? db.collection('events').doc(loaded.seriesId).get()
                            : Promise.resolve(null),

                        // ⚠ NOTHING FOR A STRANGER TO READ HERE, AND ASKING
                        // WOULD BREAK THE PAGE. This page draws signed out (see
                        // `signedOut`), and since MS-197 the directory needs an
                        // account (ADR-0031). A refusal lands in `core`, which
                        // is the one result worth throwing for — so an
                        // unguarded read would turn a public Event into an
                        // error screen. A signed-out visitor sees no roster
                        // anyway: those rows are editors-or-your-own.
                        !this.rank ? Promise.resolve()
                            : this.isEditor ? this.loadEditorData()
                                : Promise.all([this.loadPeople(), this.loadRoleNames()]),

                        // A Sunday's liturgy lives on the Service document, not
                        // in assignments, and the picker has to see it to know
                        // who is already busy — and now sets it too (MS-831).
                        this.isSunday
                            ? this.loadLiturgy(loaded.date)
                            : Promise.resolve([]),
                    ]);

                    if (core.status === 'rejected') throw core.reason;

                    if (series.status === 'fulfilled' && series.value && series.value.exists) {
                        this.series = Object.assign({ id: series.value.id }, series.value.data());
                        // Not awaited: a slow read here should cost the tab a
                        // moment, never the page.
                        this.loadPrintables();
                    } else if (series.status === 'rejected') {
                        // Survivable: the series carries the recurrence and the
                        // colour, so the roster reads fine without it.
                        console.warn('Could not read the event series:', series.reason);
                    }

                    if (liturgy.status === 'fulfilled') {
                        this.liturgicalHolders = liturgy.value || [];
                    } else {
                        // Already degrades to nobody by design — worth saying out
                        // loud, because the cost is that somebody preaching stays
                        // assignable rather than showing as busy.
                        console.warn('Could not read who is leading this Sunday:', liturgy.reason);
                    }

                    // Last, and only for an editor: it needs the series and the
                    // Role definitions above it, and a member never sees the
                    // picker the note is written for. Failing here costs a
                    // subtitle, never the roster.
                    if (this.isEditor) await this.loadFairness();
                    // The service page hosts this same page for Roles only.
                    // It does not offer Announcements, so it does not read them.
                    if (!cfg.rolesOnly && !cfg.filesOnly) await this.loadAnnouncements();
                } catch (e) {
                    console.error('Event load failed:', e);
                    this.error = (e && e.code === 'permission-denied')
                        ? 'You are not able to see this event.'
                        : 'That event could not be loaded just now.';
                } finally {
                    this.loading = false;
                }
            },

            // A host that has already read the directory hands it over rather
            // than making this read it again. The service page had loaded all 74
            // People into its own registry before the Roles tab was ever opened,
            // and this fetched the identical collection a second time — on a
            // transport where a dropped read is the failure mode, the cheapest
            // read is the one not issued.
            //
            // Empty means the host has not got there yet, which is not the same
            // as "no people", so that falls through and reads.
            async loadPeople() {
                if (cfg.people && cfg.people.length) {
                    this.people = cfg.people.slice()
                        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
                    return;
                }

                const snap = await db.collection('people').get();
                this.people = snap.docs
                    .map(d => Object.assign({ id: d.id }, d.data()))
                    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
            },

            // What the SCREEN needs: the people, to put a name against whoever is
            // in a slot, and the Role Definitions, to draw the cards at all.
            //
            // Relationships, groups and privacy tags are NOT here. They answer
            // "who may take this place", which is a question nobody has asked
            // until they open the picker — and three collections is three reads
            // and three chances of a dropped one, paid by every editor who only
            // came to look at the roster.
            async loadEditorData() {
                const [, roles] = await Promise.all([
                    this.loadPeople(),
                    db.collection('roles').get(),
                ]);
                this.storedRoleDefinitions = roles.docs.map(d => Object.assign({ id: d.id }, d.data()));
            },

            // ⚠ A MEMBER NEEDS THE NAMES TOO. Without them their own part read
            // its slug ("coffee"). `roles` is member-readable; a refusal only
            // costs the nicer word, so it is swallowed rather than thrown
            // (MOS-41).
            async loadRoleNames() {
                try {
                    const roles = await db.collection('roles').get();
                    this.storedRoleDefinitions = roles.docs.map((/** @type {any} */ d) => Object.assign({ id: d.id }, d.data()));
                } catch (e) {
                    console.warn('Role names could not be read:', e);
                }
            },

            // Who a Role needs, its rules and its rest belong to the Event that
            // runs it, so everything on this page reads the Event's version.
            // A one-off Event has no series and reads the Role as stored.
            get roleDefinitions() {
                return Events.rolesFor(this.series, this.storedRoleDefinitions);
            },
            // Setting the list sets the Roles as stored.
            set roleDefinitions(defs) {
                this.storedRoleDefinitions = defs || [];
            },

            // Loaded once, the first time somebody opens the picker, and kept.
            pickerDataLoaded: false,

            async ensurePickerData() {
                if (this.pickerDataLoaded) return;

                const [rels, groups, families] = await Promise.all([
                    // Serving rules may only name a Relationship Type an elder has
                    // shared with editors, so the query is constrained the same way
                    // the Roles Manager constrains it. Unconstrained it would error.
                    db.collection('relationships').where('sharedWithEditors', '==', true).get().catch(() => ({ docs: [] })),
                    db.collection('relationship_groups').where('sharedWithEditors', '==', true).get().catch(() => ({ docs: [] })),
                    // Family and Marriage are answered from the Membership
                    // Directory, not from a hand-rostered group, so they need no
                    // sharing and arrive in the same shape as a real group.
                    db.collection('families').get().catch(() => ({ docs: [] })),
                ]);
                this.relationships = rels.docs.map(d => d.data());
                this.groups = groups.docs
                    .map(d => Object.assign({ id: d.id }, d.data()))
                    .concat(FamilyCore.servingGroups(
                        families.docs.map(d => Object.assign({ id: d.id }, d.data())),
                        this.people
                    ));
                await this.loadHidingTags();
                if (window.NonServing) this.nonServingOpts = await window.NonServing.load(db);

                this.pickerDataLoaded = true;
            },

            // What time this date happens at. Read through the model rather than
            // off the document, because a date OF A SERIES takes its time from
            // the rule — a copy on the occurrence is a stale stamp, not a
            // deliberate per-date time, and letting it win is what made the top
            // of this screen say 4:30 am while the bottom said 4:30 pm.
            get eventTime() {
                return Core.timeOf(this.occurrence, this.series && this.series.recurrence);
            },

            // Where this date happens. Read through the model, because a
            // repeating Event's place is typed on the EVENT — a date of it has
            // nothing of its own, and reading the document alone left the
            // header saying nowhere while the Event said "the hall".
            get eventLocation() {
                return Core.locationOf(this.occurrence, this.series);
            },

            // What the EVENT is for. Read through for the same reason as the
            // place: a repeating Event's description is typed on the EVENT, and
            // reading the document alone showed nothing on every date of it
            // while the Event page one screen away had the words filled in.
            // Edited on the recurring Events page, never here — it is true of
            // every date, and this screen is about one of them.
            get eventDescription() {
                return Core.eventDescriptionOf(this.occurrence, this.series);
            },

            // What is different about THIS DATE — the other description, which
            // adds to the Event's rather than replacing it. Only this
            // screen edits it, and only a date of a series has one.
            get dateDescription() {
                return Core.dateDescriptionOf(this.occurrence);
            },

            // A description cut into words and links, so a pasted address is
            // something to click and a Resource's address reads as the
            // Resource's name. Drawn part by part with x-text, never as HTML.
            /** @param {?string} text @return {Array<Record<string, any>>} */
            describedParts(text) {
                return ResourcesCore.linkParts(text).map(/** @param {Record<string, any>} part */ (part) => {
                    if (part.kind !== 'resource') return part;
                    const resource = this.libraryResource(part.id);
                    return Object.assign({}, part, {
                        text: resource ? resource.name : 'a file in Resources',
                        resource: resource,
                    });
                });
            },

            // A Resource named in a description opens here, the same way a
            // linked one does. One the page could not read (a guest, a deleted
            // resource) falls through to its address, and the Resources page
            // says what it can.
            /** @param {Record<string, any>} part @param {Event} [event] */
            openDescribedPart(part, event) {
                if (!part || !part.resource) return;
                if (event) event.preventDefault();
                this.openResource(part.resource);
            },

            // "to Friday 27 November · 5 days" — empty for a single-day Event,
            // so the header shows nothing rather than a range of one.
            get eventSpan() {
                const end = Core.endDateOf(this.occurrence);
                if (!end) return '';
                return 'to ' + this.longDate(end) + ' · ' + View.spanLengthSentence(this.occurrence);
            },

            // ── Who is looking ───────────────────────────────────────────────

            // Nobody is signed in. Worth saying, because a signed-out Event page
            // is not an error — it is the public reading of it, with the Roles
            // and every control simply absent. That looks like the feature is
            // missing rather than like you are.
            get signedOut() { return !this.loading && !this.rank; },

            get signInHref() {
                return window.MOSAIC_SHELL === 'mobile' ? 'mobile.html#/login' : 'login.html';
            },

            get isEditor() {
                return AccessCore.writesAsEditor(this.account || this.rank);
            },

            // MS-721 lead call: the Event's own writes (details, who can see
            // it, colour, pattern, name tags, files, delete) are what
            // firestore.rules editsWith('calendar.events.edit') allows, so
            // they are offered to anyone holding that key, not only the
            // editor ladder. The roster and the rota stay on isEditor: they
            // need the editor reads (people, roles, fairness) as well.
            get editsEvent() {
                return AccessCore.canEditEvents(this.account || this.rank);
            },

            get canEditPrintables() {
                return AccessCore.hasPermission(this.account || this.rank, 'printables.edit');
            },

            // Attaching or removing a file is editor-only; SEEING what is
            // attached is not — the Files tab is open to anyone who can already
            // see the Event, same gate as its description (MS-287's PRD).
            get canManageAttachments() { return this.editsEvent; },

            // The library is read by members and up (firestore.rules,
            // /resources). A viewer or a signed-out guest can see an Event and
            // still not this, so for them a linked Resource is not listed —
            // a row they could not open would only be a dead button.
            get canReadResources() {
                return !!this.rank && window.AccessCore.readsAsMember(this.account || this.rank);
            },

            get isSunday() {
                return this.occurrence && this.occurrence.seriesId === Core.SUNDAY_SERVICE_ID;
            },

            get isPast() {
                return this.occurrence && this.occurrence.date < window.DateUtils.todayStr();
            },

            // A member sees the roster only if the editor chose to share it. Your
            // OWN part is always yours to see.
            get canSeeRoster() {
                if (this.isEditor) return true;
                return !!(this.occurrence && this.occurrence.rosterShared);
            },

            get myAssignment() {
                if (!this.personId) return null;
                return this.assignments.find(a => a.personId === this.personId) || null;
            },

            // Whether "I can do it" / "Can't make it" are offered: your place,
            // still unanswered, on a date still ahead.
            get canAnswerMine() {
                const mine = this.myAssignment;
                return !!mine && !this.isPast &&
                    (mine.state || Core.STATES.PENDING) === Core.STATES.PENDING;
            },

            // ⚠ THE SAME CALLABLE AS YOUR COMMITMENTS. The roster is editor-only
            // to write; the server is what lets you answer your own place. Shown
            // at once, put back if the server says no — a page that keeps
            // showing a yes it could not save is worse than one that flickers.
            /** @param {string} state */
            async answerMine(state) {
                const mine = this.myAssignment;
                if (!mine || this.answeringMine || !this.occurrence) return;
                const before = mine.state || Core.STATES.PENDING;
                /** @param {string} next */
                const set = next => {
                    this.assignments = this.assignments.map((/** @type {any} */ a) =>
                        a === mine || (a.personId === mine.personId && a.roleSlug === mine.roleSlug &&
                            (a.slotId || null) === (mine.slotId || null) && (a.oneOffId || null) === (mine.oneOffId || null))
                            ? Object.assign({}, a, { state: next }) : a);
                };
                this.answeringMine = true;
                this.answerError = '';
                set(state);
                try {
                    const call = firebase.functions().httpsCallable('answerAssignment');
                    await call({
                        occurrenceId: this.occurrence.id,
                        roleSlug: mine.roleSlug,
                        slotId: mine.slotId || null,
                        oneOffId: mine.oneOffId || null,
                        state: state,
                    });
                } catch (e) {
                    console.error('answerAssignment failed:', e);
                    set(before);
                    this.answerError = 'That answer could not be saved. Try again in a moment.';
                } finally {
                    this.answeringMine = false;
                }
            },

            get needsAttention() { return Core.needsAttention({ assignments: this.assignments }); },

            // The same declined places, split by whether they are the editor's
            // to fill today or already in front of the whole church (MS-207).
            // The Event's rung decides it, so this needs the occurrence itself
            // and not just its Assignments.
            get withAssignments() {
                return Object.assign({}, this.occurrence || {},
                    { assignments: this.assignments });
            },
            get outForCover() { return Core.outForCover(this.withAssignments); },
            // Not once its last day has gone: nobody can fill the place now.
            get needsEditor() {
                const o = this.occurrence;
                if (o && (Core.endDateOf(o) || o.date) < window.DateUtils.todayStr()) return false;
                return Core.needsEditor(this.withAssignments);
            },

            get declined() {
                return this.assignments.filter(a => (a.state || Core.STATES.PENDING) === Core.STATES.DECLINED);
            },

            // ── Roles on this Event ──────────────────────────────────────────
            //
            // Managed Roles come from the Roles Manager and arrive WITH their
            // slots and restriction rules. One-off Roles are a label and some
            // people, and nothing more — no slots, no rules, no count.
            //
            // NOTE THE FIELD NAME. `occurrenceRoleSlugs` lives on the OCCURRENCE
            // and says which Roles THIS DATE needs. The series has its own
            // `roleSlugs` (EventsCore) saying which Roles the series carries.
            // They are different lists at different levels, and giving them the
            // same name — as an earlier pass did — reads as one field to anybody
            // holding CONTEXT.md's Event series entry in their head.

            // The Roles the whole Event carries, minus the liturgical ones. Those
            // are filled in the order of service and print in the booklet — a
            // fillable card here would be a second, silent way to set one.
            get seriesRoleSlugsHere() {
                return (((this.series && this.series.roleSlugs) || []))
                    .filter(slug => Roles.LITURGICAL_SLUGS.indexOf(slug) === -1);
            },

            // Rules about a PAIR of Roles (MS-221), written on the recurring
            // events page and stored on the series. A ONE-OFF Event has no
            // series and therefore no cross-Role rules — which is right: the
            // rule is a standing arrangement, not a decision about one date.
            get crossRoleRules() {
                return Events.crossRoleRulesOf(this.series);
            },

            // Both lists, the Event's first. Adding "Sound desk" to the Sunday
            // Service has to mean every Sunday HAS a sound desk to fill —
            // otherwise the series screen is a list that does nothing.
            get roleSlugsHere() {
                return this.seriesRoleSlugsHere;
            },

            get managedRoles() {
                const fromSeries = this.seriesRoleSlugsHere;
                return this.roleSlugsHere
                    .map(slug => this.roleDefinitions.find(d => d.slug === slug))
                    .filter(Boolean)
                    .map(def => ({
                        def: def,
                        // Where it came from, so the card knows whether taking it
                        // off this date is a thing that can be meant.
                        fromSeries: fromSeries.indexOf(def.slug) !== -1,
                        slots: (def.slots || []).map((slot, i) => ({
                            index: i + 1,
                            slot: slot,
                            assignment: this.assignmentAt(def.slug, slot.id),
                            warning: this.warningAt(def.slug, slot.id),
                        })),
                        needsAttention: (def.slots || []).some(slot => {
                            const a = this.assignmentAt(def.slug, slot.id);
                            return a && (a.state || Core.STATES.PENDING) === Core.STATES.DECLINED;
                        }),
                        filled: (def.slots || []).filter(slot => this.assignmentAt(def.slug, slot.id)).length,
                    }));
            },

            // ⚠ Carries the fairness fields, not just the label. This projection
            // used to drop them, which meant `allowsAnotherRole` read as absent
            // for every one-off no matter what was stored — a toggle that
            // silently did nothing.
            get oneOffRoles() {
                return ((this.occurrence && this.occurrence.oneOffRoles) || []).map(job => ({
                    id: job.id,
                    label: job.label,
                    intensity: Roles.intensityOf(job),
                    allowsAnotherRole: Roles.allowsAnotherRole(job),
                    people: this.assignments.filter(a => a.oneOffId === job.id),
                }));
            },

            assignmentAt(roleSlug, slotId) {
                return this.assignments.find(a => a.roleSlug === roleSlug && a.slotId === slotId && !a.oneOffId) || null;
            },

            // ── Writing ──────────────────────────────────────────────────────

            actor() { return { actorUid: this.uid, at: new Date().toISOString() }; },

            async persist() {
                this.saving = true;
                try {
                    await this.saveWithRoster();
                } catch (/** @type {any} */ e) {
                    console.error('Save failed:', e);
                    this.error = e && e.code === 'roster-changed'
                        ? 'Somebody else changed this roster since you opened it, so that change was not saved. The latest is shown now.'
                        : 'That change could not be saved.';
                    if (e && e.code === 'roster-changed') await this.reloadRoster();
                } finally {
                    this.saving = false;
                }
            },

            // Writes only the rows this page changed since it read them
            // (MS-812), then takes up the roster as it is now stored, which
            // includes anybody else's change to a row this page left alone.
            async saveWithRoster() {
                const saved = await Store.saveOccurrence(db, Object.assign({}, this.occurrence, {
                    assignments: this.assignments,
                }), { loaded: this.storedAssignments || [] });
                this.assignments = saved.assignments || this.assignments;
                this.storedAssignments = this.assignments.slice();
                // Keep the derived fields in step locally too, so the banner
                // and the flag do not wait for a reload to agree.
                const occurrence = /** @type {Record<string, *>} */ (this.occurrence);
                occurrence.participantIds = Core.participantIds(this.assignments);
                occurrence.needsAttention = saved.needsAttention;
                occurrence.outForCover = saved.outForCover;
            },

            async reloadRoster() {
                try {
                    const occurrence = /** @type {Record<string, *>} */ (this.occurrence);
                    const fresh = await Store.loadOccurrence(db, occurrence.id);
                    if (!fresh) return;
                    this.assignments = fresh.assignments || [];
                    this.storedAssignments = this.assignments.slice();
                    occurrence.participantIds = Core.participantIds(this.assignments);
                    occurrence.needsAttention = fresh.needsAttention;
                    occurrence.outForCover = fresh.outForCover;
                } catch (e) {
                    console.error('Roster reload failed:', e);
                }
            },

            // ── Moving THIS ONE, without touching the pattern ────────────────
            //
            // "First Sunday of the month, except in August when it is the
            // fifteenth." Editing the pattern for that would be wrong twice over:
            // it would move every other month too, and it would raise the orphan
            // confrontation over a change nobody meant to make.

            move: { open: false, toDate: '' },

            // Whether the pattern of this Event is one date's business at all.
            // Never a Sunday's: it is every Sunday BY DEFINITION, so there is no
            // pattern to change — and skipping one here would mark the Event off
            // while its order of service sat untouched under its own date, so one
            // Sunday would say two different things.
            get patternEditable() {
                return this.editsEvent && !!this.series && !this.isSunday;
            },

            // The Event above this date. A one-off has none — it IS the Event.
            //
            // Recurring Events, not this page with a different query (MS-229):
            // the Event's own controls are tabs beside its rota now.
            get eventHref() {
                const seriesId = this.occurrence && this.occurrence.seriesId;
                return seriesId
                    ? 'recurring-events.html?series=' + encodeURIComponent(seriesId)
                    : null;
            },

            get canMove() {
                // A one-off has no pattern to leave alone — you just change its
                // date. The Sunday Service keeps its order of service under its
                // own date, so moving the Event would split one Sunday in two.
                return this.editsEvent
                    && !!this.series
                    && !this.isSunday
                    && !!(this.series.recurrence || {}).freq
                    && this.series.recurrence.freq !== 'once';
            },

            openMove() {
                // Starts on the date it is already on, so the field reads as
                // "change this" rather than as an empty question.
                this.move = { open: true, toDate: (this.occurrence && this.occurrence.date) || '' };
            },

            get moveValid() {
                const to = this.move.toDate;
                return !!to && !!this.occurrence && to !== this.occurrence.date;
            },

            get moveSentence() {
                if (!this.moveValid) return '';
                return 'This one moves to ' + this.longDate(this.move.toDate) +
                    '. Every other date stays where it is.';
            },

            async saveMove() {
                if (!this.moveValid || this.saving) return;
                this.saving = true;
                this.error = '';
                try {
                    const to = this.move.toDate;
                    await Store.moveOccurrence(db, this.series.id, this.occurrence.date, to, {
                        series: this.series,
                    });
                    // The id is derived from the date, so the moved instance is a
                    // different document — the page has to follow it there.
                    window.location.href = 'calendar-event.html?id=' +
                        encodeURIComponent(Core.occurrenceId(this.series.id, to));
                } catch (e) {
                    console.error('Move failed:', e);
                    this.error = (e && e.message) || 'That date could not be changed.';
                    this.saving = false;
                }
            },

            get movedNote() { return Core.movedNote(this.occurrence); },

            // ── Who is already down for the liturgy ──────────────────────────
            //
            // A Sunday's liturgical Roles are FIELDS on the Service document, not
            // Assignments — the ones the printed booklet reads. So nothing in the
            // Assignment model knows about them, and without this the picker for
            // the sound desk cheerfully offers you the preacher.
            //
            // Loaded on a Sunday only. There is no Service document for a
            // Wednesday, and asking for one would be a question about the wrong
            // kind of day.
            liturgicalHolders: [],

            get liturgicalBlocks() {
                return this.isSunday ? (this.liturgicalHolders || []) : [];
            },

            // ── Setting the liturgy here (MS-831) ────────────────────────────
            //
            // The same fields the Order of Service writes and the booklet
            // prints, through the one shared writer — never an Assignment
            // (ADR-0018 §2). Not on the Order of Service's own Roles tab
            // (`rolesOnly`): that page edits the liturgy in its own model, and a
            // second door inside it would race its autosave.
            liturgyService: null,
            liturgyCatalog: null,
            showsLiturgy: !cfg.rolesOnly,
            liturgyPicker: { open: false, place: null, query: '', saving: false, error: '' },

            // Reads the Sunday's service record and the church's Liturgy
            // catalog (which says which prayers this Sunday has). Resolves to
            // who holds liturgy, for the Servant picker. A refused read leaves
            // the liturgy unknown — the section stays hidden rather than
            // offering a Sunday it cannot see as an empty one.
            async loadLiturgy(date) {
                const read = await Store.loadSundayLiturgy(db, date, date,
                    window.LiturgyOrderStore ? window.LiturgyOrderStore.loadCatalog : null);
                this.liturgyCatalog = read.catalog;
                this.liturgyService = read.services ? (read.services[date] || {}) : null;
                return this.liturgyService ? Core.liturgicalHolders(this.liturgyService, read.catalog) : [];
            },

            // Changing the liturgy is the Order of Service's permission.
            get canEditLiturgy() {
                return AccessCore.canFixSundayService(this.account || this.rank);
            },

            get orderOfServiceHref() {
                return 'service-builder.html?date=' + ((this.occurrence && this.occurrence.date) || '');
            },

            // One row per liturgical Role, each with its places. Music Helpers
            // can take one more; Prayer has a place per prayer in the order.
            get liturgyRows() {
                if (!this.liturgyService) return [];
                const places = Core.liturgyPlaceList(this.liturgyService, this.liturgyCatalog);
                return Roles.LITURGICAL_SLUGS.map(slug => {
                    const mine = places.filter(p => p.roleSlug === slug);
                    return {
                        slug: slug,
                        name: this.roleName(slug),
                        places: mine,
                        canAdd: slug === 'worship_helper',
                        addIndex: mine.length,
                    };
                }).filter(row => row.slug !== 'prayer' || row.places.length);
            },

            openLiturgyPicker(place) {
                if (!this.canEditLiturgy) return;
                this.liturgyPicker = { open: true, place: place, query: '', saving: false, error: '' };
            },

            closeLiturgyPicker() { this.liturgyPicker.open = false; },

            get liturgyPickerTitle() {
                const p = this.liturgyPicker.place;
                if (!p) return '';
                return p.label || this.roleName(p.roleSlug);
            },

            // Everyone, with the double-booking Warning beside them. A Warning
            // advises; nobody is refused (ADR-0021).
            get liturgyCandidates() {
                const p = this.liturgyPicker.place;
                if (!p) return [];
                const q = String(this.liturgyPicker.query || '').trim().toLowerCase();
                return (this.people || [])
                    .filter(person => person && person.id && person.name)
                    .filter(person => !q || String(person.name).toLowerCase().indexOf(q) !== -1)
                    .slice(0, 60)
                    .map(person => ({
                        personId: person.id,
                        name: person.name,
                        warning: this.liturgyWarningFor(p, person.id),
                    }));
            },

            // The Warning for `personId` in liturgy place `place`: their own
            // "I'm away" first, then any double-booking (MS-830). Advises,
            // never refuses (ADR-0021) — but it is never silent either.
            /** @param {*} place @param {?string} personId @return {string} */
            liturgyWarningFor(place, personId) {
                if (!place || !personId) return '';
                return Core.clashSentence(Core.placeClashes({
                    personId: personId,
                    place: place,
                    service: this.liturgyService,
                    roster: this.assignments,
                    catalog: this.liturgyCatalog,
                }), slug => this.roleName(slug), this.awayNoteFor(personId));
            },

            // The same Warning kept on a FILLED place, so it does not vanish
            // the moment the picker closes.
            /** @param {*} place @return {string} */
            liturgyPlaceWarning(place) {
                return this.liturgyWarningFor(place, place && place.personId);
            },

            // Put somebody in a liturgy place, or empty it (`person` null).
            async setLiturgy(place, person) {
                if (!this.canEditLiturgy || !place || !this.occurrence) return;
                const change = Core.liturgyChange(this.liturgyService, place,
                    person ? { id: person.personId, name: person.name } : null);
                this.liturgyPicker.saving = true;
                this.liturgyPicker.error = '';
                try {
                    // The Sunday as stored once the write landed — anybody
                    // else's edit to it included.
                    const after = await Store.saveLiturgy(db, this.occurrence.date, change,
                        { today: window.DateUtils.todayStr(), catalog: this.liturgyCatalog });
                    if (after) this.liturgyService = after;
                    this.liturgicalHolders = Core.liturgicalHolders(this.liturgyService, this.liturgyCatalog);
                    this.liturgyPicker.open = false;
                } catch (e) {
                    console.error('Could not save the liturgy:', e);
                    this.liturgyPicker.error = 'That did not save. Try again, or set it in the Order of Service.';
                    if (!person) alert(this.liturgyPicker.error);
                } finally {
                    this.liturgyPicker.saving = false;
                }
            },

            // ── The Event above this date ────────────────────────────────────
            //
            // ⚠ Managing the Event ITSELF — its details, pattern, colour,
            // visibility and which Roles it carries — left this page in MS-229.
            // Those are four tabs beside the rota on Recurring Events now,
            // because reading a rota and changing the thing the rota is OF were
            // two screens and one job. `?series=` here is a redirect, not a page.
            //
            // This one getter stays. A DATE still has to know whether it is a
            // Sunday's — for the recurrence rule it falls back to, and for the
            // word it counts in ("3 Sundays ago", never "3 times ago").
            get isSundaySeries() {
                return !!this.series && this.series.id === Core.SUNDAY_SERVICE_ID;
            },

            // ── The colour it shows up as ────────────────────────────────────
            //
            // A recurring Event keeps this on the SERIES, so every date matches
            // and one change moves them all. A one-off Event has no series — its
            // occurrence IS the whole Event — so it carries its own.

            get colours() { return View.EVENT_COLOURS; },

            // Only where it decides one thing. On a repeating Event the colour is
            // the SERIES' — a swatch on one date would restyle every other date
            // from a screen that looks like it is about one of them, so it is set
            // beside that event's rota (MS-229) and this screen has none.
            get colourEditable() { return this.isOneOff; },

            get colour() {
                return View.colourOf({
                    seriesId: this.occurrence && this.occurrence.seriesId,
                    colour: this.occurrence && this.occurrence.colour,
                    seriesColour: this.series && this.series.colour,
                });
            },

            async setColour(slug) {
                if (this.saving || this.colour.slug === slug) return;
                this.saving = true;
                this.error = '';
                try {
                    if (this.series) {
                        await Store.setSeriesColour(db, this.series.id, slug);
                        this.series.colour = slug;
                    } else {
                        this.occurrence.colour = slug;
                        await this.saveWithRoster();
                    }
                } catch (e) {
                    console.error('Colour change failed:', e);
                    this.error = 'That colour could not be saved.';
                } finally {
                    this.saving = false;
                }
            },

            // ── Taking a Role off ────────────────────────────────────────────
            //
            // Removing a Role deletes every Assignment on it. That is right —
            // people left behind would still count as participants of a Role the
            // Event no longer has, which is also what lets them SEE a restricted
            // Event. But it is a silent deletion behind one small button, so it
            // asks first. Only when there is somebody to lose: an empty Role
            // comes off on the click, because there is nothing to be sure about.

            async askRemoveOneOffRole(id) {
                const on = this.assignments.filter(a => a.oneOffId === id);
                if (!on.length) return this.removeOneOffRole(id);
                const job = ((this.occurrence.oneOffRoles) || []).find(j => j.id === id);
                this.pendingRemoval = this.removalQuestion('oneOff', id, (job && job.label) || 'this job', on);
            },

            // Names them. "Are you sure?" on its own is a question nobody can
            // answer well — you answer it by knowing who you are about to drop.
            removalQuestion(kind, key, name, on) {
                const names = on.map(a => this.personName(a.personId));
                return {
                    kind: kind,
                    key: key,
                    name: name,
                    count: on.length,
                    sentence: View.listSentence(names) +
                        (names.length === 1 ? ' loses their place.' : ' lose their places.'),
                };
            },

            cancelRemoval() { this.pendingRemoval = null; },

            // Only a one-off job now. Taking a Role off the EVENT is the same
            // question about a bigger thing, and it moved with the control that
            // asks it (MS-229).
            async confirmRemoval() {
                const ask = this.pendingRemoval;
                if (!ask) return;
                this.pendingRemoval = null;
                await this.removeOneOffRole(ask.key);
            },

            // Deliberately cheap: a label, and that is the whole interaction.
            async addOneOffRole() {
                const label = String(this.oneOffDraft || '').trim();
                if (!label) return;
                const jobs = ((this.occurrence.oneOffRoles) || []).slice();
                jobs.push({ id: 'o' + (jobs.length + 1) + '_' + Date.now().toString(36), label: label });
                this.occurrence.oneOffRoles = jobs;
                this.oneOffDraft = '';
                await this.persist();
            },

            // ── A one-off job's own fairness settings ────────────────────────
            //
            // A one-off Role has no stored definition, so intensity and
            // exclusivity live on the Event itself. They sit behind a disclosure
            // because the whole point of a one-off is that it is CHEAP — adding
            // "someone to unlock the hall" has to stay a sentence and a return
            // key, and both defaults are already right almost every time.
            //
            // But they have to exist: without them the person who unlocks the
            // hall every week reads as doing free work and quietly absorbs three
            // more jobs the same morning.
            oneOffOptionsFor: null,

            toggleOneOffOptions(id) {
                this.oneOffOptionsFor = this.oneOffOptionsFor === id ? null : id;
            },

            async setOneOffField(id, patch) {
                const jobs = ((this.occurrence.oneOffRoles) || []).map(job => (
                    job.id === id ? Object.assign({}, job, patch) : job
                ));
                this.occurrence.oneOffRoles = jobs;
                await this.persist();
            },

            async setOneOffIntensity(id, raw) {
                const value = Number(raw);
                if (!Number.isFinite(value) || value < 0) {
                    this.error = 'Rest between turns has to be zero or more weeks.';
                    return;
                }
                await this.setOneOffField(id, { intensity: value });
            },

            async setOneOffExclusive(id, allowsAnother) {
                await this.setOneOffField(id, { allowsAnotherRole: allowsAnother === true });
            },

            async removeOneOffRole(id) {
                this.occurrence.oneOffRoles = ((this.occurrence.oneOffRoles) || []).filter(j => j.id !== id);
                this.assignments = this.assignments.filter(a => a.oneOffId !== id);
                await this.persist();
            },

            async addToOneOff(job, personId) {
                this.assignments = Core.assignToOneOff(
                    this.assignments,
                    { oneOffId: job.id, label: job.label, personId: personId },
                    this.actor()
                );
                await this.persist();
            },

            async removeFromOneOff(jobId, personId) {
                this.assignments = Core.removeFromOneOff(this.assignments, jobId, personId);
                await this.persist();
            },

            // ── The three states ─────────────────────────────────────────────
            //
            // Only an editor ever sets one. Members confirming for themselves is
            // MS-20, and this is the record that will carry it.

            async setState(assignment, state) {
                this.assignments = assignment.oneOffId
                    ? Core.setOneOffState(this.assignments, assignment.oneOffId, assignment.personId, state, this.actor())
                    : Core.setStateAt(this.assignments, assignment.roleSlug, assignment.slotId, state, this.actor());
                await this.persist();
            },

            async clearSlot(roleSlug, slotId) {
                // Removal is instant and total — their sight of a restricted
                // Event goes with it.
                this.assignments = Core.clearSlot(this.assignments, roleSlug, slotId);
                await this.persist();
            },

            // ── The picker ───────────────────────────────────────────────────
            //
            // EVERYONE is listed. Somebody who cannot fill the slot is shown
            // greyed out WITH THE REASON, never silently omitted — the point is
            // that an editor can see who was passed over and why.

            // The list stays hidden until the privacy tags are in.
            //
            // `hidingTags` empty means "no tag hides anybody", which OFFERS
            // everyone — the wrong direction for a rule an elder set precisely
            // so nobody below them sees who is behind it. Rendering the
            // candidates while the read is still in flight would print those
            // names for as long as it took, which is the one failure this list
            // must never have.
            async openPicker(roleSlug, slotId) {
                this.picker = {
                    open: true, roleSlug, slotId,
                    query: '', hideBlocked: false, picked: null,
                    loading: !this.pickerDataLoaded,
                };
                await this.ensurePickerData();
                this.picker.loading = false;
            },

            closePicker() { this.picker.open = false; },

            get pickerRole() {
                return this.roleDefinitions.find(d => d.slug === this.picker.roleSlug) || null;
            },

            // One of this Role's rules, as the Event's Roles & rules tab says it.
            ruleSentence(rule) {
                return window.RoleRulesCore.sentence(rule, rule && rule.scope === 'person' ? 'who' : 'team', {
                    tag: id => this.tagNames[id],
                    role: slug => this.roleName(slug),
                    person: id => this.personName(id),
                });
            },

            get pickerSlot() {
                const def = this.pickerRole;
                if (!def) return null;
                return (def.slots || []).find(s => s.id === this.picker.slotId) || null;
            },

            get pickerTitle() {
                const def = this.pickerRole;
                const def_slots = (def && def.slots) || [];
                const at = def_slots.findIndex(s => s.id === this.picker.slotId);
                if (!def) return '';
                return def.name + ' · place ' + (at + 1) + ' of ' + def_slots.length;
            },

            // Tags whose `people_tags` document says they hide the people
            // carrying them. An elder set those tags precisely so nobody below
            // them sees who is behind one, and a picker is nobody's exception.
            //
            // A refused read leaves the list EMPTY, which offers everyone. That
            // is the wrong direction for a privacy rule, so it is not silent:
            // the page says it could not check, rather than quietly showing
            // people it should not.
            hidingTags: [],
            // The same read names the tags a rule asks for, in the picker.
            tagNames: {},

            async loadHidingTags() {
                try {
                    const snap = await db.collection('people_tags').get();
                    this.hidingTags = snap.docs
                        .filter(d => (d.data() || {}).hidePeople === true)
                        .map(d => d.id);
                    const names = {};
                    snap.docs.forEach(d => { names[d.id] = (d.data() || {}).name || d.id; });
                    this.tagNames = names;
                } catch (e) {
                    console.error('Could not read which tags hide people:', e);
                    this.hidingTags = [];
                    this.error = 'Some people may be missing from the list — the privacy ' +
                        'tags could not be read, so nobody hidden by one is being offered.';
                }
            },

            // ── What fairness knows ──────────────────────────────────────────
            //
            // Read once per occurrence, so the picker can explain a suggestion
            // instead of just making one.
            //
            // ⚠ THE WINDOW COMES FROM THE RECURRENCE RULE, NOT THE SERVE LOG.
            // Three quiet Sundays still happened; a window built from the dates
            // that appear in the log would skip them and quietly stretch "the
            // last 12 Sundays" over a longer run of calendar than it claims.
            async loadFairness() {
                this.serveHistory = [];
                this.fairnessWindow = [];

                const seriesId = this.occurrence && this.occurrence.seriesId;
                const date = this.occurrence && this.occurrence.date;
                const rule = this.series && (this.series.recurrence
                    || (this.isSundaySeries ? Store.SUNDAY_RULE : null));
                // A one-off Event is not a series, so there is no run of past
                // occurrences to be fair across. Nothing to say, so say nothing.
                if (!seriesId || !date || !rule) return;

                const size = Events.fairnessWindowOf(this.series);
                // Reach back generously and take the last `size` dates before
                // this one — enough calendar for a monthly Event to fill its
                // window, and cheap because it is arithmetic, not a read.
                const from = window.DateUtils.addDays(date, -Math.ceil(size * 31));
                const before = window.DateUtils.addDays(date, -1);
                const past = Core.datesBetween(rule, from, before).reverse();

                this.fairnessWindow = Fairness.windowDates(past, size);
                if (!this.fairnessWindow.length) return;

                const earliest = this.fairnessWindow[this.fairnessWindow.length - 1];
                try {
                    // Constrained by series AND date: the composite index for
                    // exactly this landed with MS-13. Records written before
                    // `seriesId` existed do not match — a Firestore query cannot
                    // apply the read-time fallback — which is what
                    // scripts/backfill-involvement-series.js is for.
                    //
                    // ⚠ The orderBy is load-bearing. That index is
                    // (seriesId ASC, serviceDate DESC); an inequality with no
                    // stated order implies ASCENDING, which the index cannot
                    // serve — so without this line every read fails and the
                    // catch below swallows it, silently.
                    const snap = await db.collectionGroup('involvement')
                        .where('seriesId', '==', seriesId)
                        .where('serviceDate', '>=', earliest)
                        .orderBy('serviceDate', 'desc')
                        .get();
                    this.serveHistory = snap.docs.map(d => {
                        const data = d.data() || {};
                        return {
                            personId: d.ref.parent.parent.id,
                            type: data.type,
                            serviceDate: data.serviceDate,
                            seriesId: Events.seriesIdOf(data),
                            metadata: data.metadata || null,
                        };
                    });
                } catch (e) {
                    // A missing note is a smaller failure than a broken picker,
                    // so this never blocks assigning somebody.
                    console.error('Could not read the serve history:', e);
                }
            },

            // What one turn of this Event is called, so a note can say "3 Sundays
            // ago" rather than "3 occurrences ago".
            get occurrenceUnit() {
                return this.isSundaySeries ? 'Sunday' : 'time';
            },

            // Intensity, resolved across its three homes for a serve record.
            intensityForRecord(record) {
                const oneOffId = record.metadata && record.metadata.oneOffId;
                return Events.roleIntensity(this.series, record.type, {
                    definition: this.roleDefinitions.find(d => d.slug === record.type) || null,
                    oneOff: oneOffId
                        ? ((this.occurrence.oneOffRoles || []).find(j => j.id === oneOffId) || { id: oneOffId })
                        : null,
                });
            },

            // Per person per date, so it is computed once for the occurrence and
            // read by every Role's picker.
            get fairnessLoad() {
                if (!this.fairnessWindow.length) return {};
                return Fairness.loadOf(
                    this.serveHistory, this.fairnessWindow, r => this.intensityForRecord(r)
                );
            },

            // Who may be offered AT ALL — which is a different question from who
            // is eligible. Somebody who has left, or whom this viewer may not see,
            // is not a candidate who lost; they are not a candidate. Showing them
            // blocked would answer a question nobody asked, and for a hidden
            // Person it would print the name the tag exists to hide.
            get assignablePeople() {
                return Roles.assignablePeople(this.people, {
                    rank: this.rank,
                    hidingTags: this.hidingTags,
                    // Whole tags and groups that do not serve (ADR 0086).
                    nonServing: this.nonServingOpts.nonServing,
                    groups: this.nonServingOpts.groups,
                });
            },

            // Every candidate, eligible or not, each carrying a subtitle: a
            // reason when blocked, a fairness note when not. Same slot either
            // way, which is also where an auto-assign suggestion will sit later.
            get candidates() {
                const def = this.pickerRole;
                const slot = this.pickerSlot;
                if (!def || !slot) return [];

                // This Role's own seats, and nothing else. `assigned` is what the
                // RELATIONSHIP rules read — "no married couple in Kids" — so
                // anyone in it is treated as being in this Role.
                const mine = a => a.roleSlug === def.slug && !a.oneOffId;
                const seated = this.assignments
                    .filter(mine)
                    .map(a => ({ slotId: a.slotId, personId: a.personId }));

                // Busy elsewhere this morning — which now has a mechanism of its
                // own (ADR-0020) instead of being faked as a seat in this Role.
                //
                // ⚠ The fake seat was a real bug, not just untidy: on a Sunday
                // where Dave preaches it made a notTogether rule block Dave's
                // wife from Kids for being married to someone "already in this
                // Role", and made a sameGroup Role demand everyone share a group
                // with Dave — usually emptying the rota. Liturgy belongs here,
                // where it blocks the person and nobody else.
                //
                // Exclusive is the default, so a Role nobody has configured
                // blocks; liturgical Roles are always exclusive.
                const elsewhere = this.assignments
                    .filter(a => a.personId && !mine(a))
                    .map(a => ({
                        personId: a.personId,
                        roleSlug: a.oneOffId || a.roleSlug,
                        allowsAnotherRole: Roles.allowsAnotherRole(
                            a.oneOffId
                                ? this.oneOffRoles.find(j => j.id === a.oneOffId)
                                : this.roleDefinitions.find(d => d.slug === a.roleSlug)
                        ),
                    }))
                    .concat(this.liturgicalBlocks.map(h => ({
                        personId: h.personId,
                        roleSlug: h.roleSlug,
                        allowsAnotherRole: false,
                    })));

                const judged = Roles.candidatesFor(def, slot, {
                    people: this.assignablePeople,
                    relationships: this.relationships,
                    groups: this.groups,
                    assigned: seated,
                    assignedElsewhere: elsewhere,
                    // Rules about a PAIR of Roles, which belong to the Event
                    // rather than to either Role (MS-221). `elsewhere` above is
                    // already everyone in the other Roles, so this is the only
                    // ingredient the rule needs that the picker did not have.
                    crossRoleRules: this.crossRoleRules,
                    // Who said they would not be here on THIS date (MS-188).
                    // Shown, with their own words, and still placeable — the
                    // editor keeps the final say. It is the solve that treats
                    // this as absolute, not the person reading the screen.
                    awayPersonIds: this.awayPersonIds,
                });

                const q = String(this.picker.query || '').trim().toLowerCase();

                // Recency is per Role, so it is computed once for the whole
                // picker rather than once per candidate.
                const size = this.fairnessWindow.length;
                const recency = size
                    ? Fairness.recencyOf(this.serveHistory, this.fairnessWindow, def.slug)
                    : null;
                const load = this.fairnessLoad;

                return judged
                    .map(c => {
                        const person = this.people.find(p => p.id === c.personId) || {};
                        const otherRoles = this.assignments
                            .filter(a => a.personId === c.personId && a.roleSlug !== def.slug)
                            .map(a => a.label || this.roleName(a.roleSlug))
                            // Named, not just counted. "Already serving here"
                            // alone leaves the editor hunting for where, and
                            // hunting is the thing showing blocked people avoids.
                            .concat(this.liturgicalBlocks
                                .filter(h => h.personId === c.personId)
                                .map(h => this.roleName(h.roleSlug)));
                        return Object.assign({}, c, {
                            name: person.name || 'Someone',
                            subtitle: c.eligible
                                ? View.fairnessNote(c, {
                                    groupName: this.groupNameFor(c.personId),
                                    // Both numbers, never a single score — one
                                    // nobody can decompose is one nobody trusts.
                                    recency: recency
                                        ? Fairness.recencyFor(recency, c.personId, size)
                                        : null,
                                    neverServed: !!recency && recency[c.personId] === undefined,
                                    unit: this.occurrenceUnit,
                                    spent: Fairness.isSpent(load[c.personId] || 0, size),
                                    otherJobs: this.serveHistory.filter(r => (
                                        r.personId === c.personId && r.type !== def.slug
                                    )).length,
                                })
                                : View.blockReason(c, {
                                    people: this.people,
                                    otherRoles: otherRoles,
                                    groupName: this.groupNameFor(c.personId),
                                    awayNote: this.awayNoteFor(c.personId),
                                    // The other half of a cross-Role pair
                                    // (MS-221), so the sentence can name it.
                                    pairedRoleName: c.pairedRoleSlug
                                        ? this.roleName(c.pairedRoleSlug) : '',
                                }),
                        });
                    })
                    .filter(c => !q || c.name.toLowerCase().indexOf(q) !== -1)
                    // Off by DEFAULT. Seeing who was passed over is the feature.
                    .filter(c => !this.picker.hideBlocked || c.eligible);
            },

            get eligibleCount() { return this.candidates.filter(c => c.eligible).length; },
            get blockedCount() { return this.candidates.filter(c => !c.eligible).length; },

            get pickerConsequence() {
                if (!this.picker.picked) return '';
                const person = this.people.find(p => p.id === this.picker.picked);
                const who = (person && person.name) || 'They';

                // Say what it breaks BEFORE the write, not only after. The rule
                // does not refuse (ADR-0021), so this line is the whole of the
                // warning the editor gets while they can still change their mind.
                const chosen = this.candidates.filter(c => c.personId === this.picker.picked)[0];
                if (chosen && !chosen.eligible) {
                    return who + ' breaks a rule here — ' + chosen.subtitle +
                        ' Going ahead is fine; the place will be flagged.';
                }

                return who + ' will go in as Pending until you hear from them.';
            },

            // ── What is wrong with the roster as it stands ────────────────────
            //
            // ADR-0021: eligibility ADVISES. A rule about the roster no longer
            // refuses, because a tool that will not record the rota the church
            // is actually going to run is a tool the rota leaves. What it owes
            // the editor instead is to say so, here and on Auto-assign, from the
            // same pass — which is what stops the two surfaces disagreeing.
            //
            // Derived on every read. Never stored, never dismissed.
            get rosterWarnings() {
                return Roles.warningsFor(this.assignments, {
                    roles: this.roleDefinitions,
                    people: this.people,
                    relationships: this.relationships,
                    groups: this.groups,
                    liturgicalHolders: this.liturgicalBlocks,
                    crossRoleRules: this.crossRoleRules,
                    // Somebody standing on a date they said they are away. The
                    // place stays theirs (ADR-0023 §4); the roster says so.
                    awayPersonIds: this.awayPersonIds,
                });
            },

            warningAt(roleSlug, slotId) {
                const found = this.rosterWarnings.filter(w => (
                    w.roleSlug === roleSlug && w.slotId === slotId
                ))[0];
                if (!found) return null;
                return {
                    reason: found.reason,
                    text: View.blockReason(found, {
                        people: this.people,
                        otherRoles: found.heldRoleSlug ? [this.roleName(found.heldRoleSlug)] : [],
                        groupName: this.groupNameFor(found.personId),
                        pairedRoleName: found.pairedRoleSlug
                            ? this.roleName(found.pairedRoleSlug) : '',
                    }),
                };
            },

            slotAt(roleSlug, slotId) {
                const def = this.roleDefinitions.find(d => d.slug === roleSlug);
                return ((def && def.slots) || []).find(s => s.id === slotId) || null;
            },

            pick(candidate) {
                // A blocked row is pickable. Placing somebody against a Role's
                // own rules is the editor's call to make (ADR-0021) — the panel
                // says what it breaks, before and after.
                this.picker.picked = candidate.personId;
            },

            async confirmPick() {
                if (!this.picker.picked) return;
                // One write. Assigning a replacement overwrites whatever was in
                // the slot — so a decline clears and the decliner leaves the
                // participant list in the same action.
                this.assignments = Core.assignToSlot(
                    this.assignments,
                    { personId: this.picker.picked, roleSlug: this.picker.roleSlug, slotId: this.picker.slotId },
                    this.actor()
                );
                this.closePicker();
                await this.persist();
            },

            groupNameFor(personId) {
                const g = this.groups.find(group => Roles.inGroup(group, personId));
                return g ? g.name : null;
            },

            roleName(slug) {
                const def = this.roleDefinitions.find(d => d.slug === slug);
                if (def) return def.name;
                const built = Roles.roleBySlug(slug, this.roleDefinitions);
                return (built && built.name) || slug;
            },

            // ── Changing the pattern ─────────────────────────────────────────
            //
            // A question in gold, not an error in red. Nothing is migrated or
            // deleted without the editor's per-date choice.

            async openPattern() {
                if (!this.series) return;
                const rule = Object.assign({}, this.series.recurrence || {});
                // The viewer's OWN rungs, not all five. Asking for a rung this
                // viewer cannot read fails the whole query, and the failure looks
                // exactly like "this series has no dates".
                const snap = await db.collection('event_occurrences')
                    .where('visibility', 'in', Core.visibilityQueryFor(this.rank).rungs)
                    .where('seriesId', '==', this.series.id)
                    .get();
                const stored = await Promise.all(snap.docs.map(async d => {
                    const roster = await d.ref.collection('roster').get();
                    return Object.assign({ id: d.id }, d.data(), { assignments: roster.docs.map(r => r.data()) });
                }));
                this.pattern = { open: true, rule: rule, stored: stored, orphans: [], choices: {} };
            },

            // Recomputed as the editor edits the pattern, so the confrontation
            // is always about the pattern actually being proposed.
            recomputeOrphans() {
                const stored = this.pattern.stored || [];
                if (!stored.length) { this.pattern.orphans = []; return; }
                const dates = stored.map(o => o.date).sort();
                const orphans = Core.orphanedOccurrences(
                    this.pattern.rule, stored, dates[0], dates[dates.length - 1]
                );
                this.pattern.orphans = orphans;
                // Move is the default. Nothing else is pre-decided.
                orphans.forEach(o => {
                    if (!this.pattern.choices[o.date]) this.pattern.choices[o.date] = 'move';
                });
            },

            get patternSentence() { return View.recurrenceSentence(this.pattern.rule || {}); },
            get patternDates() { return View.nextDates(this.pattern.rule || {}, null, 6); },
            get orphanSummary() { return View.orphanSummary(this.pattern.orphans, this.pattern.choices); },
            orphanOutcome(o) { return View.orphanOutcome(o, this.pattern.choices[o.date]); },

            setAllOrphans(choice) {
                this.pattern.orphans.forEach(o => { this.pattern.choices[o.date] = choice; });
            },

            async applyPattern() {
                this.saving = true;
                try {
                    const rule = this.pattern.rule;
                    const stored = this.pattern.stored || [];
                    const dates = stored.map(o => o.date).sort();
                    const free = Core.datesBetween(rule, dates[0] || rule.startDate, dates[dates.length - 1] || rule.startDate)
                        .filter(d => !stored.some(o => o.date === d));

                    await Store.applyOrphanChoices(
                        db, this.series.id, this.pattern.orphans, this.pattern.choices, free
                    );
                    await db.collection('events').doc(this.series.id).update({ recurrence: rule });
                    this.pattern.open = false;
                    await this.load();
                } catch (e) {
                    console.error('Pattern change failed:', e);
                    this.error = 'The pattern could not be changed.';
                } finally {
                    this.saving = false;
                }
            },

            // ── Visibility ───────────────────────────────────────────────────

            get visibilityLadder() { return View.visibilityLadder(); },
            get visibility() { return Core.visibilityOf(this.occurrence); },
            get visibilityEditable() { return Core.isVisibilityEditable(this.occurrence) && this.editsEvent; },
            rosterToggleApplies(level) { return View.rosterToggleApplies(level); },

            async setVisibility(level) {
                if (!this.visibilityEditable) return;
                this.saving = true;
                try {
                    if (this.series) {
                        // Restamps EVERY occurrence, past ones included —
                        // otherwise making something private leaves its history
                        // public.
                        await Store.restampSeriesVisibility(
                            db, this.series.id, level, this.occurrence.rosterShared === true,
                            { rank: this.rank }
                        );
                    } else {
                        // A one-off has no series to restamp. This control used
                        // to return early here and do NOTHING — it rendered, it
                        // took the click, and the Event stayed exactly as visible
                        // as it had been.
                        await Store.saveOccurrenceDetails(db, this.occurrence.id, {
                            visibility: level,
                            rosterShared: this.occurrence.rosterShared === true,
                        });
                    }
                    this.occurrence.visibility = level;
                } catch (e) {
                    console.error('Visibility change failed:', e);
                    this.error = e.message || 'The visibility could not be changed.';
                } finally {
                    this.saving = false;
                }
            },

            async setRosterShared(shared) {
                if (!this.visibilityEditable) return;
                if (this.series) {
                    await Store.restampSeriesVisibility(
                        db, this.series.id, this.visibility, shared, { rank: this.rank }
                    );
                } else {
                    await Store.saveOccurrenceDetails(db, this.occurrence.id, {
                        visibility: this.visibility, rosterShared: shared === true,
                    });
                }
                this.occurrence.rosterShared = shared;
            },

            // Whether tags print for this date, counting the Event's own setting
            // as well as the date's.
            //
            // ⚠ THE BOX MUST READ THE SAME RULE THE KIOSK DOES. The kiosk asks
            // `occurrence.needsNameTags || series.needsNameTags` — a date of a
            // repeating event usually carries nothing itself and inherits. Read
            // only the occurrence here, as this used to, and the box sits
            // unticked on an event that is busily printing tags.
            get needsNameTagsOn() {
                if (!this.occurrence) return false;
                if (this.occurrence.needsNameTags) return true;
                return !!(this.series && this.series.needsNameTags);
            },

            async setNeedsNameTags(value) {
                if (!this.editsEvent || !this.occurrence) return;
                const on = value === true;
                await Store.setNeedsNameTags(db, {
                    occurrenceId: this.occurrence.id,
                    seriesId: this.occurrence.seriesId || (this.series && this.series.id) || null,
                    value: on,
                });
                this.occurrence.needsNameTags = on;
                if (this.series) this.series.needsNameTags = on;
            },

            // ── Files (MS-287) ────────────────────────────────────────────────
            //
            // A file attached to this occurrence. The bytes go straight to
            // Storage, the same shape a Directory Photo already uses
            // (ADR-0029): validate, upload, THEN write the Firestore pointer —
            // so a browser closed mid-upload leaves an orphan blob rather than
            // a record pointing at nothing.

            // The file input is native, not Alpine-modelled — a `<input
            // type="file">`'s value cannot be bound, only read at the moment it
            // changes.
            chooseAttachmentFile(event) {
                const file = event && event.target && event.target.files && event.target.files[0];
                if (event && event.target) event.target.value = '';
                if (file) this.uploadAttachment(file);
            },

            async uploadAttachment(file) {
                if (!this.canManageAttachments || !this.occurrence || this.uploadingAttachment) return;

                const check = Attachments.validateAttachmentFile(file);
                if (!check.ok) { this.attachmentError = check.error; return; }

                const intake = window.ImageIntake;
                let payload = file;
                this.uploadingAttachment = true;
                this.attachmentError = '';
                if (intake && intake.needsWork(file, Attachments.MAX_ATTACHMENT_BYTES - 1)) {
                    this.attachmentPhase = 'compress';
                    try {
                        payload = await intake.prepare(file, {
                            maxBytes: Attachments.MAX_ATTACHMENT_BYTES - 1,
                        });
                    } catch (err) {
                        console.error('Could not compress that image:', err);
                        this.attachmentError = (err && err.message) || 'Could not read that image.';
                        this.uploadingAttachment = false;
                        this.attachmentPhase = '';
                        return;
                    }
                }
                this.attachmentPhase = 'upload';
                try {
                    // The date may not exist as a document yet — occurrences
                    // are sparse. Until it does, the rule guarding this
                    // subcollection has no visibility to read and refuses every
                    // reader, including this one.
                    await Store.ensureOccurrenceDocument(db, this.occurrence);

                    const occurrenceId = this.occurrence.id;
                    const attachmentId = Store.newAttachmentId(db, occurrenceId);
                    const path = Attachments.storagePath(occurrenceId, attachmentId, payload.name);

                    const ref = firebase.storage().ref().child(path);
                    // ⚠ NO getDownloadURL() HERE, AND NOWHERE ELSE ON THIS PATH.
                    // It mints a token that reads the file for anyone holding
                    // the link, signed out, forever — which would walk straight
                    // past the visibility rule in storage.rules. The record
                    // carries the PATH; `openAttachment` fetches the bytes as
                    // the signed-in reader, and the rule is checked every time.
                    await ref.put(payload, { contentType: payload.type || 'application/octet-stream' });

                    const record = Attachments.buildAttachmentRecord({
                        name: payload.name,
                        contentType: payload.type || null,
                        size: payload.size,
                        storagePath: path,
                        uploadedBy: this.uid,
                        uploadedByName: this.personId ? this.personName(this.personId) : null,
                        uploadedAt: new Date().toISOString(),
                    });
                    await Store.saveAttachment(db, occurrenceId, attachmentId, record);
                    this.attachments = this.attachments.concat([Object.assign({ id: attachmentId }, record)]);
                } catch (e) {
                    console.error('Attachment upload failed:', e);
                    this.attachmentError = 'That file could not be attached. Try again.';
                } finally {
                    this.uploadingAttachment = false;
                    this.attachmentPhase = '';
                }
            },

            // ── Opening one ──────────────────────────────────────────────────
            //
            // Drive puts two doors on a file: look at it, or save it. So does
            // this — but the first door cannot be Google's. Docs, Sheets and
            // Drive's own previewer all open a file by fetching it themselves
            // from a link anyone can read, and an Event Attachment has no such
            // link on purpose (ADR-0046). We draw it ourselves instead
            // (ADR-0047).
            //
            // Either door starts the same way: the bytes come down over a
            // request carrying this account's own token, so storage.rules is
            // asked "may THIS person see THIS Event?" on every single fetch —
            // which is the whole point, and is not true of a URL sitting in an
            // href.
            async fetchAttachmentBlob(attachment) {
                return StorageMedia.fetchStorageBlob(firebase, attachment.storagePath);
            },

            // Which renderer this file gets, or null for "nothing to show".
            attachmentPreviewKind(attachment) {
                const a = attachment || {};
                return Attachments.previewKindFor(a.name, a.contentType);
            },

            // What the button says: View, Play, or Download for the rest.
            attachmentActionLabel(attachment) {
                const a = attachment || {};
                return Attachments.previewVerbFor(a.name, a.contentType) || 'Download';
            },

            // Clicking the row does the obvious thing: show it if it can be
            // shown, save it if it cannot.
            openAttachment(attachment) {
                if (this.attachmentPreviewKind(attachment)) return this.previewAttachment(attachment);
                return this.downloadAttachment(attachment);
            },

            async downloadAttachment(attachment) {
                const a = attachment || {};
                if (!a.storagePath || this.openingAttachmentId) return;

                this.openingAttachmentId = a.id;
                this.attachmentError = '';
                try {
                    this.saveBlobUrl(URL.createObjectURL(await this.fetchAttachmentBlob(a)), a.name);
                } catch (e) {
                    console.error('Attachment download failed:', e);
                    this.attachmentError = 'That file could not be opened. You may no longer have access to it.';
                } finally {
                    this.openingAttachmentId = null;
                }
            },

            // The blob URL is left alive a while past the click so the browser
            // has taken the bytes; revoking in the same breath cancels the save.
            saveBlobUrl(objectUrl, fileName) {
                const link = document.createElement('a');
                link.href = objectUrl;
                link.download = fileName || 'attachment';
                document.body.appendChild(link);
                link.click();
                link.remove();
                setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 60000);
            },

            // ── Showing one in place ─────────────────────────────────────────
            //
            // The viewer opens straight away and says it is working, because
            // the fetch behind it can take a moment and a page that does
            // nothing for a second looks broken.
            //
            // One blob serves both the picture and the Download button beside
            // it, so saving what you are looking at costs no second trip.
            async previewAttachment(attachment) {
                const a = attachment || {};
                const kind = this.attachmentPreviewKind(a);
                if (!a.storagePath || !kind) return;

                this.closeAttachmentPreview();
                this.attachmentError = '';
                this.preview = {
                    id: a.id,
                    name: a.name,
                    meta: this.attachmentMeta(a),
                    icon: this.attachmentIcon(a),
                    kind: kind,
                    status: 'loading',
                    error: '',
                    url: '',
                    text: '',
                    html: '',
                    rows: [],
                    truncated: false,
                    hiddenRows: 0,
                };

                try {
                    const blob = await this.fetchAttachmentBlob(a);
                    // Closed, or moved on to another file, while it downloaded.
                    if (!this.preview || this.preview.id !== a.id) return;
                    this.preview.url = URL.createObjectURL(blob);

                    if (kind === 'text' || kind === 'sheet') {
                        const cut = Attachments.truncateForPreview(await blob.text());
                        this.preview.truncated = cut.truncated;
                        if (kind === 'text') {
                            this.preview.text = cut.text;
                        } else {
                            const rows = Attachments.parseDelimitedRows(
                                cut.text, Attachments.delimiterFor(a.name));
                            this.preview.hiddenRows = Math.max(0, rows.length - Attachments.MAX_PREVIEW_ROWS);
                            this.preview.rows = rows.slice(0, Attachments.MAX_PREVIEW_ROWS);
                        }
                    } else if (kind === 'docx') {
                        // The same converter the Service Guide already uses to
                        // read a Word file, loaded only now.
                        await loadScriptOnce('vendor/mammoth-1.6.0.browser.min.js');
                        const result = await window.mammoth.convertToHtml(
                            { arrayBuffer: await blob.arrayBuffer() });
                        if (!this.preview || this.preview.id !== a.id) return;
                        this.preview.html = DocumentDocxCore.sanitizeDocxHtml(result && result.value) ||
                            '<p>There is no text in this document.</p>';
                    }

                    if (this.preview && this.preview.id === a.id) this.preview.status = 'ready';
                } catch (e) {
                    console.error('Attachment preview failed:', e);
                    if (!this.preview || this.preview.id !== a.id) return;
                    this.preview.status = 'error';
                    this.preview.error = 'That file could not be opened. You may no longer have access to it.';
                }
            },

            // ── Bigger, or somewhere else entirely ────────────────────────────
            //
            // A floor plan in a box 900px wide is a floor plan you cannot read.
            // Two ways out, and they are not the same way:
            //
            //   • FULL SCREEN keeps the file inside this page, so it works for
            //     everything — a Word file and a spreadsheet included, since we
            //     are the ones drawing those.
            //   • A TAB OF ITS OWN hands the file to the browser, which is
            //     better for a PDF (a real reader, with search and pages) and a
            //     picture (real zoom) — but only for the files the browser
            //     itself renders. See previewOpensInOwnTab.
            get previewOpensInOwnTab() {
                return !!this.preview && !!this.preview.url &&
                    Attachments.previewOpensInOwnTab(this.preview.kind);
            },

            // A blob URL is not a public link: it is only meaningful inside
            // this browser, under this origin, until the tab holding it goes
            // away. Nobody can be sent one (ADR-0046 stands).
            openPreviewInOwnTab() {
                if (!this.previewOpensInOwnTab) return;
                window.open(this.preview.url, '_blank', 'noopener');
            },

            togglePreviewFullscreen() {
                const panel = this.$refs && this.$refs.previewPanel;
                if (!panel) return;
                if (document.fullscreenElement) {
                    if (document.exitFullscreen) document.exitFullscreen();
                    return;
                }
                if (panel.requestFullscreen) panel.requestFullscreen();
            },

            // The browser is the one that knows. Escape, the F11 key and the
            // button all end up here.
            notePreviewFullscreen() {
                this.previewFullscreen = !!document.fullscreenElement;
            },

            closeAttachmentPreview() {
                if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen();
                this.previewFullscreen = false;
                const open = this.preview;
                this.preview = null;
                if (open && open.url) {
                    setTimeout(function () { URL.revokeObjectURL(open.url); }, 60000);
                }
            },

            // Save the thing on screen. The bytes are already here.
            downloadFromPreview() {
                if (!this.preview || !this.preview.url) return;
                this.saveBlobUrl(this.preview.url, this.preview.name);
            },

            // A picture or a film the browser accepted and then could not draw
            // — an .mov holding a codec it does not have, most often. Better to
            // say so than to leave a black rectangle sitting there.
            previewFailedToRender() {
                if (!this.preview) return;
                this.preview.status = 'error';
                this.preview.error = 'This browser cannot show this file. Download it to open it.';
            },

            askRemoveAttachment(attachment) {
                if (!this.canManageAttachments) return;
                this.pendingAttachmentRemoval = attachment;
            },

            cancelAttachmentRemoval() {
                this.pendingAttachmentRemoval = null;
            },

            async confirmRemoveAttachment() {
                const attachment = this.pendingAttachmentRemoval;
                if (!attachment || !this.occurrence || this.saving) return;
                this.saving = true;
                try {
                    // Deletes the POINTER. The bytes are the Cloud Function's
                    // job — cleanUpDeletedAttachment — the same division of
                    // labour a Directory Photo's cleanup trigger already uses,
                    // because Storage rules cannot tell an editor apart from
                    // any other signed-in account.
                    await Store.deleteAttachment(db, this.occurrence.id, attachment.id);
                    this.attachments = this.attachments.filter(a => a.id !== attachment.id);
                    this.pendingAttachmentRemoval = null;
                } catch (e) {
                    console.error('Attachment removal failed:', e);
                    this.attachmentError = 'That file could not be removed. Try again.';
                } finally {
                    this.saving = false;
                }
            },

            // ── Reading the Files tab ────────────────────────────────────────
            //
            // ⚠ THE BUG THIS SHAPE EXISTS FOR: a tab full of files reading as an
            // empty one.
            //
            // Occurrences are sparse, and both rules here answer "may this
            // person see this Event?" by reading the OCCURRENCE's stamped
            // visibility. When the date has no document of its own that read
            // returns null and the rule fails closed — but only when there is
            // something to evaluate it against. An EMPTY subcollection query
            // succeeds, because no document is ever returned for the rule to
            // judge. So:
            //
            //   • a sparse date with no files  → succeeds, empty. Correct.
            //   • a sparse date WITH files     → the whole query is refused.
            //
            // That refusal used to be swallowed into an empty list, which looks
            // exactly like "nothing here". Creating a document then wrote the
            // date (ensureOccurrenceDocument), and on the way back everything
            // appeared at once — which is what it looked like from outside:
            // files that come back only after you make a new one.
            //
            // So a refusal is now repaired where it can be, and SAID where it
            // cannot.
            // ── Printables linked to this event (MS-400) ─────────────────
            //
            // The series carries the ids; each Printable carries whether
            // members may open it. An editor sees every linked one; a member
            // sees only those marked for members — a refused read is simply
            // not listed, because that is what "not shared" means.
            // The Printable modules are optional neighbours (ADR-0045): the
            // Roles tab this script also draws on the Order of Service page
            // never shows the Files tab, and does not load them.
            get printablesAvailable() {
                return typeof PrintableStore !== 'undefined' && typeof PrintableCore !== 'undefined'
                    && typeof PrintableDataStore !== 'undefined' && typeof PrintableLive !== 'undefined'
                    && typeof PrintablePdf !== 'undefined' && typeof FilingCore !== 'undefined';
            },

            async loadPrintables() {
                if (!this.series || !this.printablesAvailable) { this.printables = []; return; }
                const ids = Array.isArray(this.series.printables) ? this.series.printables : [];
                if (!ids.length) { this.printables = []; return; }
                try {
                    this.printables = await PrintableStore.loadLinked(db, ids);
                } catch (e) {
                    this.printables = [];
                }
                await this.loadLinkFill();
            },

            async loadLinkFill() {
                const Link = typeof PrintableLinkCore !== 'undefined' ? PrintableLinkCore : null;
                const blank = {
                    loading: false, saving: false, error: '', status: '',
                    hasFields: false, sections: [], drafts: {},
                };
                if (!Link || !this.editsEvent) { this.linkFill = blank; return; }
                const spec = Link.formFor(this.printables || []);
                const stored = (this.occurrence && this.occurrence.printableInputs) || {};
                const drafts = {};
                spec.sections.forEach(section => {
                    drafts[section.printableId] = Link.draftFromStored(section.inputs, stored[section.printableId]);
                });
                this.linkFill = {
                    loading: false, saving: false, error: '', status: '',
                    hasFields: spec.hasFields,
                    sections: spec.sections,
                    drafts: drafts,
                };
            },

            addLinkRow(printableId, inputId) {
                const Link = typeof PrintableLinkCore !== 'undefined' ? PrintableLinkCore : null;
                const section = (this.linkFill.sections || []).find(s => s.printableId === printableId);
                const input = section && section.inputs.find(i => i.id === inputId);
                if (!Link || !input || input.kind !== 'list') return;
                const rows = this.linkFill.drafts[printableId][inputId];
                rows.push(Link.blankRow(input));
            },

            removeLinkRow(printableId, inputId, index) {
                const rows = this.linkFill.drafts[printableId] && this.linkFill.drafts[printableId][inputId];
                if (!rows) return;
                rows.splice(index, 1);
            },

            async uploadLinkImage(printableId, inputId, event) {
                const file = event.target.files && event.target.files[0];
                if (event.target) event.target.value = '';
                if (!file || !this.editsEvent) return;
                const id = (typeof PrintableCore !== 'undefined' && PrintableCore.newId)
                    ? PrintableCore.newId('img') : String(Date.now());
                const safe = String(file.name || 'image').replace(/[^\w.-]+/g, '_');
                const url = await this.putLinkImage(file, 'printable_assets/' + printableId + '/' + id + '_' + safe);
                if (url) this.linkFill.drafts[printableId][inputId] = url;
            },

            async putLinkImage(file, path) {
                const Store = typeof PrintableLinkStore !== 'undefined' ? PrintableLinkStore : null;
                if (!Store) {
                    this.linkFill.error = 'Image upload is not available.';
                    return '';
                }
                this.linkFill.status = 'Uploading…';
                this.linkFill.error = '';
                const result = await Store.uploadImage(file, path);
                if (!result || !result.url) {
                    this.linkFill.status = '';
                    this.linkFill.error = (result && result.error) || 'That image did not upload.';
                    return '';
                }
                this.linkFill.status = 'Image uploaded. Save to keep it on this date.';
                return result.url;
            },

            async saveLinkFill() {
                const Link = typeof PrintableLinkCore !== 'undefined' ? PrintableLinkCore : null;
                if (!Link || !this.editsEvent || !this.occurrence || this.linkFill.saving) return;
                this.linkFill.saving = true;
                this.linkFill.error = '';
                this.linkFill.status = '';
                try {
                    const Store = typeof EventsStore !== 'undefined' ? EventsStore : null;
                    if (Store && Store.ensureOccurrenceDocument) {
                        await Store.ensureOccurrenceDocument(db, this.occurrence);
                    }
                    const existing = (this.occurrence.printableInputs && typeof this.occurrence.printableInputs === 'object')
                        ? this.occurrence.printableInputs : {};
                    let next = existing;
                    (this.linkFill.sections || []).forEach(section => {
                        const draft = this.linkFill.drafts[section.printableId] || {};
                        const values = JSON.parse(JSON.stringify(draft));
                        next = Link.mergePrintableInputs(next, section.printableId, values);
                    });
                    if ((this.linkFill.sections || []).length) {
                        await db.collection('event_occurrences').doc(this.occurrence.id).set({
                            printableInputs: JSON.parse(JSON.stringify(next)),
                        }, { merge: true });
                        this.occurrence.printableInputs = next;
                    }
                    this.linkFill.status = 'Saved. The printable reads it for this date.';
                } catch (e) {
                    console.error(e);
                    this.linkFill.error = (e && e.message) || 'That did not save. Try again.';
                } finally {
                    this.linkFill.saving = false;
                }
            },

            get canLinkPrintables() { return this.editsEvent && !!this.series && this.printablesAvailable; },

            // `when` is 'from' (this occurrence's date) or 'before' (the
            // previous Sunday, on a Sunday — ADR 0078).
            printableHref(p, mode, when) {
                const base = (mode === 'edit' ? 'printable-editor.html?id=' : 'printable-view.html?id=') + encodeURIComponent(p.id);
                const date = this.occurrence && this.occurrence.date;
                if (!date) return base;
                let asOf = date;
                if (when === 'before' && window.PrintableDataCore) {
                    asOf = PrintableDataCore.viewDateBefore(date) || date;
                }
                let href = base + '&asOf=' + encodeURIComponent(asOf);
                // "Before this date" is a different Sunday. Passing this
                // occurrence would fill last week's guide with this week's words.
                if (when !== 'before' && this.occurrence && this.occurrence.id) {
                    href += '&occurrence=' + encodeURIComponent(this.occurrence.id);
                }
                return href;
            },

            printableSub(p) {
                const bits = [];
                if (p.template && p.template.label) bits.push(p.template.label);
                bits.push(p.memberVisible ? 'Members may view' : 'Editors only');
                return bits.join(' · ');
            },

            isSundayBookletPrintable(p) {
                const Ex = typeof PrintableExportCore !== 'undefined' ? PrintableExportCore : null;
                return !!(Ex && Ex.isSundayBookletPath(p));
            },

            get hasSundayBookletPrintable() {
                return (this.printables || []).some(p => this.isSundayBookletPrintable(p));
            },

            async startLinkPrintable() {
                if (!this.canLinkPrintables) return;
                this.linkingPrintable = true;
                this.libraryLoading = true;
                try {
                    const [printables, folders] = await Promise.all([
                        PrintableStore.listPrintables(db),
                        PrintableStore.listFolders(db).catch(() => []),
                    ]);
                    this.libraryPrintables = printables;
                    this.libraryFolders = folders;
                } catch (e) {
                    this.printableError = 'The library did not load. Try again.';
                    this.linkingPrintable = false;
                } finally {
                    this.libraryLoading = false;
                }
            },

            // Where a library entry is filed, for the picker.
            printablePath(p) {
                if (!this.printablesAvailable) return '';
                const crumbs = FilingCore.breadcrumbFor(this.libraryFolders, p.folderId);
                return crumbs.length ? crumbs.map(c => c.name).join(' / ') : 'Printables';
            },

            get linkable() {
                const linked = new Set(this.printables.map(p => p.id));
                return this.libraryPrintables.filter(p => p.template && !linked.has(p.id));
            },

            async linkPrintable(p) {
                if (!this.canLinkPrintables) return;
                const ids = PrintableCore.linkPrintable(this.series.printables || [], p.id);
                try {
                    await PrintableStore.linkToSeries(db, this.series.id, ids);
                    this.series.printables = ids;
                    this.linkingPrintable = false;
                    await this.loadPrintables();
                } catch (e) {
                    this.printableError = 'That link did not save. Try again.';
                }
            },

            async unlinkPrintable(p) {
                if (!this.canLinkPrintables) return;
                const ids = PrintableCore.unlinkPrintable(this.series.printables || [], p.id);
                try {
                    await PrintableStore.linkToSeries(db, this.series.id, ids);
                    this.series.printables = ids;
                    this.printables = this.printables.filter(x => x.id !== p.id);
                    await this.loadLinkFill();
                } catch (e) {
                    this.printableError = 'That change did not save. Try again.';
                }
            },

            async setMembersMayView(p, on) {
                if (!this.canEditPrintables) return;
                try {
                    await PrintableStore.setMemberVisible(db, firebase, firebase.auth().currentUser, p.id, on);
                    p.memberVisible = on === true;
                } catch (e) {
                    this.printableError = 'That change did not save. Try again.';
                }
            },

            // The snapshot: the Printable rendered as of this occurrence's
            // date, every page, as a PDF filed as an ordinary attachment —
            // so it obeys the attachment rules, fetched and never linked
            // (ADR-0046), and it is the one frozen copy (ADR-0057).
            async filePrintableSnapshot(p) {
                if (!this.canManageAttachments || !this.occurrence || this.snapshotBusy) return;
                this.snapshotBusy = p.id;
                this.snapshotProgress = 'Reading the data…';
                this.printableError = '';
                try {
                    const record = await PrintableStore.loadPrintable(db, p.id);
                    if (!record || !record.template) throw new Error('not laid out');
                    const project = Object.assign({ id: record.id }, PrintableCore.migrate(record));
                    const viewer = { level: this.rank, personId: this.personId || null };
                    const clock = (this.occurrence && this.occurrence.date) || undefined;
                    const bundle = await PrintableDataStore.fetch(db, PrintableLive.collectNeeds(project, clock, {
                        occurrenceId: this.occurrence && this.occurrence.id,
                    }), viewer);
                    const resolver = PrintableLive.resolver(project, bundle, { level: this.rank, canEdit: true, today: clock });
                    const host = document.createElement('div');
                    host.style.cssText = 'position:absolute;left:-100000px;top:0;visibility:hidden;pointer-events:none;';
                    document.body.appendChild(host);
                    let entries;
                    try { entries = PrintableLive.layoutPages(project, resolver, host); } finally { host.remove(); }
                    const Ex = typeof PrintableExportCore !== 'undefined' ? PrintableExportCore : null;
                    const booklet = !!(Ex && Ex.isSundayBookletPath(project));
                    const printCount = Ex ? Ex.exportPageCount(entries.length, project) : entries.length;
                    this.snapshotProgress = booklet
                        ? 'Drawing ' + printCount + ' page' + (printCount === 1 ? '' : 's') + ' (flat, padded ×4)…'
                        : 'Drawing ' + printCount + ' page' + (printCount === 1 ? '' : 's') + '…';
                    const blob = await PrintablePdf.render(project, entries, {
                        onProgress: (done, total) => { this.snapshotProgress = 'Drawing page ' + done + ' of ' + total + '…'; },
                    });
                    this.snapshotProgress = 'Filing…';
                    const occurrenceId = this.occurrence.id;
                    const name = PrintablePdf.fileName(project, this.occurrence.date);
                    const attachmentId = Store.newAttachmentId(db, occurrenceId);
                    const path = Attachments.storagePath(occurrenceId, attachmentId, name);
                    await firebase.storage().ref().child(path).put(blob, { contentType: 'application/pdf' });
                    const attachment = Attachments.buildAttachmentRecord({
                        name: name,
                        contentType: 'application/pdf',
                        size: blob.size,
                        storagePath: path,
                        uploadedBy: this.uid,
                        uploadedByName: this.personId ? this.personName(this.personId) : null,
                        uploadedAt: new Date().toISOString(),
                    });
                    await Store.saveAttachment(db, occurrenceId, attachmentId, attachment);
                    this.attachments = this.attachments.concat([Object.assign({ id: attachmentId }, attachment)]);
                } catch (e) {
                    console.error('Printable snapshot failed:', e);
                    this.printableError = 'That snapshot could not be filed. ' + (String(e && e.message).includes('not laid out') ? 'The printable has no pages yet.' : 'Try again.');
                } finally {
                    this.snapshotBusy = null;
                    this.snapshotProgress = '';
                }
            },

            async loadFilesTab(occurrence) {
                const read = async () => {
                    const [attachments, documents, resourceLinks] = await Promise.all([
                        Store.loadAttachments(db, occurrence.id),
                        Store.loadEventDocuments(db, occurrence.id),
                        Store.loadResourceLinks(db, occurrence.id),
                        this.loadLibrary(),
                    ]);
                    this.attachments = attachments;
                    this.documents = documents;
                    this.resourceLinks = resourceLinks;
                    this.filesError = '';
                };

                try {
                    await read();
                    return;
                } catch (e) {
                    // Only an editor may write the date, and only a date that
                    // was REBUILT is missing one. Anything else is a genuine
                    // refusal and must not be answered with a write.
                    if (this.isEditor && occurrence && occurrence.stored === false) {
                        try {
                            await Store.ensureOccurrenceDocument(db, occurrence);
                            await read();
                            return;
                        } catch (repairFailed) {
                            console.error('Files still unreadable after writing the date:', repairFailed);
                        }
                    }
                    console.error('The Files tab could not be read:', e);
                    this.attachments = [];
                    this.documents = [];
                    this.resourceLinks = [];
                    this.filesError = 'The files on this event could not be read. Reload the page — ' +
                        'and if this keeps happening, an editor should check who this event is visible to.';
                }
            },

            // ── Resources from the library ───────────────────────────────────
            //
            // A link, not a copy. The date holds the Resource's id; the library
            // holds its name and its file, and its own rule decides who may open
            // it. The whole library is read once — it is a shelf of a few
            // hundred records at most, and one read names every link on the
            // page and fills the picker.
            //
            // Never allowed to take the Files tab down: a library that will not
            // load leaves the links unnamed, not the tab empty.
            async loadLibrary() {
                if (this.libraryRead || !this.canReadResources) return;
                try {
                    const [resources, folders] = await Promise.all([
                        ResourcesStore.listResources(db),
                        ResourcesStore.listFolders(db).catch(() => []),
                    ]);
                    this.library = resources;
                    this.libraryFoldersForResources = folders;
                    this.libraryRead = true;
                } catch (e) {
                    console.error('The Resources library could not be read:', e);
                }
            },

            /** @param {string} id @return {?Record<string, any>} */
            libraryResource(id) {
                return this.library.find(r => r.id === id) || null;
            },

            // What the Files tab lists. A link whose Resource is gone from the
            // library is shown to whoever can remove it — so it can be — and to
            // nobody else, who could do nothing with it.
            /** @return {Array<{link: Record<string, any>, resource: ?Record<string, any>}>} */
            get linkedResources() {
                if (!this.canReadResources || !this.libraryRead) return [];
                /** @type {Array<Record<string, any>>} */
                const links = this.resourceLinks;
                return links
                    .map(link => ({ link: link, resource: this.libraryResource(link.id) }))
                    .filter(row => row.resource || this.canManageAttachments)
                    .sort((a, b) => String(a.resource ? a.resource.name : '')
                        .localeCompare(String(b.resource ? b.resource.name : '')));
            },

            /** @param {string} resourceId */
            resourcePageHref(resourceId) {
                return ResourcesCore.hrefFor(resourceId);
            },

            /** @param {?Record<string, any>} resource */
            resourceIcon(resource) {
                return resource ? ResourcesCore.iconFor(resource) : 'link_off';
            },

            /** @param {?Record<string, any>} resource */
            resourceMeta(resource) {
                if (!resource) return 'No longer in Resources';
                const meta = ResourcesCore.metaFor(resource);
                /** @type {Array<{name: string}>} */
                const crumbs = window.FilingCore.breadcrumbFor(this.libraryFoldersForResources, resource.folderId);
                return crumbs.length ? meta + ' · ' + crumbs.map(c => c.name).join(' / ') : meta;
            },

            // A link opens where it lives. A file is fetched as this reader
            // and shown in the same viewer an Attachment uses, or saved when
            // it cannot be shown — the Resources rule is asked on every fetch,
            // as it is on the Resources page (ADR-0046).
            /** @param {?Record<string, any>} resource */
            openResource(resource) {
                if (!resource) return undefined;
                if (resource.kind === ResourcesCore.KIND_LINK) {
                    window.open(resource.url, '_blank', 'noopener');
                    return undefined;
                }
                const asFile = Object.assign({}, resource, { id: 'resource:' + resource.id });
                return this.openAttachment(asFile);
            },

            /** @param {'files'|'description'} mode */
            startResourcePicker(mode) {
                if (!this.canManageAttachments && mode === 'files') return;
                this.resourcePicker = mode;
                this.resourceSearch = '';
                this.resourceError = '';
                this.loadLibrary();
            },

            closeResourcePicker() {
                this.resourcePicker = null;
            },

            // The library, searched by name, minus what this date already links
            // when the picker is linking to the Files tab.
            /** @return {Array<Record<string, any>>} */
            get pickableResources() {
                /** @type {Array<Record<string, any>>} */
                const library = this.library;
                const linked = this.resourcePicker === 'files'
                    ? new Set(this.resourceLinks.map(l => l.id)) : new Set();
                return library
                    .filter(r => !linked.has(r.id))
                    .filter(r => !this.resourceSearch.trim() ||
                        ResourcesCore.matchesSearch(r, this.resourceSearch))
                    .slice()
                    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
            },

            /** @param {Record<string, any>} resource */
            async pickResource(resource) {
                if (!resource) return;
                if (this.resourcePicker === 'description') {
                    this.addResourceToDescription(resource);
                    this.closeResourcePicker();
                    return;
                }
                await this.linkResourceToDate(resource);
            },

            /** @param {Record<string, any>} resource */
            async linkResourceToDate(resource) {
                if (!this.canManageAttachments || !this.occurrence) return;
                this.resourceError = '';
                try {
                    // A pointer on a date with no document would be unreadable,
                    // like an Attachment would — the rule reads the date.
                    await Store.ensureOccurrenceDocument(db, this.occurrence);
                    const record = {
                        linkedBy: this.uid,
                        linkedByName: this.personId ? this.personName(this.personId) : null,
                        linkedAt: new Date().toISOString(),
                    };
                    await Store.linkResource(db, this.occurrence.id, resource.id, record);
                    this.resourceLinks = this.resourceLinks
                        .filter(l => l.id !== resource.id)
                        .concat([Object.assign({ id: resource.id, resourceId: resource.id }, record)]);
                    this.closeResourcePicker();
                } catch (e) {
                    console.error('Linking a resource failed:', e);
                    this.resourceError = 'That resource could not be linked. Try again.';
                }
            },

            /** @param {{link: Record<string, any>}} row */
            async unlinkResource(row) {
                if (!this.canManageAttachments || !this.occurrence || !row || !row.link) return;
                this.resourceError = '';
                try {
                    await Store.unlinkResource(db, this.occurrence.id, row.link.id);
                    this.resourceLinks = this.resourceLinks.filter(l => l.id !== row.link.id);
                } catch (e) {
                    console.error('Unlinking a resource failed:', e);
                    this.resourceError = 'That resource could not be unlinked. Try again.';
                }
            },

            // The full address, so the words still point somewhere when they
            // are copied into an email or read on another page.
            /** @param {Record<string, any>} resource */
            resourceAddress(resource) {
                return new URL(ResourcesCore.hrefFor(resource.id), window.location.href).href;
            },

            // Into THIS date's own words, at the end, on a line of its own
            // when there is already something there. Only the address: the
            // page draws it as the Resource's name, so writing the name too
            // would show it twice. Saved as any other edit to the box is.
            /** @param {Record<string, any>} resource */
            addResourceToDescription(resource) {
                const current = String(this.occurrenceDraft.description || '').replace(/\s+$/, '');
                const address = this.resourceAddress(resource);
                const next = current ? current + '\n' + address : address;
                this.editDetail('description', next);
                this.saveOccurrenceDetails();
            },

            // ── Documents written here (ADR-0049) ────────────────────────────

            // Newest first. Sorted in the browser rather than by Firestore: a
            // handful of documents sorts instantly, and an orderBy would need
            // an index for it.
            get sortedDocuments() {
                return this.documents.slice().sort((a, b) => {
                    const at = (a.updatedAt && a.updatedAt.seconds) || 0;
                    const bt = (b.updatedAt && b.updatedAt.seconds) || 0;
                    return bt - at;
                });
            },

            documentHref(document_) {
                return 'event-document.html?occurrence=' + encodeURIComponent(this.occurrence.id) +
                    '&id=' + encodeURIComponent(document_.id);
            },

            // The line under the name. A document nobody has typed in yet says
            // so, rather than showing an empty line that reads as a bug.
            documentMeta(document_) {
                const preview = DocumentBody.bodyPreview(document_ && document_.contentJson);
                if (preview) return preview;
                return 'Empty — nothing written yet.';
            },

            // Created and opened in one move. A "name it first" dialog is a
            // step between wanting to write and writing, and the title is
            // editable at the top of the document anyway.
            async createDocument() {
                if (!this.canManageAttachments || !this.occurrence || this.creatingDocument) return;
                this.creatingDocument = true;
                this.attachmentError = '';
                try {
                    // Same as an attachment: hang nothing off a date that is
                    // not there yet, or nobody will be able to read it back.
                    await Store.ensureOccurrenceDocument(db, this.occurrence);

                    const occurrenceId = this.occurrence.id;
                    const documentId = Store.newEventDocumentId(db, occurrenceId);
                    const now = firebase.firestore.FieldValue.serverTimestamp();
                    const record = DocumentBody.buildDocumentRecord({
                        title: '',
                        contentJson: DocumentBody.emptyBody(),
                        createdAt: now,
                        createdBy: this.uid,
                        createdByName: this.personId ? this.personName(this.personId) : null,
                        updatedAt: now,
                        updatedByName: this.personId ? this.personName(this.personId) : null,
                    });
                    await Store.saveEventDocument(db, occurrenceId, documentId, record);
                    window.location.href = 'event-document.html?occurrence=' +
                        encodeURIComponent(occurrenceId) + '&id=' + encodeURIComponent(documentId);
                } catch (e) {
                    console.error('Could not create the document:', e);
                    this.attachmentError = 'That document could not be created. Try again.';
                    this.creatingDocument = false;
                }
            },

            askRemoveDocument(document_) {
                if (!this.canManageAttachments) return;
                this.pendingDocumentRemoval = document_;
            },

            cancelDocumentRemoval() {
                this.pendingDocumentRemoval = null;
            },

            async confirmRemoveDocument() {
                const document_ = this.pendingDocumentRemoval;
                if (!document_ || !this.occurrence || this.saving) return;
                this.saving = true;
                try {
                    // Nothing to sweep afterwards. Unlike an Attachment, a
                    // Document has no bytes anywhere but this record.
                    await Store.deleteEventDocument(db, this.occurrence.id, document_.id);
                    this.documents = this.documents.filter(d => d.id !== document_.id);
                    this.pendingDocumentRemoval = null;
                } catch (e) {
                    console.error('Could not remove the document:', e);
                    this.attachmentError = 'That document could not be removed. Try again.';
                } finally {
                    this.saving = false;
                }
            },

            attachmentIcon(attachment) {
                return Attachments.materialIconFor(attachment && attachment.name);
            },

            // Everything the PRD asked this tab to list, in one line: type,
            // size, who, when — the name itself is already the row's own
            // title, so it is not repeated here.
            attachmentMeta(attachment) {
                const a = attachment || {};
                const parts = [
                    Attachments.fileExtension(a.name) || 'File',
                    Attachments.formatFileSize(a.size),
                ];
                if (a.uploadedByName) parts.push(a.uploadedByName);
                const when = Attachments.formatUploadedAt(a.uploadedAt);
                if (when) parts.push(when);
                return parts.join(' · ');
            },

            // ── Editing a one-off Event ──────────────────────────────────────
            //
            // A one-off has no series, so everything true of it is true of this
            // one occurrence — including its date, which can simply be changed,
            // because a one-off's id is an auto-id rather than the date. (One
            // date OF A SERIES is a different operation: see "Move this one".)
            //
            // It was creatable and then frozen. Wrong time, wrong hall, wrong
            // name, and no way back to any of it.

            occurrenceDraft: { name: '', date: '', endDate: '', time: '', location: '', description: '' },

            get isOneOff() { return !!this.occurrence && !this.occurrence.seriesId; },

            startOccurrenceDraft() {
                const o = this.occurrence || {};
                this.occurrenceDraft = {
                    name: o.name || '',
                    date: o.date || '',
                    endDate: o.endDate || '',
                    time: o.time || '',
                    location: o.location || '',
                    description: o.description || '',
                };
                this.startLiveDetails();
            },

            // ── Event Details are live (MS-720, ADR 0081) ───────────────────
            //
            // The value is the control: no Save button. Typing waits 1.5 s,
            // blur and Enter save at once, Escape puts back what was stored,
            // and the chip says Unsaved changes → Saving… → Saved. A failed
            // save keeps the typing, says Not saved with a Retry, and the
            // next edit retries on its own. Another editor's change lands in
            // any box this editor is not changing (the occurrence is watched).
            // The pure half is live-fields-core.js; this is the wiring.

            liveDetails: null,
            stopDetailsWatch: null,
            detailsChip: 'saved',
            detailsError: '',

            // Who gets the inputs. The page's isEditor is the wider editor
            // ladder (it also opens editor reads); writing these fields is
            // what firestore.rules editsWith('calendar.events.edit') allows
            // (MS-722), so the boxes are offered only where the write lands.
            get canEditDetails() {
                return this.editsEvent;
            },

            detailsChipText(status) {
                const LF = window.LiveFields;
                return LF ? LF.chipText(status) : '';
            },

            startLiveDetails() {
                if (this.liveDetails) { this.liveDetails.dispose(); this.liveDetails = null; }
                if (this.stopDetailsWatch) { this.stopDetailsWatch(); this.stopDetailsWatch = null; }
                this.detailsChip = 'saved';
                this.detailsError = '';
                const LF = window.LiveFields;
                const o = this.occurrence;
                // A host that draws only Roles or only Files (the Order of
                // Service) has no details panel to keep live.
                if (cfg.rolesOnly || cfg.filesOnly) return;
                if (!LF || !o || !o.id || !this.canEditDetails) return;

                const fields = this.occurrenceOwnFields.slice();
                const initial = {};
                fields.forEach(f => { initial[f] = this.occurrenceDraft[f]; });
                const id = o.id;
                this.liveDetails = LF.create({
                    fields,
                    initial,
                    validate: (d) => this.detailsProblems(d),
                    save: async (patch) => {
                        const saved = await Store.saveOccurrenceDetails(db, id, patch);
                        if (this.occurrence && this.occurrence.id === id) {
                            Object.keys(saved).forEach(f => { this.occurrence[f] = saved[f]; });
                        }
                        return saved;
                    },
                    onChange: (st) => {
                        Object.keys(st.draft).forEach(f => {
                            if (this.occurrenceDraft[f] !== st.draft[f]) this.occurrenceDraft[f] = st.draft[f];
                        });
                        this.detailsChip = st.status;
                        this.detailsError = st.error;
                    },
                });

                // Live: a series date with no document yet has nothing to
                // watch until its first save creates one — the listener
                // simply reports "missing" until then.
                const Live = window.MosaicLiveRead;
                if (Live && db && typeof db.collection === 'function') {
                    try {
                        const ref = db.collection('event_occurrences').doc(id);
                        this.stopDetailsWatch = Live.watch(ref, (snap) => {
                            if (!snap || !snap.exists || !this.liveDetails) return;
                            const data = snap.data() || {};
                            const pending = !!(snap.metadata && snap.metadata.hasPendingWrites);
                            this.liveDetails.remote(data, { pendingWrites: pending });
                            if (!pending && this.occurrence && this.occurrence.id === id) {
                                fields.forEach(f => { if (f in data) this.occurrence[f] = data[f]; });
                            }
                        }, { onError: (e) => console.warn('Event details are not live:', e) });
                    } catch (e) {
                        console.warn('Event details are not live:', e);
                    }
                }
            },

            // The same checks occurrenceDetailsValid makes, per field, so the
            // box that is wrong can say so.
            detailsProblems(d) {
                if (this.isDateOfSeries) return null;
                const out = {};
                if (!String(d.name || '').trim()) out.name = 'An event needs a name.';
                if (!d.date) out.date = 'An event needs a date.';
                const span = Core.spanError({ date: d.date, endDate: d.endDate });
                if (span) out.endDate = span;
                return Object.keys(out).length ? out : null;
            },

            editDetail(field, value) {
                this.occurrenceDraft[field] = value;
                if (this.liveDetails) this.liveDetails.edit(field, value);
            },

            revertDetail(field) {
                if (this.liveDetails) this.liveDetails.revert(field);
                else this.startOccurrenceDraft();
            },

            // WHICH FIELDS THIS DATE ACTUALLY OWNS.
            //
            // A one-off's occurrence IS the whole Event, so the panel edits all
            // of it. ONE DATE OF A SERIES owns its description and nothing else
            // (MS-288): the name, place and time are true of every date and are
            // typed once on the Event, and the date itself the store refuses
            // outright — its id is derived from it, so sending one back would
            // throw "use Move this one" every time somebody saved a note.
            get occurrenceOwnFields() {
                return this.isDateOfSeries
                    ? ['description']
                    : ['name', 'date', 'endDate', 'time', 'location', 'description'];
            },

            // NOT `!isOneOff`. Nothing loaded yet is neither, and answering
            // "date of a series" for an empty page would hand it the wrong
            // rules before it knows what it is showing.
            get isDateOfSeries() { return !!(this.occurrence && this.occurrence.seriesId); },

            get occurrenceDetailsChanged() {
                const o = this.occurrence || {};
                // Trimmed on both sides, because the store trims before it
                // writes. Three spaces typed into an empty box is not a change,
                // and treating it as one would write a whole document — stamp,
                // date and all — to store a description of null.
                return this.occurrenceOwnFields.some(
                    f => String(this.occurrenceDraft[f] || '').trim() !== String(o[f] || '').trim()
                );
            },

            get occurrenceDetailsValid() {
                // A date of a series has no name or date of its own to be
                // missing — it borrows both from the Event.
                if (this.isDateOfSeries) return true;
                return !!String(this.occurrenceDraft.name || '').trim()
                    && !!this.occurrenceDraft.date
                    && !this.occurrenceSpanError;
            },

            // Same check the create form runs, against the draft being edited.
            get occurrenceSpanError() {
                return Core.spanError({
                    date: this.occurrenceDraft.date,
                    endDate: this.occurrenceDraft.endDate,
                }) || '';
            },

            get occurrenceSpanSentence() {
                return View.spanSentence({
                    date: this.occurrenceDraft.date,
                    endDate: this.occurrenceDraft.endDate,
                });
            },

            async saveOccurrenceDetails() {
                // Live: this is blur, Enter and Retry — save now.
                if (this.liveDetails) return this.liveDetails.flush();
                if (!this.occurrenceDetailsValid || !this.occurrenceDetailsChanged || this.saving) return;
                this.saving = true;
                this.error = '';
                try {
                    // Only what this date owns. A patch carrying fields the
                    // panel never showed is how a screen clears something it
                    // does not know about.
                    const patch = {};
                    this.occurrenceOwnFields.forEach(f => { patch[f] = this.occurrenceDraft[f]; });

                    const saved = await Store.saveOccurrenceDetails(
                        db, this.occurrence.id, patch
                    );
                    Object.keys(saved).forEach(f => { this.occurrence[f] = saved[f]; });
                    this.startOccurrenceDraft();
                } catch (e) {
                    console.error('Event details failed:', e);
                    this.error = (e && e.message) || 'Those details could not be saved.';
                } finally {
                    this.saving = false;
                }
            },

            // ── "Did they serve?" ────────────────────────────────────────────
            //
            // Scaffolding — it disappears once members can confirm for
            // themselves — so it is one row, and nothing when there is nothing
            // to ask.

            get unconfirmedPrompt() {
                if (!this.isPast || !this.isEditor) return null;
                return View.unconfirmedPrompt({ assignments: this.assignments });
            },

            get openQuestions() {
                return Core.conversion({ assignments: this.assignments }).questions
                    .map(q => Object.assign({}, q, { name: this.personName(q.personId) }));
            },

            openTidyUp() {
                this.tidyUp = { open: true, ticks: {} };
            },

            get tidyUpSummary() { return View.serveTickSummary(this.openQuestions, this.tidyUp.ticks); },

            tickAll(on) {
                const ticks = {};
                if (on) this.openQuestions.forEach(q => { ticks[q.personId] = true; });
                this.tidyUp.ticks = ticks;
            },

            // Ticking writes the serve record. Whatever is left stays
            // unanswered, permanently, and never counts.
            async saveTidyUp() {
                this.saving = true;
                try {
                    const batch = db.batch();
                    let wrote = 0;
                    this.openQuestions.forEach(q => {
                        if (!this.tidyUp.ticks[q.personId]) return;
                        const record = Core.serveRecordFor(this.occurrence, q.assignment);
                        // The same deterministic id the scheduled job uses, so
                        // answering twice writes one record rather than two.
                        batch.set(
                            db.collection('people').doc(record.personId)
                                .collection('involvement').doc(record.involvementId),
                            {
                                serviceDate: record.serviceDate,
                                type: record.type,
                                seriesId: record.seriesId,
                                metadata: record.metadata || null,
                                resolvedBy: this.uid,
                            },
                            { merge: true }
                        );
                        wrote++;
                    });
                    if (wrote) await batch.commit();
                    this.tidyUp.open = false;
                } catch (e) {
                    console.error('Resolving failed:', e);
                    this.error = 'Those answers could not be saved.';
                } finally {
                    this.saving = false;
                }
            },

            // ── Display passthroughs ─────────────────────────────────────────

            initials(name) { return View.initials(name); },
            formatTime(t) { return View.formatTime(t); },

            // Attendance, in the order a person reads a list of names. The row
            // carries its own name and time so the shared panel stays dumb.
            get attendanceRows() {
                return (this.attendance || []).map(row => ({
                    personId: row.personId,
                    name: this.personName(row.personId),
                    pickupCode: row.pickupCode || '',
                    markedAtLabel: this.markedAtLabel(row.markedAt),
                })).sort((a, b) => a.name.localeCompare(b.name));
            },
            // The clock time they were marked. The date is the Event's own, so
            // repeating it on every row would say nothing.
            markedAtLabel(markedAt) {
                if (!markedAt) return '';
                const at = new Date(markedAt);
                if (isNaN(at.getTime())) return '';
                return at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
            },
            stateLabel(a) { return Core.stateLabel(a); },
            stateTone(a) { return Core.stateTone(a); },
            visibilityLabel(l) { return View.visibilityLabel(l); },
            visibilityIcon(l) { return View.visibilityIcon(l); },
            visibilityWho(l) { return View.visibilityWho(l); },
            recurrenceSentence(r) { return View.recurrenceSentence(r); },

            personName(personId) {
                const p = this.people.find(x => x.id === personId);
                return (p && p.name) || 'Someone';
            },

            // A person's avatar contents: their Directory Photo when they have
            // one, their initials otherwise (ADR-0029). `fallbackName` is for the
            // one caller that already holds a name and no reliable id.
            avatarInner(personId, fallbackName) {
                const person = personId && this.people.find(x => x.id === personId);
                if (person && person.photoUrl) {
                    const url = String(person.photoUrl).replace(/"/g, '&quot;');
                    return `<img src="${url}" alt="" style="width:100%;height:100%;` +
                        `${PersonPhotoCore.frameStyle(person.photoCrop)}">`;
                }
                const name = (person && person.name) || fallbackName || this.personName(personId);
                return PersonPhotoCore.initialsOf(name)
                    .replace(/&/g, '&amp;').replace(/</g, '&lt;');
            },

            longDate(dateStr) {
                return dateStr ? window.DateUtils.formatDateLong(dateStr, 'en-GB') : '';
            },

            // Straight to the Order of Service editor for this exact date — the
            // Sunday's own surface, and the one that keeps the printed booklet
            // safe by staying separate from the Event model.
            get servicesHref() {
                return 'service-builder.html?date=' +
                    encodeURIComponent(this.occurrence ? this.occurrence.date : '');
            },
        }, EventAnnouncementPanel.bindings());
    };
})();
