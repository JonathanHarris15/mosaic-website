// Calendar — every Event you're allowed to see (MS-153).
//
// The front door. Most people opening this are answering "what's coming up and
// am I in it", not administering — so the month grid answers "what's on", and
// the *Upcoming* card and the **Only mine** filter answer "am I in it"
// without hunting.
//
// Sundays appear here alongside everything else, but a Sunday chip is a
// CROSS-LINK, never an editor: the liturgy is still edited on the Services page,
// which is what keeps the printed booklet safe.
//
// ⚠ The queries live in events-store.js, and they are constrained there. An
// unconstrained visibility query does not return fewer rows — it errors
// outright, and the error looks exactly like "this church has no events".

(function () {
    'use strict';

    const Core = window.EventsOccurrenceCore;
    const Store = window.EventsStore;
    const View = window.CalendarView;

    const todayStr = () => window.DateUtils.todayStr();

    // Months drawn at once, and where the month on screen sits among them after
    // a re-centre. Five, so there is always one either side already drawn and
    // already loaded — a month you can slide to but not see the contents of is
    // the swap this replaced, one frame later.
    const RAIL_MONTHS = 5;
    const RAIL_CENTRE = 2;

    // How far a finger travels before it counts as a page turn, and how much
    // more sideways than up-and-down. Well past the browser's own tap slop, so
    // a swipe never also lands on the day it started on.
    const SWIPE_MIN = 45;
    const SWIPE_BIAS = 1.4;

    // How long a week takes to open, and it must be at least the 300ms the
    // transition on `.m-cal--open .m-cal__cell` runs for. Closing waits for it
    // before letting the grid go back to dividing the window equally — do that
    // on the same frame and the row snaps shut instead of closing.
    const OPEN_MS = 320;

    // Timers, where there may not be any. The component is loaded into a bare
    // context by the tests, so `setTimeout` is not a given — and an animation
    // nobody can see does not need one.
    const canTime = () => typeof setTimeout === 'function' && typeof clearTimeout === 'function';
    const stopTimer = id => { if (id && canTime()) clearTimeout(id); };

    // Run something once the browser has drawn what was just asked for.
    //
    // Two frames, not one: a frame callback runs BEFORE that frame is drawn, so
    // the first is still too early. Off a browser — in a test — there is nothing
    // to wait for and it simply runs.
    function afterPaint(fn) {
        if (typeof requestAnimationFrame !== 'function') return fn();
        requestAnimationFrame(() => requestAnimationFrame(fn));
    }

    // The phone's List or Grid, as this device last left it (MOS-41). Storage
    // can be missing or refuse (private mode, a test), and then it is the List.
    const PHONE_VIEW_KEY = 'mosaic.calendar.phoneView';
    function storedPhoneView() {
        try {
            return window.localStorage.getItem(PHONE_VIEW_KEY) === 'month' ? 'month' : 'list';
        } catch (e) {
            return 'list';
        }
    }
    /** @param {string} view */
    function rememberPhoneView(view) {
        try { window.localStorage.setItem(PHONE_VIEW_KEY, view); } catch (e) { /* kept for this visit only */ }
    }

    const monthOf = dateStr => String(dateStr).slice(0, 7);

    // First and last day of a month, as YYYY-MM-DD.
    function monthRange(month) {
        const [y, m] = month.split('-').map(Number);
        const last = new Date(y, m, 0).getDate();
        return { from: month + '-01', to: month + '-' + String(last).padStart(2, '0') };
    }

    // Whether an Event is ON at any point in a month — NOT whether it starts in
    // one. An Event that runs over several days is stored under its first day,
    // so a break beginning on 28 December is on for three days of January and
    // `monthOf(o.date)` would say January has never heard of it.
    function onInMonth(occurrence, month) {
        const range = monthRange(month);
        return Core.overlapsRange(occurrence, range.from, range.to);
    }

    function shiftMonth(month, by) {
        const [y, m] = month.split('-').map(Number);
        const d = new Date(y, m - 1 + by, 1);
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    }

    // How many months from a to b, signed. The rail's whole arithmetic.
    function monthsBetween(a, b) {
        const [ay, am] = String(a).split('-').map(Number);
        const [by, bm] = String(b).split('-').map(Number);
        return (by - ay) * 12 + (bm - am);
    }

    function monthLabel(month) {
        const [y, m] = month.split('-').map(Number);
        return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    }

    // Say what actually happened. Every one of these renders as an empty
    // calendar if you let it, and "this church has no events" is exactly what a
    // real failure looks like from the outside — which is how it ships
    // unnoticed. So each cause gets its own sentence.
    function describeLoadFailure(e) {
        const code = e && e.code;

        if (code === 'permission-denied') {
            return 'The calendar could not be read. This is a permissions problem, not an ' +
                'empty month — please tell an admin rather than assuming there is nothing on.';
        }
        // Firestore raises this while a composite index is still building, which
        // happens for a few minutes after a deploy. It fixes itself.
        if (code === 'failed-precondition') {
            return 'The calendar is still being set up — an index it needs is being built. ' +
                'That usually takes a minute or two, and then this will work.';
        }
        if (code === 'unavailable') {
            return 'The calendar could not be reached. Check your connection and try again.';
        }
        return 'The calendar could not be loaded just now.';
    }

    window.calendarPage = function calendarPage() {
        return {
            loading: true,
            error: '',
            retryable: false,

            // Who is looking. Both drive what the queries ask for, so a wrong
            // value here is an empty calendar, not a partial one.
            rank: null,
            personId: null,

            // 'month' | 'list'. On the phone 'month' is the Grid. The phone
            // starts on the List unless this device last chose the Grid —
            // the choice is a habit, so it is kept (MOS-41).
            view: window.MOSAIC_SHELL === 'mobile' ? storedPhoneView() : 'month',
            phone: window.MOSAIC_SHELL === 'mobile',
            onlyMine: false,
            month: monthOf(todayStr()),
            today: todayStr(),

            /** @type {Array<any>} */
            occurrences: [],
            // The Sundays' service records across the rail, for the liturgy
            // (MS-828): it is fields on these, not Assignments on the
            // occurrences, so "what am I down for" has to read both.
            services: /** @type {Array<any>} */ ([]),
            people: [],
            hiddenSeries: [],       // series unticked in the "Show" filters

            // ── The rail ────────────────────────────────────────────────────
            //
            // Five months laid out in one row with the month on screen a window
            // onto it, so paging SLIDES rather than swapping one grid for
            // another. The same rail the Away screen runs on, and for the same
            // reason: a person choosing a date across a month boundary needs to
            // see where they came from.
            //
            // ⚠ THE LOAD FOLLOWS THE RAIL, NOT THE MONTH. Every month on the
            // rail is drawn, so every month on the rail needs its events —
            // sliding to an empty grid that fills in a moment later is worse
            // than not sliding. One query covers all five, and the happy
            // consequence is that paging inside the rail needs no read at all.
            railAnchor: null,       // the month the rail starts on
            railShift: 0,           // how far it has slid, in pixels the browser measured
            railSnap: false,        // suppress the easing for one frame — see recentreRail
            loadedRange: { from: '', to: '' },
            swipe: null,            // where a finger went down, while it is still down

            // The Roles and their slots, so the grid can count the places still
            // to fill. Editors only — nobody else is shown that count, and
            // nobody else is allowed to read the definitions.
            roleDefinitions: [],

            // The day tapped in the phone's strip. Null means "today, or the
            // first of whichever month is up" — the strip always has a day
            // selected, because the list underneath it is that day.
            /** @type {?string} */
            focusDate: null,

            // ── A week opened out (desktop) ──────────────────────────────────
            //
            // Fitted, a day holds what its row holds and says how many more it
            // is carrying. Opening one opens the WEEK, because a cell cannot be
            // taller than its row — and once the row is taller, every day on it
            // shows everything rather than sitting beside empty space with
            // events still hidden.
            //
            // Keyed `YYYY-MM#n` so it survives the rail, which draws five
            // months at once. One week at a time. The phone has no month grid:
            // tapping a day on the strip already shows the whole of it.
            expandedWeek: null,

            // Which day's button opened it. The way out is the control you came
            // in by, in the place your eye and your mouse already are — one
            // collapse button, not seven.
            expandedFrom: null,

            // What the opened row is animating to, in pixels. A height has to
            // be a number at both ends for the growing to be something you can
            // watch rather than something that has already happened.
            openHeight: 0,
            closeTimer: null,

            // How tall a row came out, measured — what every other row is
            // pinned to while one is open, so the month does not redraw itself
            // around the week somebody asked to read.
            cellHeight: 0,

            // How many chips each day can actually show, per date, MEASURED.
            //
            // ⚠ NOT ARITHMETIC. The first try divided the row height by a chip
            // height, and a chip is not one height: a name that wraps to two
            // lines is half as tall again, and the day that gets cut is exactly
            // the crowded one the sum was supposed to protect. Empty means
            // "not measured yet", which is the state — everything drawn, the
            // browser clipping — that the measurement has to be taken in.
            fits: {},

            // "Only mine" and the series ticks, which used to be a toolbar
            // control and a permanent rail panel. Both are filters, so they are
            // one thing now, and one thing asked for about once a month is not
            // what a rail with room for two panels should spend the third on.
            filtersOpen: false,

            // The editor's warning box, opened out into its list.
            sortingOpen: false,
            sortingAt: { x: 0, y: 0 },

            // The List starts at this week. Whether the weeks before it are
            // unfolded.
            showEarlier: false,
            // The phone List's own fold, apart from the desktop's.
            phoneShowEarlier: false,

            // ── Loading ──────────────────────────────────────────────────────

            async init() {
                // Wait for auth to settle before querying: a query built with the
                // wrong rank either over-asks (and errors) or under-asks (and
                // quietly hides somebody's own commitments).
                this.rank = await this.resolveRank();
                // The grid first — it is the page. The Role definitions behind
                // the warnings follow on their own, so they cannot hold the
                // calendar up.
                this.railAnchor = shiftMonth(this.month, -RAIL_CENTRE);
                await this.load();
                // ⚠ THE RAIL DOES NOT START WHERE IT LOOKS LIKE IT SHOULD. This
                // month is the THIRD of the five drawn, so a rail left at zero
                // shows the month two back — the heading said August over a grid
                // of June, and nothing on the page contradicted it. Every other
                // way onto a month slides; opening the page has to as well.
                //
                // It waits for a drawn frame because until `loading` clears
                // there is no grid laid out to measure, and it goes through
                // `recentreRail` because arriving is not a move — the calendar
                // should be ON this month, not glide onto it from two months
                // back every time the page opens.
                afterPaint(() => { this.recentreRail(); this.remeasure(); });
                this.loadRoleDefinitions();
            },

            async resolveRank() {
                return new Promise(resolve => {
                    auth.onAuthStateChanged(async user => {
                        if (!user) { this.personId = null; return resolve(null); }

                        // In the phone app your rank was remembered when you
                        // signed in, so the page starts its real query now
                        // instead of spending a round trip re-asking Firestore
                        // something that changes about once a year. The web has
                        // no cache and takes the trip, exactly as before.
                        const Cache = window.MosaicLocalCache;
                        const known = Cache && Cache.readIdentity(user.uid);
                        if (known && (known.permissions || known.accountLevelId)) {
                            this.personId = known.personId || null;
                            this.account = {
                                accountLevelId: known.accountLevelId || null,
                                permissions: known.permissions || null,
                            };
                            return resolve(AccessCore.permissionLevelOf(this.account));
                        }

                        try {
                            const data = await getUserData(user.uid);
                            this.personId = (data && data.personId) || null;
                            const flags = AccessCore.pageFlags(data);
                            this.account = flags.account;
                            if (Cache) Cache.writeIdentity(user.uid, {
                                personId: this.personId,
                                permissionLevel: flags.currentPermissionLevel,
                                accountLevelId: flags.account.accountLevelId,
                                permissions: flags.account.permissions,
                            });
                            resolve(flags.currentPermissionLevel);
                        } catch (e) {
                            this.personId = null;
                            resolve('viewer');
                        }
                    });
                });
            },

            // ⚠ A QUIET LOAD DOES NOT TOUCH `loading`, AND THAT IS THE WHOLE
            // POINT OF THE FLAG. `loading` hides the entire page behind a
            // spinner, which is right the first time and wrong every time
            // after: the rail tops itself up as it grows, and every other press
            // was blanking the calendar mid-slide and putting it back. It read
            // as the page reloading itself for no reason.
            //
            // Quiet is safe here because what is on screen is already in hand.
            // The read is only fetching the months the rail has just grown
            // into, and nobody is looking at those yet.
            async load(options) {
                const quiet = !!(options && options.quiet);
                if (!quiet) this.loading = true;
                this.error = '';
                try {
                    // ⚠ STARTED HERE, AWAITED AT THE BOTTOM. The directory is
                    // what turns an id into "Bethany Croft" on a date that needs
                    // sorting, so the grid does need it — but it does not depend
                    // on a single thing the calendar read returns, and it used to
                    // wait for all of it anyway. That was a whole round trip
                    // (185–300ms on a phone) added to the end of every visit for
                    // a read that could have gone first.
                    //
                    // ⚠ NOT WHEN SIGNED OUT. A Calendar with no rank still
                    // draws (see `signedOut`), and since MS-197 the directory
                    // needs an account (ADR-0031) — so for a stranger this is a
                    // request that can only be refused, on a page that already
                    // knows nobody is there. Nothing on a signed-out Calendar
                    // renders a name anyway.
                    const directory = (this.people.length || !this.rank) ? null : this.loadPeople();

                    // The whole rail, not just the month on screen. See the
                    // note on `railAnchor`.
                    const range = this.railRange;
                    this.loadedRange = range;
                    const [rows, services] = await Promise.all([
                        Store.loadCalendar(db, {
                            rank: this.account || this.rank,
                            personId: this.personId,
                            from: range.from,
                            to: range.to,
                            // An editor is shown the places still to fill, and that
                            // cannot be answered from the occurrence document — so
                            // the dates from today on that already have somebody on
                            // them bring their rosters with them. Dates nobody is on
                            // need no read: every place on them is open already.
                            staffingFrom: this.isEditor ? this.today : null,
                        }),
                        this.loadServices(range),
                    ]);
                    this.services = services;
                    /** @type {Object<string, any>} */
                    const serviceOn = {};
                    services.forEach((/** @type {any} */ s) => { serviceOn[s.date] = s; });

                    // Each row is annotated once, here, so no template ever has
                    // to work out what kind of thing it is looking at.
                    this.occurrences = rows.map(o => Object.assign({}, o, {
                        isPast: o.date < this.today,
                        isSunday: o.seriesId === Core.SUNDAY_SERVICE_ID,
                        service: o.seriesId === Core.SUNDAY_SERVICE_ID ? (serviceOn[o.date] || null) : null,
                        mine: this.myRoleOn(o, o.seriesId === Core.SUNDAY_SERVICE_ID ? serviceOn[o.date] : null),
                        // Two flags, not one (MS-207). `needsAttention` still
                        // means "a place here is declined"; the split says
                        // whether that is the editor's to fill today or is
                        // already in front of the church.
                        //
                        // ⚠ EDITORS ONLY. It is a job, and a member cannot do
                        // it, the same as the places still to fill.
                        needsAttention: this.isEditor && Core.needsEditor(o),
                        outForCover: Core.outForCover(o),
                    }));

                    if (directory) await directory;
                } catch (e) {
                    console.error('Calendar load failed:', e);
                    this.error = describeLoadFailure(e);
                    // A building index fixes itself, so the page offers to try
                    // again rather than making somebody reload by hand.
                    this.retryable = !!(e && e.code === 'failed-precondition');
                    // A quiet read that fails keeps what it already had. The
                    // five months in hand are not wrong, they are just no longer
                    // growing — and emptying the calendar somebody is reading
                    // because the month after next could not be fetched would
                    // be a far worse answer than the sentence above.
                    if (!quiet) this.occurrences = [];
                } finally {
                    if (!quiet) this.loading = false;
                }
            },

            // Which Roles exist and how many places each one has. Without this
            // the grid cannot tell a date with nobody on it from a date that
            // needs nobody, so a viewer who is not an editor — who never sees
            // the count — never pays for the read.
            async loadRoleDefinitions() {
                // ⚠ EVERYONE, not just editors. A member never sees the
                // staffing tools these were loaded for, but they do see their
                // own card — and without the definitions it reads them their
                // Role's SLUG. `roles` is member-readable.
                try {
                    const snap = await db.collection('roles').get();
                    this.roleDefinitions = snap.docs.map(d => Object.assign({ id: d.id }, d.data()));
                } catch (e) {
                    this.roleDefinitions = [];
                    return;
                }
                // ⚠ THE EVENTS USUALLY GOT HERE FIRST. `init` draws the grid
                // before it asks for these, and each row's "you" was stamped at
                // load with no names to read, so it said the slug ("welcome").
                // Re-read it now that the names exist (MOS-41).
                this.occurrences = this.occurrences.map((/** @type {any} */ o) => o.mine && !o.mine.liturgical
                    ? Object.assign({}, o, { mine: this.myRoleOn(o, o.service) })
                    : o);
            },

            // ⚠ NOT WHEN THERE IS NOBODY TO BE "MINE". The records are only
            // read for the liturgy a Person holds, so a signed-out visitor, or
            // an account with no Person, pays for nothing. A failure leaves the
            // liturgy off rather than failing the Calendar: the month still
            // draws, it just knows less about you, which is how it read before.
            /** @param {{ from: string, to: string }} range @return {Promise<Array<any>>} */
            async loadServices(range) {
                if (!this.personId) return [];
                try {
                    return await Store.loadServices(db, range.from, range.to);
                } catch (e) {
                    console.warn('Calendar: the Sundays\' liturgy could not be read', e);
                    return [];
                }
            },

            async loadPeople() {
                try {
                    // The same `people` read the app warms at launch, so on a
                    // phone this is answered from the device.
                    const Cache = window.MosaicLocalCache;
                    const q = db.collection('people');
                    const snap = await (Cache ? Cache.read(q) : q.get());
                    this.people = snap.docs.map(d => ({ id: d.id, name: (d.data() || {}).name || '' }));
                } catch (e) {
                    this.people = [];
                }
            },

            // ── What the viewer is looking at ────────────────────────────────

            // The Role this person holds here, if any. Read off the event itself
            // rather than a parallel list, so "Only mine" can never disagree with
            // what the event says. On a Sunday that includes its liturgy
            // (MS-828), which lives on the service record rather than the
            // occurrence — an Assignment still wins the chip, since it is the
            // one with a state worth showing.
            /** @param {any} occurrence @param {any=} service */
            myRoleOn(occurrence, service) {
                if (!this.personId) return null;
                const mine = ((occurrence && occurrence.assignments) || [])
                    .find(a => a.personId === this.personId);
                if (!mine) return View.liturgicalRoleOn(service, this.personId);
                return {
                    label: mine.label || View.roleNameOf(mine.roleSlug, this.roleDefinitions),
                    state: mine.state || Core.STATES.PENDING,
                    stateLabel: Core.stateLabel(mine),
                    // The phone row speaks to you about your own place, so it
                    // takes the owner's word ("Unconfirmed", not "Pending").
                    ownStateLabel: Core.stateLabel(mine, { asOwner: true }),
                    tone: Core.stateTone(mine),
                };
            },

            // Everything loaded, filtered by what the Show ticks and Only mine
            // say. Spans the whole rail, so it is what the GRIDS are built from
            // — each one takes the dates it wants.
            get visible() {
                return this.occurrences.filter(o => {
                    if (this.onlyMine && !o.mine) return false;
                    if (o.seriesId && this.hiddenSeries.indexOf(o.seriesId) !== -1) return false;
                    return true;
                });
            },

            // ⚠ THE MONTH ON SCREEN, not everything in hand. Since the rail
            // load, `occurrences` holds five months — so anything that means
            // "this month" has to say so, or the list shows five of them and
            // "You in August" answers for the summer.
            get monthRows() {
                return this.visible.filter(o => onInMonth(o, this.month));
            },

            get cells() { return View.monthGrid(this.month, this.visible, this.today); },

            // ── The rail ─────────────────────────────────────────────────────

            get railRange() {
                const anchor = this.railAnchor || shiftMonth(this.month, -RAIL_CENTRE);
                return {
                    from: monthRange(anchor).from,
                    to: monthRange(shiftMonth(anchor, RAIL_MONTHS - 1)).to,
                };
            },

            // Every month drawn, each with its own grid. Built from `visible`,
            // which spans the whole rail, so a month waiting off to the side
            // already has its dots on it before you reach it.
            get railMonths() {
                const anchor = this.railAnchor || shiftMonth(this.month, -RAIL_CENTRE);
                const out = [];
                for (let i = 0; i < RAIL_MONTHS; i++) {
                    const month = shiftMonth(anchor, i);
                    out.push({
                        month: month,
                        label: monthLabel(month),
                        cells: View.monthGrid(month, this.visible, this.today),
                    });
                }
                return out;
            },

            get railIndex() {
                return monthsBetween(this.railAnchor || this.month, this.month);
            },

            // Whether a month is the one being looked at. Everything else on the
            // rail is drawn but inert, or a keyboard would tab through five
            // months of days nobody can see.
            onRail(index) { return index === this.railIndex; },

            // ⚠ THE TWO LAYOUTS BOTH CARRY A RAIL AND BOTH ARE ALWAYS IN THE
            // DOM — they are swapped by a CSS class, not by `x-if`. So they
            // cannot share a ref name: `$refs` keeps whichever registered last,
            // which was the desktop's, and inside a display:none block every
            // offset reads zero. The rail simply never moved.
            get rail() {
                return this.phone ? this.$refs.monthRail : this.$refs.monthRailWide;
            },

            get railStyle() {
                return 'transform: translateX(' + (-this.railShift) + 'px)';
            },

            // Slide so the month on screen sits at the left edge.
            //
            // ⚠ MEASURED OFF THE DOM. A month is a percentage of the container
            // wide; the one thing that knows what that is in pixels is the
            // browser, and a number worked out here would drift the moment the
            // window changed width. `offsetLeft` is a layout position, so a
            // transform does not move it and measuring mid-slide still answers.
            slideRail() {
                // Off Alpine there is nothing to schedule against and no layout
                // to read — the same reason `measureCell` gives up early.
                if (typeof this.$nextTick !== 'function') return;
                this.$nextTick(() => {
                    const rail = this.rail;
                    if (!rail) return;
                    // ⚠ A HIDDEN RAIL MEASURES ZERO, AND ZERO IS A REAL ANSWER
                    // — it is the first month on the rail, two months back from
                    // the one you are on. The arrows sit in the header row and
                    // work in List, where the grid is not drawn, so paging
                    // there used to leave the rail parked on the wrong month
                    // and you found out on switching to Month.
                    //
                    // So a rail that is not laid out is not measured. `setView`
                    // slides it the moment it appears.
                    if (!rail.offsetParent || !rail.offsetWidth) return;
                    const month = rail.querySelectorAll('[data-rail-month]')[this.railIndex];
                    if (!month) return;
                    this.railShift = month.offsetLeft;
                });
            },

            // Month and List. The grid is only laid out in Month, so this is
            // where the rail catches up with any paging done while it was away.
            setView(next) {
                this.view = next;
                if (this.phone) rememberPhoneView(next);
                // Leaving the grid closes whatever week was open on it: coming
                // back to a month with one row still hanging open is a state
                // nobody asked for and nothing on screen would explain.
                this.resetWeek();
                if (next === 'month') {
                    this.slideRail();
                    // The grid is only laid out in Month, so this is the first
                    // moment there is a row to measure.
                    this.remeasure();
                }
            },

            // Put the month on screen back in the middle of the rail, without
            // it appearing to move.
            //
            // ⚠ THE EASING HAS TO BE OFF FOR THIS. Re-anchoring shifts every
            // month along by two places, so the SAME month ends up at a
            // different offset — the picture is identical but the number is
            // not, and eased, the rail would glide sideways for no reason.
            // `railSnap` turns the transition off for exactly one frame.
            //
            // ⚠ AND THE FRAME HAS TO BE A REAL ONE. Turning the easing off and
            // on again inside microtasks does nothing at all: the browser only
            // decides what to animate when it comes to draw, and by then it has
            // seen the class arrive and leave and both moves collapse into one.
            // What it then eases is the sum — a step forward minus a re-anchor
            // of two months back, which is a step BACKWARDS. That was the rail
            // sliding the wrong way on every other press.
            //
            // So the release waits on two animation frames. The first paints
            // the re-anchored position with the easing off; the second is the
            // earliest moment the browser can be sure of having drawn it.
            //
            // It happens BEFORE the move that needs it rather than after the
            // one that caused it: there is nothing to wait for, no transition
            // to listen for, and nothing to go wrong if the easing was never
            // running because somebody asked for less movement.
            // `centreOn` is the month about to be moved TO, not the one on
            // screen: anchoring on where you are heading leaves two months
            // spare on both sides, so the rail re-centres every other press
            // rather than every one.
            recentreRail(centreOn) {
                this.railSnap = true;
                this.railAnchor = shiftMonth(centreOn || this.month, -RAIL_CENTRE);
                return new Promise(resolve => {
                    this.$nextTick(() => {
                        const rail = this.rail;
                        const month = rail && rail.offsetParent && rail.offsetWidth
                            && rail.querySelectorAll('[data-rail-month]')[this.railIndex];
                        if (month) this.railShift = month.offsetLeft;
                        afterPaint(() => {
                            this.railSnap = false;
                            resolve();
                        });
                    });
                });
            },

            // ── Swiping (MS-188's gesture, on the Calendar's grid) ───────────
            //
            // Decided on RELEASE rather than dragging the rail under the finger.
            // A drag fights the page's own vertical scroll for every pixel, and
            // a calendar that stutters up and down while you move it sideways is
            // worse than one that simply answers. Nothing is prevented, so a
            // vertical gesture scrolls the page exactly as before.
            swipeFrom(event) {
                const touch = event && event.changedTouches && event.changedTouches[0];
                this.swipe = touch ? { x: touch.clientX, y: touch.clientY } : null;
            },

            swipeTo(event) {
                const from = this.swipe;
                const touch = event && event.changedTouches && event.changedTouches[0];
                this.swipe = null;
                if (!from || !touch) return;

                const dx = touch.clientX - from.x;
                const dy = touch.clientY - from.y;
                if (Math.abs(dx) < SWIPE_MIN) return;
                if (Math.abs(dx) < Math.abs(dy) * SWIPE_BIAS) return;

                // Dragged left, the next month comes from the right — the way
                // the paper would move, not the way the finger went.
                return dx < 0 ? this.nextMonth() : this.prevMonth();
            },
            get groups() { return View.weekGroups(this.monthRows, this.today); },
            get monthLabel() { return monthLabel(this.month); },

            // Whether "Today" has anywhere to take you. A way back only earns
            // its place on the row once you have wandered off — on the phone it
            // is a third control fighting the month's name for the same inch.
            get awayFromToday() { return this.month !== monthOf(this.today); },

            // ── The right rail ───────────────────────────────────────────────

            // "You in {month}" reads the month on screen, and deliberately
            // ignores "Only mine" and the "Show" ticks. Those govern the grid —
            // a month's worth of series with counts beside them — and a serve of
            // your own is not something a display filter should be able to hide
            // from you. The Sundays' service records come with it, for the
            // liturgy you hold (MS-828).
            get myCommitments() {
                const month = monthRange(this.month);
                return View.myCommitments(
                    this.occurrences.filter(o => onInMonth(o, this.month)),
                    this.personId, this.roleDefinitions, {
                        services: this.services.filter((/** @type {any} */ s) => s.date >= month.from && s.date <= month.to),
                        today: this.today,
                    });
            },
            get mySentence() { return View.myCommitmentsSentence(this.myCommitments); },

            // ── Answering from the card ──────────────────────────────────────
            //
            // The same callable the Commitments page uses. It is here because
            // the commonest answer is a yes to something you were expecting,
            // and making somebody open a second screen to give it is the
            // switchboard problem in miniature.
            //
            // ⚠ THE TWO CONTROLS ARE IDENTICAL AND MUST STAY THAT WAY. At rail
            // width they are a tick and a cross rather than the page's full
            // pair, but they are the same size, the same border and the same
            // weight as each other. The moment yes is the prettier of the two
            // the card starts collecting agreements people cannot keep.
            answering: null,

            async answerCommitment(commitment, state) {
                if (this.answering) return;
                const id = [commitment.occurrenceId, commitment.roleSlug,
                    commitment.oneOffId || commitment.slotId || 'x'].join('__');
                const before = commitment.state;
                this.answering = id;
                this.applyAnswer(commitment, state);
                try {
                    const call = firebase.functions().httpsCallable('answerAssignment');
                    await call({
                        occurrenceId: commitment.occurrenceId,
                        roleSlug: commitment.roleSlug,
                        slotId: commitment.slotId || null,
                        oneOffId: commitment.oneOffId || null,
                        state: state,
                    });
                } catch (e) {
                    // The server decides. A card that keeps showing a yes it
                    // could not save is worse than one that flickers.
                    console.error('answerAssignment failed:', e);
                    this.applyAnswer(commitment, before);
                    this.error = (e && e.message) || 'That could not be saved.';
                } finally {
                    this.answering = null;
                }
            },

            // The card reads off `occurrences`, so the answer is written back
            // there rather than into the derived list — which is rebuilt from it.
            applyAnswer(commitment, state) {
                this.occurrences = this.occurrences.map(o => {
                    if (o.id !== commitment.occurrenceId) return o;
                    return Object.assign({}, o, {
                        assignments: (o.assignments || []).map(a => (
                            a.personId === this.personId &&
                            a.roleSlug === commitment.roleSlug &&
                            (a.slotId || null) === (commitment.slotId || null) &&
                            // Each one-off job is its own place (MS-818).
                            (a.oneOffId || null) === (commitment.oneOffId || null)
                                ? Object.assign({}, a, { state: state })
                                : a
                        )),
                    });
                });
            },

            // "You in August", and it means it. This block used to be an
            // Upcoming card at the top of the page reading its own window of
            // days — today through a fortnight, whatever the grid was showing —
            // and it was a separate query for that reason.
            //
            // It now answers for THE MONTH ON SCREEN, which is why it can be
            // read straight off the rows the grid already has. Two reads became
            // one, and the two can no longer disagree about the same Sunday.
            //
            // The old objection to this — that paging back to April changed
            // what you were down for — was really an objection to the card
            // sitting at the TOP of the page, where nothing said which month it
            // meant. Underneath the grid, with the month in its own heading, the
            // question and the answer are next to each other.
            //
            // `myCommitments` drops anything already past, so this month runs
            // from today and a month ahead runs whole — with no arithmetic here
            // to get that wrong.
            //
            // Desktop only since MOS-41: the phone has the banner instead. It
            // drops the year, which the toolbar on the same line carries.
            get myMonthShort() { return 'You in ' + this.monthLabel.split(' ')[0]; },

            // ── Needs sorting ────────────────────────────────────────────────
            //
            // A warning box in the toolbar for editors and above, gone when
            // there is nothing to sort, and opening onto the whole list.
            //
            // ⚠ EVERY MONTH IN HAND, AND NOT THROUGH THE "SHOW" FILTERS. A
            // problem in January is worth knowing about while looking at
            // December, and unticking a series must not make one disappear.
            get needsSorting() {
                if (!this.isEditor) return [];
                return View.needsSorting(this.occurrences, this.people, this.roleDefinitions);
            },

            get sortingLabel() {
                const n = this.needsSorting.length;
                return n + (n === 1 ? ' needs sorting' : ' need sorting');
            },

            // Two different questions, so two headings: somebody to find, and
            // something to answer about a day already gone.
            get sortingGroups() {
                return [
                    { kind: 'place', heading: 'Places that need someone', act: 'Find someone' },
                    { kind: 'served', heading: 'Did they serve?', act: 'Answer' },
                ].map(g => Object.assign({}, g, {
                    rows: this.needsSorting.filter((/** @type {any} */ r) => r.kind === g.kind),
                })).filter(g => g.rows.length);
            },

            // Hung off the button on a desktop, along the bottom on a phone.
            get sortingStyle() {
                return this.phone ? '' : 'left:' + this.sortingAt.x + 'px; top:' + this.sortingAt.y + 'px';
            },

            /** @param {any} event */
            toggleSorting(event) {
                if (this.sortingOpen) return this.closeSorting();
                const opener = event && event.currentTarget;
                if (opener && opener.getBoundingClientRect) {
                    const box = opener.getBoundingClientRect();
                    this.sortingAt = { x: box.left, y: box.bottom + 8 };
                }
                this.sortingOpen = true;
                const alpine = /** @type {any} */ (this);
                if (typeof alpine.$nextTick !== 'function') return;
                alpine.$nextTick(() => {
                    if (alpine.$refs.sortingClose) alpine.$refs.sortingClose.focus();
                });
            },

            closeSorting() { this.sortingOpen = false; },

            // Whether this date is one of the "Did they serve?" ones.
            /** @param {any} occurrence */
            asksIfServed(occurrence) {
                return this.needsSorting.some((/** @type {any} */ r) =>
                    r.kind === 'served' && r.occurrenceId === occurrence.id);
            },

            /** @param {any} row */
            openSortingRow(row) { this.open(this.occurrences.find((/** @type {any} */ o) => o.id === row.occurrenceId)); },

            // ── What an event says about itself ──────────────────────────────

            // Who is preaching, for a Sunday whose service record is in hand.
            /** @param {any} occurrence @return {string} */
            preacherOf(occurrence) {
                const service = occurrence && occurrence.service;
                if (!service) return '';
                const person = service.preacherId
                    && this.people.find((/** @type {any} */ p) => p.id === service.preacherId);
                if (person && person.name) return person.name;
                // A visiting speaker is typed in by hand and has no id.
                const typed = service.preacher;
                return (typeof typed === 'string' ? typed : (typed && typed.name)) || '';
            },

            // "10:00 am · Peter Vance", or the place when it is not a Sunday.
            // Day two onwards of a longer Event is named and nothing more.
            /** @param {any} occurrence @return {string} */
            chipWhen(occurrence) {
                if (!occurrence || occurrence.spanContinues) return '';
                if (Core.notHappening(occurrence)) return Core.movedNote(occurrence);
                return [View.formatTime(occurrence.time),
                    this.preacherOf(occurrence) || occurrence.location].filter(Boolean).join(' · ');
            },

            /** @param {any} occurrence @return {string} */
            listWhere(occurrence) {
                if (!occurrence || Core.notHappening(occurrence)) return '';
                return [occurrence.location, this.preacherOf(occurrence)].filter(Boolean).join(' · ');
            },

            // ── The List ─────────────────────────────────────────────────────
            //
            // It starts at this week, so nobody scrolls past a fortnight of
            // things that are over to reach Sunday. A month that is not this
            // one has no such place to start and is shown whole.
            get thisWeekStart() {
                const d = window.DateUtils.parseDateStr(this.today);
                d.setDate(d.getDate() - d.getDay());
                return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
                    '-' + String(d.getDate()).padStart(2, '0');
            },

            // ⚠ BY ITS LAST DAY. A half-term that began last week is still on.
            get earlierRows() {
                if (this.month !== monthOf(this.today)) return [];
                return this.monthRows.filter((/** @type {any} */ o) => (Core.endDateOf(o) || o.date) < this.thisWeekStart);
            },

            get listGroups() {
                /** @type {any[]} */
                const earlier = this.showEarlier ? [] : this.earlierRows;
                return View.weekGroups(this.monthRows.filter(o => earlier.indexOf(o) === -1), this.today)
                    .map((/** @type {any} */ g) => Object.assign({}, g, {
                        label: View.weekLabel(g.weekStart, this.today),
                    }));
            },

            get earlierLabel() {
                return (this.showEarlier ? 'Hide ' : 'Show ') + this.earlierRows.length +
                    ' earlier in ' + this.monthLabel.split(' ')[0];
            },

            // ── Places still to fill ─────────────────────────────────────────
            //
            // Editors only, and only on the days ahead. Somebody who cannot fill
            // a place is being told about weather; a place on a date already
            // gone cannot be filled by anybody.
            placesToFill(occurrence) {
                if (!this.isEditor) return 0;
                // Each series says what its own Roles need, so count against
                // that series' version of each (EventsCore.effectiveRole).
                const series = { roleSettings: occurrence.seriesRoleSettings };
                return View.openPlaces(occurrence, window.EventsCore.rolesFor(series, this.roleDefinitions));
            },

            placesToFillLabel(occurrence) {
                return View.placesToFillLabel(this.placesToFill(occurrence));
            },

            // ── The month, fitted to the window ──────────────────────────────
            //
            // The grid's rows divide whatever height is left after the header
            // and the toolbar, so the last week ends where the window does. You
            // scroll for more information, never to see the rest of what is
            // already on screen — half a week hanging below the fold is most of
            // why this page read as unfinished.
            //
            // ⚠ A DAY OPENED TAKES THE GRID OUT OF FIT. A cell showing six
            // things is not an equal share of the window, and the page has to
            // be allowed to scroll while one is open. Holding the grid at
            // window height and shrinking the other rows to pay for it would
            // redraw five days nobody was looking at, and push their chips
            // behind their own "more" line.
            // Which week a cell belongs to. The rail draws five months at once,
            // so the month has to be part of the key or the third week of
            // August and the third week of September are the same week.
            weekKey(month, index) { return month + '#' + Math.floor(index / 7); },

            isOpenWeek(month, index) {
                return !!this.expandedWeek && this.expandedWeek === this.weekKey(month, index);
            },

            get reducedMotion() {
                return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
                    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            },

            // ⚠ IT OPENS AT THE HEIGHT IT ALREADY HAD, then grows. Setting the
            // finished height straight away is not an animation with a fast
            // duration, it is no animation at all — the browser has nothing to
            // interpolate from because the row never had a number.
            //
            // And the target has to be MEASURED after the extra chips are in
            // the DOM, which is why it waits a drawn frame. `scrollHeight` on a
            // cell still clipped to the old height is the only honest answer to
            // "how tall would this be if you let it".
            // ⚠ AND THE PIN IS TAKEN NOW, NOT REMEMBERED FROM PAGE LOAD. This
            // used to measure only when it had no number at all, so whatever
            // the first frame after loading happened to say stood for the rest
            // of the visit — and that frame is taken before the display face
            // has arrived, while the toolbar is still a line taller than it
            // ends up. Every row was then pinned ten pixels under the height it
            // was actually drawn at, so opening one week dropped all five.
            // Nothing is open yet at this point, so the rows are still fitted
            // and the browser's answer is the one we want.
            openWeek(month, index, date) {
                this.measureCell();
                stopTimer(this.closeTimer);
                this.expandedWeek = this.weekKey(month, index);
                this.expandedFrom = date || null;
                this.openHeight = this.cellHeight;
                // ⚠ A DRAWN FRAME BETWEEN THE TWO HEIGHTS, OR THERE IS NO
                // ANIMATION. The browser decides what to animate when it comes
                // to draw; set both on one frame and it sees a single value and
                // has nothing to travel between. The page's scrollbar is
                // permanent, so nothing changes width in here and the height
                // measured now is the height the row will settle at.
                afterPaint(() => {
                    this.openHeight = this.openRowHeight() || this.cellHeight;
                });
            },

            openRowHeight() {
                const grid = this.$refs && this.$refs.monthRailWide;
                if (!grid || typeof grid.querySelectorAll !== 'function') return 0;
                const cells = grid.querySelectorAll('.m-cal__cell--expanded') || [];
                let tallest = 0;
                Array.prototype.forEach.call(cells, cell => {
                    if (!cell || typeof cell.scrollHeight !== 'number') return;
                    if (cell.scrollHeight > tallest) tallest = cell.scrollHeight;
                });
                return tallest;
            },

            toggleWeek(cell, month, index) {
                if (this.isOpenWeek(month, index)) return this.collapseWeek();
                this.openWeek(month, index, cell && cell.date);
            },

            // The button is on the day it was opened from, and on a day holding
            // events back. Seven collapse buttons across an opened row would be
            // seven ways to do one thing.
            showsToggle(cell, month, index) {
                if (this.isOpenWeek(month, index)) {
                    return !!cell && cell.date === this.expandedFrom;
                }
                return this.moreOn(cell, month, index) > 0;
            },

            chipsOn(cell, month, index) {
                const events = (cell && cell.events) || [];
                if (!cell) return events;
                // The open week shows everything; so does a day nobody has
                // measured yet, which is the state the measurement is taken in.
                if (this.isOpenWeek(month, index)) return events;
                const fit = this.fits[cell.date];
                if (fit === undefined || fit >= events.length) return events;
                // Always at least one. A day drawn completely blank because
                // nothing fits tells you less than a day drawn half.
                return events.slice(0, Math.max(1, fit));
            },

            // Never a silent truncation. A day that is not drawing everything
            // says how much it is holding back.
            moreOn(cell, month, index) {
                const events = (cell && cell.events) || [];
                if (!cell || this.isOpenWeek(month, index)) return 0;
                return Math.max(0, events.length - this.chipsOn(cell, month, index).length);
            },

            // Every cell is pinned to a number while a week is open: the others
            // to the height they already had, the opened one to what it is
            // growing towards. Only the opened row moves, and it moves visibly.
            cellStyle(month, index) {
                if (!this.expandedWeek || !this.cellHeight) return '';
                // ⚠ ONLY THE MONTH ON SCREEN. A row height belongs to the month
                // it was measured in, and the four others on the rail may span a
                // different number of weeks — pinning their cells to this
                // month's row would make their grids the wrong height and drag
                // the whole rail's box with them. They keep dividing their own
                // space, which is what they were already doing.
                if (month !== this.month) return '';
                const open = this.isOpenWeek(month, index);
                return 'height:' + ((open && this.openHeight) || this.cellHeight) + 'px';
            },

            // Shrink first, THEN let the grid go back to dividing the window.
            // Doing both on one frame gives the row nothing to travel between
            // and it snaps shut, which is the thing the animation exists to
            // stop happening in the other direction.
            collapseWeek() {
                if (!this.expandedWeek) return;
                this.openHeight = this.cellHeight;
                const settle = () => {
                    this.resetWeek();
                    // The rows have just re-clipped, so what fits has to be
                    // taken again — and taken with everything drawn.
                    this.remeasure();
                };
                stopTimer(this.closeTimer);
                // Nothing to watch — somebody asked for less movement, or there
                // is no browser to move anything. Either way, waiting for an
                // animation that is not running is just a delay.
                const animated = !this.reducedMotion
                    && typeof requestAnimationFrame === 'function' && canTime();
                if (!animated) return settle();
                this.closeTimer = setTimeout(settle, OPEN_MS);
            },

            // Closed with nothing to watch — the month is changing under it
            // anyway, so there is nothing for a shrinking row to mean.
            resetWeek() {
                stopTimer(this.closeTimer);
                this.expandedWeek = null;
                this.expandedFrom = null;
                this.openHeight = 0;
            },

            // What a click on a day means depends on what that day is doing.
            //
            // A day that is holding events back opens its week — that is the
            // whole affordance, and making somebody find a small word in the
            // corner to do it would be hiding the answer twice. Inside the open
            // week a click means nothing: you are reading it, and offering to
            // create an event under the thing somebody just asked to see more
            // of is the opposite of the answer. Only a day that is showing
            // everything, with nothing open, still means "new event".
            cellClick(cell, month, index, event) {
                if (!cell) return;
                if (this.isOpenWeek(month, index)) return;
                if (this.moreOn(cell, month, index)) return this.openWeek(month, index, cell.date);
                if (this.expandedWeek) return this.collapseWeek();
                this.openDayMenu(cell, event);
            },

            // ⚠ MEASURED, NOT WORKED OUT HERE. A row is a share of whatever is
            // left after everything above it, and the one thing that knows what
            // that is in pixels is the browser. A number computed here would
            // drift the moment the window changed size.
            //
            // ⚠ AND NOT WHILE A DAY IS OPEN. Out of fit the rows are as tall as
            // their contents, so measuring one would raise the cap for every
            // other cell and reflow the month around the day being read. The
            // cap freezes at what it was until the day closes.
            measureCell() {
                const grid = this.$refs && this.$refs.monthRailWide;
                // Off a browser there is nothing laid out to measure. Every day
                // then draws everything it has, which is the honest answer when
                // nobody can say what fits.
                if (!grid || typeof grid.querySelectorAll !== 'function') return;
                // A grid that is not laid out measures zero, and zero is a real
                // answer. The grid is only laid out in Month — same guard, same
                // reason, as `slideRail` and `measureCells`.
                if (!grid.offsetParent || !grid.offsetWidth) return;
                // ⚠ THE MONTH ON SCREEN, NOT THE FIRST ONE DRAWN. Five months
                // are laid out at once and they do not have the same number of
                // weeks — a month spanning six divides the same height into six
                // rows, one spanning five into five. Measuring whichever came
                // first pinned August's six rows to June's five-row height, so
                // every row on screen came out a fifth too tall, the grid
                // overflowed, and the "animation" was the whole month jumping
                // at once. Closing then snapped twice: once back to the wrong
                // height, once to the real one.
                //
                // Same mistake as keying a column on nth-child: position does
                // not tell you which thing you are holding.
                const months = grid.querySelectorAll('[data-rail-month]');
                const month = months && months[this.railIndex];
                if (!month || typeof month.querySelector !== 'function') return;
                const cell = month.querySelector('.m-cal__cell');
                if (!cell || !cell.offsetParent || !cell.offsetHeight) return;
                // ⚠ THE RECT, NOT `offsetHeight`. A row is a fifth of whatever
                // is left, so its real height has a fraction in it; the rounded
                // number is what the cell is pinned to when a week opens, and a
                // pin half a pixel off its own row is a visible twitch on every
                // row before the one being read has travelled anywhere.
                const rect = typeof cell.getBoundingClientRect === 'function'
                    ? cell.getBoundingClientRect() : null;
                this.cellHeight = (rect && rect.height) || cell.offsetHeight;
            },

            // ⚠ TAKEN WITH EVERYTHING DRAWN, WHICH IS WHY `remeasure` CLEARS
            // `fits` FIRST. Measured against days already trimmed, every day
            // reports that it fits perfectly and the trim never comes back off
            // — the month would quietly keep whatever it was cut to the first
            // time the window was that size.
            measureCells() {
                const grid = this.$refs && this.$refs.monthRailWide;
                if (!grid || typeof grid.querySelectorAll !== 'function') return;
                // ⚠ A GRID THAT IS NOT LAID OUT MEASURES ZERO, AND ZERO IS A
                // REAL ANSWER — it would record every day as fitting nothing.
                // The grid is only laid out in Month; `setView` measures the
                // moment it appears. Same guard, same reason, as `slideRail`.
                if (!grid.offsetParent || !grid.offsetWidth) return;
                const cells = grid.querySelectorAll('.m-cal__cell[data-date]') || [];
                const next = {};
                Array.prototype.forEach.call(cells, cell => {
                    // Off a browser these are stubs, not elements. Nothing can
                    // be measured, so nothing is claimed — every day draws what
                    // it has, which is the honest answer.
                    if (!cell || typeof cell.getAttribute !== 'function'
                        || typeof cell.getBoundingClientRect !== 'function') return;
                    const date = cell.getAttribute('data-date');
                    const chips = cell.querySelectorAll('.m-chip') || [];
                    if (!date || !chips.length || !cell.offsetHeight) return;
                    const floor = cell.getBoundingClientRect().bottom - 4;
                    let fit = 0;
                    for (let i = 0; i < chips.length; i++) {
                        // The first one that does not fit ENDS it. Counting the
                        // ones that happen to fit further down would draw a day
                        // with a hole in the middle of it.
                        if (chips[i].getBoundingClientRect().bottom > floor) break;
                        fit++;
                    }
                    next[date] = fit;
                });
                this.fits = next;
            },

            // Everything drawn, one frame, then measured. See `measureCells`.
            remeasure() {
                if (this.expandedWeek) return;
                this.fits = {};
                afterPaint(() => { this.measureCell(); this.measureCells(); });
            },

            // The window changed size. The rail is a pixel count off the old
            // width, so it is put back as well as the rows being measured.
            refit() {
                this.closeSorting();
                this.recentreRail();
                this.remeasure();
            },

            // A filter left on must never be invisible. The panel it used to
            // live in was always on screen; a disclosure is not, so the count
            // rides on the button that opens it.
            get activeFilters() {
                return this.hiddenSeries.length + (this.onlyMine ? 1 : 0);
            },

            // "You: Coffee", on every chip you are on that is taking place.
            showsYou(occurrence) {
                return !!(occurrence && occurrence.mine) && this.chipKind(occurrence) !== 'off';
            },

            // Somebody said no and the church has been asked. The system working,
            // so it is quiet, and it gives way to anything an editor must do.
            /** @param {any} occurrence */
            showsCover(occurrence) {
                return this.isEditor && !!(occurrence && occurrence.outForCover)
                    && ['declined', 'unfilled', 'off'].indexOf(this.chipKind(occurrence)) === -1;
            },

            // ── The phone ────────────────────────────────────────────────────
            //
            // The desktop grid is seven columns across 390px — about 50px a day,
            // which fits a number and nothing else. So the phone gets its own
            // month: a strip of dots, and the day you tapped underneath it.
            //
            // The two views share the card, so a phone never has a second copy
            // of a row to drift from the first. Month is the strip and the day
            // you tapped on it; List is the whole month grouped by week, and no
            // strip — a list is a list.

            get focusedDate() {
                if (this.focusDate) return this.focusDate;
                // Today, but only while today is in the month being shown —
                // otherwise the strip would highlight a day that is not on it.
                return monthOf(this.today) === this.month ? this.today : this.month + '-01';
            },

            get focusedEvents() {
                return this.monthRows.filter(o => o.date === this.focusedDate);
            },

            // ── The phone's List and Grid (MOS-41) ──────────────────────────

            // The seven days across the top of the List: the week the picked
            // day is in. Dots read the same as the Grid's.
            get phoneWeek() {
                return View.weekOf(this.focusedDate).map((/** @type {string} */ date) => ({
                    date: date,
                    day: this.dayNumber(date),
                    letter: this.weekdayShort(date).charAt(0),
                    label: View.weekdayName(date) + ' ' + View.formatDayMonth(date),
                    events: this.visible.filter((/** @type {any} */ o) => o.date <= date && (Core.endDateOf(o) || o.date) >= date),
                }));
            },

            // The List reads on from the picked day to the end of what is
            // loaded. The two weeks before it fold away under one line.
            get phoneEarlier() {
                const from = this.focusedDate;
                return View.dayGroups(
                    this.visible.filter((/** @type {any} */ o) => o.date < from),
                    window.DateUtils.addDays(from, -14), window.DateUtils.addDays(from, -1));
            },

            get phoneEarlierCount() {
                return this.phoneEarlier.reduce((/** @type {number} */ n, /** @type {any} */ g) => n + g.events.length, 0);
            },

            // One body for both phone views, so the card is written once: the
            // List is every day from the picked one on, the Grid is the
            // picked day alone.
            get phoneGroups() {
                if (this.view === 'month') {
                    /** @type {Array<any>} */
                    const events = this.focusedEvents;
                    return events.length ? [{ date: this.focusedDate, events: events }] : [];
                }
                const ahead = View.dayGroups(this.visible, this.focusedDate, this.loadedRange.to);
                return this.phoneShowEarlier ? this.phoneEarlier.concat(ahead) : ahead;
            },

            // "Wednesday 16 December" over a day of the phone list.
            /** @param {string} date */
            phoneDayLabel(date) {
                return View.weekdayName(date) + ' ' + View.formatDayMonth(date);
            },

            // Whether "Today" has anywhere to take you on the phone: a day or
            // a week counts as away, not only a month.
            get phoneAwayFromToday() { return this.focusedDate !== this.today; },

            // A day tapped on the List's strip. A day over the month line moves
            // the month with it, so the Grid and the arrows agree with the strip.
            /** @param {string} date */
            async pickDay(date) {
                if (!date) return;
                if (monthOf(date) !== this.month) await this.goToMonth(monthOf(date));
                this.focusDate = date;
                this.phoneShowEarlier = false;
            },

            // The List's ‹ ›: a week at a time, over month lines.
            /** @param {number} n */
            shiftWeek(n) {
                return this.pickDay(window.DateUtils.addDays(this.focusedDate, 7 * n));
            },

            // The Grid's named days: up to two events in their own colour, and
            // a count for the rest. A ~50px cell fits two names and no more.
            /** @param {any} cell */
            gridPills(cell) {
                return ((cell && cell.events) || []).slice(0, 2).map((/** @type {any} */ ev) => {
                    const colour = View.colourOf(ev);
                    return {
                        id: ev.id,
                        name: ev.spanContinues ? '' : (ev.name || ev.seriesName || 'Event'),
                        style: 'background:' + colour.tint + ';color:' + colour.bar,
                        off: this.chipKind(ev) === 'off',
                        mine: !!ev.mine,
                    };
                });
            },

            /** @param {any} cell */
            gridMore(cell) {
                const n = ((cell && cell.events) || []).length - 2;
                return n > 0 ? '+' + n : '';
            },

            // ⚠ FROM TODAY ON, OVER EVERYTHING LOADED — not the month on
            // screen. The banner is the one door to Your commitments, so it
            // must not go quiet because the answer you owe is next month. It
            // only knows the months the rail has loaded (two either side);
            // the Commitments page is where the whole year lives.
            get waitingOnYou() {
                const today = this.today;
                return View.waitingOnYou(View.myCommitments(
                    this.occurrences.filter((/** @type {any} */ o) => (Core.endDateOf(o) || o.date) >= today),
                    this.personId, this.roleDefinitions, {
                        services: this.services.filter((/** @type {any} */ s) => s.date >= today),
                        today: today,
                    }), today);
            },

            // The ONE thing about the event worth a line on a phone card,
            // loudest first. What is about YOU keeps its own line above this,
            // because that is a different question from how the date is doing.
            //
            // The card could stack five of these at once and read as a list of
            // alarms — and a card that is all alarm is a card nobody reads the
            // top line of. Needs sorting wins because it is the one somebody
            // would act on; out for cover is the system working, so it loses to
            // both of the others rather than sitting alongside them.
            phoneNotice(occurrence) {
                if (!occurrence) return '';
                if (occurrence.needsAttention) return 'sorting';
                if (this.placesToFill(occurrence)) return 'places';
                if (occurrence.outForCover) return 'cover';
                return '';
            },

            // An empty day and an empty month are different facts, and saying
            // "nothing on this month" over one quiet Tuesday would be wrong.
            get phoneEmptyLine() {
                return this.view === 'month' ? 'Nothing on this day.' : 'Nothing from this day on.';
            },

            async focusDay(cell) {
                if (!cell || !cell.date) return;
                // The strip's corners belong to the neighbouring months, which
                // are not loaded. Drawing "nothing on this day" for one of those
                // would be a lie rather than an empty day, so tapping it goes
                // there. goToMonth clears the focus, so it is set after.
                if (!cell.inMonth) await this.goToMonth(monthOf(cell.date));
                this.focusDate = cell.date;
            },

            // The dots under a day number. At most three: a fourth 5px dot in a
            // ~46px cell has nowhere to go, and the strip is a glance — the
            // count lives in the list underneath it.
            stripDots(cell) {
                return ((cell && cell.events) || []).slice(0, 3).map(ev => {
                    const kind = this.chipKind(ev);
                    // Same order as the chip, so the strip and the card can
                    // never disagree about what a day looks like.
                    if (kind === 'off') return 'var(--outline-variant)';
                    if (kind === 'declined') return View.ATTENTION_COLOUR;
                    if (kind === 'unfilled') return View.WARNING_COLOUR;
                    if (kind === 'mine') return 'var(--primary)';
                    return View.colourOf(ev).bar;
                });
            },

            // One row per series, with a count, for the "Show" filters.
            get seriesFilters() {
                const counts = new Map();
                this.occurrences.filter(o => onInMonth(o, this.month)).forEach(o => {
                    const key = o.seriesId || o.id;
                    const name = o.name || o.seriesName || 'Event';
                    if (!counts.has(key)) counts.set(key, { id: key, name: name, count: 0 });
                    counts.get(key).count++;
                });
                return Array.from(counts.values()).sort((a, b) => a.name.localeCompare(b.name));
            },

            toggleSeries(seriesId) {
                const at = this.hiddenSeries.indexOf(seriesId);
                if (at === -1) this.hiddenSeries.push(seriesId);
                else this.hiddenSeries.splice(at, 1);
            },

            isShown(seriesId) { return this.hiddenSeries.indexOf(seriesId) === -1; },

            // ── Navigation ───────────────────────────────────────────────────

            // Moving a month is a SLIDE ALONG THE RAIL when the month is one
            // already drawn, and only then a read. Five months are in hand, so
            // most presses cost nothing at all — which is the second thing the
            // rail bought, after the animation.
            //
            // A month off the rail entirely — "Today" from six months away, or a
            // corner date tapped in a neighbouring month — cannot be slid to,
            // because there is nothing between here and there to slide past. It
            // rebuilds around the target and lands.
            async goToMonth(month) {
                if (month === this.month) return;

                const jump = Math.abs(monthsBetween(this.month, month)) > 1;

                // A day tapped in July means nothing in August, and leaving it
                // set would highlight a day the strip is no longer showing. The
                // same goes for a day left open on the grid.
                this.focusDate = null;
                this.resetWeek();
                // A month spanning six weeks has shorter rows than one spanning
                // five, so what a day can hold changes with the month.
                this.remeasure();

                if (jump) {
                    this.month = month;
                    await this.recentreRail();
                    // Loud: this one lands on a month nothing has been read for,
                    // so there really is nothing to show until it arrives.
                    await this.load();
                    return;
                }

                // Keep one month spare on the side we are heading for, so the
                // one being slid to is drawn AND loaded before it appears.
                const at = monthsBetween(this.railAnchor || month, month);
                if (at < 1 || at > RAIL_MONTHS - 2) await this.recentreRail(month);

                this.month = month;
                this.slideRail();

                // The read is only for the months the rail has just grown into.
                // What is on screen is already in hand, so nothing waits on it.
                const have = this.railRange;
                if (have.from !== this.loadedRange.from || have.to !== this.loadedRange.to) {
                    await this.load({ quiet: true });
                }
            },
            prevMonth() { return this.goToMonth(shiftMonth(this.month, -1)); },
            nextMonth() { return this.goToMonth(shiftMonth(this.month, 1)); },
            // ⚠ CLEARS THE PICKED DAY EVEN WITHOUT A MONTH TO MOVE. On the
            // phone you can wander a week or a day off today inside the same
            // month, and goToMonth returns early for the month you are on.
            async goToToday() {
                await this.goToMonth(monthOf(todayStr()));
                this.focusDate = null;
                this.phoneShowEarlier = false;
            },

            // ── Creating something on a day you clicked ──────────────────────
            //
            // The grid is where you already are when you decide something needs
            // to go on a date, so the date comes from the click. Making somebody
            // go to "New event" and then type the day they just pointed at is a
            // step for nothing.

            dayMenu: null,
            // Overridable so the size and the edges can be tested without a
            // browser; in a browser both come from the window.
            viewport: null,

            get menuBox() {
                const v = this.viewport || {
                    width: window.innerWidth || 1024,
                    height: window.innerHeight || 768,
                };
                return { width: 236, height: 46, viewport: v };
            },

            openDayMenu(cell, event) {
                // Not offered to somebody who would only be refused on the next
                // screen. A menu that leads nowhere is worse than no menu.
                if (!this.canCreate || !cell || !cell.date) return;

                const box = this.menuBox;
                const pad = 8;
                this.dayMenu = {
                    date: cell.date,
                    width: box.width,
                    height: box.height,
                    // Clamped back inside, or a click near the bottom-right
                    // renders the menu where nobody can reach it.
                    x: Math.max(pad, Math.min(
                        (event && event.clientX) || 0, box.viewport.width - box.width - pad)),
                    y: Math.max(pad, Math.min(
                        (event && event.clientY) || 0, box.viewport.height - box.height - pad)),
                };
            },

            closeDayMenu() { this.dayMenu = null; },

            // The date travels in the link, so the form opens already on it.
            newEventHref(date) {
                return 'calendar-event.html?new=1&date=' + encodeURIComponent(date);
            },

            // EVERY chip opens the same page, Sundays included.
            //
            // This used to send a Sunday straight to the Order of Service editor,
            // on the grounds that a Sunday's liturgy is a different model with a
            // different surface. That reasoning was about the LITURGY, and the
            // Event page now sets it too (MS-831) — through the same writer,
            // onto the same fields the booklet prints, so the booklet is as
            // safe as it ever was.
            //
            // What it got wrong was the click. A Sunday now carries Servant Roles
            // like any other date — welcome team, sound desk — and sending the
            // chip to the liturgy meant the one date with the MOST people on it
            // was the only one you could not open to see who they were. The Event
            // page carries a link to the order of service, so the liturgy is one
            // step away rather than the only thing there.
            open(occurrence) {
                if (!occurrence) return;
                window.location.href = 'calendar-event.html?id=' +
                    encodeURIComponent(occurrence.id);
            },

            get isEditor() {
                return AccessCore.writesAsEditor(this.account || this.rank);
            },

            get canCreate() { return this.isEditor; },

            // Nobody is signed in — which is NOT the same as an empty month, and
            // the difference is invisible unless the page says it.
            //
            // A signed-out Calendar still draws: the Sunday Service is fetched by
            // id regardless of who is asking, while every other Event is filtered
            // by the rungs your rank may see. So it renders as a church that
            // holds a service on Sunday and does nothing else all week — which is
            // exactly what somebody's own church looks like to them after their
            // session quietly lapses.
            get signedOut() { return !this.loading && !this.rank; },

            get signInHref() {
                return window.MOSAIC_SHELL === 'mobile' ? 'mobile.html#/login' : 'login.html';
            },

            // ── Display passthroughs ─────────────────────────────────────────

            initials(name) { return View.initials(name); },
            formatTime(t) { return View.formatTime(t); },
            // "23–27 November" for an Event that runs over several days, empty
            // for one that does not — so a template can show it unconditionally.
            spanSentence(ev) { return View.spanSentence(ev); },
            spanDayLabel(ev) { return View.spanDayLabel(ev); },
            // "15 Jul" — short enough to sit inside a rail sentence on one line.
            formatDayMonthShort(dateStr) {
                return window.DateUtils.parseDateStr(dateStr)
                    .toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
            },
            dayNumber(dateStr) { return window.DateUtils.parseDateStr(dateStr).getDate(); },
            // No `monthShort` any more. It stamped the month onto a row that
            // had run past the end of this one, which the old Upcoming window
            // usually did. Every row now belongs to the month in the heading.
            weekdayShort(dateStr) {
                return window.DateUtils.parseDateStr(dateStr)
                    .toLocaleDateString('en-GB', { weekday: 'short' });
            },
            personName(personId) {
                const p = this.people.find(x => x.id === personId);
                return (p && p.name) || 'Someone';
            },

            // The chip's left bar. This is where a chosen colour actually lands.
            //
            // Needs-sorting OVERRIDES it, always. That red is the end of an
            // escalation that runs through four surfaces, and it has to keep
            // meaning one thing — so a chosen colour decorates the calendar
            // without ever being able to shout, or to stop something else
            // shouting.
            chipBar(occurrence) {
                // A date nothing is happening on has nothing to chase, so it
                // never shouts — a red chip for a gathering that was called off
                // sends somebody looking for a problem that no longer exists.
                if (Core.notHappening(occurrence)) return View.colourOf(occurrence).bar;
                if (occurrence && occurrence.needsAttention) return View.ATTENTION_COLOUR;
                return View.colourOf(occurrence).bar;
            },

            // "Moved to 15 August", not just "not happening". Somebody looking at
            // the first Sunday needs to know where the gathering went, or they
            // turn up to an empty hall.
            movedNote(occurrence) { return Core.movedNote(occurrence); },

            // The chip's colour family, so the template does not branch on four
            // things at once.
            //
            // In order of how loud each one is. `unfilled` sits under the red
            // and over everything else: a date still short of people is the
            // editor's job for the week, but somebody having said no is the one
            // that cannot wait. Being in it yourself is neither — and the "you"
            // dot reads off `mine` rather than off this, so an amber chip you
            // are serving on still says so.
            chipKind(occurrence) {
                // Skipped or moved away. First, because everything below it
                // describes a gathering that is taking place.
                if (Core.notHappening(occurrence)) return 'off';
                if (occurrence.needsAttention) return 'declined';
                if (this.placesToFill(occurrence)) return 'unfilled';
                if (occurrence.mine) return 'mine';
                if (occurrence.isSunday) return 'sunday';
                return 'other';
            },
        };
    };
})();
