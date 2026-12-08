// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/events-occurrence-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Events Occurrence Core — the pure model for Event occurrences, Assignments,
// and Event visibility (ADR-0018, MS-99).
//
// `events-core.js` is the SERIES layer: the recurring thing that owns Roles.
// This is the layer below it — the dated instances, the people put into them,
// and who is allowed to see them.
//
// Five things it knows:
//
//   1. Resolving occurrences. A series carries a recurrence rule; the dates come
//      from the rule alone. Occurrences are SPARSE — a document exists only once
//      something lands on a date, so an untouched date still appears in the
//      Calendar, simply empty. Ids are deterministic (`{seriesId}_{date}`) so two
//      editors clicking at once cannot create the same occurrence twice.
//
//   2. The assignment state machine. Pending → Confirmed / Declined, every change
//      recording who set it and when. That record is first-class, not a display
//      flag, because MS-20 hands this state machine to the congregation.
//
//   3. One assignment per slot. Assigning a replacement OVERWRITES the previous
//      one. This is what makes a declined slot behave correctly with no extra
//      bookkeeping: the decliner still occupies the slot (so it reads as flagged,
//      not empty), and the moment somebody replaces them they are gone.
//
//   4. The participant list. Who currently holds a Role here — including people
//      who declined, because they keep their place until replaced. This is what
//      makes `participant` visibility checkable in a security rule.
//
//   5. The conversion rules. Once the date has passed: Confirmed becomes a serve
//      record, Declined never does, and Pending becomes an open question that an
//      editor answers. An unanswered question stays unanswered permanently and
//      never counts as serving.
//
// AN ASSIGNMENT IS THE PLAN; AN INVOLVEMENT IS THE FACT. Nothing in this module
// ever writes an Involvement for a date that has not happened.
//
// Deliberately self-contained — like every other *-core module here, it requires
// nothing and returns new objects rather than mutating its inputs.
//
// Loaded as a classic <script> (window.EventsOccurrenceCore) and exported for
// Node tests.

