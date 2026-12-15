// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/ledger-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Ledger Core — the pure model for the Ledger, Checks & cash and the
// Undeposited list (MOS-27).
//
// The Ledger is every movement of money, one row each (CONTEXT.md, Giving and
// finance). What lives here, and nowhere else:
//
//   1. What a check or cash entry needs before it may be saved, and the row
//      it makes. A check needs a giver, a check number, a check date and the
//      day it was received; cash may be anonymous. The row is dated the day
//      it was received. Its line comes from the giver rule (GiverCore), which
//      the server runs; anonymous cash lands on the Member gifts line unless
//      the treasurer picks another.
//   2. What may change. A check or cash gift may be fixed or deleted until it
//      is linked to a Bank deposit (MOS-29). Any row but a deposit may change
//      its line or fund; a line changed by hand is marked `lineByHand`, which
//      keeps it from being re-filed and tells QuickBooks to take it (MOS-28).
//   3. The Undeposited list: checks and cash with no deposit, by received day.
//   4. Filters, the nesting of gifts under their deposit, and the headline
//      figures (bank, General, each fund, how many need a look).
//   5. Actuals: what each line and fund took in or spent over a range. A
//      deposit is never counted: the gifts in it are.
//
// Money on a line is gross: what the giver gave, what was spent. Money in a
// fund is net: what reached the bank (a card fee never did).
//
// Dates are YYYY-MM-DD strings, which compare as text. Money is whole cents.
//
// Loaded as a classic <script> (window.LedgerCore, after funds-core.js) and
// exported for Node; copied into functions/shared/ by
// scripts/sync-shared-to-functions.js.

