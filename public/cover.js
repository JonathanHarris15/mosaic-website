// Needing Somebody — the cover list (MS-20, MS-206, ADR-0030).
//
// Every Assignment currently needing a taker, soonest first, and a way to take
// one. `cover-store.js` reads the list; `cover-core.js` decides whether you may
// take a given place; this renders what they say and decides nothing.
//
// ⚠ ONLY WHAT YOU CAN TAKE IS LISTED (ADR-0030 §2, as amended). A place you
// cannot take — the Role wants a woman, the team would lose its only one, you
// are already serving that morning — is left off the rows. The headline still
// counts every open place, so the list does not understate what the church
// needs; it just stops showing you doors that would not open.
//
// ⚠ THE SERVER JUDGES THE LIST. Whether a place breaks a Role's rules can turn
// on who ELSE is on the team, and a member may not read anybody else's roster
// row (ADR-0018 §5). So `judgeCoverList` judges every place with the whole
// roster in view — the same verdict `takeAssignment` acts on — and names who is
// asking. If that call fails the page falls back to what it can see for itself
// (the rung, your tags, your own Away); Take still re-checks everything, so a
// place the fallback let through is refused there, plainly.

(function () {
    'use strict';

    const Cover = window.CoverCore;
    const Store = window.CoverStore;

    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'];
    const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday',
        'Friday', 'Saturday'];

    // A year ahead — the same reach the Commitments page uses, because somebody
    // down for Christmas in August should be able to offer it.
    function addYear(date) {
        const p = String(date).split('-').map(Number);
        return (p[0] + 1) + '-' + String(p[1]).padStart(2, '0') + '-' +
            String(p[2]).padStart(2, '0');
    }

    // One Assignment, as a string. Ticking a box needs an identity and a
    // commitment row carries no id of its own — it IS these fields, and a
    // one-off job's own id is one of them (they share a slug, have no slot).
    function keyOf(row) {
        return [row.occurrenceId, row.roleSlug, row.oneOffId || row.slotId || ''].join('|');
    }

    function todayStr() {
        const d = new Date();
        return d.getFullYear() + '-' +
            String(d.getMonth() + 1).padStart(2, '0') + '-' +
            String(d.getDate()).padStart(2, '0');
    }

    const partsOf = s => new Date(s + 'T12:00:00');

    // How far off it is, in the words somebody would actually use. Urgency is
    // carried here rather than by colouring the row, so a list sorted
    // soonest-first does not also shout at its own top.
    function whenOf(date, today) {
        const days = Math.round((partsOf(date) - partsOf(today)) / 86400000);
        if (days <= 0) return 'today';
        if (days === 1) return 'tomorrow';
        if (days <= 13) return 'in ' + days + ' days';
        if (days <= 60) return 'in ' + Math.round(days / 7) + ' weeks';
        return 'in ' + Math.round(days / 30) + ' months';
    }

    function friendlyError(e) {
        const code = (e && e.code) || '';
        if (code === 'functions/aborted') {
            return 'Somebody got there first — it has left the list.';
        }
        if (code === 'functions/failed-precondition') {
            return (e && e.message) || 'That one is not yours to take.';
        }
        if (code === 'functions/not-found') return 'That place has gone.';
        return 'Something went wrong. Try again in a moment.';
    }

    window.coverPage = function coverPage() {
        return {
            loading: true,
            error: '',
            taking: null,
            toast: '',
            // The Away confirmation. Your own Away never refuses you — it warns
            // (ADR-0030 §3) — so this asks rather than blocks.
            confirming: null,

            rank: null,
            personId: null,
            account: /** @type {object|null} */ (null),
            person: null,
            today: todayStr(),

            busyOffering: false,

            // Every open place you can see, judged; `takeable` is the ones listed.
            rows: [],
            roleDefinitions: [],
            seriesById: {},
            awayStretches: [],

            // ── Offering instead of taking (MS-190) ──────────────────────────
            //
            // The other door out of this list. "Anybody else may offer off the
            // cover list uninvited" is the model's own sentence, and until now
            // the list only knew how to hand a place over outright — so the one
            // thing a member could not do from here was the thing Trades exist
            // for: I will take yours if you take one of mine.
            //
            // ⚠ An uninvited offer MUST name something. Asking nothing in
            // return is a take, and Take is right there, faster, and involves
            // nobody else — so the button stays off until something is picked
            // rather than quietly settling.
            offering: null,
            mine: [],
            picked: [],

            async init() {
                this.rank = await this.resolveRank();
                await this.load();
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
                try {
                    const [entries] = await Promise.all([
                        Store.loadCoverList(db, { rank: this.rank, from: this.today }),
                        this.loadRoleDefinitions(),
                        this.loadMe(),
                        this.loadMine(),
                    ]);
                    const [judged] = await Promise.all([
                        this.judge(entries),
                        this.loadSeries(entries),
                    ]);
                    this.rows = entries
                        .map((/** @type {*} */ e) => this.decorate(e, judged && judged[e.id]))
                        // Judged and found gone — sorted since the list was read.
                        .filter((/** @type {*} */ r) => !(judged && !judged[r.id]));
                } catch (e) {
                    console.error('Cover list load failed:', e);
                    this.error = friendlyError(e);
                } finally {
                    this.loading = false;
                }
            },

            // The server's verdict on every place, by cover id, with who is
            // asking. Null when it could not be had — the page then judges what
            // it can see for itself.
            /**
             * @param {Array<*>} entries the cover entries read
             * @returns {Promise<?Record<string, *>>} verdicts by cover id
             */
            async judge(entries) {
                if (!this.personId || !(entries || []).length) return null;
                try {
                    const call = firebase.functions().httpsCallable('judgeCoverList');
                    const res = await call({ coverIds: entries.map(e => e.id) });
                    /** @type {Record<string, *>} */
                    const byId = {};
                    /** @type {Array<*>} */
                    const verdicts = (res && res.data && res.data.verdicts) || [];
                    verdicts.forEach(v => { byId[v.id] = v; });
                    return byId;
                } catch (e) {
                    console.error('Could not judge the cover list:', e);
                    return null;
                }
            },

            async loadRoleDefinitions() {
                try {
                    const snap = await db.collection('roles').get();
                    this.roleDefinitions = snap.docs.map(d =>
                        Object.assign({ id: d.id }, d.data()));
                } catch (e) {
                    this.roleDefinitions = [];
                }
            },

            async loadMe() {
                if (!this.personId) return;
                try {
                    const [me, away] = await Promise.all([
                        db.collection('people').doc(this.personId).get(),
                        db.collection('people').doc(this.personId)
                            .collection('away').get(),
                    ]);
                    this.person = me.exists
                        ? Object.assign({ id: me.id }, me.data()) : null;
                    this.awayStretches = away.docs.map(d => d.data());
                } catch (e) {
                    this.person = null;
                    this.awayStretches = [];
                }
            },

            // Who a Role needs and who may fill it belong to the Event that runs
            // it, so each place is judged against its own series' version of
            // the Role. Best-effort: a series this viewer cannot read leaves
            // that Role as stored, which is what every place read before.
            async loadSeries(entries) {
                const ids = [...new Set((entries || []).map(e => e.seriesId).filter(Boolean))];
                const found = await Promise.all(ids.map(id =>
                    db.collection('events').doc(id).get()
                        .then(doc => (doc.exists ? Object.assign({ id: doc.id }, doc.data()) : null))
                        .catch(() => null)));
                const byId = {};
                found.forEach(s => { if (s) byId[s.id] = s; });
                this.seriesById = byId;
            },

            /**
             * @param {*} entry a cover entry
             * @param {*} [judged] the server's verdict on it, when it gave one
             */
            decorate(entry, judged) {
                const dt = partsOf(entry.date);
                const def = window.EventsCore.effectiveRole(
                    this.seriesById[entry.seriesId] || null,
                    window.RolesCore.roleBySlug(entry.roleSlug, this.roleDefinitions));
                const slot = (def && (def.slots || [])
                    .find(s => s.id === entry.slotId)) || null;

                // The entry carries its own stamped rung, which is all `canSee`
                // needs — the occurrence itself is not read here, and may not be
                // readable at all.
                const occurrence = {
                    id: entry.occurrenceId,
                    seriesId: entry.seriesId,
                    date: entry.date,
                    visibility: entry.visibility,
                    participantIds: [],
                };

                const isAway = window.AwayCore &&
                    window.AwayCore.isAwayOn(this.awayStretches, entry.date);

                const verdict = judged || (this.person ? Cover.verdictFor({
                    rank: this.rank,
                    person: this.person,
                    occurrence: occurrence,
                    roleSlug: entry.roleSlug,
                    roleDef: def,
                    slot: slot,
                    context: {
                        people: [this.person],
                        awayPersonIds: isAway ? [this.personId] : [],
                        // Not known here — only reached when the server could
                        // not judge the list. Take checks these with the full
                        // roster.
                        assigned: [], assignedElsewhere: [],
                        relationships: [], groups: [],
                    },
                }) : { permitted: false, reason: 'notVisible', warning: null });

                return Object.assign({}, entry, {
                    key: entry.id,
                    roleName: (def && def.name) || entry.roleName || entry.roleSlug,
                    // What the job is (MS-222). ⚠ THE LIST WHERE IT MATTERS
                    // MOST: everywhere else somebody is reading about a place
                    // they already hold, and here they are deciding whether to
                    // take one. "What is it?" is the question, and the answer
                    // used to be a name and a date.
                    description: window.RolesCore.descriptionOf(def),
                    dayNum: String(dt.getDate()).padStart(2, '0'),
                    mon: MONTHS[dt.getMonth()].slice(0, 3).toUpperCase(),
                    weekday: DAYS[dt.getDay()],
                    when: whenOf(entry.date, this.today),
                    soon: Math.round((dt - partsOf(this.today)) / 86400000) <= 9,
                    // Who declined it and is asking for somebody to step in.
                    askerName: (judged && judged.askerName) || null,
                    permitted: verdict.permitted === true,
                    warning: verdict.warning || null,
                });
            },

            get takeable() { return this.rows.filter(r => r.permitted); },
            get takeableCount() { return this.takeable.length; },
            get isEmpty() { return !this.loading && !this.rows.length; },
            // Places are open, but none is one you may take.
            get noneForYou() {
                return !this.loading && this.rows.length > 0 && !this.takeableCount;
            },
            get headline() {
                const n = this.rows.length;
                if (!n) return '';
                return n + (n === 1 ? ' place needs' : ' places need') + ' somebody. ' +
                    'You can take ' + this.takeableCount + ' of them.';
            },

            // ── Taking one ───────────────────────────────────────────────────

            take(row) {
                if (this.taking) return;
                // Your own Away asks rather than refuses. Overruling what you
                // said about your own life is changing your mind, not the app
                // disbelieving you — but you should be told you are doing it.
                if (row.warning === 'away') { this.confirming = row; return; }
                return this.commit(row);
            },

            async commit(row) {
                this.confirming = null;
                this.taking = row.key;
                try {
                    const call = firebase.functions().httpsCallable('takeAssignment');
                    await call({
                        occurrenceId: row.occurrenceId,
                        roleSlug: row.roleSlug,
                        slotId: row.slotId || null,
                        oneOffId: row.oneOffId || null,
                    });
                    // It leaves the list because it is no longer needing anybody.
                    this.rows = this.rows.filter(r => r.key !== row.key);
                    this.say('Taken, and confirmed — ' + row.roleName +
                        ', ' + row.dayNum + ' ' + row.mon + '.');
                } catch (e) {
                    // Losing the race is an answer, not a failure. The row goes,
                    // because somebody else really is standing in it now.
                    if ((e && e.code) === 'functions/aborted') {
                        this.rows = this.rows.filter(r => r.key !== row.key);
                    }
                    this.say(friendlyError(e));
                } finally {
                    this.taking = null;
                }
            },

            // What I could put up: my own places ahead, built by the same
            // module the Commitments page builds its list from, so the two can
            // never come to different conclusions about what I am down for.
            //
            // Liturgical places are left out — they are set in the order of
            // service and are not mine to hand over.
            async loadMine() {
                if (!this.personId) return;
                try {
                    const from = this.today;
                    const to = addYear(this.today);
                    const occurrences = await window.EventsStore.loadCalendar(db, {
                        from: from, to: to, rank: this.rank, personId: this.personId,
                    });
                    // ⚠ `services: []` on purpose, so no liturgical place is
                    // in the list. Those are set in the order of service and
                    // are not anybody's to hand over.
                    //
                    // ⚠ A PLACE I HAVE DECLINED STAYS IN. Nobody has taken it,
                    // so it is still mine to hand over, and two people who are
                    // each stuck can swap and both walk away fine: I cannot do
                    // the 21st but can do your 14th, you the other way round.
                    // It arrives confirmed, because its new holder chose it.
                    this.mine = window.CommitmentsCore.commitmentsFor({
                        personId: this.personId,
                        occurrences: occurrences,
                        services: [],
                        today: this.today,
                    })
                        .map(r => {
                            const dt = partsOf(r.date);
                            const def = window.RolesCore.roleBySlug(
                                r.roleSlug, this.roleDefinitions);
                            return Object.assign({}, r, {
                                key: keyOf(r),
                                isDeclined: r.state === 'declined',
                                roleName: (def && def.name) || r.label || r.roleSlug,
                                description: window.RolesCore.descriptionOf(def),
                                longDate: DAYS[dt.getDay()] + ' ' + dt.getDate() + ' ' +
                                    MONTHS[dt.getMonth()],
                            });
                        });
                } catch (e) {
                    console.error('Could not read your own dates:', e);
                    this.mine = [];
                }
            },

            // Everything of mine except the place being offered against — you
            // cannot put up the very thing you are asking for.
            get offerable() {
                if (!this.offering) return [];
                return this.mine.filter(r => !(
                    r.occurrenceId === this.offering.occurrenceId &&
                    r.roleSlug === this.offering.roleSlug
                ));
            },

            openOffer(row) {
                this.offering = row;
                this.picked = [];
            },

            togglePick(row) {
                const key = row.key;
                this.picked = this.picked.includes(key)
                    ? this.picked.filter(k => k !== key)
                    : this.picked.concat([key]);
            },

            async sendOffer() {
                if (!this.offering || this.busyOffering || !this.picked.length) return;
                this.busyOffering = true;
                const row = this.offering;
                try {
                    const offered = this.offerable
                        .filter(r => this.picked.includes(r.key))
                        .map(r => ({
                            occurrenceId: r.occurrenceId,
                            roleSlug: r.roleSlug,
                            slotId: r.slotId || null,
                            oneOffId: r.oneOffId || null,
                        }));

                    const call = firebase.functions().httpsCallable('offerTrade');
                    await call({
                        occurrenceId: row.occurrenceId,
                        roleSlug: row.roleSlug,
                        slotId: row.slotId || null,
                        oneOffId: row.oneOffId || null,
                        offered: offered,
                    });
                    this.offering = null;
                    this.picked = [];
                    // ⚠ THE ROW STAYS. Nothing is reserved while an offer sits
                    // — the place still needs somebody, and somebody else may
                    // still take it outright. Removing it would tell the reader
                    // it was settled when it is not.
                    this.say('Offered. They will say yes or no — you will see it on your Commitments.');
                } catch (e) {
                    this.say(friendlyError(e));
                } finally {
                    this.busyOffering = false;
                }
            },

            say(message) {
                this.toast = message;
                setTimeout(() => { this.toast = ''; }, 3600);
            },
        };
    };
}());
