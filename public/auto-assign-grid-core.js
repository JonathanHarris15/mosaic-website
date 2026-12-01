// Auto-assign Grid Core — turning a draft into the thing on screen (MS-179).
//
// The draft that `auto-assign-core` returns is shaped for the SOLVE: a list of
// dates, each holding a flat list of filled seats and a flat list of gaps. The
// screen needs the transpose of that — Roles down the side, dates across the
// top, and every place present whether or not anybody is in it.
//
// ⚠ AN EMPTY PLACE HAS TO EXIST IN THE GRID. The solve returns gaps in a list
// beside the seats, so a naive render of `seats` draws a Role needing three
// people as a cell with two cards and no hint that a third was ever wanted.
// Rebuilding each cell from the Role's OWN slots — then hanging whoever the
// solve seated onto them — is what makes an unfilled place visible, which is
// the entire point of drafting ahead rather than discovering it on a Sunday.
//
// ── Three kinds of row, and why ──────────────────────────────────────────────
//
//   Liturgy      at the top, one row per liturgical Role (MS-831). Its
//                places take a dragged card like any other, but what fills
//                them is the Service's own fields, never a seat (ADR-0018
//                §2) — and nothing drafts them: the solve is never handed a
//                liturgical Role. Shown because holding one of those jobs is
//                WHY somebody is missing from every row below. Read-only for
//                an editor who cannot change the order of service. Folded,
//                they become the one line of names the older read-only row
//                was (`liturgy`).
//   Managed      the body. One row per Role the series carries.
//   One-off      below a divider. A one-off belongs to exactly one date, so its
//                row is fillable in one column and not-applicable in the rest.
//                Never auto-filled — the solve has no definition to reason
//                about, so it never sees them.
//
// ── What this module refuses to know ─────────────────────────────────────────
//
// Names, wording, and every number that came out of the serve log. Load,
// recency and warnings all arrive as injected lookups, the same way the solve
// does elsewhere in this feature. It arranges; it does not judge and it does
// not phrase.
//
// Loaded as a classic <script> (window.AutoAssignGridCore) and exported for Node.

