// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/scheduled-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Scheduled Core — the pure model for Scheduled payments (MOS-36).
//
// A Scheduled payment is money the church sends or is charged on a schedule
// (a missionary each month, an autopay), kept on a Budget line (CONTEXT.md,
// Giving and finance). Like a Task series (ADR 0060), its dates are computed
// from its rule and never stored. A **mark** is stored only once there is
// something to say about one date: paid (by a QuickBooks charge, or by hand)
// or skipped. What lives here, and nowhere else:
//
//   1. The dates a payment falls on. The rule is a repeating transfer's
//      (FundsCore.ruleDates): a day of the month, every month or chosen months.
//   2. Whether a QuickBooks charge pays a date: the same vendor
//      (VendorCore.vendorKey), about the same amount (10% or $5, whichever is
//      more), within 10 days either side.
//   3. The marks a sync writes: each charge pays at most one date, the nearest.
//   4. A date's state: paid, skipped, upcoming, due, or missed once the
//      10 days a charge may still arrive in have passed.
//   5. Spotting a repeating charge in spending history, to offer it.
//   6. Yearly totals by payee and by line, and what may be saved.
//
// Dates are YYYY-MM-DD strings, which compare as text. Money is whole cents.
//
// Loaded as a classic <script> (window.ScheduledCore) after funds-core.js and
// vendor-core.js, and exported for Node; copied into functions/shared/ by
// scripts/sync-shared-to-functions.js.