(function (global) {
    'use strict';

    // Read when asked, not as this file parses: a page may load the Involvement
    // model after this one, and a capture here would miss it and quietly drop
    // every prayer leader from the double-booking check (MS-831).
    function involvementCore() {
        if (typeof require !== 'undefined' && typeof module !== 'undefined' && module.exports) {
            return require('./service-involvement-core.js');
        }
        return (global && typeof global.ServiceInvolvementCore !== 'undefined') ? global.ServiceInvolvementCore : null;
    }

    // ── Vocabulary ────────────────────────────────────────────────────────────

    // The recurrence patterns a church actually uses. Deliberately NOT a general
    // RRULE editor — "every third Tuesday except in Lent" is a calendar app's
    // problem, not a church's.
    const FREQ = Object.freeze({
        ONCE: 'once',
        WEEKLY: 'weekly',
        FORTNIGHTLY: 'fortnightly',
        MONTHLY: 'monthly',
    });

    // How a pattern stops.
    const ENDS = Object.freeze({
        NEVER: 'never',
        ON_DATE: 'onDate',
        AFTER_COUNT: 'afterCount',
    });

    // The three states of an Assignment. Pending is the resting state and the
    // default — if every unconfirmed assignment shouts, nothing does.
    const STATES = Object.freeze({
        PENDING: 'pending',
        CONFIRMED: 'confirmed',
        DECLINED: 'declined',
    });

    const STATE_VALUES = Object.freeze([STATES.PENDING, STATES.CONFIRMED, STATES.DECLINED]);

    // The ONE reserved slug every one-off Role's Involvement is written under.
    // Never an invented slug per job: `RolesCore.roleBySlug` resolves names only
    // for liturgical Roles and stored Role Definitions, so an invented slug would
    // render as nothing on every surface showing serve history (ADR-0018 §4).
    const ONE_OFF_SLUG = 'one_off';

    // The visibility ladder, lowest rung first (ADR-0018 §5).
    const VISIBILITY_ORDER = Object.freeze([
        'public', 'member', 'participant', 'editor', 'elder',
    ]);

    // The Sunday Service is permanently public. Restated here rather than
    // imported, because the *-core modules are deliberately independent of one
    // another — and a test asserts this agrees with EventsCore.SUNDAY_SERVICE_ID,
    // precisely because a duplicated constant is a constant that can drift.
    const SUNDAY_SERVICE_ID = 'sunday_service';

    // Which rungs a Permission Level satisfies BY RANK. `participant` is not
    // answerable by rank for a member — that is the whole reason the Calendar
    // runs a second `array-contains` query — but everyone above participant sees
    // participant-level Events without holding a Role.
    //
    // ⚠ THE LIVING COPY IS AccessCore.eventRungsFor. This table is the
    // fallback for a page that has not loaded access-core.js yet, and a pin
    // that today's answers did not move when the grant landed (MS-515).
    const RUNGS_BY_RANK = Object.freeze({
        viewer: ['public'],
        member: ['public', 'member'],
        editor: ['public', 'member', 'participant', 'editor'],
        admin: ['public', 'member', 'participant', 'editor'],
        elder: ['public', 'member', 'participant', 'editor', 'elder'],
        super_admin: ['public', 'member', 'participant', 'editor', 'elder'],
        pastoral_assistant: ['public', 'member', 'participant', 'editor', 'elder'],
    });

    function access() {
        if (typeof AccessCore !== 'undefined') return AccessCore;
        if (typeof require === 'function') return require('./access-core.js');
        return null;
    }

    // ── Dates ─────────────────────────────────────────────────────────────────
    //
    // Local time throughout, never UTC — building a date key from toISOString()
    // shifts it by a day for anyone west of GMT in the evening. Same rule as
    // date-utils.js, restated to keep this module dependency-free.

    function parseDate(str) {
        const parts = String(str || '').split('-').map(Number);
        return new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
    }

    function formatDate(date) {
        return date.getFullYear() + '-' +
            String(date.getMonth() + 1).padStart(2, '0') + '-' +
            String(date.getDate()).padStart(2, '0');
    }

    function addDays(dateStr, n) {
        const d = parseDate(dateStr);
        d.setDate(d.getDate() + n);
        return formatDate(d);
    }

    function weekdayOf(dateStr) {
        return parseDate(dateStr).getDay();
    }

    const isDateStr = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

    // ── Resolving occurrences from a recurrence rule ──────────────────────────

    // A runaway guard. A pattern with no end date, asked for a wide range, must
    // terminate on the range rather than on the model's patience — but a
    // malformed rule must not spin forever either.
    const MAX_OCCURRENCES = 2000;

    function endsOf(rule) {
        const e = (rule && rule.ends) || {};
        return { kind: e.kind || ENDS.NEVER, date: e.date, count: e.count };
    }

    // Which nth weekday-of-the-month a date is: 2026-07-01 (a Wednesday) is the
    // 1st Wednesday, so `nthWeekdayOf` returns 1.
    function nthWeekdayOf(dateStr) {
        return Math.floor((parseDate(dateStr).getDate() - 1) / 7) + 1;
    }

    // The date of the nth given weekday in a month, or null when the month has no
    // such day. A month with only four Wednesdays simply has no fifth one — the
    // gathering does not fall back to the fourth, because a gathering that moves
    // a week is a different gathering.
    function nthWeekdayInMonth(year, monthIndex, weekday, nth) {
        const first = new Date(year, monthIndex, 1);
        const offset = (weekday - first.getDay() + 7) % 7;
        const day = 1 + offset + (nth - 1) * 7;
        const candidate = new Date(year, monthIndex, day);
        if (candidate.getMonth() !== monthIndex) return null;
        return formatDate(candidate);
    }

    // Every date this rule produces between `from` and `to` inclusive (both
    // YYYY-MM-DD). Depends on NOTHING but the rule — no stored occurrence
    // records — which is what lets an untouched date still appear.
    function datesBetween(rule, from, to) {
        if (!rule || !isDateStr(rule.startDate) || !isDateStr(from) || !isDateStr(to)) return [];
        if (from > to) return [];

        const start = rule.startDate;
        const ends = endsOf(rule);

        // A one-off is its own single date. Nothing to iterate.
        if (!rule.freq || rule.freq === FREQ.ONCE) {
            return (start >= from && start <= to) ? [start] : [];
        }

        // The last date worth generating. `afterCount` is counted from the rule's
        // START, not from the window — asking for a later window must not restart
        // the count and conjure occurrences past the end of the series.
        let horizon = to;
        if (ends.kind === ENDS.ON_DATE && isDateStr(ends.date) && ends.date < horizon) {
            horizon = ends.date;
        }
        const limit = (ends.kind === ENDS.AFTER_COUNT && Number.isFinite(ends.count))
            ? Math.max(0, ends.count)
            : Infinity;

        // The weekday the pattern falls on. Given explicitly by the recurrence
        // editor; derived from the start date when it is not.
        const weekday = Number.isInteger(rule.weekday) ? rule.weekday : weekdayOf(start);

        const all = [];

        if (rule.freq === FREQ.WEEKLY || rule.freq === FREQ.FORTNIGHTLY) {
            const step = rule.freq === FREQ.FORTNIGHTLY ? 14 : 7;
            // Anchor on the first matching weekday on or after the start date, so
            // a rule whose start date is not itself that weekday still lines up.
            let cursor = addDays(start, (weekday - weekdayOf(start) + 7) % 7);
            let guard = 0;
            while (cursor <= horizon && all.length < limit && guard++ < MAX_OCCURRENCES) {
                all.push(cursor);
                cursor = addDays(cursor, step);
            }
        } else if (rule.freq === FREQ.MONTHLY) {
            // Monthly means "the first Wednesday", not "the 1st of the month" —
            // the same date each month drifts across the week, which is not what
            // a monthly gathering is.
            const anchor = parseDate(start);
            const nth = nthWeekdayOf(start);
            let year = anchor.getFullYear();
            let month = anchor.getMonth();
            let guard = 0;
            while (all.length < limit && guard++ < MAX_OCCURRENCES) {
                const date = nthWeekdayInMonth(year, month, weekday, nth);
                if (date && date > horizon) break;
                if (date && date >= start) all.push(date);
                month += 1;
                if (month > 11) { month = 0; year += 1; }
                // A month with no nth weekday is skipped, but the loop must still
                // be able to reach the horizon past it.
                if (new Date(year, month, 1) > parseDate(horizon)) break;
            }
        }

        return all.filter(d => d >= from && d <= to);
    }

    // ── An Event that runs over several days ──────────────────────────────────
    //
    // A half-term, a conference, a week away. `date` is the first day and
    // `endDate` the last, INCLUSIVE — "23rd to 27th" is five days, because that
    // is what a person means by it and an exclusive end would make every event
    // read a day short to whoever typed it.
    //
    // ⚠ A SPAN BELONGS TO A ONE-OFF AND NOWHERE ELSE.
    //
    // How long an Event runs is true of every date of it, so on a repeating Event
    // it belongs to the series beside the pattern — never to one occurrence of
    // it. Written on one date it would be the same trap `time` and `seriesColour`
    // were pulled out of: indistinguishable from a deliberate choice about that
    // one date, so the series could never move it again. A one-off has no series,
    // and its occurrence IS the whole Event, so its own span is the only one
    // there is.
    //
    // (No repeating Event in this church runs over several days, so a span on a
    // series is deliberately not built rather than half-built. It goes on the
    // recurrence rule the day one does.)
    //
    // A run of days is not an all-day flag. An Event with a `time` still has one:
    // a conference starting at 9am on the Friday is both.
    const MAX_SPAN_DAYS = 60;

    // The end of a span, or null when there isn't one. Null for anything that
    // does not survive the rules above, so every caller can trust the answer
    // without re-checking it:
    //
    //   • not a date, or before the start — meaningless
    //   • equal to the start — a one-day event, which is just an event
    //   • on a date of a series — refused, per the rule above
    //   • longer than the cap — a typo in the year paints a calendar solid
    function endDateOf(occurrence) {
        const o = occurrence || {};
        if (o.seriesId) return null;
        if (!isDateStr(o.date) || !isDateStr(o.endDate)) return null;
        if (o.endDate <= o.date) return null;
        if (spanDays(o.date, o.endDate) > MAX_SPAN_DAYS) return null;
        return o.endDate;
    }

    // How many days a start and end cover, inclusive. 23rd → 27th is 5.
    function spanDays(from, to) {
        const ms = parseDate(to).getTime() - parseDate(from).getTime();
        return Math.round(ms / 86400000) + 1;
    }

    function isMultiDay(occurrence) {
        return endDateOf(occurrence) !== null;
    }

    // How many days this Event covers. Always at least 1 — a single-day Event is
    // a span of one, so a caller never has to branch on whether there is a span.
    function spanLength(occurrence) {
        const end = endDateOf(occurrence);
        return end ? spanDays(occurrence.date, end) : 1;
    }

    // Every date the Event covers, first to last. A single-day Event returns its
    // one date, for the same reason.
    function spanDates(occurrence) {
        const o = occurrence || {};
        if (!isDateStr(o.date)) return [];
        const end = endDateOf(o);
        if (!end) return [o.date];

        const dates = [];
        for (let cursor = o.date; cursor <= end; cursor = addDays(cursor, 1)) {
            dates.push(cursor);
        }
        return dates;
    }

    // Whether this Event is on, on that day — the question the Calendar asks of
    // every cell, and the one a list of dates would answer slowly.
    function coversDate(occurrence, date) {
        const o = occurrence || {};
        if (!isDateStr(date) || !isDateStr(o.date)) return false;
        return date >= o.date && date <= (endDateOf(o) || o.date);
    }

    // Whether any of it falls inside a window. NOT `date >= from`, which is what
    // a database range query can ask and is the reason one is not enough: a break
    // running 28 December to 3 January starts outside January and is on for three
    // days of it.
    function overlapsRange(occurrence, from, to) {
        const o = occurrence || {};
        if (!isDateStr(o.date)) return false;
        if (isDateStr(from) && (endDateOf(o) || o.date) < from) return false;
        if (isDateStr(to) && o.date > to) return false;
        return true;
    }

    // Refuse what cannot be stored, rather than storing it and drawing it wrong.
    // Returns an error sentence, or null when the span is fine.
    function spanError(occurrence) {
        const o = occurrence || {};
        if (!o.endDate) return null;
        if (!isDateStr(o.endDate)) return 'The last day is not a date.';
        if (!isDateStr(o.date)) return 'An event that runs over several days needs a first day.';
        if (o.seriesId) {
            return 'One date of a repeating event cannot run over several days — ' +
                'how long it runs is true of every date, so it belongs on the event itself.';
        }
        if (o.endDate < o.date) return 'The last day is before the first day.';
        if (spanDays(o.date, o.endDate) > MAX_SPAN_DAYS) {
            return 'An event cannot run longer than ' + MAX_SPAN_DAYS + ' days. ' +
                'Check the year on the last day.';
        }
        return null;
    }

    // ── Occurrence identity ───────────────────────────────────────────────────

    // Deterministic, so two editors cannot create the same occurrence twice. A
    // one-off Event belongs to no series and takes an auto-id, so it has no
    // deterministic id to compute — hence null rather than a fabricated one.
    function occurrenceId(seriesId, date) {
        if (!seriesId || !isDateStr(date)) return null;
        return seriesId + '_' + date;
    }

    // The same id read back. Needed because occurrences are SPARSE: a date
    // nobody has touched has no document at all, so opening one means rebuilding
    // it from its id and its series rather than reporting it missing.
    //
    // Split at the LAST underscore, not the first — `sunday_service_2026-08-02`
    // is the id this app uses most, and a naive split reads it as the series
    // "sunday".
    function parseOccurrenceId(id) {
        const str = String(id || '');
        const at = str.lastIndexOf('_');
        if (at <= 0) return null;

        const date = str.slice(at + 1);
        const seriesId = str.slice(0, at);
        if (!seriesId || !isDateStr(date)) return null;
        return { seriesId: seriesId, date: date };
    }

    // ── A date that is not happening ─────────────────────────────────────────
    //
    // Two ways one instance stops happening on its own date: it was SKIPPED, or
    // it was MOVED to another date. Both have to leave a document behind on the
    // original date — the pattern still produces that date, and something has to
    // say otherwise — so both are markers on an occurrence rather than an
    // absence of one.
    //
    // A moved instance is deliberately NOT a cancelled one plus a new event. It
    // is the same instance on a different day, and it carries its roster with it,
    // because "postponed a fortnight" is not "cancelled, and separately somebody
    // invented a new gathering".

    function notHappening(occurrence) {
        const o = occurrence || {};
        return o.cancelled === true || !!o.movedTo;
    }

    // ── What time a date happens at ──────────────────────────────────────────
    //
    // ⚠ A REPEATING EVENT'S TIME LIVES ON ITS RULE, AND NOWHERE ELSE.
    //
    // A copy stamped onto the occurrence is INDISTINGUISHABLE from somebody
    // deliberately giving one date its own time — so the moment one is written,
    // the series can never move that date again. Change the Event to 4:30 pm and
    // the pattern sentence says pm while the date itself still says am, which is
    // exactly what happened: the top of the screen and the bottom disagreed
    // about the same event, and both were reading real stored data.
    //
    // Same trap `seriesColour` was already pulled out of, one line away in
    // `occurrencePayload`. Time was not, so it froze.
    //
    // A ONE-OFF has no rule, and its occurrence IS the whole Event — so its own
    // `time` is the only home there is, and it wins.
    function timeOf(occurrence, rule) {
        const o = occurrence || {};
        if (o.seriesId) return (rule && rule.time) || null;
        return o.time || null;
    }

    // ── Where a date happens ─────────────────────────────────────────────────
    //
    // A REPEATING EVENT'S PLACE LIVES ON THE SERIES. "The hall" is a fact about
    // the Midweek Gathering, not about the fifteenth of July, and it is typed
    // once on the Event. So a date with nothing of its own reads the series'
    // place rather than showing nowhere — which is what the Event screen did,
    // with the place plainly filled in one screen away.
    //
    // UNLIKE `timeOf`, a date's own place WINS. Time has no per-date home at all
    // (nothing can set one, so every stored copy is a stale stamp), but a place
    // does: a one-off's occurrence IS the whole Event, and a moved instance
    // carries the details it was given. A stored place is therefore somebody's
    // deliberate answer, and it stands.
    //
    // Read through, never stamped on. Copied onto the occurrence it would ride
    // into the document on the next save and freeze that one date at the old
    // place — the trap `seriesColour` and `time` were pulled out of.
    function locationOf(occurrence, series) {
        const o = occurrence || {};
        return o.location || (series && series.location) || null;
    }

    // ── The two descriptions ─────────────────────────────────────────────────
    //
    // An Event carries TWO of them, and they are different facts, so they are
    // read separately and drawn separately.
    //
    // The EVENT'S description is a fact about the Event: "prayer and a cup of
    // tea" is true of the Midweek Gathering, not of the fifteenth of July. It
    // is typed on the Event series and is the same on every date of it.
    //
    // A DATE'S description is what is different about that one — "bring the
    // trestle tables, we're eating after" — true of one week and wrong for the
    // rest. It is typed on the date, on the Event page.
    //
    // The date's used to OVERRIDE the Event's, so saying one thing about one
    // week silently hid what the Event says about all of them, and the date
    // that had the most to say showed the least. It ADDS now: both are read,
    // and a screen shows the Event's words and then, under them, what is
    // different about this one.
    //
    // Read through, never stamped on. Copied onto the occurrence the Event's
    // words would ride into the document on the next save and freeze that one
    // date at the old ones — the trap `seriesColour` and `time` were pulled
    // out of.

    // What the EVENT says. A date of a series has none of its own to give, so
    // this is the series'. A one-off IS its Event, so it is the occurrence's.
    function eventDescriptionOf(occurrence, series) {
        const o = occurrence || {};
        if (o.seriesId) return (series && series.description) || null;
        return o.description || (series && series.description) || null;
    }

    // What is different about THIS DATE. Only a date of a series can have one:
    // a one-off's own description is its Event's, and reading it here would
    // print it twice on the one screen.
    //
    // Empty is not an answer. The box stores `null` when the editor clears it,
    // and `''` would too if a screen ever sent one; both mean "nothing is
    // different about this one", and nothing is drawn.
    function dateDescriptionOf(occurrence) {
        const o = occurrence || {};
        if (!o.seriesId) return null;
        return o.description || null;
    }

    // Says WHERE it went, not just that it went. "Not happening" on the first
    // Sunday, with nothing about the fifteenth, is how somebody turns up to an
    // empty hall.
    function movedNote(occurrence) {
        const o = occurrence || {};
        if (o.movedTo) return 'Moved to ' + dayMonth(o.movedTo);
        if (o.movedFrom) return 'Moved from ' + dayMonth(o.movedFrom);
        if (o.cancelled === true) return 'Not happening';
        return '';
    }

    const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'];

    function dayMonth(dateStr) {
        if (!isDateStr(dateStr)) return String(dateStr || '');
        const d = parseDate(dateStr);
        return d.getDate() + ' ' + MONTH_NAMES[d.getMonth()];
    }

    // ── Who is already busy on a Sunday ──────────────────────────────────────
    //
    // A Sunday's liturgical Roles are NOT Assignments. They are hardwired fields
    // on the Service document — the ones the printed booklet reads — and that is
    // deliberate (ADR-0018 §2). But somebody preaching cannot also be on the
    // welcome team, so the picker for a Sunday's Servant Roles has to be able to
    // see them, which means reading those fields.
    //
    // The field names are the Service's, restated here rather than imported:
    // service-builder.js owns that document and this module depends on nothing.
    // A test holds this list against `RolesCore.LITURGICAL_SLUGS`, because a
    // liturgical Role with no field here would leave whoever holds it silently
    // assignable — the exact hole this closes.
    const LITURGICAL_SERVICE_FIELDS = Object.freeze([
        { field: 'serviceLeaderId', roleSlug: 'service_leader' },
        { field: 'musicLeaderId', roleSlug: 'worship_leader' },
        { field: 'preacherId', roleSlug: 'preacher' },
        // Music helpers are a list of {name, id}, not a single field.
        { field: 'musicHelpers', roleSlug: 'worship_helper', list: true },
    ]);

    // Everyone holding a liturgical Role on this Service, once each. A NAME with
    // no id is not a person — a visiting speaker typed in by hand blocks nobody,
    // because there is nobody to block.
    /** @param {any} service @param {any=} catalog */
    function liturgicalHolders(service, catalog) {
        const seen = new Set();
        return liturgicalPlaces(service, catalog).filter(h => {
            if (seen.has(h.personId)) return false;
            seen.add(h.personId);
            return true;
        });
    }

    // Every liturgical PLACE on this Service and who is in it — a Person in two
    // places is listed twice. `liturgicalHolders` answers "who is tied up" and
    // wants each Person once; a double-booking check needs the places (MS-830).
    // Same rule about names: an id-less name is nobody.
    // `catalog` is the church's Liturgy catalog, so a prayer that exists only
    // in its own Liturgy Order still counts; without it, the standard one.
    /** @param {any} service @param {any=} catalog @return {Array<{ personId: string, roleSlug: string }>} */
    function liturgicalPlaces(service, catalog) {
        const doc = service || {};
        /** @type {Array<{ personId: string, roleSlug: string }>} */
        const held = [];

        LITURGICAL_SERVICE_FIELDS.forEach(f => {
            const ids = f.list
                ? (Array.isArray(doc[f.field]) ? doc[f.field] : []).map((/** @type {any} */ h) => h && h.id)
                : [doc[f.field]];
            ids.filter(Boolean).forEach((/** @type {string} */ personId) => {
                held.push({ personId: personId, roleSlug: f.roleSlug });
            });
        });

        const Involvement = involvementCore();
        if (Involvement && typeof Involvement.prayerCarriedByInvolvement === 'function') {
            Involvement.prayerCarriedByInvolvement(doc, catalog || null).forEach((/** @type {any} */ rec) => {
                if (!rec || !rec.personId) return;
                held.push({ personId: rec.personId, roleSlug: rec.type });
            });
        }

        return held;
    }

    // Who would putting this Person in this liturgical Role double-book (MS-830)?
    // The other direction from the Servant picker, which already reads the
    // liturgy as busy. A Warning, never a refusal (ADR-0021): the caller shows
    // it and the editor decides.
    //
    //   personId — who is being placed. Nobody, or an id-less name, clashes
    //              with nothing.
    //   roleSlug — the liturgical Role being set.
    //   service  — the Sunday's service record WITHOUT the place being filled,
    //              so nobody clashes with the very place they are going into.
    //   roster   — that Sunday's Sunday Service roster [{ personId, roleSlug }].
    //   catalog  — optional: the church's Liturgy catalog, for its own prayers.
    //
    // ⚠ TWO EXCEPTIONS, AND ONLY BETWEEN LITURGICAL ROLES:
    //   • Prayer with any of them. Leading a prayer on top of preaching or
    //     leading is normal here (decided 2026-11-30).
    //   • Service Leader with Preacher. One person leading the service they
    //     also preach at is normal here (decided 2026-12-08).
    // A Servant Role still clashes with all of them: you cannot be at the
    // sound desk and at the lectern at once.
    //
    // One clash per Role: two sound-desk places are one reason, not two.
    /**
     * @param {{ personId?: ?string, roleSlug?: string, service?: any, roster?: Array<any>, catalog?: any }} spec
     * @return {Array<{ roleSlug: string, liturgical: boolean }>}
     */
    function liturgicalClashes(spec) {
        const s = spec || {};
        if (!s.personId) return [];
        const PRAYER = 'prayer';
        const LEAD_AND_PREACH = ['service_leader', 'preacher'];
        const allowedTogether = (/** @type {string} */ a, /** @type {string} */ b) => (
            a === PRAYER || b === PRAYER ||
            (a !== b && LEAD_AND_PREACH.indexOf(a) !== -1 && LEAD_AND_PREACH.indexOf(b) !== -1)
        );
        /** @type {Array<{ roleSlug: string, liturgical: boolean }>} */
        const out = [];
        const seen = new Set();
        const add = (/** @type {string} */ roleSlug, /** @type {boolean} */ liturgical) => {
            const key = (liturgical ? 'l:' : 's:') + roleSlug;
            if (seen.has(key)) return;
            seen.add(key);
            out.push({ roleSlug: roleSlug, liturgical: liturgical });
        };

        liturgicalPlaces(s.service, s.catalog).forEach(h => {
            if (h.personId !== s.personId) return;
            if (allowedTogether(h.roleSlug, /** @type {string} */ (s.roleSlug))) return;
            add(h.roleSlug, true);
        });
        (s.roster || []).forEach(seat => {
            if (!seat || seat.personId !== s.personId || !seat.roleSlug) return;
            add(seat.roleSlug, false);
        });
        return out;
    }

    // The words for those clashes, one sentence for every door that shows
    // them: "Already Preacher · Already on Sound desk". `nameOf` turns a Role
    // slug into its name (RolesCore.roleBySlug at the caller, which knows the
    // stored definitions this module does not). '' when there is nothing.
    //
    // `awayNote` — "Sarah said they're away", when they are Away that Sunday —
    // LEADS. A liturgical Role is only ever set by hand, so this sentence is
    // the one thing standing between an editor and putting somebody in the
    // pulpit on a Sunday they said they would not be there (Dec 2026: it
    // happened, because this used to speak of double-booking alone). It
    // explains everything after it: somebody absent is not double-booked.
    /**
     * @param {Array<{ roleSlug: string, liturgical: boolean }>} clashes
     * @param {(slug: string) => string} nameOf
     * @param {?string} [awayNote]
     */
    function clashSentence(clashes, nameOf, awayNote) {
        const parts = (clashes || []).map(c => {
            const name = nameOf(c.roleSlug) || c.roleSlug;
            return c.liturgical ? 'Already ' + name : 'Already on ' + name;
        });
        if (awayNote) parts.unshift(awayNote);
        return parts.join(' · ');
    }

    // ── Setting a Sunday's liturgy, from any door (MS-831) ───────────────────
    //
    // The Order of Service was the one place a liturgical Role could be set.
    // The draft room, the Sunday's Event page and the Services planning view
    // now set them too, and all of them write the SAME fields the booklet
    // prints — name kept beside id, as the Order of Service keeps them. One
    // record: never an Assignment (ADR-0018 §2).
    //
    // A PLACE is one fillable position in a liturgical Role on a Sunday:
    //   { roleSlug: 'service_leader' | 'preacher' | 'worship_leader' }
    //   { roleSlug: 'worship_helper', index }   — index past the end is a new one
    //   { roleSlug: 'prayer', key }             — key is the prayer element's id
    //
    // A LITURGY CHANGE is what one edit means, in a shape that survives
    // somebody else editing the same Sunday at the same time:
    //   fields  — Firestore update paths for the single Roles and for
    //             `carriedBy.<key>` (dotted, so the other prayers survive);
    //             null on a carriedBy path takes that leader off.
    //   helpers — { add: [ref], remove: [ref] }: Music Helpers by WHO, never
    //             by position, applied to the list as it is stored when the
    //             write lands (EventsStore.saveLiturgy does it in a
    //             transaction), so a helper somebody else added meanwhile is
    //             not lost.

    const SINGLE_LITURGY_FIELDS = Object.freeze({
        service_leader: Object.freeze({ name: 'serviceLeader', id: 'serviceLeaderId' }),
        preacher: Object.freeze({ name: 'preacher', id: 'preacherId' }),
        worship_leader: Object.freeze({ name: 'musicLeader', id: 'musicLeaderId' }),
    });
    const HELPER_SLUG = 'worship_helper';
    const PRAYER_SLUG = 'prayer';
    const CARRIED_PREFIX = 'carriedBy.';
    const HELPERS_FIELD = 'musicHelpers';

    // Read lazily: pages load the Liturgy model after this file.
    function liturgyOrderCore() {
        if (typeof require !== 'undefined' && typeof module !== 'undefined' && module.exports) {
            return require('./liturgy-order-core.js');
        }
        return (global && typeof global.LiturgyOrderCore !== 'undefined') ? global.LiturgyOrderCore : null;
    }

    /** @param {any} person @return {{ id: ?string, name: string }} */
    function personRef(person) {
        if (!person || typeof person !== 'object') return { id: null, name: '' };
        return { id: person.id || null, name: String(person.name || '').trim() };
    }

    /** @param {{ id: ?string, name: string }} ref */
    const named = ref => !!(ref.id || ref.name);

    // Who a helper is, for matching: the Person, or — for a name typed with
    // nobody behind it — the name.
    /** @param {{ id: ?string, name: string }} ref */
    const helperKey = ref => (ref.id ? 'id:' + ref.id : 'name:' + ref.name.toLowerCase());

    /** @param {any} service @return {Array<{ id: ?string, name: string }>} */
    function helpersOf(service) {
        const list = service && Array.isArray(service[HELPERS_FIELD]) ? service[HELPERS_FIELD] : [];
        return list.map(personRef).filter(named);
    }

    // The prayer ELEMENTS in this Sunday's order that somebody other than the
    // leader prays — one place each. No prayer item in the order, no place.
    // `catalog` is the church's Liturgy catalog (its own Liturgy Orders and
    // elements, LiturgyOrderStore.loadCatalog); without one, the Standard
    // order, which has no prayer.
    /** @param {any} service @param {any=} catalog @return {Array<{ key: string, name: string }>} */
    function prayerElements(service, catalog) {
        const Liturgy = liturgyOrderCore();
        if (!Liturgy) return [];
        const cat = Liturgy.catalogFrom(catalog || null);
        return Liturgy.elementsOf(Liturgy.orderFor(service || {}, cat))
            .filter((/** @type {any} */ el) => el && el.kind === 'prayer' && el.prayedByOther === true)
            .map((/** @type {any} */ el) => ({ key: String(el.id), name: Liturgy.elementDisplayName(el) }));
    }

    // Every liturgical place on this Sunday, EMPTY ONES INCLUDED, in booklet
    // order, with who is in each — what a door draws. (`liturgicalPlaces`
    // above is the other question: only the filled ones, as holders.) Music
    // Helpers: one place per helper (the caller offers the extra one).
    /**
     * @param {any} service @param {any=} catalog
     * @return {Array<{ roleSlug: string, key: ?string, index: ?number, label: string, personId: ?string, name: string }>}
     */
    function liturgyPlaceList(service, catalog) {
        const doc = service || {};
        /** @type {Array<{ roleSlug: string, key: ?string, index: ?number, label: string, personId: ?string, name: string }>} */
        const out = [];
        ['service_leader', 'preacher', 'worship_leader'].forEach(slug => {
            const f = SINGLE_LITURGY_FIELDS[/** @type {'preacher'} */ (slug)];
            out.push({
                roleSlug: slug, key: null, index: null, label: '',
                personId: doc[f.id] || null, name: String(doc[f.name] || '').trim(),
            });
        });
        helpersOf(doc).forEach((h, i) => {
            out.push({ roleSlug: HELPER_SLUG, key: null, index: i, label: '', personId: h.id, name: h.name });
        });
        const carried = (doc.carriedBy && typeof doc.carriedBy === 'object') ? doc.carriedBy : {};
        prayerElements(doc, catalog).forEach(p => {
            const ref = personRef(carried[p.key]);
            out.push({ roleSlug: PRAYER_SLUG, key: p.key, index: null, label: p.name, personId: ref.id, name: ref.name });
        });
        return out;
    }

    // The place a planning-view cell edits, from the name the cell goes by:
    // a single Role's own field, `musicHelpers.<index>`, or `carriedBy.<key>`.
    /** @param {string} field @return {?{ roleSlug: string, index?: number, key?: string }} */
    function liturgyPlaceForField(field) {
        const f = String(field || '');
        const slug = Object.keys(SINGLE_LITURGY_FIELDS)
            .filter(s => SINGLE_LITURGY_FIELDS[/** @type {'preacher'} */ (s)].name === f)[0];
        if (slug) return { roleSlug: slug };
        if (f.indexOf(HELPERS_FIELD + '.') === 0) {
            const index = Number(f.slice(HELPERS_FIELD.length + 1));
            return isFinite(index) ? { roleSlug: HELPER_SLUG, index: index } : null;
        }
        if (f.indexOf(CARRIED_PREFIX) === 0 && f.length > CARRIED_PREFIX.length) {
            return { roleSlug: PRAYER_SLUG, key: f.slice(CARRIED_PREFIX.length) };
        }
        return null;
    }

    // Who is in one place now, or null. Same names-and-ids rule as the rest:
    // a typed-in name with no id is somebody, just nobody the app knows.
    /** @param {any} service @param {any} place @return {?{ id: ?string, name: string }} */
    function liturgyHolderAt(service, place) {
        const doc = service || {};
        const p = place || {};
        const single = SINGLE_LITURGY_FIELDS[/** @type {'preacher'} */ (p.roleSlug)];
        let ref = null;
        if (single) ref = personRef({ id: doc[single.id], name: doc[single.name] });
        else if (p.roleSlug === HELPER_SLUG) ref = helpersOf(doc)[p.index] || null;
        else if (p.roleSlug === PRAYER_SLUG && p.key) ref = personRef((doc.carriedBy || {})[p.key]);
        return ref && named(ref) ? ref : null;
    }

    // Just the people of a Sunday's liturgical Roles, and what decides its
    // prayer places — the part of a service record a door holding edits keeps.
    // (Not `liturgy.<elementId>`, the Liturgy Element values.)
    const HOLDER_KEYS = Object.freeze(['serviceLeader', 'serviceLeaderId', 'preacher', 'preacherId',
        'musicLeader', 'musicLeaderId', HELPERS_FIELD, 'carriedBy', 'liturgyOrderId']);
    /** @param {any} service @return {Record<string, any>} */
    function liturgyHoldersOf(service) {
        const doc = service || {};
        /** @type {Record<string, any>} */
        const out = {};
        HOLDER_KEYS.forEach(k => {
            if (doc[k] !== undefined) out[k] = JSON.parse(JSON.stringify(doc[k]));
        });
        return out;
    }

    /** @return {{ fields: Record<string, any>, helpers: { add: Array<any>, remove: Array<any> } }} */
    function emptyChange() {
        return { fields: {}, helpers: { add: [], remove: [] } };
    }

    // The change that puts `person` ({ id, name }) in `place`, or empties it
    // when `person` is null. Nothing for a place that is not liturgy.
    //
    // A Music Helper place filled by somebody else is that person out and the
    // new one in. Putting in somebody already a helper changes nothing — a
    // person is never a helper twice.
    // An emptied prayer place takes the leader slot off rather than leaving it
    // blank: a blank slot is the Order of Service's "somebody still has to be
    // named here" (MS-808), which is not what emptying it here means.
    /** @param {any} service @param {any} place @param {any} person */
    function liturgyChange(service, place, person) {
        const p = place || {};
        const who = person ? personRef(person) : null;
        const change = emptyChange();
        const single = SINGLE_LITURGY_FIELDS[/** @type {'preacher'} */ (p.roleSlug)];
        if (single) {
            change.fields[single.name] = who ? who.name : '';
            change.fields[single.id] = who ? who.id : null;
        } else if (p.roleSlug === HELPER_SLUG) {
            const was = liturgyHolderAt(service, p);
            if (was && !(who && helperKey(who) === helperKey(was))) change.helpers.remove.push(was);
            if (who && named(who)) change.helpers.add.push(who);
        } else if (p.roleSlug === PRAYER_SLUG && p.key) {
            change.fields[CARRIED_PREFIX + p.key] = (who && named(who)) ? who : null;
        }
        return change;
    }

    // Music Helpers with one change applied to the list AS IT IS — removals
    // matched by who, additions only when not already there.
    /** @param {any} list @param {any} helpers @return {Array<{ id: ?string, name: string }>} */
    function applyHelperChange(list, helpers) {
        const h = helpers || {};
        const gone = new Set((h.remove || []).map(personRef).filter(named).map(helperKey));
        const next = helpersOf({ musicHelpers: list }).filter(ref => !gone.has(helperKey(ref)));
        (h.add || []).map(personRef).filter(named).forEach(ref => {
            if (!next.some(other => helperKey(other) === helperKey(ref))) next.push(ref);
        });
        return next;
    }

    /** @param {any} change */
    function changesHelpers(change) {
        const h = (change && change.helpers) || {};
        return !!((h.add && h.add.length) || (h.remove && h.remove.length));
    }

    // The Sunday with a change applied — what the screen shows straight
    // after a write, and how a door asks "this Sunday without that place".
    /** @param {any} service @param {any} change @return {any} */
    function applyLiturgyChange(service, change) {
        const c = change || emptyChange();
        const next = Object.assign({}, service || {});
        Object.keys(c.fields || {}).forEach(path => {
            const value = c.fields[path];
            if (path.indexOf(CARRIED_PREFIX) === 0) {
                const carried = Object.assign({}, next.carriedBy || {});
                if (value === null) delete carried[path.slice(CARRIED_PREFIX.length)];
                else carried[path.slice(CARRIED_PREFIX.length)] = value;
                next.carriedBy = carried;
            } else {
                next[path] = value;
            }
        });
        if (changesHelpers(c)) next[HELPERS_FIELD] = applyHelperChange(next[HELPERS_FIELD], c.helpers);
        return next;
    }

    /** @param {any} change */
    function isEmptyChange(change) {
        return !Object.keys((change && change.fields) || {}).length && !changesHelpers(change);
    }

    // What changed in the liturgy between two versions of a Sunday, as one
    // change — the draft room holds its edits and sends this on Accept. Only
    // what moved: a carrier of a reading in the same map, or a helper nobody
    // touched, is left alone.
    /** @param {any} before @param {any} after */
    function liturgyChangeBetween(before, after) {
        const was = before || {};
        const now = after || {};
        const same = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a) === JSON.stringify(b);
        const change = emptyChange();
        Object.keys(SINGLE_LITURGY_FIELDS).forEach(slug => {
            const f = SINGLE_LITURGY_FIELDS[/** @type {'preacher'} */ (slug)];
            const a = personRef({ id: was[f.id], name: was[f.name] });
            const b = personRef({ id: now[f.id], name: now[f.name] });
            if (!same(a, b)) {
                change.fields[f.name] = b.name;
                change.fields[f.id] = b.id;
            }
        });
        const wasHelpers = helpersOf(was);
        const nowHelpers = helpersOf(now);
        const keysOf = (/** @type {Array<any>} */ list) => new Set(list.map(helperKey));
        const wasKeys = keysOf(wasHelpers);
        const nowKeys = keysOf(nowHelpers);
        change.helpers.remove = wasHelpers.filter(h => !nowKeys.has(helperKey(h)));
        change.helpers.add = nowHelpers.filter(h => !wasKeys.has(helperKey(h)));
        const wasCarried = was.carriedBy || {};
        const nowCarried = now.carriedBy || {};
        Object.keys(Object.assign({}, wasCarried, nowCarried)).forEach(key => {
            const a = personRef(wasCarried[key]);
            const b = personRef(nowCarried[key]);
            if (same(a, b) || (!named(a) && !named(b))) return;
            change.fields[CARRIED_PREFIX + key] = named(b) ? b : null;
        });
        return change;
    }

    // Would putting `personId` in `place` double-book them (MS-830)? Checked
    // against the Sunday WITHOUT that place, so nobody clashes with the very
    // place they are going into.
    /**
     * @param {{ personId?: ?string, place: any, service?: any, roster?: Array<any>, catalog?: any }} spec
     * @return {Array<{ roleSlug: string, liturgical: boolean }>}
     */
    function placeClashes(spec) {
        const s = spec || /** @type {any} */ ({});
        const place = s.place || {};
        return liturgicalClashes({
            personId: s.personId,
            roleSlug: place.roleSlug,
            service: applyLiturgyChange(s.service, liturgyChange(s.service, place, null)),
            roster: s.roster,
            catalog: s.catalog,
        });
    }

    // ── Merging computed dates with sparse stored records ─────────────────────

    // Every date the rule produces, each carrying its stored record when one
    // exists. `stored: false` marks a date nothing has landed on yet — it is a
    // real occurrence the Calendar shows, it simply has no document.
    function mergeOccurrences(seriesId, rule, stored, from, to) {
        const byDate = new Map();
        (stored || []).forEach(doc => {
            if (doc && doc.date) byDate.set(doc.date, doc);
        });

        return datesBetween(rule, from, to).map(date => {
            const doc = byDate.get(date);
            const base = {
                id: occurrenceId(seriesId, date),
                seriesId: seriesId,
                date: date,
                stored: false,
                assignments: [],
            };
            return doc ? Object.assign(base, doc, { date: date, stored: true }) : base;
        });
    }

    // ── Changing a pattern: orphans are surfaced, never migrated ─────────────
    //
    // Occurrences that already carry assignments and no longer match the rule.
    // Rare enough to deserve the friction, and the alternative is the system
    // guessing about real rosters (ADR-0018 §3).
    //
    // An orphan with nobody on it is not worth asking about — there is nothing to
    // lose, so the editor is not made to answer for it.
    function orphanedOccurrences(newRule, stored, from, to) {
        const fits = new Set(datesBetween(newRule, from, to));
        return (stored || []).filter(doc => (
            doc && doc.date &&
            !fits.has(doc.date) &&
            ((doc.assignments || []).length > 0)
        ));
    }

    // ── Assignments ───────────────────────────────────────────────────────────

    function assertState(state) {
        if (STATE_VALUES.indexOf(state) === -1) {
            throw new Error('Unknown assignment state: ' + state);
        }
    }

    const actorOf = a => (a || {});

    // A fresh Assignment. Pending, always — nobody has been heard from yet.
    function newAssignment(spec, actor) {
        const s = spec || {};
        const who = actorOf(actor);
        return {
            personId: s.personId,
            roleSlug: s.roleSlug,
            slotId: s.slotId || null,
            // A one-off Role's job label, kept on the assignment so the
            // Involvement can preserve it under the reserved slug.
            oneOffId: s.oneOffId || null,
            label: s.label || null,
            state: STATES.PENDING,
            stateSetBy: who.actorUid || null,
            stateSetAt: who.at || null,
        };
    }

    // Move an Assignment to a state, recording who did it and when. Returns a new
    // Assignment; the input is untouched, so a UI can hold the previous value.
    function setState(assignment, state, actor) {
        assertState(state);
        const who = actorOf(actor);
        return Object.assign({}, assignment, {
            state: state,
            stateSetBy: who.actorUid || null,
            stateSetAt: who.at || null,
        });
    }

    const sameSlot = (a, roleSlug, slotId) => (
        a && a.roleSlug === roleSlug && a.slotId === slotId && !a.oneOffId
    );

    // Put somebody in a slot. A slot holds exactly ONE current Assignment, so
    // this replaces whatever was there — which is precisely what makes a
    // replacement clear a decline and drop the decliner from the participant
    // list in a single write (ADR-0018 §5).
    function assignToSlot(assignments, spec, actor) {
        const s = spec || {};
        const kept = (assignments || []).filter(a => !sameSlot(a, s.roleSlug, s.slotId));
        return kept.concat([newAssignment(s, actor)]);
    }

    // Take whoever is in a slot out of it. Removal is instant and total — their
    // sight of a restricted Event goes with it.
    function clearSlot(assignments, roleSlug, slotId) {
        return (assignments || []).filter(a => !sameSlot(a, roleSlug, slotId));
    }

    // Set the state of whoever currently holds a slot.
    function setStateAt(assignments, roleSlug, slotId, state, actor) {
        assertState(state);
        return (assignments || []).map(a => (
            sameSlot(a, roleSlug, slotId) ? setState(a, state, actor) : a
        ));
    }

    // ── One-off Roles ─────────────────────────────────────────────────────────
    //
    // A label and some people. No slots, no requirements, no restrictions, no
    // eligibility checking — deliberately cheap, because forcing every ad-hoc job
    // through the Roles Manager would make the Roles Manager a junk drawer.

    const sameOneOff = (a, oneOffId, personId) => (
        a && a.oneOffId === oneOffId && a.personId === personId
    );

    // No slot to compete for, so this adds rather than replaces — several people
    // can be on one one-off job at once.
    function assignToOneOff(assignments, spec, actor) {
        const s = spec || {};
        const list = assignments || [];
        if (list.some(a => sameOneOff(a, s.oneOffId, s.personId))) return list.slice();
        return list.concat([newAssignment({
            personId: s.personId,
            roleSlug: ONE_OFF_SLUG,
            slotId: null,
            oneOffId: s.oneOffId,
            label: s.label,
        }, actor)]);
    }

    function removeFromOneOff(assignments, oneOffId, personId) {
        return (assignments || []).filter(a => !sameOneOff(a, oneOffId, personId));
    }

    function setOneOffState(assignments, oneOffId, personId, state, actor) {
        assertState(state);
        return (assignments || []).map(a => (
            sameOneOff(a, oneOffId, personId) ? setState(a, state, actor) : a
        ));
    }

    // ── The participant list ──────────────────────────────────────────────────
    //
    // Everyone currently holding a Role here — INCLUDING people who declined,
    // because they keep their place until somebody replaces them. This list is
    // what a security rule checks `participant` visibility against, so it is
    // denormalised onto the occurrence.

    function participantIds(assignments) {
        const seen = [];
        (assignments || []).forEach(a => {
            if (a && a.personId && seen.indexOf(a.personId) === -1) seen.push(a.personId);
        });
        return seen;
    }

    // ── The three-way switch every surface keys off ──────────────────────────

    const stateOf = a => ((a && a.state) || STATES.PENDING);

    const STATE_LABELS = Object.freeze({
        [STATES.PENDING]: 'Pending',
        [STATES.CONFIRMED]: 'Confirmed',
        [STATES.DECLINED]: 'Declined',
    });

    // Pending is calm on purpose. Declined is the only loud state, and it
    // escalates across four surfaces — the slot row, the role card's border, the
    // event banner, and the calendar chip — all keyed off this one switch rather
    // than each branching on state itself.
    const STATE_TONES = Object.freeze({
        [STATES.PENDING]: 'calm',
        [STATES.CONFIRMED]: 'good',
        [STATES.DECLINED]: 'attention',
    });

    // What the PERSON THEMSELVES is shown. "Pending" is the organiser's word —
    // it describes their wait, not your position. To the member who has not
    // answered yet, the honest word is Unconfirmed (MS-20).
    //
    // The STATE does not change, only the label: `stateLabel` stays the one
    // place a state becomes words, so a second wording cannot drift from this.
    const OWNER_STATE_LABELS = Object.freeze({
        [STATES.PENDING]: 'Unconfirmed',
    });

    function stateLabel(assignment, opts) {
        const state = stateOf(assignment);
        if (opts && opts.asOwner && OWNER_STATE_LABELS[state]) {
            return OWNER_STATE_LABELS[state];
        }
        return STATE_LABELS[state];
    }

    function stateTone(assignment) {
        return STATE_TONES[stateOf(assignment)];
    }

    const assignmentsOf = o => ((o && o.assignments) || []);

    // Does anything here need sorting? One place, so the calendar cell glyph, the
    // chip flag, the card border, the banner and the *Needs sorting* rail cannot
    // disagree about it.
    function needsAttention(occurrence) {
        return assignmentsOf(occurrence).some(a => stateOf(a) === STATES.DECLINED);
    }

    // Can a declined place on this Event go looking for somebody? (MS-20)
    //
    // A `participant`-rung Event's cannot. The cover list exists to reach people
    // who are NOT in the Event, and at that rung there is nobody it could reach
    // without disclosing the very thing the rung protects. Fails closed on an
    // unstamped or unrecognised occurrence — an unstamped one is refused to
    // everybody by the security rule anyway, so listing it would only advertise
    // a place nobody could then open.
    //
    // ⚠ THE ONE DEFINITION. The cover store, and both server callables, read
    // this rather than restating the rung rule. Three copies of it was three
    // chances for the list and the writer to disagree about the same Event.
    function canBeCovered(occurrence) {
        const visibility = visibilityOf(occurrence);
        return !!visibility
            && VISIBILITY_ORDER.indexOf(visibility) !== -1
            && visibility !== 'participant';
    }

    // Is somebody out looking for cover here, or is this one going nowhere?
    //
    // `needsAttention` alone cannot tell an editor those apart, and they want
    // opposite things from them: a place that is out for cover may well sort
    // itself out, and one that cannot be listed is theirs to fill today.
    function outForCover(occurrence) {
        return needsAttention(occurrence) && canBeCovered(occurrence);
    }

    // Is this one the editor's to fill TODAY? (MS-20, MS-207)
    //
    // ⚠ THIS IS THE ONE THE RED GLYPH READS, not `needsAttention`. Red means
    // somebody has to do something. A place that is out for cover has already
    // been put in front of the whole church and may well fill itself, so
    // flagging it red teaches the editor that red is usually nothing — and then
    // the one that really is stuck reads the same as the four that are not.
    //
    // The Event's rung decides it, and every declined place on one Event shares
    // that rung, so this is honestly an Event-level answer rather than a
    // per-place one.
    function needsEditor(occurrence) {
        return needsAttention(occurrence) && !canBeCovered(occurrence);
    }

    // How many people were never heard from. Zero renders nothing — the past-event
    // prompt is scaffolding and must not nag when there is nothing to ask.
    function unconfirmedCount(occurrence) {
        return assignmentsOf(occurrence).filter(a => stateOf(a) === STATES.PENDING).length;
    }

    // ── Conversion: the plan becomes the fact ────────────────────────────────

    // A deterministic Involvement id, so running the job twice writes one record.
    // The slot (or the one-off job) is part of the key because the same person can
    // legitimately hold two Roles at one Event.
    function involvementIdFor(occurrence, assignment) {
        const o = occurrence || {};
        const a = assignment || {};
        const within = a.oneOffId || a.slotId || 'x';
        return [o.id || o.date, a.roleSlug, within, a.personId].join('__');
    }

    // The Involvement an Assignment becomes. Carries the Event series, since
    // fairness is counted per series (ADR-0016 §5) — and for a one-off Role, the
    // reserved slug with the job's label kept in metadata, so the person who
    // quietly unlocks the hall reads as someone who serves.
    function serveRecordFor(occurrence, assignment) {
        const o = occurrence || {};
        const a = assignment || {};
        const record = {
            involvementId: involvementIdFor(o, a),
            personId: a.personId,
            type: a.roleSlug,
            serviceDate: o.date,
            seriesId: o.seriesId || SUNDAY_SERVICE_ID,
        };
        if (a.roleSlug === ONE_OFF_SLUG) {
            record.metadata = { label: a.label || null, oneOffId: a.oneOffId || null };
        }
        return record;
    }

    // Applied once the date has passed:
    //
    //   Confirmed → a serve record. They said yes, the day came, it counts.
    //   Declined  → nothing, ever.
    //   Pending   → nothing, but NOT discarded: an open question for an editor.
    //
    // Silence is never counted as a yes, and never silently lost. A serve log with
    // silent gaps is worse than one with open questions — a fairness engine
    // reading a log full of gaps looks like it is working while concluding that
    // nobody has served in months.
    function conversion(occurrence) {
        const serves = [];
        const questions = [];
        // ⚠ A date that did not happen converts into nothing. A cancelled
        // date keeps its roster (so un-cancelling restores it), and a
        // confirmed place on it is not somebody who served — counting it
        // would tell fairness they did.
        if (notHappening(occurrence)) return { serves: serves, questions: questions };

        assignmentsOf(occurrence).forEach(assignment => {
            const state = stateOf(assignment);
            if (state === STATES.CONFIRMED) {
                serves.push(serveRecordFor(occurrence, assignment));
            } else if (state === STATES.PENDING) {
                questions.push({
                    personId: assignment.personId,
                    roleSlug: assignment.roleSlug,
                    label: assignment.label || null,
                    assignment: assignment,
                });
            }
            // Declined falls through deliberately: it is neither a serve record
            // nor a question. They told us; there is nothing to ask.
        });

        return { serves: serves, questions: questions };
    }

    // ── Visibility ────────────────────────────────────────────────────────────

    // The Sunday Service is permanently public — its occurrences are the
    // `services/{date}` documents the congregant-facing Service Guide reads. Not
    // a disabled control in the UI: a settled statement (ADR-0018 §5).
    function visibilityOf(occurrence) {
        if (occurrence && occurrence.seriesId === SUNDAY_SERVICE_ID) return 'public';
        return occurrence && occurrence.visibility;
    }

    function isVisibilityEditable(occurrence) {
        return !(occurrence && occurrence.seriesId === SUNDAY_SERVICE_ID);
    }

    function rungsFor(rank) {
        const Access = access();
        if (Access) return Access.eventRungsFor(rank);
        return RUNGS_BY_RANK[rank] || ['public'];
    }

    // Can this viewer see this occurrence? Fails closed: an occurrence with no
    // visibility set, or an unrecognised one, is readable by nobody.
    function canSee(rank, occurrence, personId) {
        const visibility = visibilityOf(occurrence);
        if (VISIBILITY_ORDER.indexOf(visibility) === -1) return false;

        if (rungsFor(rank).indexOf(visibility) !== -1) return true;

        // The one rung rank cannot answer.
        if (visibility === 'participant' && personId) {
            return ((occurrence && occurrence.participantIds) || []).indexOf(personId) !== -1;
        }
        return false;
    }

    // Changing a series' visibility restamps ALL of its occurrences, past ones
    // included — otherwise making something private would leave every past date
    // of it public.
    function restampVisibility(occurrences, visibility, rosterShared) {
        return (occurrences || []).map(o => Object.assign({}, o, {
            visibility: visibility,
            rosterShared: rosterShared === true,
        }));
    }

    // ── The query constraint ─────────────────────────────────────────────────
    //
    // ⚠ Read this before debugging an "empty" calendar.
    //
    // Firestore evaluates security rules PER RETURNED DOCUMENT and fails the whole
    // query if any document would fail. So the Calendar MUST constrain its own
    // reads. An unconstrained query does not return fewer rows — it errors
    // outright, and the error looks exactly like "this church has no events".
    //
    // The same trap is already documented in firestore.rules for the relationship
    // collections. It is the most likely serious bug in MS-99 and the least
    // likely to be noticed by eye.
    //
    // Firestore cannot express "visible by my rank OR I am a participant" as a
    // single filter, so it is TWO queries merged client-side:
    //
    //   1. .where('visibility', 'in', q.rungs)
    //   2. .where('visibility', '==', q.participantRung)
    //      .where('participantIds', 'array-contains', q.participantId)   (if any)
    //
    // The SECOND query must pin the rung too. Holding a Role on an Event grants
    // sight of it only at the `participant` rung — being a participant of an
    // elder-level Event does not let a member read it. Left unpinned, query 2
    // returns those elder-level rows, they fail the rule, and the WHOLE query
    // errors: an empty calendar, for a viewer who should have seen plenty.
    function visibilityQueryFor(rank, personId) {
        const rungs = rungsFor(rank).slice();
        // Ranks that already reach `participant` need no second query — asking
        // twice would only be work. A member does need it, because rungsFor()
        // deliberately leaves the rung out of their rank list.
        const needsParticipantQuery = rungs.indexOf('participant') === -1;
        return {
            rungs: rungs,
            participantId: (rank && personId && needsParticipantQuery) ? personId : null,
            participantRung: 'participant',
        };
    }

    // The two result sets, de-duplicated by id. An Event that satisfies both
    // queries is one Event.
    function mergeVisibleOccurrences(byRank, byParticipation) {
        const seen = new Set();
        const out = [];
        [].concat(byRank || [], byParticipation || []).forEach(o => {
            const key = o && (o.id != null ? o.id : o.date);
            if (key == null || seen.has(key)) return;
            seen.add(key);
            out.push(o);
        });
        return out;
    }

    const EventsOccurrenceCore = {
        // vocabulary
        FREQ,
        ENDS,
        STATES,
        STATE_VALUES,
        ONE_OFF_SLUG,
        VISIBILITY_ORDER,
        SUNDAY_SERVICE_ID,
        MAX_SPAN_DAYS,
        // occurrences
        datesBetween,
        // running over several days
        endDateOf,
        isMultiDay,
        spanLength,
        spanDates,
        coversDate,
        overlapsRange,
        spanError,
        occurrenceId,
        parseOccurrenceId,
        LITURGICAL_SERVICE_FIELDS,
        liturgicalHolders,
        liturgicalPlaces,
        liturgicalClashes,
        clashSentence,
        prayerElements,
        liturgyPlaceList,
        liturgyPlaceForField,
        liturgyHolderAt,
        liturgyHoldersOf,
        liturgyChange,
        applyLiturgyChange,
        isEmptyChange,
        liturgyChangeBetween,
        placeClashes,
        notHappening,
        timeOf,
        locationOf,
        eventDescriptionOf,
        dateDescriptionOf,
        movedNote,
        dayMonth,
        mergeOccurrences,
        orphanedOccurrences,
        // assignments
        newAssignment,
        setState,
        assignToSlot,
        clearSlot,
        setStateAt,
        // one-off Roles
        assignToOneOff,
        removeFromOneOff,
        setOneOffState,
        // derived
        participantIds,
        stateOf,
        stateLabel,
        stateTone,
        needsAttention,
        canBeCovered,
        outForCover,
        needsEditor,
        unconfirmedCount,
        // conversion
        conversion,
        serveRecordFor,
        involvementIdFor,
        // visibility
        visibilityOf,
        isVisibilityEditable,
        rungsFor,
        canSee,
        restampVisibility,
        visibilityQueryFor,
        mergeVisibleOccurrences,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = EventsOccurrenceCore;
    }
    if (global) {
        global.EventsOccurrenceCore = EventsOccurrenceCore;
    }
})(typeof window !== 'undefined' ? window : null);