(function (global) {
    'use strict';

    // Two letters at most, from the first and last word of the name. A stand-in
    // until real photographs land, so the card's shape never changes when they
    // do.
    function initialsOf(/** @type {any} */ name) {
        const words = String(name || '').trim().split(/\s+/).filter(Boolean);
        if (!words.length) return '?';
        const first = words[0][0];
        const last = words.length > 1 ? words[words.length - 1][0] : '';
        return (first + last).toUpperCase();
    }

    // How long since this person last held THIS Role, in occurrences.
    //
    // `recency` is capped at the window by fairness-core, and a person who has
    // never held the Role reads the same as one who held it before the window
    // opened — deliberately, and the wording has to be honest about that rather
    // than claiming a precise number it does not have.
    function recencyLabel(/** @type {any} */ recency, /** @type {any} */ windowSize) {
        if (recency === null || recency === undefined) return '';
        if (recency <= 0) return 'Last time';
        if (windowSize && recency >= windowSize) return 'Not this season';
        return recency + ' ago';
    }

    const slotsOf = (/** @type {any} */ role) => (role && Array.isArray(role.slots) ? role.slots : []);

    // ── One person, on one place ─────────────────────────────────────────────

    function cardFor(/** @type {any} */ seat, /** @type {any} */ o, /** @type {any} */ date, /** @type {any} */ roleSlug) {
        const personId = seat.personId;
        const name = o.nameOf(personId);
        const load = o.loadAt(date, personId);
        const budget = o.windowSize;
        const warning = o.warningAt(date, roleSlug, seat.slotId);

        // The seat carries its own recency when the solve placed it. A HELD
        // seat does not — the search fills in around those and never scores
        // them — so the lookup is what stops a hand-made pick from being the
        // one card on the grid with no history on it.
        const recency = (seat.recency === null || seat.recency === undefined)
            ? o.recencyAt(date, roleSlug, personId)
            : seat.recency;

        return {
            personId: personId,
            name: name,
            initials: initialsOf(name),
            load: load,
            budget: budget,
            // Over budget is a fact about the SEASON, not about this place, so
            // it is on the card in every cell that person appears in.
            spent: budget > 0 && load >= budget,
            recency: recency,
            recencyLabel: recencyLabel(recency, budget),
            held: !!seat.held,
            state: seat.state || null,
            // They said no, and nobody has taken it yet — so it is still theirs,
            // and the editor may put somebody else in it (CONTEXT: Cover).
            declined: seat.state === 'declined',
            warning: warning
                ? o.reasonText(warning, { date: date, roleSlug: roleSlug, slotId: seat.slotId })
                : null,
        };
    }

    // ── One Role's cell, on one date ─────────────────────────────────────────

    function cellFor(/** @type {any} */ role, /** @type {any} */ day, /** @type {any} */ o) {
        const date = day.date;
        const seated = {};
        (day.seats || []).forEach((/** @type {any} */ seat) => {
            if (seat && seat.roleSlug === role.slug) seated[seat.slotId] = seat;
        });
        const gaps = {};
        (day.gaps || []).forEach((/** @type {any} */ gap) => {
            if (gap && gap.roleSlug === role.slug) gaps[gap.slotId] = gap;
        });

        const places = slotsOf(role).map((/** @type {any} */ slot) => {
            const seat = seated[slot.id];
            const gap = gaps[slot.id];
            return {
                roleSlug: role.slug,
                slotId: slot.id,
                filled: !!seat,
                card: seat ? cardFor(seat, o, date, role.slug) : null,
                // Only when the solve TRIED and could not. A place left empty
                // on a date the editor asked to be left alone was never
                // attempted, and inventing a reason for it would be a lie.
                // The reason belongs to the SLOT that could not be filled, so
                // the slot goes with it — "this place needs a woman" cannot be
                // phrased from the reason alone.
                reason: (!seat && gap && gap.detail)
                    ? o.reasonText(gap.detail, {
                        date: date, roleSlug: role.slug, slotId: slot.id,
                    })
                    : null,
            };
        });

        return { date: date, skipped: !!day.skipped, applicable: true, places: places };
    }

    // ── The rows ─────────────────────────────────────────────────────────────

    function liturgyRow(/** @type {any} */ o) {
        const cells = o.dates.map((/** @type {any} */ day) => ({
            date: day.date,
            skipped: !!day.skipped,
            applicable: true,
            holders: (o.liturgicalAt(day.date) || [])
                .filter((/** @type {any} */ h) => h && h.personId)
                .map((/** @type {any} */ h) => ({
                    personId: h.personId,
                    name: o.nameOf(h.personId),
                    initials: initialsOf(o.nameOf(h.personId)),
                    roleSlug: h.roleSlug || null,
                    roleName: h.roleSlug ? o.roleNameOf(h.roleSlug) : '',
                })),
        }));

        return {
            kind: 'liturgy',
            key: 'liturgy',
            name: 'Liturgy',
            readOnly: true,
            allowsAnotherRole: false,
            cells: cells,
            // Nothing to draw if the series has no liturgy at all — a midweek
            // Event has no preacher, and an empty read-only row is furniture.
            occupied: cells.some((/** @type {any} */ cell) => cell.holders.length > 0),
        };
    }

    // ── The liturgy, one row per Role (MS-831) ───────────────────────────────

    const LITURGY_ORDER = ['service_leader', 'preacher', 'worship_leader', 'worship_helper', 'prayer'];

    // A liturgical place's identity on the grid — unique per date, and never
    // a Servant slot id.
    function liturgySlotId(/** @type {any} */ p) {
        if (p.roleSlug === 'prayer') return 'liturgy:prayer:' + p.key;
        if (p.roleSlug === 'worship_helper') return 'liturgy:worship_helper:' + p.index;
        return 'liturgy:' + p.roleSlug;
    }

    function liturgyPlace(/** @type {any} */ p, /** @type {any} */ o, /** @type {any} */ date) {
        const place = {
            roleSlug: p.roleSlug,
            slotId: liturgySlotId(p),
            liturgy: true,
            key: p.key || null,
            index: (typeof p.index === 'number') ? p.index : null,
            label: p.label || '',
            filled: !!(p.personId || p.name),
            card: null,
            reason: null,
        };
        if (p.personId) {
            place.card = cardFor({
                personId: p.personId, slotId: place.slotId, held: false, state: null, recency: null,
            }, o, date, p.roleSlug);
            // The double-booking Warning (MS-830), not a Servant rule.
            place.card.warning = o.liturgyWarningAt ? (o.liturgyWarningAt(date, place, p.personId) || null) : null;
        } else if (p.name) {
            // A name typed into the order of service with nobody behind it —
            // a visiting speaker. Shown, but there is nobody to drag.
            place.card = {
                personId: null, name: p.name, initials: initialsOf(p.name), typed: true,
                load: 0, budget: o.windowSize, spent: false, recency: null, recencyLabel: '',
                held: false, state: null, warning: null,
            };
        }
        return place;
    }

    function liturgyRows(/** @type {any} */ o) {
        const editable = o.liturgyEditable === true;
        const byDate = o.dates.map((/** @type {any} */ day) => o.liturgyPlacesAt(day.date) || null);

        return LITURGY_ORDER.map(slug => {
            const cells = o.dates.map((/** @type {any} */ day, /** @type {any} */ i) => {
                const all = byDate[i];
                const mine = (all || []).filter((/** @type {any} */ p) => p.roleSlug === slug);
                const places = mine.map((/** @type {any} */ p) => liturgyPlace(p, o, day.date));
                // Music Helpers can always take one more.
                if (all && editable && slug === 'worship_helper') {
                    places.push(liturgyPlace({ roleSlug: slug, index: mine.length }, o, day.date));
                }
                return {
                    date: day.date,
                    skipped: !!day.skipped,
                    // A Sunday whose order has no prayer has no prayer place.
                    applicable: !!all && (slug !== 'prayer' || places.length > 0),
                    places: places,
                };
            });
            return {
                kind: 'liturgy',
                key: 'liturgy:' + slug,
                slug: slug,
                name: o.roleNameOf(slug),
                readOnly: !editable,
                allowsAnotherRole: false,
                placeCount: null,
                cells: cells,
            };
        }).filter(row => row.slug !== 'prayer' || row.cells.some((/** @type {any} */ cell) => cell.applicable));
    }

    function roleRows(/** @type {any} */ o) {
        return (o.roles || []).map((/** @type {any} */ role) => ({
            kind: 'role',
            key: 'role:' + role.slug,
            slug: role.slug,
            name: o.roleNameOf(role.slug),
            readOnly: false,
            // Marked on the row header so the same face appearing twice in one
            // column reads as allowed rather than as a bug.
            allowsAnotherRole: role.allowsAnotherRole === true,
            placeCount: slotsOf(role).length,
            cells: o.dates.map((/** @type {any} */ day) => cellFor(role, day, o)),
        }));
    }

    // A one-off Role belongs to exactly ONE date. Its row is fillable there and
    // reads as not-applicable everywhere else — rather than being left blank,
    // which would look like an empty place somebody forgot to fill.
    function oneOffRows(/** @type {any} */ o) {
        const rows = [];

        o.dates.forEach((/** @type {any} */ day) => {
            (o.oneOffsAt(day.date) || []).forEach((/** @type {any} */ job) => {
                if (!job || !job.id) return;
                const people = (o.oneOffPeopleAt(day.date) || [])
                    .filter((/** @type {any} */ a) => a && a.oneOffId === job.id && a.personId);

                rows.push({
                    kind: 'oneOff',
                    key: 'oneOff:' + day.date + ':' + job.id,
                    id: job.id,
                    date: day.date,
                    slug: job.id,
                    name: job.label || 'One-off job',
                    readOnly: false,
                    allowsAnotherRole: job.allowsAnotherRole === true,
                    // No fixed count: an open-ended list the editor adds to.
                    placeCount: null,
                    cells: o.dates.map((/** @type {any} */ other) => ({
                        date: other.date,
                        skipped: !!other.skipped,
                        applicable: other.date === day.date,
                        places: other.date === day.date
                            ? people.map((/** @type {any} */ a) => ({
                                roleSlug: job.id,
                                slotId: null,
                                oneOffId: job.id,
                                filled: true,
                                card: cardFor({
                                    personId: a.personId,
                                    slotId: null,
                                    held: true,
                                    state: a.state || null,
                                    recency: null,
                                }, o, day.date, job.id),
                                reason: null,
                            }))
                            : [],
                    })),
                });
            });
        });

        return rows;
    }

    // ── The range strip ──────────────────────────────────────────────────────
    //
    // One tick per date, each carrying three counts. This is what buys back the
    // overview the rich cards cost: the cards are worth reading and only four
    // or five dates fit at once, so without this the editor cannot tell whether
    // the trouble is on the date in front of them or six columns away.

    function columns(/** @type {any} */ o, /** @type {any} */ rows) {
        return o.dates.map((/** @type {any} */ day, /** @type {any} */ index) => {
            let empty = 0;
            let problems = 0;
            // Its own count: not empty (somebody holds it) and not a problem
            // (accepting with it standing is a real answer), but worth seeing
            // from six columns away.
            let declined = 0;
            const spent = {};

            rows.forEach((/** @type {any} */ row) => {
                // A liturgy place is not a Servant place: an empty one is not
                // counted, and its holder is not tired. But a WARNING on it —
                // somebody in the pulpit on a Sunday they said they are away,
                // or double-booked — is a problem the editor has to look at
                // before accepting, like any other (Dec 2026).
                if (row.kind === 'liturgy') {
                    const lit = row.cells[index];
                    ((lit && lit.places) || []).forEach((/** @type {any} */ place) => {
                        if (place.filled && place.card && place.card.warning) problems++;
                    });
                    return;
                }
                const cell = row.cells[index];
                if (!cell || !cell.applicable) return;
                cell.places.forEach((/** @type {any} */ place) => {
                    if (!place.filled) { empty++; return; }
                    if (place.card.declined) declined++;
                    if (place.card.warning) problems++;
                    if (place.card.spent) spent[place.card.personId] = true;
                });
            });

            return {
                date: day.date,
                index: index,
                label: o.labelOf(day.date),
                skipped: !!day.skipped,
                empty: empty,
                // Counted per PERSON, not per place: somebody over budget who
                // is down for two jobs is one tired person, not two.
                spent: Object.keys(spent).length,
                problems: problems,
                declined: declined,
            };
        });
    }

    function gridFrom(/** @type {any} */ options) {
        const o = options || {};
        if (!Array.isArray(o.dates)) {
            throw new Error('AutoAssignGridCore needs options.dates — the drafted days.');
        }

        const liturgy = liturgyRow(o);
        const liturgical = o.liturgyPlacesAt ? liturgyRows(o) : [];
        const managed = roleRows(o);
        const oneOffs = oneOffRows(o);
        const top = liturgical.length ? liturgical : (liturgy.occupied ? [liturgy] : []);
        const rows = top.concat(managed, oneOffs);

        return {
            rows: rows,
            liturgy: liturgy,
            liturgyRows: liturgical,
            roleRows: managed,
            oneOffRows: oneOffs,
            columns: columns(o, rows),
        };
    }

    // ── Scrolling by dragging to the edge ────────────────────────────────────
    //
    // A drag holds the pointer captive, so the editor cannot reach for the
    // scrollbar or the range strip with the hand that is already full. Without
    // this, moving somebody from the first date to the last means dropping them
    // somewhere in between, scrolling, and picking them up again.
    //
    // ⚠ THE RECT IS THE BOX THE GRID CAN ACTUALLY MOVE IN, which is neither the
    // scrolling element nor the box you see it through. The scroller is taller
    // than the clip — that is how its own horizontal scrollbar is hidden — so
    // its bottom edge is 18px below the screen where no pointer can reach. And
    // the clip's top-left corner is under the frozen Role column and date
    // header, so an edge there means hovering the one part of the grid that
    // never moves. The caller passes what is left after both.
    //
    // Speed ramps with how close to the edge you are, rather than switching on:
    // one speed is either too slow to cross a long range or too fast to stop on
    // a column. Zero outside the box entirely, so hovering the panel or the
    // displaced rail does not drive the grid.

    const EDGE_ZONE = 56;       // px from the edge where it starts to pull
    const EDGE_MAX = 22;        // px per frame at the very edge

    function axisPull(/** @type {any} */ at, /** @type {any} */ low, /** @type {any} */ high, /** @type {any} */ zone, /** @type {any} */ max) {
        if (at < low || at > high) return 0;
        if (high - low <= zone * 2) return 0;   // no room to have edges at all
        if (at < low + zone) return -Math.ceil(((low + zone - at) / zone) * max);
        if (at > high - zone) return Math.ceil(((at - (high - zone)) / zone) * max);
        return 0;
    }

    function edgeScroll(/** @type {any} */ rect, /** @type {any} */ point, /** @type {any} */ options) {
        if (!rect || !point) return { x: 0, y: 0 };
        const o = options || {};
        const zone = o.zone || EDGE_ZONE;
        const max = o.max || EDGE_MAX;

        return {
            x: axisPull(point.x, rect.left, rect.right, zone, max),
            y: axisPull(point.y, rect.top, rect.bottom, zone, max),
        };
    }

    const AutoAssignGridCore = {
        // words
        initialsOf,
        recencyLabel,
        // the grid
        gridFrom,
        // dragging to the edge
        EDGE_ZONE,
        EDGE_MAX,
        edgeScroll,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = AutoAssignGridCore;
    }
    if (global) {
        global.AutoAssignGridCore = AutoAssignGridCore;
    }
})(typeof window !== 'undefined' ? window : null);
