// Your commitments — the page a member answers on (MS-20, MS-205).
//
// A **Commitment** is the member's word for their own Assignment: what you are
// down for on the dates ahead. `commitments-core.js` assembles the list; this
// is the screen, and the one place a member acts.
//
// ⚠ THE DESIGN IS "ANSWER FIRST" (variant A). Anything still wanting an answer
// is HOISTED OUT OF DATE ORDER into its own block at the top; everything
// settled drops into a quiet list below. Spotting what needs you costs no
// reading at all — which is the entire job of the page.
//
// ⚠ CONFIRM AND DECLINE ARE DELIBERATELY IDENTICAL. Same border, same size,
// same weight, side by side, neither filled. A screen that makes yes prettier
// than no collects agreements people cannot keep, and an agreement somebody
// cannot keep is worse for the rota than a straight refusal in August.
//
// ⚠ A LITURGICAL ROLE IS READ-ONLY AND SAYS NOTHING ABOUT IT. Preaching and
// leading are fields on the Service, not Assignments, and carry no state at all
// (ADR-0018 §2) — being on the printed booklet IS the commitment (ADR-0019).
// It was decided the page gets NO explanatory copy for this, so the row has to
// read as settled through presentation alone: a serif italic, a quieter ground,
// no controls, and the chip reading "On the booklet" rather than a state.
//
// The member cannot write any of this from the browser: answering changes the
// roster row AND the occurrence's derived fields together, and the occurrence
// is editor-only to write. It goes through the `answerAssignment` callable.