(function (global) {
    'use strict';

    const Funds = (typeof require === 'function' && typeof module !== 'undefined' && module.exports)
        ? require('./funds-core.js')
        : /** @type {*} */ (global).FundsCore;

    /**
     * @typedef {{id: string, date: string, direction: string, source: string, kind: string,
     *   giverId: ?string, who: string, lineId: ?string, lineReason?: string, lineByHand?: boolean, lineSource?: ?string,
     *   fundId: string, grossCents: number, feeCents: number, netCents: number,
     *   depositId: ?string, needsLook: boolean, imported?: boolean,
     *   check?: ?{number: string, date: string}, receivedDate?: ?string}} Row
     */
    /**
     * @typedef {{source: string, giverId?: ?string, grossCents: *, checkNumber?: *, checkDate?: *,
     *   receivedDate: *, fundId?: ?string, lineId?: ?string}} Entry
     */
    /** @typedef {{show?: 'all'|'in'|'out'|'look', fundId?: ?string, from?: ?string, to?: ?string}} Filter */
    /** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} Line */

    /** Where a row came from. */
    const SOURCES = Object.freeze(['check', 'cash', 'stripe', 'quickbooks', 'adjustment']);
    /** The two typed in by hand on Checks & cash. */
    const ENTRY_SOURCES = Object.freeze(['check', 'cash']);
    const SOURCE_LABELS = Object.freeze({
        check: 'Check', cash: 'Cash', stripe: 'Stripe', quickbooks: 'QuickBooks', adjustment: 'Adjustment',
        planning_center: 'Planning Center (imported)',
    });

    const ANONYMOUS = 'Anonymous';
    const BY_HAND = 'Changed by hand';

    const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
    const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
    const isDate = (/** @type {*} */ d) => typeof d === 'string' && DATE_RE.test(d);
    /** A Bank deposit row: the bank's own line, never revenue or a fund's money. */
    const isDeposit = (/** @type {{kind?: string}} */ r) => r.kind === 'deposit';
    /**
     * Whether a row counts toward a total or balance: not a deposit (its gifts
     * already count) and not Imported history (counted by no total).
     */
    const counts = (/** @type {{kind?: string, imported?: boolean}} */ r) => !isDeposit(r) && r.imported !== true;
    const filled = (/** @type {*} */ s) => String(s == null ? '' : s).trim() !== '';

    /** @param {string} day @return {string} "Jan 10" */
    function shortDay(day) {
        const [, m, d] = String(day).split('-').map(Number);
        return `${MONTHS[m - 1]} ${d}`;
    }

    // ── Entering a check or cash ─────────────────────────────────────────────

    /**
     * What stops an entry being saved.
     * @param {Entry} e
     * @param {string} today YYYY-MM-DD where the church is
     * @return {string[]} error codes, the first worth saying first; none when it may be saved
     */
    function entryErrors(e, today) {
        if (ENTRY_SOURCES.indexOf(e.source) === -1) return ['source'];
        const check = e.source === 'check';
        if (check && !e.giverId) return ['giver-missing'];
        if (!Number.isInteger(e.grossCents) || e.grossCents <= 0) return ['amount'];
        if (check && !filled(e.checkNumber)) return ['check-number'];
        if (check && !isDate(e.checkDate)) return ['check-date'];
        if (!isDate(e.receivedDate)) return ['received-date'];
        if (e.receivedDate > today) return ['future-received'];
        return [];
    }

    /**
     * The Ledger row an entry makes. Where the line comes from:
     *   a line picked on the form → that line, changed by hand;
     *   a giver → the giver rule's answer (GiverCore.lineForGift on the
     *     received date), with its reason;
     *   anonymous cash → the church's Member gifts line.
     * A row left with no line needs a look.
     * @param {Entry} e checked by entryErrors
     * @param {{giver?: ?{id: string, name: string}, answer?: ?{lineId: ?string, reason: string, member?: boolean}, memberLineId?: ?string}} ctx
     * @return {Omit<Row, 'id'>}
     */
    function entryRow(e, ctx) {
        const giver = ctx.giver || null;
        /** @type {{lineId: ?string, lineReason: string, lineByHand: boolean}} */
        let line;
        if (e.lineId) line = { lineId: e.lineId, lineReason: BY_HAND, lineByHand: true };
        else if (giver && ctx.answer) line = { lineId: ctx.answer.lineId, lineReason: ctx.answer.reason, lineByHand: false };
        else {
            line = ctx.memberLineId
                ? { lineId: ctx.memberLineId, lineReason: 'Cash with no giver: on the Member gifts line', lineByHand: false }
                : { lineId: null, lineReason: 'No line for Member gifts chosen yet. Choose one on the Givers tab.', lineByHand: false };
        }
        const cents = /** @type {number} */ (e.grossCents);
        return {
            date: /** @type {string} */ (e.receivedDate),
            direction: 'in',
            source: e.source,
            kind: 'gift',
            giverId: giver ? giver.id : null,
            who: giver ? giver.name : ANONYMOUS,
            lineId: line.lineId,
            lineReason: line.lineReason,
            lineByHand: line.lineByHand,
            // Who placed the line (MOS-32 reads it): a person, or nobody yet.
            lineSource: line.lineByHand ? 'person' : null,
            fundId: e.fundId || Funds.GENERAL,
            grossCents: cents,
            feeCents: 0,
            netCents: cents,
            check: e.source === 'check' ? { number: String(e.checkNumber).trim(), date: /** @type {string} */ (e.checkDate) } : null,
            receivedDate: /** @type {string} */ (e.receivedDate),
            depositId: null,
            needsLook: !line.lineId,
            imported: false,
        };
    }

    // ── What may change ──────────────────────────────────────────────────────

    /**
     * Whether a row may be fixed or deleted here: a check or cash gift not
     * yet linked to a deposit. Linked, it must be unlinked first (MOS-29).
     * @param {Row} row
     */
    function mayChange(row) {
        return ENTRY_SOURCES.indexOf(row.source) !== -1 && !row.depositId;
    }

    /**
     * Whether a row's line and fund may be changed: any row but a deposit,
     * which carries neither (its gifts do).
     * @param {Row} row
     */
    function mayRelabel(row) {
        return !isDeposit(row);
    }

    /**
     * @param {{lineId?: ?string, fundId?: ?string}} label
     * @param {Line[]} lines
     * @param {Array<{id: string, closed?: boolean}>} funds stored funds (General is never stored)
     * @return {string[]}
     */
    function labelErrors(label, lines, funds) {
        if (label.lineId !== undefined) {
            const line = lines.find((l) => l.id === label.lineId);
            if (!line || line.retired || lines.some((l) => l.parentId === line.id)) return ['line'];
        }
        if (label.fundId !== undefined && label.fundId !== Funds.GENERAL) {
            const fund = funds.find((f) => f.id === label.fundId);
            if (!fund || fund.closed) return ['fund'];
        }
        return [];
    }

    /**
     * The patch a hand change of line or fund makes. A new line is marked
     * `lineByHand`, so nothing re-files it and QuickBooks is told, and its
     * `lineSource` is 'person', so it never reads as an automatic pick.
     * @param {Row} row
     * @param {{lineId?: ?string, fundId?: ?string}} label
     * @return {Record<string, *>}
     */
    function relabel(row, label) {
        /** @type {Record<string, *>} */
        const patch = {};
        if (label.lineId !== undefined && label.lineId !== row.lineId) {
            Object.assign(patch, { lineId: label.lineId, lineReason: BY_HAND, lineByHand: true, lineSource: 'person', needsLook: false });
        }
        if (label.fundId !== undefined && label.fundId !== row.fundId) patch.fundId = label.fundId;
        return patch;
    }

    // ── Undeposited ──────────────────────────────────────────────────────────

    /**
     * Checks and cash entered but not yet linked to a deposit, grouped by the
     * day received, newest day first.
     * @param {Row[]} rows
     * @return {{groups: Array<{date: string, rows: Row[], cents: number}>, count: number, cents: number}}
     */
    function undeposited(rows) {
        /** @type {Map<string, Row[]>} */
        const byDay = new Map();
        for (const r of rows) {
            if (!mayChange(r) || r.imported === true) continue;
            const day = r.receivedDate || r.date;
            if (!byDay.has(day)) byDay.set(day, []);
            /** @type {Row[]} */ (byDay.get(day)).push(r);
        }
        const sum = (/** @type {Row[]} */ rs) => rs.reduce((n, r) => n + (r.grossCents || 0), 0);
        const groups = [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))
            .map(([date, rs]) => ({ date, rows: rs, cents: sum(rs) }));
        return {
            groups,
            count: groups.reduce((n, g) => n + g.rows.length, 0),
            cents: groups.reduce((n, g) => n + g.cents, 0),
        };
    }

    // ── The list a screen shows ──────────────────────────────────────────────

    /**
     * The rows a filter keeps, newest first.
     * @param {Row[]} rows
     * @param {Filter} f
     * @return {Row[]}
     */
    function filterRows(rows, f) {
        const show = f.show || 'all';
        return rows.filter((r) => {
            if (show === 'in' && r.direction !== 'in') return false;
            if (show === 'out' && r.direction !== 'out') return false;
            if (show === 'look' && !r.needsLook) return false;
            if (f.fundId && (isDeposit(r) || (r.fundId || Funds.GENERAL) !== f.fundId)) return false;
            if (f.from && r.date < f.from) return false;
            if (f.to && r.date > f.to) return false;
            return true;
        }).map((r, i) => ({ r, i }))
            .sort((a, b) => (a.r.date < b.r.date ? 1 : a.r.date > b.r.date ? -1 : a.i - b.i))
            .map((x) => x.r);
    }

    /**
     * Gifts linked to a deposit in the list sit under it; everything else
     * stands on its own.
     * @param {Row[]} rows already filtered and sorted
     * @return {Array<{row: Row, children: Row[]}>}
     */
    function nest(rows) {
        const deposits = new Set(rows.filter(isDeposit).map((r) => r.id));
        /** @type {Map<string, Row[]>} */
        const under = new Map();
        for (const r of rows) {
            if (r.depositId && deposits.has(r.depositId)) {
                if (!under.has(r.depositId)) under.set(r.depositId, []);
                /** @type {Row[]} */ (under.get(r.depositId)).push(r);
            }
        }
        return rows.filter((r) => !(r.depositId && deposits.has(r.depositId)))
            .map((row) => ({ row, children: under.get(row.id) || [] }));
    }

    /**
     * Where a row came from, in a few words: "Check #2214 · rec'd Jan 10".
     * @param {Row} row
     * @return {string}
     */
    function cameFrom(row) {
        const rec = row.receivedDate ? ` · rec'd ${shortDay(row.receivedDate)}` : '';
        if (row.source === 'check') return `Check${row.check && row.check.number ? ' #' + row.check.number : ''}${rec}`;
        if (row.source === 'cash') return `Cash${rec}`;
        return /** @type {Record<string, string>} */ (SOURCE_LABELS)[row.source] || row.source;
    }

    // ── Headline figures ─────────────────────────────────────────────────────

    /**
     * What a row moves its fund by: net in (what reached the bank), the full
     * amount out. Fund balances and fund actuals both read it.
     * @param {Row} r
     * @return {number} signed cents
     */
    function fundCents(r) {
        return r.direction === 'out' ? -(r.netCents || r.grossCents || 0) : (r.netCents || 0);
    }

    /**
     * Ledger rows as fund movements for FundsCore: net in, gross out, and a
     * deposit never (its gifts already counted).
     * @param {Row[]} rows
     * @return {Array<{fundId: string, date: string, cents: number}>}
     */
    function fundRows(rows) {
        return rows.filter(counts).map((r) => ({
            fundId: r.fundId || Funds.GENERAL,
            date: r.date,
            cents: fundCents(r),
        }));
    }

    /**
     * The cards over the Ledger: the bank balance and its date, General,
     * each open fund, and how many rows need a look.
     * @param {{funds: Array<*>, transfers: Array<*>, bankBalances: Array<*>, rows: Row[]}} data
     *   rows: every row labelled with a fund other than General, and every
     *   row that needs a look (more do no harm)
     * @param {string} today
     */
    function headline(data, today) {
        const moves = { funds: data.funds, transfers: data.transfers, bankBalances: data.bankBalances, rows: fundRows(data.rows) };
        const b = Funds.balances(moves, today);
        return {
            bank: b.bank ? { cents: b.bank.cents, asOf: b.bank.asOf } : null,
            general: b.general,
            funds: Funds.fundList(moves, today)
                .filter((/** @type {{id: string, name: string, closed: boolean, balance: ?number}} */ f) => f.id !== Funds.GENERAL && !f.closed)
                .map((/** @type {{id: string, name: string, balance: ?number}} */ f) => ({ id: f.id, name: f.name, balance: /** @type {number} */ (f.balance) })),
            needsLook: data.rows.filter((r) => r.needsLook).length,
        };
    }

    // ── Actuals ──────────────────────────────────────────────────────────────

    /**
     * What each line and fund took in or spent from `range.start` through
     * `range.end`. A line reads by its kind: revenue is money in less money
     * out (a refund), spending and savings the other way round, at the gross
     * amount. A fund moves by fundCents (net in), as its balance does.
     * Deposits are never counted.
     * @param {Row[]} rows
     * @param {Line[]} lines
     * @param {{start: string, end: string}} range
     * @return {{lines: Record<string, number>, funds: Record<string, number>}}
     */
    function actuals(rows, lines, range) {
        const kind = new Map(lines.map((l) => [l.id, l.kind]));
        /** @type {Record<string, number>} */
        const byLine = {};
        /** @type {Record<string, number>} */
        const byFund = {};
        for (const r of rows) {
            if (!counts(r) || r.date < range.start || r.date > range.end) continue;
            const signed = (r.direction === 'out' ? -1 : 1) * (r.grossCents || 0);
            const fund = r.fundId || Funds.GENERAL;
            byFund[fund] = (byFund[fund] || 0) + fundCents(r);
            if (r.lineId) byLine[r.lineId] = (byLine[r.lineId] || 0) + (kind.get(r.lineId) === 'revenue' ? signed : -signed);
        }
        return { lines: byLine, funds: byFund };
    }

    // ── Words ────────────────────────────────────────────────────────────────

    /** @type {Readonly<Record<string, string>>} */
    const ERROR_WORDS = Object.freeze({
        source: 'Only checks and cash are added here.',
        'giver-missing': 'A check needs a giver. Pick one, or add a new giver.',
        amount: 'Type an amount above zero, like 200 or 99.50.',
        'check-number': 'Type the check number.',
        'check-date': 'Pick the date written on the check.',
        'received-date': 'Pick the day it came in.',
        'future-received': 'The day it came in can\'t be after today.',
        line: 'Pick a budget line with nothing under it.',
        fund: 'That fund is closed or gone. Pick another.',
        deposited: 'This is linked to a bank deposit. Unlink it first.',
    });

    /** @param {string} code @return {string} */
    function errorWords(code) {
        return ERROR_WORDS[code] || 'That can\'t be saved.';
    }

    const LedgerCore = {
        SOURCES, ENTRY_SOURCES, SOURCE_LABELS, ANONYMOUS,
        shortDay, isDate,
        entryErrors, entryRow,
        mayChange, mayRelabel, labelErrors, relabel,
        undeposited,
        filterRows, nest, cameFrom,
        fundRows, headline,
        actuals,
        errorWords,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = LedgerCore;
    }
    if (global) {
        /** @type {any} */ (global).LedgerCore = LedgerCore;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : null));