(function (global) {
    'use strict';

    const inNode = typeof require === 'function' && typeof module !== 'undefined' && !!module.exports;
    /** @type {*} */
    const Funds = inNode ? require('./funds-core.js') : /** @type {*} */ (global).FundsCore;
    /** @type {*} */
    const Vendor = inNode ? require('./vendor-core.js') : /** @type {*} */ (global).VendorCore;

    /** @typedef {{day: number, months?: ?number[]}} Rule */
    /** @typedef {'link'|'autopay'|'check'} Method */
    /** @typedef {{id: string, payee: string, vendorKey: string, cents: number, lineId: string, rule: Rule, method: Method, payLink: string, note: string, start: string, end: ?string}} Scheduled */
    // A mark's state is 'paid' or 'skipped'; by is 'quickbooks' or 'hand'.
    /** @typedef {{id: string, scheduledId: string, date: string, state: string, by: string, rowId?: string}} Mark */
    /** @typedef {{id: string, kind: string, direction: string, who: string, netCents: number, date: string, lineId: ?string}} Row */
    /** @typedef {'paid'|'skipped'|'upcoming'|'due'|'missed'} Status */
    /** @typedef {{vendorKey: string, payee: string, cents: number, lineId: ?string, rule: Rule, every: 'month'|'year', count: number, lastDate: string}} RepeatingCharge */

    const METHODS = Object.freeze(['link', 'autopay', 'check']);

    /** A charge may land this many days either side of a payment's date. */
    const MATCH_DAYS = 10;
    /** The amount may be off by this share, or by MATCH_CENTS, whichever is more. */
    const MATCH_SHARE = 0.10;
    const MATCH_CENTS = 500;

    /** How far back the Upcoming list keeps a missed or due date. */
    const UPCOMING_BACK_DAYS = 60;
    /** How far ahead it looks: enough for the next two of a monthly payment
     * whatever day of the month today is (Dec 2 to Feb 1 is 61 days). */
    const UPCOMING_AHEAD_DAYS = 62;
    /** A paid or skipped date stays on the Upcoming list this long. */
    const DONE_SHOWN_DAYS = 14;

    /** A repeating charge needs at least this many. */
    const REPEAT_MIN = 3;

    const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
    const isDate = (/** @type {*} */ d) => typeof d === 'string' && DATE_RE.test(d);
    const DAY_MS = 24 * 60 * 60 * 1000;

    /** @param {string} date @param {number} days @return {string} */
    function addDays(date, days) {
        return new Date(Date.parse(date + 'T00:00:00Z') + days * DAY_MS).toISOString().slice(0, 10);
    }

    /** @param {string} a @param {string} b @return {number} days from a to b */
    function daysBetween(a, b) {
        return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY_MS);
    }

    /** @param {{date: string}} a @param {{date: string}} b @return {number} earliest first */
    const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

    /** @param {number} cents @return {number} how far an amount may be off */
    function tolerance(cents) {
        return Math.max(Math.round(Math.abs(cents) * MATCH_SHARE), MATCH_CENTS);
    }

    /**
     * @param {string} scheduledId
     * @param {string} date
     * @return {string}
     */
    function markId(scheduledId, date) {
        return `${scheduledId}_${date}`;
    }

    // ── Dates ────────────────────────────────────────────────────────────────

    /**
     * The dates a payment falls on from `first` through `last`, both inclusive.
     * @param {Scheduled} s
     * @param {string} first
     * @param {string} last
     * @return {string[]}
     */
    function occurrences(s, first, last) {
        const from = s.start > first ? s.start : first;
        const to = s.end && s.end < last ? s.end : last;
        return Funds.ruleDates(s.rule, from, to);
    }

    // ── Matching ─────────────────────────────────────────────────────────────

    /** @param {Row} row */
    const isSpendingOut = (row) => row.kind === 'spending' && row.direction === 'out';

    /**
     * Whether a Ledger row could be this payment on this date.
     * @param {Scheduled} s
     * @param {string} date
     * @param {Row} row
     * @return {boolean}
     */
    function matches(s, date, row) {
        if (!isSpendingOut(row)) return false;
        if (!s.vendorKey || Vendor.vendorKey(row.who) !== s.vendorKey) return false;
        if (Math.abs(row.netCents - s.cents) > tolerance(s.cents)) return false;
        return Math.abs(daysBetween(date, row.date)) <= MATCH_DAYS;
    }

    /**
     * The paid marks a sync should write: every unmarked date a charge pays.
     * Each charge pays at most one date and each date takes one charge, the
     * nearest pairs first. A date already marked, and a charge already linked,
     * are left alone.
     * @param {Scheduled[]} scheduled
     * @param {Mark[]} marks every stored mark
     * @param {Row[]} rows spending rows to look through
     * @param {string} today
     * @return {Mark[]}
     */
    function matchMarks(scheduled, marks, rows, today) {
        const marked = new Set(marks.map((m) => m.id));
        const linked = new Set(marks.map((m) => m.rowId).filter(Boolean));
        const free = rows.filter((r) => isSpendingOut(r) && !linked.has(r.id));
        if (!free.length) return [];
        const dates = free.map((r) => r.date).sort();
        const first = addDays(dates[0], -MATCH_DAYS);
        const last = addDays(dates[dates.length - 1] > today ? dates[dates.length - 1] : today, MATCH_DAYS);

        /** @type {Array<{s: Scheduled, date: string, row: Row, days: number, off: number}>} */
        const pairs = [];
        for (const s of scheduled) {
            for (const date of occurrences(s, first, last)) {
                if (marked.has(markId(s.id, date))) continue;
                for (const row of free) {
                    if (!matches(s, date, row)) continue;
                    pairs.push({ s, date, row, days: Math.abs(daysBetween(date, row.date)), off: Math.abs(row.netCents - s.cents) });
                }
            }
        }
        pairs.sort((a, b) => a.days - b.days || a.off - b.off || byDate(a, b));

        /** @type {Mark[]} */
        const out = [];
        const usedRows = new Set();
        const usedDates = new Set();
        for (const p of pairs) {
            const id = markId(p.s.id, p.date);
            if (usedRows.has(p.row.id) || usedDates.has(id)) continue;
            usedRows.add(p.row.id);
            usedDates.add(id);
            out.push({ id, scheduledId: p.s.id, date: p.date, state: 'paid', by: 'quickbooks', rowId: p.row.id });
        }
        return out.sort(byDate);
    }

    // ── State ────────────────────────────────────────────────────────────────

    /**
     * @param {string} date
     * @param {?{state: string, by?: string}} mark
     * @param {string} today
     * @return {Status}
     */
    function status(date, mark, today) {
        if (mark && mark.state === 'paid') return 'paid';
        if (mark && mark.state === 'skipped') return 'skipped';
        if (date > today) return 'upcoming';
        return daysBetween(date, today) > MATCH_DAYS ? 'missed' : 'due';
    }

    /**
     * What's due around today, in date order: missed and due dates from the
     * last 60 days, everything in the next two months, and paid or skipped ones for
     * two weeks after their date.
     * @param {Scheduled[]} scheduled
     * @param {Mark[]} marks
     * @param {string} today
     * @return {Array<{scheduled: Scheduled, date: string, status: Status, mark: ?Mark}>}
     */
    function upcoming(scheduled, marks, today) {
        /** @type {Map<string, Mark>} */
        const byId = new Map(marks.map((m) => [m.id, m]));
        const doneFrom = addDays(today, -DONE_SHOWN_DAYS);
        /** @type {Array<{scheduled: Scheduled, date: string, status: Status, mark: ?Mark}>} */
        const out = [];
        for (const s of scheduled) {
            for (const date of occurrences(s, addDays(today, -UPCOMING_BACK_DAYS), addDays(today, UPCOMING_AHEAD_DAYS))) {
                const mark = byId.get(markId(s.id, date)) || null;
                const st = status(date, mark, today);
                if ((st === 'paid' || st === 'skipped') && date < doneFrom) continue;
                out.push({ scheduled: s, date, status: st, mark });
            }
        }
        return out.sort((a, b) => byDate(a, b) || a.scheduled.payee.localeCompare(b.scheduled.payee));
    }

    // ── Spotting repeating charges ───────────────────────────────────────────

    const CADENCES = Object.freeze([
        { every: /** @type {'month'} */ ('month'), min: 26, max: 35, staleAfter: 45 },
        { every: /** @type {'year'} */ ('year'), min: 350, max: 380, staleAfter: 400 },
    ]);

    /**
     * Repeating charges in spending history worth offering as Scheduled
     * payments: the newest run of at least three charges from one vendor, a
     * month or a year apart, each within the match tolerance of the newest,
     * the newest still recent. Vendors already tracked by a payment that
     * hasn't ended, and dismissed ones, are left out.
     * @param {Row[]} rows
     * @param {Scheduled[]} scheduled
     * @param {string[]} dismissed vendor keys
     * @param {string} today
     * @return {RepeatingCharge[]} largest first
     */
    function repeatingCharges(rows, scheduled, dismissed, today) {
        const skip = new Set(dismissed);
        for (const s of scheduled) if (!s.end || s.end >= today) skip.add(s.vendorKey);

        /** @type {Map<string, Row[]>} */
        const byVendor = new Map();
        for (const row of rows) {
            if (!isSpendingOut(row)) continue;
            const key = Vendor.vendorKey(row.who);
            if (!key || skip.has(key)) continue;
            if (!byVendor.has(key)) byVendor.set(key, []);
            /** @type {Row[]} */ (byVendor.get(key)).push(row);
        }

        /** @type {RepeatingCharge[]} */
        const out = [];
        for (const [key, list] of byVendor) {
            if (list.length < REPEAT_MIN) continue;
            const newest = list.slice().sort((a, b) => byDate(b, a));
            const head = newest[0];
            const gap = daysBetween(newest[1].date, head.date);
            const cadence = CADENCES.find((c) => gap >= c.min && gap <= c.max);
            if (!cadence || daysBetween(head.date, today) > cadence.staleAfter) continue;
            let count = 1;
            for (let i = 1; i < newest.length; i++) {
                const step = daysBetween(newest[i].date, newest[i - 1].date);
                if (step < cadence.min || step > cadence.max) break;
                if (Math.abs(newest[i].netCents - head.netCents) > tolerance(head.netCents)) break;
                count += 1;
            }
            if (count < REPEAT_MIN) continue;
            const day = Number(head.date.slice(8, 10));
            const month = Number(head.date.slice(5, 7));
            out.push({
                vendorKey: key,
                payee: head.who,
                cents: head.netCents,
                lineId: head.lineId || null,
                rule: cadence.every === 'month' ? { day } : { day, months: [month] },
                every: cadence.every,
                count,
                lastDate: head.date,
            });
        }
        return out.sort((a, b) => b.cents - a.cents || a.payee.localeCompare(b.payee));
    }

    /**
     * The Scheduled payment tracking a Repeating charge makes: an autopay from today.
     * @param {RepeatingCharge} sug
     * @param {string} today
     * @return {Omit<Scheduled, 'id'|'vendorKey'>}
     */
    function fromRepeatingCharge(sug, today) {
        return {
            payee: sug.payee, cents: sug.cents, lineId: /** @type {string} */ (sug.lineId), rule: sug.rule,
            method: 'autopay', payLink: '', note: '', start: today, end: null,
        };
    }

    // ── Yearly totals ────────────────────────────────────────────────────────

    /**
     * What the church pays in a stretch (a financial year), by payee and by
     * line, largest first. Every date counts, paid or still to come, except
     * one marked skipped: that money isn't going out.
     * @param {Scheduled[]} scheduled
     * @param {{start: string, end: string}} range
     * @param {Mark[]} [marks]
     * @return {{byPayee: Array<{vendorKey: string, payee: string, cents: number, count: number}>, byLine: Array<{lineId: string, cents: number}>, total: number}}
     */
    function yearlyTotals(scheduled, range, marks) {
        const skipped = new Set((marks || []).filter((m) => m.state === 'skipped').map((m) => m.id));
        /** @type {Map<string, {vendorKey: string, payee: string, cents: number, count: number}>} */
        const payees = new Map();
        /** @type {Map<string, number>} */
        const lines = new Map();
        let total = 0;
        for (const s of scheduled) {
            const n = occurrences(s, range.start, range.end).filter((d) => !skipped.has(markId(s.id, d))).length;
            if (!n) continue;
            const cents = n * s.cents;
            const key = s.vendorKey || s.payee;
            const p = payees.get(key) || { vendorKey: key, payee: s.payee, cents: 0, count: 0 };
            p.cents += cents;
            p.count += n;
            payees.set(key, p);
            lines.set(s.lineId, (lines.get(s.lineId) || 0) + cents);
            total += cents;
        }
        return {
            byPayee: [...payees.values()].sort((a, b) => b.cents - a.cents || a.payee.localeCompare(b.payee)),
            byLine: [...lines].map(([lineId, cents]) => ({ lineId, cents })).sort((a, b) => b.cents - a.cents),
            total,
        };
    }

    // ── What may be saved ────────────────────────────────────────────────────

    /**
     * @param {*} s a Scheduled payment as typed
     * @return {string[]} error codes, none when it may be saved
     */
    function scheduledErrors(s) {
        if (!String(s.payee || '').trim()) return ['payee-missing'];
        if (!Number.isInteger(s.cents) || s.cents <= 0) return ['bad-amount'];
        if (!s.lineId) return ['line-missing'];
        const rule = s.rule || {};
        const goodDay = Number.isInteger(rule.day) && rule.day >= 1 && rule.day <= 31;
        const goodMonths = rule.months == null || (Array.isArray(rule.months) && rule.months.length > 0
            && rule.months.every((/** @type {*} */ m) => Number.isInteger(m) && m >= 1 && m <= 12));
        if (!goodDay || !goodMonths) return ['bad-rule'];
        if (!METHODS.includes(s.method)) return ['bad-method'];
        if (s.payLink && !/^https?:\/\/\S+$/i.test(String(s.payLink).trim())) return ['bad-link'];
        if (!isDate(s.start) || (s.end != null && !isDate(s.end))) return ['bad-date'];
        if (s.end != null && s.end < s.start) return ['end-before-start'];
        return [];
    }

    /** @type {Readonly<Record<string, string>>} */
    const ERROR_WORDS = Object.freeze({
        'payee-missing': 'Say who the money goes to.',
        'bad-amount': 'Type an amount in dollars, like 250 or 19.99.',
        'line-missing': 'Pick the budget line it comes out of.',
        'bad-rule': 'Pick a day of the month, and at least one month.',
        'bad-method': 'Pick how it is paid.',
        'bad-link': 'A pay link starts with https://',
        'bad-date': 'Pick a date.',
        'end-before-start': 'The last date is before the first.',
        'has-marks': 'Some of its dates are marked paid or skipped. Stop it instead, so they stay.',
    });

    /** @param {string} code @return {string} */
    function errorWords(code) {
        return ERROR_WORDS[code] || 'That can\'t be saved.';
    }

    /** @type {Readonly<Record<Method, string>>} */
    const METHOD_WORDS = Object.freeze({ link: 'Pay link', autopay: 'Autopay', check: 'Check' });

    const ScheduledCore = {
        METHODS,
        METHOD_WORDS,
        MATCH_DAYS,
        markId,
        daysBetween,
        occurrences,
        matches,
        matchMarks,
        status,
        upcoming,
        repeatingCharges,
        fromRepeatingCharge,
        yearlyTotals,
        scheduledErrors,
        errorWords,
        ruleWords: Funds.ruleWords,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = ScheduledCore;
    } else {
        /** @type {*} */ (global).ScheduledCore = ScheduledCore;
    }
}(typeof window !== 'undefined' ? window : globalThis));