(function () {
    'use strict';

    const Core = window.EventsOccurrenceCore;
    const Commitments = window.CommitmentsCore;
    const Trades = window.TradesStore;
    const TradeView = window.TradesView;

    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'];
    const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday',
        'Friday', 'Saturday'];

    // Local time, never UTC — a date key built from toISOString() lands a day
    // early for anyone west of GMT in the evening. Same rule as date-utils.js.
    function todayStr() {
        const d = new Date();
        return d.getFullYear() + '-' +
            String(d.getMonth() + 1).padStart(2, '0') + '-' +
            String(d.getDate()).padStart(2, '0');
    }

    function addMonths(dateStr, n) {
        const p = String(dateStr).split('-').map(Number);
        const d = new Date(p[0], (p[1] - 1) + n, p[2]);
        return d.getFullYear() + '-' +
            String(d.getMonth() + 1).padStart(2, '0') + '-' +
            String(d.getDate()).padStart(2, '0');
    }

    const partsOf = dateStr => new Date(dateStr + 'T12:00:00');

    function friendlyError(e) {
        const code = (e && e.code) || '';
        if (code === 'permission-denied' || code === 'functions/permission-denied') {
            return 'That place is not yours to answer for.';
        }
        if (code === 'functions/failed-precondition') {
            return (e && e.message) || 'That can no longer be answered.';
        }
        if (code === 'functions/not-found') {
            return 'That place is no longer on the Event.';
        }
        return 'Something went wrong. Try again in a moment.';
    }

    // A swap refused by the server says why in its own words (trade-writes
    // WORDING), and those are the ones to show. The answer-a-place wording
    // above is wrong here: "That place is not yours to answer for" told
    // somebody taking back their own offer that it was not theirs.
    const SAID_BY_SERVER = ['permission-denied', 'failed-precondition',
        'aborted', 'not-found', 'invalid-argument'];
    /** @param {*} e @return {string} */
    function swapError(e) {
        const code = String((e && e.code) || '').replace(/^functions\//, '');
        if (SAID_BY_SERVER.indexOf(code) !== -1 && e.message) return e.message;
        return friendlyError(e);
    }

    window.commitmentsPage = function commitmentsPage() {
        return {
            loading: true,
            error: '',
            // The key currently being written, so one control can show it is
            // working without freezing all.
            busy: /** @type {string|null} */ (null),
            toast: '',

            rank: null,
            personId: null,
            account: /** @type {object|null} */ (null),
            today: todayStr(),

            rows: [],
            roleDefinitions: [],

            // ── Swaps (MS-190) ───────────────────────────────────────────────
            //
            // ⚠ ONE PAGE, AND THE SPLIT IS WHOSE MOVE IT IS. Who opened a
            // conversation is a fact about the past; what a reader needs is
            // "does this need me today". So an invitation somebody sent me and
            // an offer somebody made me sit together, even though I began
            // neither, and the things I am waiting on sit lower down.
            trades: [],
            // Your own Away stretches (ADR-0023), so an ask to cover can say
            // you marked that day away. Only you and editors may read them.
            away: [],
            people: [],
            hidingTags: [],
            // Which occurrences can reach the open cover list at all. The
            // quiet-or-open choice is only offered where it means something.
            coverable: {},
            // Occurrences keyed by id, so the invite picker can ask the shared
            // eligibility helper about visibility without a second read.
            inviteEvents: {},

            // One modal at a time, named by what it is asking.
            asking: null,     // invite: who shall I ask?
            replying: null,   // reply: what shall I put up?
            choosing: null,   // accept: which of theirs?
            declining: null,  // decline: quietly, or ask the church?
            picked: [],

            // The tab somebody picked, or one a link named (`#swaps`). Null
            // until then, so the page can open where something wants you once
            // the commitments and swaps have arrived.
            chosenTab: /** @type {string|null} */ (null),

            // ── Boot ─────────────────────────────────────────────────────────

            async init() {
                this.pinSheetsToViewport();
                this.chosenTab = Commitments.tabNamed(location.hash);
                window.addEventListener('hashchange', () => {
                    this.chosenTab = Commitments.tabNamed(location.hash) || this.chosenTab;
                });
                this.rank = await this.resolveRank();
                await this.load();
            },

            // ── Sheets on a phone ────────────────────────────────────────────
            //
            // ⚠ A SHEET IS PINNED TO WHAT IS ON SCREEN, NOT TO THE PAGE. A
            // fixed `inset: 0` layer sits on the LAYOUT viewport. With the
            // keyboard up (typing a name into "Who could take it?") the part
            // you can see is smaller than that, and a drag pans it — so the
            // sheet came loose from the bottom of the screen and slid about
            // with the page showing beneath it. The visual viewport is the
            // part actually on screen; the sheets read their top and height
            // from it (see `.trade-sheet` in the page's style block).
            pinSheetsToViewport() {
                const vv = window.visualViewport;
                if (!vv) return;
                const root = document.documentElement;
                const sync = () => {
                    root.style.setProperty('--sheet-top', vv.offsetTop + 'px');
                    root.style.setProperty('--sheet-height', vv.height + 'px');
                };
                vv.addEventListener('resize', sync);
                vv.addEventListener('scroll', sync);
                sync();
            },

            // While any sheet is up the page behind it must not scroll: a drag
            // that runs off the end of the sheet's list was carrying on into
            // the page underneath.
            get sheetOpen() {
                return !!(this.asking || this.replying || this.choosing || this.declining);
            },

            // ── Working ──────────────────────────────────────────────────────
            //
            // Every act here is a round trip to a callable, and some of them a
            // reload as well — seconds on a phone connection. The control that
            // was tapped shows a spinner (`busy` names it), and this drives a
            // small "Working…" pill for the reloads, which redraw the whole
            // page and have no one control to sit on.
            get working() {
                return !!this.busy || (this.loading && this.rows.length > 0);
            },

            /** @param {{occurrenceId: string, roleSlug: string, slotId?: string|null}} put */
            acceptKey(put) {
                return 'accept:' + put.occurrenceId + '|' + put.roleSlug + '|' +
                    (put.slotId || '');
            },

            async resolveRank() {
                return new Promise(resolve => {
                    auth.onAuthStateChanged(async user => {
                        if (!user) { this.personId = null; return resolve(null); }
                        const Cache = window.MosaicLocalCache;
                        const known = Cache && Cache.readIdentity(user.uid);
                        if (known && (known.permissions || known.accountLevelId)) {
                            this.personId = known.personId || null;
                            const hasMap = known.permissions
                                && typeof known.permissions === 'object'
                                && !Array.isArray(known.permissions);
                            this.account = hasMap
                                ? { accountLevelId: known.accountLevelId || null, permissions: known.permissions }
                                : { accountLevelId: known.accountLevelId || null };
                            const Access = window.AccessCore;
                            return resolve(Access ? Access.permissionLevelOf(this.account) : 'viewer');
                        }
                        try {
                            const data = await getUserData(user.uid);
                            this.personId = (data && data.personId) || null;
                            const flags = window.AccessCore ? AccessCore.pageFlags(data) : null;
                            this.account = flags ? flags.account : null;
                            const r = flags ? flags.currentPermissionLevel : 'viewer';
                            if (Cache && flags) {
                                Cache.writeIdentity(user.uid, {
                                    personId: this.personId,
                                    permissionLevel: r,
                                    accountLevelId: flags.account.accountLevelId,
                                    permissions: flags.account.permissions,
                                });
                            }
                            resolve(r);
                        } catch (e) {
                            this.personId = null;
                            resolve('viewer');
                        }
                    });
                });
            },

            async load() {
                this.loading = true;
                this.error = '';
                if (!this.personId) { this.loading = false; return; }
                try {
                    // A year ahead. The page is "the dates ahead", not a window
                    // — somebody down for Christmas in August should see it.
                    const from = this.today;
                    const to = addMonths(this.today, 12);

                    // ⚠ STARTED, NOT AWAITED. Neither of these depends on
                    // anything below, and both used to wait their turn: the Role
                    // names went first and the swaps went last, which cost two
                    // round trips end to end for two reads that could have been
                    // travelling the whole time. Measured on a phone connection
                    // that was around 470ms of a two-second page.
                    //
                    // Their awaits are further down, at the first line that
                    // actually needs the answer — so a failure still surfaces in
                    // exactly the place it did before.
                    const roleNames = this.loadRoleDefinitions();
                    const swaps = this.loadTrades();
                    const away = this.loadAway();

                    const [occurrences, services] = await Promise.all([
                        window.EventsStore.loadCalendar(db, {
                            from: from, to: to,
                            rank: this.rank, personId: this.personId,
                        }),
                        window.EventsStore.loadServices(db, from, to),
                    ]);

                    // Whether each Event can reach the open list. A place on a
                    // participant-rung Event never can, so the choice is not
                    // offered there rather than being offered and ignored.
                    this.coverable = {};
                    this.inviteEvents = {};
                    occurrences.forEach(o => {
                        this.coverable[o.id] = Core.canBeCovered(o);
                        this.inviteEvents[o.id] = o;
                    });

                    // `decorate` turns a slug into a Role name, so the names have
                    // to be here before the rows are built — but by now they
                    // almost always are.
                    await roleNames;
                    this.rows = Commitments.commitmentsFor({
                        personId: this.personId,
                        occurrences: occurrences,
                        services: services,
                        today: this.today,
                    }).map(r => this.decorate(r));

                    await swaps;
                    await away;
                    // ⚠ NOT LAZILY. Every swap row names somebody — "Bob asked
                    // you" — so the directory is needed to draw the page, not
                    // just to open the picker. Loading it on first tap left
                    // every headline reading "Somebody asked you".
                    if (this.trades.length) await this.loadPeople();
                } catch (e) {
                    console.error('Commitments load failed:', e);
                    this.error = friendlyError(e);
                } finally {
                    this.loading = false;
                }
            },

            // A place must read "Setup & Teardown", not `setup_teardown`.
            //
            // ⚠ THE COLLECTION IS `roles`. RolesCore.roleBySlug is the one thing
            // that turns a slug into a name, and it needs the STORED Role
            // Definitions handed to it — on its own it knows only the liturgical
            // ones, so every Servant Role falls through to its raw slug.
            async loadRoleDefinitions() {
                try {
                    const snap = await db.collection('roles').get();
                    this.roleDefinitions = snap.docs.map(d =>
                        Object.assign({ id: d.id }, d.data()));
                } catch (e) {
                    // Names are decoration. A failure here must not empty the
                    // page — the slug is a poor label, but it is a true one.
                    console.warn('Role definitions unavailable:', e);
                    this.roleDefinitions = [];
                }
            },

            // The Role's description, or null when there is nothing to say.
            // Absent and empty read the same, so no row has to tell them apart.
            descriptionFor(slug) {
                const def = window.RolesCore &&
                    window.RolesCore.roleBySlug(slug, this.roleDefinitions);
                return window.RolesCore.descriptionOf(def);
            },

            roleNameFor(slug) {
                const def = window.RolesCore &&
                    window.RolesCore.roleBySlug(slug, this.roleDefinitions);
                return (def && def.name) || slug || 'A role';
            },

            // A date somebody can read. Trades and offered places carry the raw
            // YYYY-MM-DD, and putting that on screen beside prose is the same
            // failure as printing a slug.
            longDateOf(date) {
                if (!date) return '';
                const dt = partsOf(date);
                return dt.getDate() + ' ' + MONTHS[dt.getMonth()];
            },

            // ── Shaping one row ──────────────────────────────────────────────

            decorate(r) {
                const dt = partsOf(r.date);
                const answerable = r.answerable === true;
                const liturgical = r.liturgical === true;
                const state = r.state;

                return Object.assign({}, r, {
                    key: [r.occurrenceId || r.date, r.roleSlug, r.oneOffId || r.slotId || 'x'].join('__'),
                    roleName: r.label || this.roleNameFor(r.roleSlug),
                    // What the job actually is (MS-222), in the editor's own
                    // words. A one-off Role has no definition and so has none —
                    // its label is all there is, which is the whole point of a
                    // one-off (ADR-0018 §4).
                    description: this.descriptionFor(r.roleSlug),
                    mon: MONTHS[dt.getMonth()].slice(0, 3),
                    dayNum: dt.getDate(),
                    weekday: DAYS[dt.getDay()],
                    whenLine: Commitments.whenLine(DAYS[dt.getDay()], r.eventName),
                    longDate: dt.getDate() + ' ' + MONTHS[dt.getMonth()],
                    isUnanswered: answerable && state === Core.STATES.PENDING,
                    isDeclined: answerable && state === Core.STATES.DECLINED,
                    isLiturgical: liturgical,
                    // "Looking for cover" rather than "Declined": once a member
                    // can decline, the interesting fact is not that they said no
                    // but that the place is now going somewhere.
                    chipLabel: liturgical ? r.stateLabel
                        : state === Core.STATES.CONFIRMED ? 'Confirmed'
                            : state === Core.STATES.DECLINED ? 'Looking for cover'
                                : 'Unconfirmed',
                    chipClass: liturgical
                        ? 'text-on-surface-variant border border-outline-variant font-headline-lg'
                        : state === Core.STATES.CONFIRMED
                            ? 'text-success bg-success/10'
                            : state === Core.STATES.DECLINED
                                ? 'text-error bg-error-container'
                                : 'text-warning bg-warning/10',
                });
            },

            // ── What the page is made of ─────────────────────────────────────

            get unanswered() { return this.rows.filter(r => r.isUnanswered); },
            get settled() { return this.rows.filter(r => !r.isUnanswered); },
            get isEmpty() { return !this.loading && !this.rows.length; },
            get hasUnanswered() { return this.unanswered.length > 0; },
            get hasSettled() { return this.settled.length > 0; },

            // ── Tabs: Waiting (id 'pending') · Scheduled · Swaps · Away ─────────────────────

            get tab() {
                return this.chosenTab || Commitments.openingTab({
                    unanswered: this.unanswered.length,
                    swapsWaiting: this.needsYou.length,
                });
            },

            // The tab goes in the address so a reload, or Back from the
            // Calendar, lands on the same one.
            selectTab(name) {
                this.chosenTab = name;
                try { history.replaceState(null, '', '#' + name); } catch (e) { /* file:// */ }
            },

            get headline() {
                const n = this.unanswered.length;
                if (!this.rows.length) return '';
                if (n === 0) return 'Everything ahead has an answer.';
                if (n === 1) return 'One still wants an answer from you.';
                return n + ' still want an answer from you.';
            },


            // ── Swaps ────────────────────────────────────────────────────────

            async loadTrades() {
                try {
                    const mine = await Trades.loadMine(db, {
                        personId: this.personId, today: this.today,
                    });
                    this.trades = mine.all;
                } catch (e) {
                    // A swap failing to load must not empty the page. The
                    // commitments above it are the primary thing.
                    console.warn('Swaps unavailable:', e);
                    this.trades = [];
                }
            },

            async loadAway() {
                try {
                    this.away = await window.AwayStore.loadStretches(db, this.personId);
                } catch (e) {
                    // A context line, not the page. Missing it must not empty
                    // anything else.
                    console.warn('Away days unavailable:', e);
                    this.away = [];
                }
            },

            // ── Away (ADR-0023) ──────────────────────────────────────────────

            // Every stretch not over yet, said the way a person would.
            get awayRows() {
                return window.AwayCore.upcoming(this.away, this.today).map((/** @type {any} */ s) => ({
                    key: s.id || s.start, start: s.start, end: s.end,
                    label: window.AwayCore.stretchLabel(s.start, s.end),
                }));
            },

            // The same places the Away page counts, so the two never disagree.
            // A name on the booklet is not a place you can hand on from here.
            get awayClashes() {
                return window.AwayCore.conflictsIn(this.rows.filter((/** @type {any} */ r) => !r.isLiturgical), this.away);
            },
            get awayClashHeading() { return window.AwayCore.conflictHeading(this.awayClashes.length); },

            // ⚠ FROM TODAY, NEVER FROM BEFORE IT. A stretch already under way
            // was true on the days gone by; clearing it takes back what is left.
            /** @param {{key: string, start: string, end: string, label: string}} stretch */
            async clearAway(stretch) {
                if (this.busy) return;
                this.busy = 'away:' + stretch.key;
                try {
                    this.away = await window.AwayStore.paintDays(db, this.personId, {
                        from: stretch.start < this.today ? this.today : stretch.start,
                        to: stretch.end, on: false,
                    }, { personId: this.personId, uid: (auth.currentUser || {}).uid });
                    this.say('Cleared. You are no longer away ' + stretch.label + '.');
                } catch (e) {
                    console.error('Away clear failed:', e);
                    this.say('That did not save. Try again in a moment.');
                } finally {
                    this.busy = null;
                }
            },

            // What else you have on the date somebody is asking you to cover.
            /** @param {*} swap */
            alsoThatDay(swap) {
                const date = swap && swap.date;
                return Commitments.alsoThatDay({
                    date: date,
                    occurrenceId: swap && swap.assignment && swap.assignment.occurrenceId,
                    commitments: this.rows,
                    away: window.AwayCore.isAwayOn(this.away, date),
                });
            },

            async loadPeople() {
                if (this.people.length) return;
                try {
                    const [people, tags] = await Promise.all([
                        db.collection('people').get(),
                        db.collection('people_tags').where('hidePeople', '==', true).get(),
                    ]);
                    this.people = people.docs.map(d =>
                        Object.assign({ id: d.id }, d.data()));
                    this.hidingTags = tags.docs.map(d => d.id);
                    if (window.NonServing) this.nonServingOpts = await window.NonServing.load(db);
                } catch (e) {
                    console.warn('People unavailable:', e);
                    this.people = [];
                }
            },

            // ⚠ A PERSON'S NAME IS ONE FIELD, `name`. There is no firstName /
            // lastName pair on a Person — reaching for one returns undefined
            // for everybody and the whole picker reads "Somebody", which is
            // exactly what it did.
            personById(personId) {
                return this.people.find(x => x.id === personId) || null;
            },

            nameOf(personId) {
                const p = this.people.find(x => x.id === personId);
                return (p && p.name) || 'Somebody';
            },

            // ── Faces ────────────────────────────────────────────────────────
            //
            // A directory this size is mostly names you half-know. A face is
            // how somebody actually decides who to ask, and it does a second
            // job here: with most of the congregation carrying no account yet,
            // "no account" is on nearly every row, and a wall of identical grey
            // text is unreadable. A photo gives each row something of its own to
            // be recognised by.
            //
            // The crop is the Person's own framing (the Directory Photo), so a
            // face is centred here exactly as it is everywhere else.
            photoStyle(person) {
                const Photo = window.PersonPhotoCore;
                return Photo ? Photo.frameStyle(person && person.photoCrop) : '';
            },

            initialsOf(person) {
                const Photo = window.PersonPhotoCore;
                const name = (person && person.name) || '';
                return Photo ? Photo.initialsOf(name) : '?';
            },

            get swapRows() {
                return TradeView.rowsFor(this.trades, {
                    personId: this.personId,
                    today: this.today,
                    nameOf: id => this.nameOf(id),
                });
            },
            // One swap per place: your asks about one place are one card.
            get swapPlaces() { return TradeView.byPlace(this.swapRows); },
            get needsYou() { return this.swapPlaces.yours; },
            get waitingOnThem() { return this.swapPlaces.theirs; },
            get hasSwaps() { return this.swapRows.all.length > 0; },

            // What ended while I was not looking (MS-212). Not a thing to
            // answer — a thing to be told, and then to clear.
            get noticeRows() { return this.swapRows.ended; },

            // Every conversation going on about one of my places, so a declined
            // row can say who has been asked without a second query.
            //
            // ⚠ THE LIVE ONES ONLY. An ended Trade is news, and news belongs in
            // the notices block; as a chip on the row it would read as somebody
            // still being asked.
            swapsOn(row) {
                return this.swapRows.live.filter(t =>
                    t.assignment &&
                    t.assignment.occurrenceId === row.occurrenceId &&
                    t.assignment.roleSlug === row.roleSlug);
            },

            // ⚠ CLEARING IS A WRITE, AND IT IS PER PERSON. Both people in a
            // dead Trade are usually being told the same thing, and one of them
            // dismissing it must not dismiss the other's — so it goes through a
            // callable rather than being forgotten in local state.
            async clearNotice(swap) {
                if (this.busy) return;
                this.busy = swap.id;
                try {
                    const call = firebase.functions()
                        .httpsCallable('clearTradeNotice');
                    await call({ tradeId: swap.id });
                    this.trades = this.trades.filter(t => t.id !== swap.id);
                } catch (e) {
                    this.say(swapError(e));
                } finally {
                    this.busy = null;
                }
            },

            invitesLeft(row) {
                return TradeView.invitesLeft(this.trades, {
                    occurrenceId: row.occurrenceId,
                    roleSlug: row.roleSlug,
                    slotId: row.slotId || null,
                }, this.today);
            },

            // ── Asking somebody ──────────────────────────────────────────────

            // The directory is read on first open, which can take a moment —
            // so the button says it is working rather than looking dead.
            async openAsk(row) {
                if (this.busy) return;
                this.busy = 'open:' + row.key;
                try {
                    await Promise.all([this.loadPeople(), this.loadInviteSeries(row)]);
                } finally {
                    this.busy = null;
                }
                this.asking = row;
                this.search = '';
            },

            search: '',
            nonServingOpts: null,
            // Each Event series a picker has been opened for. Who a Role needs
            // and its rules belong to the EVENT (Role Settings), so the picker
            // judges the Role as this series runs it — same as the server.
            inviteSeries: {},

            async loadInviteSeries(row) {
                const occ = this.inviteEvents[row.occurrenceId];
                const id = occ && occ.seriesId;
                if (!id || id in this.inviteSeries) return;
                let series = null;
                try {
                    const doc = await db.collection('events').doc(id).get();
                    series = doc.exists ? Object.assign({ id: doc.id }, doc.data()) : null;
                } catch (e) {
                    // The rules then come off the stored Role alone. The server
                    // judges the Event's version on the invite either way.
                    console.warn('Event series unavailable:', e);
                }
                this.inviteSeries = Object.assign({}, this.inviteSeries, { [id]: series });
            },

            // The Role and slot being handed on, as this Event runs them —
            // what the picker greys people out against. Null for a one-off.
            askingRole() {
                const row = this.asking;
                const occ = this.inviteEvents[row.occurrenceId] || null;
                const stored = window.RolesCore.roleBySlug(row.roleSlug, this.roleDefinitions);
                if (!stored) return { roleDef: null, slot: null };
                const roleDef = window.EventsCore.effectiveRole(
                    (occ && this.inviteSeries[occ.seriesId]) || null, stored);
                const slot = (roleDef && (roleDef.slots || [])
                    .find(sl => sl.id === (row.slotId || null))) || null;
                return { roleDef: roleDef, slot: slot };
            },

            get askable() {
                if (!this.asking) return [];
                const asked = TradeView.alreadyAsked(this.trades, {
                    occurrenceId: this.asking.occurrenceId,
                    roleSlug: this.asking.roleSlug,
                    slotId: this.asking.slotId || null,
                }, this.today);

                const term = (this.search || '').trim().toLowerCase();
                const role = this.askingRole();
                return TradeView.askableFrom(this.people, {
                    roleDef: role.roleDef,
                    slot: role.slot,
                    rank: this.rank,
                    hidingTags: this.hidingTags,
                    nonServing: this.nonServingOpts && this.nonServingOpts.nonServing,
                    groups: this.nonServingOpts && this.nonServingOpts.groups,
                    personId: this.personId,
                    alreadyAsked: asked,
                    occurrence: this.inviteEvents[this.asking.occurrenceId] ||
                        null,
                }).filter(p => !term ||
                    this.nameOf(p.id).toLowerCase().indexOf(term) !== -1)
                    .slice(0, 60);
            },

            // ⚠ SOMEBODY WITH NO ACCOUNT IS OFFERED ANYWAY, and warned about,
            // wherever they can be invited (a public Event, or one they are
            // already on). MS-249 texts exactly these people.
            unreachable(person) { return !person || !person.userId; },

            // What the picker says about somebody with no account (MS-249):
            // whether they will be texted, or need asking in person.
            reachLabel(person) { return TradeView.reachLabel(this.personById(person && person.id) || person); },

            async ask(person) {
                if (this.busy) return;
                if (!person) return;
                this.busy = 'ask:' + person.id;
                try {
                    const call = firebase.functions().httpsCallable('inviteToTrade');
                    await call({
                        occurrenceId: this.asking.occurrenceId,
                        roleSlug: this.asking.roleSlug,
                        slotId: this.asking.slotId || null,
                        oneOffId: this.asking.oneOffId || null,
                        counterpartyId: person.id,
                    });
                    await this.loadTrades();
                    // ⚠ NOT LAZILY. Every swap row names somebody — "Bob asked
                    // you" — so the directory is needed to draw the page, not
                    // just to open the picker. Loading it on first tap left
                    // every headline reading "Somebody asked you".
                    if (this.trades.length) await this.loadPeople();
                    this.say('Asked ' + this.nameOf(person.id) + '.');
                    if (this.invitesLeft(this.asking) <= 0) this.asking = null;
                } catch (e) {
                    this.say(swapError(e));
                } finally {
                    this.busy = null;
                }
            },

            // ── Answering an invitation ──────────────────────────────────────

            openReply(swap) {
                this.replying = swap;
                this.picked = [];
            },

            // What I could put up: my own answerable places, minus the one being
            // discussed. A place I have declined counts — nobody has taken it,
            // so it is still mine to hand over (see the Trade entry in
            // CONTEXT.md). Selecting from the same list the page is made of is the
            // fiddly bit — so it happens in its own sheet rather than by turning
            // the page itself into a set of checkboxes.
            get offerable() {
                return this.rows.filter(r =>
                    !r.isLiturgical &&
                    !(this.replying &&
                      r.occurrenceId === this.replying.assignment.occurrenceId &&
                      r.roleSlug === this.replying.assignment.roleSlug));
            },

            togglePick(row) {
                this.picked = this.picked.includes(row.key)
                    ? this.picked.filter(k => k !== row.key)
                    : this.picked.concat([row.key]);
            },

            refFor(row) {
                return {
                    occurrenceId: row.occurrenceId,
                    roleSlug: row.roleSlug,
                    slotId: row.slotId || null,
                    // Which one-off job — they share a slug and have no slot.
                    oneOffId: row.oneOffId || null,
                };
            },

            // ⚠ "JUST TAKE IT" IS ITS OWN BUTTON, not an empty selection. It
            // SETTLES THERE AND THEN — no waiting, no acceptance — and hiding an
            // instant, irreversible act behind "submit with nothing ticked" is a
            // trap. It reads as what it is.
            async sendOffer(swap, take) {
                if (this.busy) return;
                this.busy = take ? 'take' : 'offer';
                try {
                    const offered = take ? [] : this.offerable
                        .filter(r => this.picked.includes(r.key))
                        .map(r => this.refFor(r));

                    const call = firebase.functions().httpsCallable('offerTrade');
                    const res = await call({
                        tradeId: swap.id,
                        offered: offered,
                    });
                    this.replying = null;
                    await this.reload();
                    this.say(res.data && res.data.settled
                        ? 'Done — it is yours now.'
                        : 'Offered. They will pick one.');
                } catch (e) {
                    this.say(swapError(e));
                } finally {
                    this.busy = null;
                }
            },

            // ── Answering an offer ───────────────────────────────────────────

            openChoose(swap) {
                this.choosing = swap;
            },

            async take(swap, ref) {
                if (this.busy) return;
                this.busy = this.acceptKey(ref);
                try {
                    const call = firebase.functions().httpsCallable('acceptTrade');
                    await call({ tradeId: swap.id, chosen: ref });
                    this.choosing = null;
                    await this.reload();
                    this.say('Swapped. Both are confirmed.');
                } catch (e) {
                    this.say(swapError(e));
                } finally {
                    this.busy = null;
                }
            },

            // ── Saying no, and taking it back ────────────────────────────────

            async refuseSwap(swap) {
                await this.move('refuseTrade', swap, 'Told them no.');
            },

            async withdrawSwap(swap) {
                // Taking back a reply leaves their ask standing (trade-core).
                const reply = !swap.mine &&
                    swap.origin === window.TradeCore.ORIGINS.INVITATION;
                await this.move('withdrawTrade', swap, reply
                    ? 'Offer taken back. Their ask is still open to you.'
                    : 'Taken back.');
            },

            // What you put up, so an offer you are waiting on says what it
            // was. Role names, never slugs; dates read as dates.
            /** @param {*} swap @return {string} */
            offeredLine(swap) {
                const put = (swap && swap.offered) || [];
                if (!put.length) return '';
                return 'In return: ' + put.map((/** @type {*} */ a) =>
                    this.roleNameFor(a.roleSlug) + ' · ' + this.longDateOf(a.date))
                    .join(', ');
            },

            async move(name, swap, said) {
                if (this.busy) return;
                this.busy = swap.id;
                try {
                    const call = firebase.functions().httpsCallable(name);
                    await call({ tradeId: swap.id });
                    await this.loadTrades();
                    // ⚠ NOT LAZILY. Every swap row names somebody — "Bob asked
                    // you" — so the directory is needed to draw the page, not
                    // just to open the picker. Loading it on first tap left
                    // every headline reading "Somebody asked you".
                    if (this.trades.length) await this.loadPeople();
                    this.say(said);
                } catch (e) {
                    this.say(swapError(e));
                } finally {
                    this.busy = null;
                }
            },

            // ── Who can see it ───────────────────────────────────────────────

            async setReach(row, quiet) {
                if (this.busy) return;
                this.busy = 'reach:' + row.key;
                try {
                    const call = firebase.functions().httpsCallable('setCoverReach');
                    await call(Object.assign(this.refFor(row), { quiet: quiet }));
                    row.quiet = quiet;
                    this.say(quiet
                        ? 'Off the open list. Only people you ask can see it.'
                        : 'On the open list. Anybody who can help now sees it.');
                } catch (e) {
                    this.say(friendlyError(e));
                } finally {
                    this.busy = null;
                }
            },

            async reload() {
                await this.load();
            },

            // ── Answering ────────────────────────────────────────────────────
            //
            // Optimistic on the row, because the whole point is that saying yes
            // costs nothing — but reverted on failure, since the server is the
            // one that decides and a screen that lies about a rota is worse than
            // a slow one.

            async answer(row, state, quiet) {
                if (this.busy) return;
                const before = row.state;
                this.busy = row.key;
                this.setRowState(row.key, state);
                try {
                    const call = firebase.functions().httpsCallable('answerAssignment');
                    await call({
                        occurrenceId: row.occurrenceId,
                        roleSlug: row.roleSlug,
                        slotId: row.slotId || null,
                        oneOffId: row.oneOffId || null,
                        state: state,
                        quiet: quiet === true,
                    });
                    this.say(state === Core.STATES.CONFIRMED
                        ? 'Confirmed. Thank you.'
                        : quiet
                            ? 'Declined. Now ask somebody who could take it.'
                            : 'Declined. It is looking for cover.');
                } catch (e) {
                    this.setRowState(row.key, before);
                    this.say(friendlyError(e));
                } finally {
                    this.busy = null;
                }
            },

            setRowState(key, state) {
                this.rows = this.rows.map(r => (r.key === key
                    ? this.decorate(Object.assign({}, r, { state: state }))
                    : r));
            },

            confirm(row) { return this.answer(row, Core.STATES.CONFIRMED); },

            // ⚠ THE CHOICE IS ASKED AT THE MOMENT OF DECLINING, because that is
            // the only moment somebody is thinking about it. Asked later it is a
            // setting nobody visits; asked here it is the obvious next question:
            // "who should know?"
            //
            // On an Event that can reach nobody outside it, there is no choice
            // to make and none is offered — a dialog whose options do the same
            // thing teaches people to stop reading dialogs.
            decline(row) {
                if (this.coverable[row.occurrenceId] === false) {
                    return this.answer(row, Core.STATES.DECLINED, true);
                }
                this.declining = row;
            },

            async declineWith(row, quiet) {
                this.declining = null;
                await this.answer(row, Core.STATES.DECLINED, quiet);
            },

            // Changing your mind puts the row back among the unanswered, which
            // is the honest place for it: it is a thing wanting an answer again.
            // Change reopens the question, so the row leaves Scheduled for
            // Pending. Follow it there — left behind, it simply vanished.
            change(row) {
                this.setRowState(row.key, Core.STATES.PENDING);
                this.selectTab('pending');
            },

            say(message) {
                this.toast = message;
                setTimeout(() => { this.toast = ''; }, 3600);
            },
        };
    };
}());
