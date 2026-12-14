// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/funds-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Funds Core — the pure model for Funds, Transfers and the bank balance (MOS-25).
//
// A Fund is an envelope inside the church's one bank account (CONTEXT.md,
// Giving and finance). What lives here, and nowhere else:
//
//   1. A fund's balance on a date: its starting balance (from its start date),
//      plus the Ledger rows labelled with it, plus Transfers in, less
//      Transfers out. It may go below zero; the screen shows that in red.
//   2. General, which is never stored: the bank balance on or before the date,
//      less every other fund (closed ones too: a closed fund is at zero).
//      Unknown (null) until a bank balance has been typed in.
//   3. When a repeating Transfer falls due. Each names a day of the
//      month (a day past a short month's end falls on its last day) and,
//      optionally, which months. Each due Transfer's id is
//      `{repeatingId}_{date}`, so writing it twice writes it once.
//   4. What may be saved: fund names, transfers, repeating transfers, closing a fund.
//
// Transfers are not Ledger rows. They never count as revenue or spending.
//
// Dates are YYYY-MM-DD strings, which compare as text. Money is whole cents.
//
// Loaded as a classic <script> (window.FundsCore) and exported for Node;
// copied into functions/shared/ by scripts/sync-shared-to-functions.js.

(function (global) {
    'use strict';

    /** @typedef {{id: string, name: string, startingBalanceCents: number, startDate: string, closed: boolean}} Fund */
    /** @typedef {{id?: string, from: string, to: string, cents: number, date: string, note?: string, repeatingId?: ?string}} Transfer */
    /** @typedef {{fundId: string, date: string, cents: number}} FundRow */
    /** @typedef {{day: number, months?: ?number[]}} Rule */
    /** @typedef {{id: string, from: string, to: string, cents: number, note?: string, rule: Rule, start: string, end?: ?string, active: boolean}} Repeating */
    /** @typedef {{cents: number, asOf: string, enteredAt?: number, enteredBy?: string}} BankBalance */
    /** @typedef {{rows?: FundRow[], transfers?: Transfer[]}} Movements */

    /** The reserved id of General. Never a stored fund. */
    const GENERAL = 'general';
    const GENERAL_NAME = 'General';

    /** A date after every real one: a balance "on" it counts every movement. */
    const END_OF_TIME = '9999-12-31';

    /** The church keeps its books in its own time zone, wherever a screen is. */
    const CHURCH_TIMEZONE = 'America/Chicago';

    const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
    const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

    const isCents = (/** @type {*} */ n) => Number.isInteger(n);
    const isDate = (/** @type {*} */ d) => typeof d === 'string' && DATE_RE.test(d);

    // ── Balances ─────────────────────────────────────────────────────────────

    /**
     * A fund's balance at the end of a day.
     * @param {Fund} fund
     * @param {Movements} moves
     * @param {string} date YYYY-MM-DD
     * @return {number} cents
     */
    function fundBalance(fund, moves, date) {
        let cents = fund.startDate <= date ? (fund.startingBalanceCents || 0) : 0;
        for (const r of moves.rows || []) {
            if (r.fundId === fund.id && r.date <= date) cents += r.cents;
        }
        for (const t of moves.transfers || []) {
            if (t.date > date) continue;
            if (t.to === fund.id) cents += t.cents;
            if (t.from === fund.id) cents -= t.cents;
        }
        return cents;
    }

    /**
     * The bank balance that holds on a date: the one with the latest date on
     * or before it; for two on the same date, the one entered last.
     * @param {BankBalance[]} entries
     * @param {string} date
     * @return {?BankBalance}
     */
    function latestBankBalance(entries, date) {
        /** @type {?BankBalance} */
        let best = null;
        for (const e of entries || []) {
            if (e.asOf > date) continue;
            if (!best || e.asOf > best.asOf || (e.asOf === best.asOf && (e.enteredAt || 0) >= (best.enteredAt || 0))) best = e;
        }
        return best;
    }

    /**
     * Every fund's balance and General's, at the end of a day.
     * @param {{funds: Fund[], bankBalances?: BankBalance[]} & Movements} data
     * @param {string} date
     * @return {{general: ?number, bank: ?BankBalance, funds: Record<string, number>}}
     */
    function balances(data, date) {
        /** @type {Record<string, number>} */
        const funds = {};
        let others = 0;
        for (const fund of data.funds) {
            if (fund.id === GENERAL) continue;
            funds[fund.id] = fundBalance(fund, data, date);
            others += funds[fund.id];
        }
        const bank = latestBankBalance(data.bankBalances || [], date);
        return { general: bank ? bank.cents - others : null, bank, funds };
    }

    // ── Repeating transfers ──────────────────────────────────────────────────

    /** @param {number} y @param {number} m 1–12 */
    function daysIn(y, m) {
        return new Date(Date.UTC(y, m, 0)).getUTCDate();
    }

    /** @param {number} y @param {number} m @param {number} d */
    function iso(y, m, d) {
        return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }

    /**
     * @param {string} repeatingId
     * @param {string} date
     * @return {string}
     */
    function transferId(repeatingId, date) {
        return `${repeatingId}_${date}`;
    }

    /**
     * The dates a rule falls on from `first` through `last`, both inclusive.
     * A Scheduled payment's dates come from here too (ScheduledCore), so a
     * rule means the same thing on both.
     * @param {Rule} rule
     * @param {string} first
     * @param {string} last
     * @return {string[]}
     */
    function ruleDates(rule, first, last) {
        /** @type {string[]} */
        const out = [];
        if (first > last) return out;
        let y = Number(first.slice(0, 4));
        let m = Number(first.slice(5, 7));
        const endY = Number(last.slice(0, 4));
        const endM = Number(last.slice(5, 7));
        while (y < endY || (y === endY && m <= endM)) {
            if (!rule.months || rule.months.includes(m)) {
                const date = iso(y, m, Math.min(rule.day, daysIn(y, m)));
                if (date >= first && date <= last) out.push(date);
            }
            m += 1;
            if (m > 12) { m = 1; y += 1; }
        }
        return out;
    }

    /** @param {string} date @return {string} the day after */
    function dayAfter(date) {
        const d = new Date(date + 'T00:00:00Z');
        d.setUTCDate(d.getUTCDate() + 1);
        return d.toISOString().slice(0, 10);
    }

    /**
     * The Transfers a repeating makes after `after` (exclusive; null for
     * none written yet) through `through` (inclusive).
     * @param {Repeating} repeating
     * @param {?string} after
     * @param {string} through
     * @return {Array<Required<Transfer>>}
     */
    function dueTransfers(repeating, after, through) {
        if (!repeating.active) return [];
        const first = after && dayAfter(after) > repeating.start ? dayAfter(after) : repeating.start;
        const last = repeating.end && repeating.end < through ? repeating.end : through;
        return ruleDates(repeating.rule, first, last).map((date) => ({
            id: transferId(repeating.id, date),
            from: repeating.from,
            to: repeating.to,
            cents: repeating.cents,
            date,
            note: repeating.note || '',
            repeatingId: repeating.id,
        }));
    }

    /**
     * The next date a repeating falls due, on or after `from`; null if never.
     * @param {Repeating} repeating
     * @param {string} from
     * @return {?string}
     */
    function nextDue(repeating, from) {
        if (!repeating.active) return null;
        const first = from > repeating.start ? from : repeating.start;
        // Every rule falls at least once a year, so look to the end of the
        // same month a year on.
        const y = Number(first.slice(0, 4)) + 1;
        const m = Number(first.slice(5, 7));
        const yearOn = iso(y, m, daysIn(y, m));
        const last = repeating.end && repeating.end < yearOn ? repeating.end : yearOn;
        return ruleDates(repeating.rule, first, last)[0] || null;
    }

    /** @param {number} n @return {string} 1st, 2nd, 22nd … */
    function ordinal(n) {
        const tens = n % 100;
        if (tens >= 11 && tens <= 13) return n + 'th';
        return n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
    }

    /**
     * @param {Rule} rule
     * @return {string} e.g. "Monthly on the 1st", "On the 15th of Mar, Jun, Sep and Dec"
     */
    function ruleWords(rule) {
        const day = rule.day >= 31 ? 'the last day' : 'the ' + ordinal(rule.day);
        if (!rule.months || rule.months.length === 12) return `Monthly on ${day}`;
        const names = rule.months.slice().sort((a, b) => a - b).map((m) => MONTHS[m - 1]);
        const list = names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
        return `On ${day} of ${list}`;
    }

    // ── What may be saved ────────────────────────────────────────────────────

    /** @param {*} name */
    const norm = (name) => String(name || '').trim().toLowerCase();

    /**
     * @param {{id?: string, name: *, startingBalanceCents?: *}} fund
     * @param {Fund[]} funds every stored fund
     * @return {string[]} error codes, none when it may be saved
     */
    function fundErrors(fund, funds) {
        if (fund.id === GENERAL) return ['general-fixed'];
        const name = norm(fund.name);
        if (!name) return ['name-missing'];
        if (name === norm(GENERAL_NAME) || funds.some((f) => f.id !== fund.id && norm(f.name) === name)) return ['name-taken'];
        if (fund.startingBalanceCents != null && !isCents(fund.startingBalanceCents)) return ['bad-amount'];
        return [];
    }

    /**
     * Whether a fund may be closed now: only at zero, and not while an
     * active repeating transfer moves money in or out of it.
     * @param {string} fundId
     * @param {number} balance its balance today
     * @param {Array<{from: string, to: string, active: boolean}>} repeating
     * @param {number} [balanceAfter] its balance once every dated movement
     *   has happened (on END_OF_TIME), so a transfer dated later can't refill it
     * @return {?string} an error code, or null when it may close
     */
    function closeError(fundId, balance, repeating, balanceAfter) {
        if (fundId === GENERAL) return 'general-fixed';
        if (balance !== 0 || (balanceAfter != null && balanceAfter !== 0)) return 'not-empty';
        if (repeating.some((s) => s.active && (s.from === fundId || s.to === fundId))) return 'has-repeating';
        return null;
    }

    /**
     * @param {{from: string, to: string, cents: *}} t
     * @param {Fund[]} funds
     * @return {string[]}
     */
    function endsErrors(t, funds) {
        if (!isCents(t.cents) || t.cents <= 0) return ['bad-amount'];
        if (t.from === t.to) return ['same-fund'];
        for (const id of [t.from, t.to]) {
            if (id === GENERAL) continue;
            const f = funds.find((x) => x.id === id);
            if (!f) return ['no-such-fund'];
            if (f.closed) return ['fund-closed'];
        }
        return [];
    }

    /**
     * @param {{from: string, to: string, cents: *, date: *}} t
     * @param {Fund[]} funds
     * @return {string[]}
     */
    function transferErrors(t, funds) {
        const ends = endsErrors(t, funds);
        if (ends.length) return ends;
        return isDate(t.date) ? [] : ['bad-date'];
    }

    /**
     * @param {{from: string, to: string, cents: *, rule: *, start: *, end?: *}} s
     * @param {Fund[]} funds
     * @return {string[]}
     */
    function repeatingErrors(s, funds) {
        const ends = endsErrors(s, funds);
        if (ends.length) return ends;
        const rule = s.rule || {};
        const goodDay = Number.isInteger(rule.day) && rule.day >= 1 && rule.day <= 31;
        const goodMonths = rule.months == null || (Array.isArray(rule.months) && rule.months.length > 0
            && rule.months.every((/** @type {*} */ m) => Number.isInteger(m) && m >= 1 && m <= 12));
        if (!goodDay || !goodMonths) return ['bad-rule'];
        if (!isDate(s.start) || (s.end != null && !isDate(s.end))) return ['bad-date'];
        if (s.end != null && s.end < s.start) return ['end-before-start'];
        return [];
    }

    /**
     * A bank balance may be saved: whole cents (below zero if overdrawn), on
     * a date no later than today.
     * @param {{cents: *, asOf: *}} entry
     * @param {string} today
     * @return {string[]}
     */
    function bankErrors(entry, today) {
        if (!isCents(entry.cents)) return ['bad-amount'];
        if (!isDate(entry.asOf)) return ['bad-date'];
        if (entry.asOf > today) return ['future-bank'];
        return [];
    }

    // ── The list a screen shows ──────────────────────────────────────────────

    /**
     * Every fund with its balance at the end of a day: General first, then
     * open funds by name, then closed ones. The Budget tab and the elder's
     * financeTotals reply both draw this list.
     * @param {{funds: Fund[], bankBalances?: BankBalance[]} & Movements} data
     * @param {string} date
     * @return {Array<{id: string, name: string, closed: boolean, balance: ?number}>}
     */
    function fundList(data, date) {
        const b = balances(data, date);
        const others = data.funds.filter((f) => f.id !== GENERAL)
            .sort((x, y) => Number(x.closed === true) - Number(y.closed === true) || x.name.localeCompare(y.name))
            .map((f) => ({ id: f.id, name: f.name, closed: f.closed === true, balance: b.funds[f.id] }));
        return [{ id: GENERAL, name: GENERAL_NAME, closed: false, balance: b.general }].concat(others);
    }

    /**
     * Today's date where the church is, YYYY-MM-DD.
     * @param {Date} [now]
     * @return {string}
     */
    function churchToday(now) {
        // en-CA writes dates as YYYY-MM-DD.
        return new Intl.DateTimeFormat('en-CA', { timeZone: CHURCH_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
            .format(now || new Date());
    }

    /** @type {Readonly<Record<string, string>>} */
    const ERROR_WORDS = Object.freeze({
        'name-missing': 'Give the fund a name.',
        'name-taken': 'Another fund already has that name.',
        'bad-amount': 'Type an amount in dollars, like 1200 or 99.50.',
        'general-fixed': 'General is the bank balance less the other funds, so it can\'t be renamed, closed or given a starting balance.',
        'not-empty': 'Only an empty fund can be closed. Move its money to another fund first.',
        'has-repeating': 'A repeating transfer still uses this fund. Stop it first.',
        'same-fund': 'Pick two different funds.',
        'no-such-fund': 'That fund no longer exists. Refresh and try again.',
        'fund-closed': 'That fund is closed. Open it again first, or pick another.',
        'bad-date': 'Pick a date.',
        'bad-rule': 'Pick a day of the month, and at least one month.',
        'end-before-start': 'The last date is before the first.',
        'future-bank': 'A bank balance can\'t be for a day that hasn\'t come yet.',
    });

    /** @param {string} code @return {string} */
    function errorWords(code) {
        return ERROR_WORDS[code] || 'That can\'t be saved.';
    }

    const FundsCore = {
        GENERAL,
        GENERAL_NAME,
        END_OF_TIME,
        churchToday,
        fundBalance,
        latestBankBalance,
        balances,
        transferId,
        dueTransfers,
        nextDue,
        ruleDates,
        ruleWords,
        fundErrors,
        closeError,
        transferErrors,
        repeatingErrors,
        bankErrors,
        fundList,
        errorWords,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = FundsCore;
    } else {
        /** @type {*} */ (global).FundsCore = FundsCore;
    }
}(typeof window !== 'undefined' ? window : globalThis));
