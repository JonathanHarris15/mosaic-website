// Commitments Core — everything a Person is down for (MS-20).
//
// A **Commitment** is the member's word for their own Assignment: what you are
// down for on the dates ahead, whatever state each one is in. This assembles the
// list the Commitments page answers on.
//
// ⚠ IT COMES FROM TWO PLACES STORED NOTHING ALIKE.
//
// An **Assignment** lives on an Event occurrence, in one of three states, and is
// the thing a member confirms or declines. A **liturgical Role** — preaching,
// leading the service, leading the music — is a plain FIELD on services/{date}
// and carries no state at all (ADR-0018 §2). That is deliberate: those fields
// are what the printed booklet reads, and giving them Assignments too would put
// two sources of truth for who is preaching on one document.
//
// So the liturgy cannot be answered, and this marks it `answerable: false`
// rather than letting the page work out why. Being on the booklet IS the
// commitment (ADR-0019) — there is nothing left to confirm.
//
// ⚠ ANYTHING PAST IS DROPPED. A serve you have already done must not sit in a
// list of things still to do. `calendar-view.js` already drops it for the same
// reason, and the Calendar's "You in {month}" card reads this module so the card
// and the page cannot disagree about the same Sunday.
//
// Loaded as a classic <script> (window.CommitmentsCore) and exported for Node.

