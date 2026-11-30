// Auto-assign Edit Core — moving people around a draft (MS-180).
//
// The solve produces a starting point; this is what the editor does to it. A
// draft is proposed, not committed, so every move here is a change to an
// in-memory object and nothing else — no Assignment moves until accept.
//
// ── Why displacing is a first-class outcome ──────────────────────────────────
//
// Dropping somebody onto an occupied place is the common case, not the edge
// one: the editor knows who they want and is not going to clear the place
// first. So the person already there has to GO somewhere, and quietly deleting
// them is the failure — they were on the rota a second ago, and if they vanish
// the editor has to reconstruct from memory who they just lost.
//
// They go to the displaced rail, still attached to their date, waiting to be
// put back. An emptied place and a displaced person are different things and
// both have to be visible.
//
// ── Swapping, and why it is not the app deciding ─────────────────────────────
//
// This module used to refuse to swap at all, on the grounds that sending the
// turned-out person to the dragged card's old place was a choice the editor
// had not made. That was right about the danger and wrong about the fix: the
// commonest edit on a rota is "these two should trade", and doing it as two
// displaces means passing through a state where both places are empty and both
// people are on the rail.
//
// So both outcomes exist and NEITHER is automatic — the screen offers the swap,
// shows what it would look like, and the editor can hold the card still to turn
// it into a displace instead. The app proposes; it never picks.
//
// A swap is refused, not corrected, when it would leave somebody holding two
// places in the same Role on one date. The caller displaces instead.
//
// ── What a hand-placed seat is ───────────────────────────────────────────────
//
// Not held, and not in any state. `held` means "this was already on the
// calendar when we started"; a seat the editor just made was not. And moving
// somebody who had CONFIRMED one Role into a different one does not carry
// their yes across — they never agreed to the new job (ADR-0018 §5).
//
// ── Liturgy (MS-831) ────────────────────────────────────────────────────────
//
// On a Sunday the draft also holds who is in that Sunday's liturgical Roles —
// Service Leader, Preacher, Music Leader, Music Helpers, Prayer — as
// `draft.liturgyRoles[date]`: `{ was, now }`, the Sunday as it stood when the
// draft opened and as the editor has left it. A liturgical place is dragged
// onto exactly like a Servant one, but it is NEVER a seat: it is the Service's
// own fields, and accepting sends the difference to them, not an Assignment
// (ADR-0018 §2). A place says it is liturgy with `liturgy: true`, plus the
// `key` (prayer) or `index` (helper) EventsOccurrenceCore reads.
//
// A Sunday whose service record could not be read is `unread`: its liturgy is
// unknown, not empty, so it offers no liturgical places and sends nothing.
//
// Loaded as a classic <script> (window.AutoAssignEditCore) and exported for Node.