(function (global) {
    'use strict';

    const Core = (typeof require !== 'undefined')
        ? require('./events-occurrence-core.js')
        : global.EventsOccurrenceCore;

    // Is this date behind us? Dates are YYYY-MM-DD throughout, so they compare
    // as strings. TODAY IS NOT PAST — a thing this evening has not happened yet,
    // and dropping it would take somebody's Commitment off the page on the
    // morning they most need to see it.
    function isPast(date, today) {
        return !!(date && today) && date < today;
    }

    // What a liturgical Role says where an Assignment would say its state. One
    // string, so the Commitments page and the Calendar cannot word it apart.
    const ON_THE_BOOKLET = 'On the booklet';

    function row(spec) {
        return {
            date: spec.date,
            occurrenceId: spec.occurrenceId || null,
            eventName: spec.eventName || 'Event',
            roleSlug: spec.roleSlug || null,
            slotId: spec.slotId || null,
            // Which one-off job (MS-818). Every one-off shares the `one_off`
            // slug and has no slot, so this is the only thing that tells two
            // of them apart when one is answered.
            oneOffId: spec.oneOffId || null,
            label: spec.label || null,
            state: spec.state || null,
            stateLabel: spec.stateLabel || null,
            tone: spec.tone || null,
            answerable: spec.answerable === true,
            // A liturgical Role, said positively rather than read off
            // `answerable`. Today every unanswerable row is the liturgy, but
            // "cannot be answered" and "is on the booklet" are two facts, and
            // the next unanswerable thing must not quietly read as the second.
            liturgical: spec.liturgical === true,
            // Whether a declined place is kept off the open cover list
            // (MS-213). Carried through because the screen offers the toggle,
            // and without it every declined row would draw as "on the list"
            // whatever the truth was.
            quiet: spec.quiet === true,
        };
    }

    // ── The question ─────────────────────────────────────────────────────────
    //
    //   personId    — whose Commitments. No id, no answer: this must never fall
    //                 back to everybody's.
    //   occurrences — Event occurrences the caller has already read, each with
    //                 its `assignments`.
    //   services    — the services/{date} documents, for the liturgy.
    //   today       — YYYY-MM-DD.
    function commitmentsFor(spec) {
        const s = spec || {};
        const personId = s.personId;
        if (!personId) return [];

        const today = s.today;
        const out = [];

        (s.occurrences || []).forEach(o => {
            if (!o) return;
            if (o.isPast === true || isPast(o.date, today)) return;

            ((o.assignments) || []).forEach(a => {
                if (!a || a.personId !== personId) return;
                out.push(row({
                    date: o.date,
                    occurrenceId: o.id,
                    eventName: o.name || o.seriesName || 'Event',
                    roleSlug: a.roleSlug,
                    slotId: a.slotId,
                    oneOffId: a.oneOffId || null,
                    label: a.label || null,
                    state: Core.stateOf(a),
                    stateLabel: Core.stateLabel(a, { asOwner: true }),
                    tone: Core.stateTone(a),
                    answerable: true,
                    quiet: a.quiet === true,
                }));
            });
        });

        (s.services || []).forEach(service => {
            if (!service) return;
            if (isPast(service.date, today)) return;

            // A NAME with no id is not a person. A visiting speaker typed in by
            // hand belongs to nobody, so nobody is down for it.
            Core.liturgicalHolders(service).forEach(held => {
                if (held.personId !== personId) return;
                out.push(row({
                    date: service.date,
                    occurrenceId: service.id || null,
                    eventName: 'Sunday Service',
                    roleSlug: held.roleSlug,
                    stateLabel: ON_THE_BOOKLET,
                    answerable: false,
                    liturgical: true,
                }));
            });
        });

        return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    }

    // ── Which tab the page opens on ─────────────────────────────────────────
    //
    // The page is three tabs: Pending (places wanting your answer), Scheduled
    // (everything answered, declined ones included — a declined place stays
    // yours until somebody takes it) and Swaps. A link may name one
    // (`#swaps`); otherwise the page opens where something wants you, places
    // before swaps, because the places are what the page is about.
    const TABS = Object.freeze(['pending', 'scheduled', 'swaps', 'away']);

    /** The tab a link names (`#swaps`), or null. @param {?string=} hash @return {any} */
    function tabNamed(hash) {
        const named = String(hash || '').replace(/^#/, '');
        return TABS.indexOf(named) !== -1 ? named : null;
    }

    /**
     * @param {{ hash?: string, unanswered?: number, swapsWaiting?: number }} spec
     * @return {'pending'|'scheduled'|'swaps'|'away'}
     */
    function openingTab(spec) {
        const s = spec || {};
        const named = tabNamed(s.hash);
        if (named) return named;
        if (s.unanswered) return 'pending';
        if (s.swapsWaiting) return 'swaps';
        return 'scheduled';
    }

    // ── What else you have that day ─────────────────────────────────────────
    //
    // Somebody asks you to cover their place. Before you answer, the card says
    // what you already have on that date: being Away (ADR-0023), then each place
    // you hold, whatever its state. Facts only — whether two things clash is the
    // reader's call (a morning place and an evening one may both be fine).
    //
    //   date, occurrenceId — the place you are being asked to take.
    //   commitments        — your rows, each with `roleName` (or label / slug).
    //   away               — whether you said you are Away that day. The page
    //                        asks AwayCore.isAwayOn; this only words it.
    /**
     * @param {{date: string, occurrenceId?: ?string, commitments?: Array<*>, away?: boolean}} spec
     * @return {Array<{kind: string, text: string}>}
     */
    function alsoThatDay(spec) {
        const s = spec || {};
        if (!s.date) return [];
        const out = [];
        if (s.away === true) {
            out.push({ kind: 'away', text: 'You marked yourself away that day.' });
        }
        (s.commitments || []).forEach(r => {
            if (!r || r.date !== s.date) return;
            const role = r.roleName || r.label || r.roleSlug || 'a Role';
            const where = r.occurrenceId && r.occurrenceId === s.occurrenceId
                ? ' at this same Event.'
                : ' at ' + (r.eventName || 'another Event') + ' that day.';
            if (r.liturgical === true) {
                out.push({ kind: 'booklet', text: 'You are on the booklet as ' + role + where });
            } else if (r.state === Core.STATES.CONFIRMED) {
                out.push({ kind: 'confirmed', text: 'You confirmed ' + role + where });
            } else if (r.state === Core.STATES.DECLINED) {
                out.push({ kind: 'declined', text: 'You declined ' + role + where });
            } else {
                out.push({
                    kind: 'pending',
                    text: 'You have ' + role + where.replace(/\.$/, ', not confirmed yet.'),
                });
            }
        });
        return out;
    }

    // The quiet line under a Role: "Sunday · Carols by Candlelight". The
    // weekday is dropped when the Event's own name already says it —
    // "Wednesday · Wednesday Bible Study" read as a stammer (MOS-41).
    /** @param {string} weekday @param {string} eventName */
    function whenLine(weekday, eventName) {
        const name = String(eventName || '');
        if (!name) return weekday;
        return name.toLowerCase().indexOf(String(weekday).toLowerCase()) !== -1
            ? name : weekday + ' · ' + name;
    }

    const CommitmentsCore = {
        commitmentsFor,
        whenLine,
        alsoThatDay,
        openingTab,
        tabNamed,
        TABS,
        ON_THE_BOOKLET,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = CommitmentsCore;
    } else {
        global.CommitmentsCore = CommitmentsCore;
    }
}(typeof window !== 'undefined' ? window : globalThis));