(function (global) {
    'use strict';

    const Occ = (typeof require !== 'undefined' && typeof module !== 'undefined' && module.exports)
        ? require('./events-occurrence-core.js')
        : global.EventsOccurrenceCore;

    const keyOf = (/** @type {any} */ place) => String(place.roleSlug) + '|' + String(place.slotId);

    // ── The draft's liturgy ──────────────────────────────────────────────────

    const HELPER = 'worship_helper';
    const NOBODY = Object.freeze({ id: null, name: '' });

    function liturgyAt(/** @type {any} */ draft, /** @type {any} */ date) {
        const entry = ((draft && draft.liturgyRoles) || {})[date];
        return (entry && !entry.unread) ? entry.now : null;
    }

    function withLiturgyAt(/** @type {any} */ draft, /** @type {any} */ date, /** @type {any} */ now) {
        const all = Object.assign({}, (draft && draft.liturgyRoles) || {});
        all[date] = Object.assign({}, all[date], { now: now });
        return Object.assign({}, draft, { liturgyRoles: all });
    }

    const rawHelpers = (/** @type {any} */ now) => (Array.isArray(now && now.musicHelpers) ? now.musicHelpers : []);
    const isSomebody = (/** @type {any} */ h) => !!(h && (h.id || h.name));

    // Who the draft has in a place. Helpers are read by position in the
    // draft's own list — which, mid-move, may hold a hole (see tidy).
    function holderAt(/** @type {any} */ draft, /** @type {any} */ place) {
        const now = liturgyAt(draft, place.date);
        if (!now) return null;
        if (place.roleSlug === HELPER) {
            const h = rawHelpers(now)[place.index];
            return isSomebody(h) ? { id: h.id || null, name: h.name || '' } : null;
        }
        return Occ.liturgyHolderAt(now, place);
    }

    // A cleared Music Helper is left as a hole while a move is in flight, so
    // the places after it keep their numbers; this closes the holes after.
    function tidy(/** @type {any} */ draft, /** @type {Array<string>} */ dates) {
        let next = draft;
        dates.forEach(date => {
            const now = liturgyAt(next, date);
            if (!now) return;
            const kept = rawHelpers(now).filter(isSomebody);
            if (kept.length !== rawHelpers(now).length) {
                next = withLiturgyAt(next, date, Object.assign({}, now, { musicHelpers: kept }));
            }
        });
        return next;
    }

    // Put somebody in a liturgical place (or nobody, `person` null). The
    // single Roles and prayers go through the shared change; the helpers are
    // the draft's own list, by position, so a hole can stand while a move is
    // in flight — Accept turns the before and after into who came off and who
    // went on (EventsOccurrenceCore.liturgyChangeBetween).
    function liturgyPut(/** @type {any} */ draft, /** @type {any} */ place, /** @type {any} */ person) {
        const now = liturgyAt(draft, place.date);
        if (!now) return draft;
        if (place.roleSlug !== HELPER) {
            return withLiturgyAt(draft, place.date,
                Occ.applyLiturgyChange(now, Occ.liturgyChange(now, place, person)));
        }
        const who = person ? { id: person.id || null, name: String(person.name || '') } : { id: null, name: '' };
        const list = rawHelpers(now).slice();
        const at = (typeof place.index === 'number' && place.index < list.length) ? place.index : list.length;
        list[at] = who;
        // Nobody is a helper twice: putting a helper in another helper place
        // moves them.
        const kept = list.map((h, i) => ((i !== at && who.id && h && h.id === who.id) ? { id: null, name: '' } : h));
        return withLiturgyAt(draft, place.date, Object.assign({}, now, { musicHelpers: kept }));
    }

    // Who the draft has in a liturgical place, shaped like a seat.
    function liturgyPlaceHolder(/** @type {any} */ draft, /** @type {any} */ place) {
        const who = holderAt(draft, place);
        return (who && who.id)
            ? { personId: who.id, roleSlug: place.roleSlug, slotId: place.slotId }
            : null;
    }

    // Everyone the draft has in this Sunday's liturgy — who fairness must
    // leave out of the Servant Roles that date, and who the warnings read.
    function liturgicalHolders(/** @type {any} */ draft, /** @type {any} */ date, /** @type {any} */ catalog) {
        const now = liturgyAt(draft, date);
        return now ? Occ.liturgicalHolders(now, catalog) : [];
    }

    // The draft's liturgy laid over the Sundays as they stand NOW. A fresh
    // draft starts from them untouched; a draft picked back up keeps the
    // editor's own changes and takes whatever the order of service changed
    // since everywhere else — so it never shows, or reasons from, a preacher
    // who has since been replaced.
    //
    //   services — date → service record, or null when they could not be
    //              read; a date missing from it is a Sunday with no record yet
    //   dates    — the Sundays in the draft
    //
    // Unread, a Sunday is marked so: its liturgy offers nothing and sends
    // nothing, and the editor's earlier edits wait for a read that works.
    function rebaseLiturgy(/** @type {any} */ draft, /** @type {any} */ services, /** @type {Array<string>} */ dates) {
        const old = (draft && draft.liturgyRoles) || {};
        /** @type {Record<string, any>} */
        const all = {};
        (dates || []).forEach(date => {
            const mine = (old[date] && old[date].was && old[date].now)
                ? Occ.liturgyChangeBetween(old[date].was, old[date].now)
                : null;
            if (!services) {
                all[date] = old[date] ? Object.assign({}, old[date], { unread: true }) : { unread: true };
                return;
            }
            const fresh = Occ.liturgyHoldersOf(services[date] || {});
            all[date] = { was: fresh, now: mine ? Occ.applyLiturgyChange(fresh, mine) : fresh };
        });
        return Object.assign({}, draft, { liturgyRoles: all });
    }

    // What accepting has to send: one change per Sunday the editor changed,
    // against the Sunday as it stood when the draft opened — helpers as who
    // came off and who went on, so a field or helper somebody else changed
    // meanwhile, and nobody touched here, is left as they left it.
    function draftLiturgyChanges(/** @type {any} */ draft) {
        /** @type {Array<{ date: string, change: any }>} */
        const out = [];
        const all = (draft && draft.liturgyRoles) || {};
        Object.keys(all).sort().forEach(date => {
            const entry = all[date];
            if (!entry || entry.unread) return;
            const change = Occ.liturgyChangeBetween(entry.was, entry.now);
            if (!Occ.isEmptyChange(change)) out.push({ date: date, change: change });
        });
        return out;
    }

    // These Sundays' liturgy has been written: what the draft holds is now
    // what is stored, so a retry sends only what is still outstanding.
    function settleLiturgy(/** @type {any} */ draft, /** @type {Array<string>} */ dates) {
        const all = Object.assign({}, (draft && draft.liturgyRoles) || {});
        (dates || []).forEach(date => {
            if (all[date] && !all[date].unread) all[date] = Object.assign({}, all[date], { was: all[date].now });
        });
        return Object.assign({}, draft, { liturgyRoles: all });
    }

    const sameSeat = (/** @type {any} */ seat, /** @type {any} */ place) => (
        seat.roleSlug === place.roleSlug && String(seat.slotId) === String(place.slotId)
    );

    function dayAt(/** @type {any} */ draft, /** @type {any} */ date) {
        return ((draft && draft.dates) || []).filter((/** @type {any} */ d) => d && d.date === date)[0] || null;
    }

    // Replace one day in the range, leaving every other object identical, so
    // Alpine only redraws what actually moved.
    function withDay(/** @type {any} */ draft, /** @type {any} */ date, /** @type {any} */ next) {
        return Object.assign({}, draft, {
            dates: draft.dates.map((/** @type {any} */ day) => (day.date === date ? next : day)),
        });
    }

    function withSeats(/** @type {any} */ day, /** @type {any} */ seats) {
        return Object.assign({}, day, { seats: seats });
    }

    function seatAt(/** @type {any} */ draft, /** @type {any} */ place) {
        if (place.liturgy) return liturgyPlaceHolder(draft, place);
        const day = dayAt(draft, place.date);
        if (!day) return null;
        return (day.seats || []).filter((/** @type {any} */ seat) => sameSeat(seat, place))[0] || null;
    }

    // A seat the editor just made. Not held — `held` means "this was already on
    // the calendar when we started" — and carrying no answer from the person in
    // it, because they never agreed to this job (ADR-0018 §5).
    function handPlaced(/** @type {any} */ place, /** @type {any} */ personId) {
        return {
            roleSlug: place.roleSlug,
            slotId: place.slotId,
            personId: personId,
            oneOffId: place.oneOffId || null,
            metadata: place.oneOffId ? { oneOffId: place.oneOffId } : null,
            held: false,
            state: null,
            recency: null,
        };
    }

    // ⚠ ONE PERSON, ONE PLACE PER ROLE, PER DATE. Without this, dragging
    // somebody onto a second place in the SAME Role leaves them in both and the
    // rota asks one person to be in two spots at once.
    function withPersonIn(/** @type {any} */ draft, /** @type {any} */ place, /** @type {any} */ personId, /** @type {any} */ nameOf) {
        if (place.liturgy) {
            return liturgyPut(draft, place, { id: personId, name: nameOf ? nameOf(personId) : '' });
        }
        const day = dayAt(draft, place.date);
        if (!day) return draft;

        const seats = (day.seats || []).filter((/** @type {any} */ seat) => !(
            seat.personId === personId && seat.roleSlug === place.roleSlug
        ));
        seats.push(handPlaced(place, personId));
        return withDay(draft, place.date, withSeats(day, seats));
    }

    // ── Taking somebody out ──────────────────────────────────────────────────

    // Clear a place. Returns the draft and whoever was in it — the caller
    // decides whether that person is displaced or simply gone.
    function clear(/** @type {any} */ draft, /** @type {any} */ place) {
        const out = clearKeepingHoles(draft, place);
        return { draft: tidy(out.draft, [place.date]), removed: out.removed };
    }

    function clearKeepingHoles(/** @type {any} */ draft, /** @type {any} */ place) {
        if (place.liturgy) {
            const seat = liturgyPlaceHolder(draft, place);
            const who = holderAt(draft, place);
            if (!who) return { draft: draft, removed: null };
            return {
                draft: liturgyPut(draft, place, NOBODY),
                removed: seat ? { personId: seat.personId, date: place.date } : null,
            };
        }
        const day = dayAt(draft, place.date);
        if (!day) return { draft: draft, removed: null };

        const removed = (day.seats || []).filter((/** @type {any} */ seat) => sameSeat(seat, place))[0] || null;
        if (!removed) return { draft: draft, removed: null };

        return {
            draft: withDay(draft, place.date, withSeats(
                day, day.seats.filter((/** @type {any} */ seat) => !sameSeat(seat, place))
            )),
            removed: { personId: removed.personId, date: place.date },
        };
    }

    // ── Putting somebody in ──────────────────────────────────────────────────

    // Move a person into a place. `from` is where they came from, when they came
    // from the grid rather than the directory or the rail.
    //
    // Returns the new draft and whoever was knocked out of the target, which is
    // never nobody-in-particular: a displaced person is a thing the screen has
    // to show, not a side effect to swallow.
    function place(/** @type {any} */ draft, /** @type {any} */ move) {
        const m = move || {};
        if (!m.personId || !m.to || !m.to.date) return { draft: draft, displaced: null };

        // Onto the place they are already in: nothing happened. Said explicitly
        // because the general path would clear the seat and re-add it, which
        // would quietly strip a Confirmed state off somebody who never moved.
        if (m.from && m.from.date === m.to.date && keyOf(m.from) === keyOf(m.to)) {
            return { draft: draft, displaced: null };
        }

        let next = draft;

        // Out of the old place first, so a move WITHIN one date cannot leave a
        // copy behind — and so a swap onto the seat they just left works.
        if (m.from && m.from.date) {
            next = clearKeepingHoles(next, m.from).draft;
        }

        const target = clearKeepingHoles(next, m.to);
        next = target.draft;

        if (!dayAt(next, m.to.date)) return { draft: draft, displaced: null };
        if (m.to.liturgy && !liturgyAt(next, m.to.date)) return { draft: draft, displaced: null };

        const dates = (m.from && m.from.date) ? [m.from.date, m.to.date] : [m.to.date];
        return {
            draft: tidy(withPersonIn(next, m.to, m.personId, m.nameOf), dates),
            // Somebody knocked out by their own move is not displaced — they
            // are just where they went.
            displaced: (target.removed && target.removed.personId !== m.personId)
                ? target.removed
                : null,
        };
    }

    // ── Trading two places ───────────────────────────────────────────────────

    // Whether this person already sits in that Role on that date, ignoring the
    // two seats the swap itself is about.
    function holdsOther(/** @type {any} */ draft, /** @type {any} */ personId, /** @type {any} */ at, /** @type {any} */ ignoring) {
        // Liturgy: only the Music Helpers have more than one place, and
        // nobody is a helper twice. Leading two prayers is allowed.
        if (at.liturgy) {
            if (at.roleSlug !== 'worship_helper') return false;
            const helpers = (liturgyAt(draft, at.date) || {}).musicHelpers || [];
            return helpers.some((/** @type {any} */ h, /** @type {any} */ i) => h && h.id === personId && !ignoring.some((/** @type {any} */ p) => (
                p.liturgy && p.date === at.date && p.roleSlug === 'worship_helper' && p.index === i
            )));
        }
        const day = dayAt(draft, at.date);
        if (!day) return false;

        return (day.seats || []).some((/** @type {any} */ seat) => (
            seat.personId === personId
            && seat.roleSlug === at.roleSlug
            && !ignoring.some((/** @type {any} */ p) => p.date === at.date && sameSeat(seat, p))
        ));
    }

    // Can these two trade? Asked BEFORE the drop, because the screen has to
    // show which of the two things is about to happen while the card is still
    // in the air.
    function canSwap(/** @type {any} */ draft, /** @type {any} */ move) {
        const m = move || {};
        if (!m.personId || !m.from || !m.from.date || !m.to || !m.to.date) return false;

        // Onto the place they are already in is not a trade, it is nothing.
        if (m.from.date === m.to.date && keyOf(m.from) === keyOf(m.to)) return false;

        const mine = seatAt(draft, m.from);
        const theirs = seatAt(draft, m.to);
        if (!mine || !theirs) return false;
        if (mine.personId !== m.personId) return false;
        if (theirs.personId === m.personId) return false;

        const both = [m.from, m.to];
        return !holdsOther(draft, m.personId, m.to, both)
            && !holdsOther(draft, theirs.personId, m.from, both);
    }

    // The trade itself. Both seats are newly hand-placed: the person who did
    // not choose to move still ends up somewhere they never agreed to, so a
    // Confirmed yes does not travel with either of them.
    function swap(/** @type {any} */ draft, /** @type {any} */ move) {
        if (!canSwap(draft, move)) return { draft: draft, swapped: null };

        const m = move;
        const theirs = seatAt(draft, m.to);

        let next = clearKeepingHoles(draft, m.from).draft;
        next = clearKeepingHoles(next, m.to).draft;
        next = withPersonIn(next, m.to, m.personId, m.nameOf);
        next = withPersonIn(next, m.from, theirs.personId, m.nameOf);

        return {
            draft: tidy(next, [m.from.date, m.to.date]),
            swapped: { personId: theirs.personId, date: m.from.date },
        };
    }

    // ── The displaced rail ───────────────────────────────────────────────────

    // Nobody appears on the rail twice for the same date: two moves that both
    // knock out the same person are one person waiting to be placed.
    function addDisplaced(/** @type {any} */ rail, /** @type {any} */ person) {
        if (!person || !person.personId) return rail || [];
        const already = (rail || []).some((/** @type {any} */ d) => (
            d.personId === person.personId && d.date === person.date
        ));
        return already ? rail.slice() : (rail || []).concat([person]);
    }

    function removeDisplaced(/** @type {any} */ rail, /** @type {any} */ person) {
        if (!person) return rail || [];
        return (rail || []).filter((/** @type {any} */ d) => !(
            d.personId === person.personId && d.date === person.date
        ));
    }

    const AutoAssignEditCore = {
        clear,
        place,
        canSwap,
        swap,
        seatAt,
        addDisplaced,
        // liturgy (MS-831)
        liturgyAt,
        rebaseLiturgy,
        liturgicalHolders,
        draftLiturgyChanges,
        settleLiturgy,
        removeDisplaced,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = AutoAssignEditCore;
    }
    if (global) {
        global.AutoAssignEditCore = AutoAssignEditCore;
    }
})(typeof window !== 'undefined' ? window : null);
