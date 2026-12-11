// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/projection-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Projection Core — the budget projection (MOS-37).
//
// Each fall the treasurer sets next year's Budget line by line. Beside each
// line this shows two numbers: **last year's actual** and **this year's
// projected full year**. It is advice only: nothing here returns or writes a
// budget amount (CONTEXT.md, Budget: "forecast … is advice and never fills in
// a budget").
//
//   - "This year" is the financial year today falls in, "last year" the one
//     before, both from BudgetCore.fyRange, so they follow the start month.
//   - **Straight-line**: what has come so far ÷ days so far × days in the year.
//     Used until there is a full year of history behind the line.
//   - **Seasonal**: with a full prior year, this year so far scaled by the
//     share of last year's total that had happened by the same date. When
//     that share is under SMALL_SHARE (or zero, an annual bill not yet paid),
//     scaling would blow a few dollars up into thousands, so it adds what came
//     after this date last year to this year's so far instead.
//   - **History** is the Ledger, plus imported history (MOS-38): Planning
//     Center gifts are Ledger rows marked `imported`, past QuickBooks spending
//     lives in its own collection with the same row shape. Imported history
//     feeds projections and nothing else; the basis says when it was used.
//   - A full prior year means the history starts in last year's first month
//     or earlier (books rarely open with a charge on the 1st). Without one
//     there is no "last year's actual", because a partial year would be read
//     as a whole one.
//   - Parents show the sum of their children, as everywhere in the tree.
//
// Loaded as a classic <script> (window.ProjectionCore) and exported for Node;
// copied into functions/shared/ by scripts/sync-shared-to-functions.js, next
// to the budget-core.js it needs.

(function (global) {
    'use strict';

    const Budget = typeof module !== 'undefined' && module.exports
        ? require('./budget-core.js')
        : /** @type {*} */ (global).BudgetCore;

    /** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} BudgetLine */
    /** @typedef {{date: string, cents: number, imported: boolean}} Amount */
    /** @typedef {{id?: string, lineId?: ?string, date?: string, direction?: string, grossCents?: number, kind?: string, imported?: boolean}} LedgerRow */
    /** @typedef {{today: string, startMonth: number, historyStart: ?string}} LineOptions */
    /**
     * @typedef {{soFar: number, daysSoFar: number, daysInYear: number,
     *   lastYearByDate: ?number, share: ?number, added: boolean, imported: boolean, lines?: number}} Basis
     */
    /**
     * @typedef {{thisYear: number, lastYearActual: ?number, projectedFullYear: ?number,
     *   method: ?string, basis: Basis}} Projection
     */

    // Below this share of last year by today's date, seasonal adds rather than scales.
    const SMALL_SHARE = 0.1;

    const METHOD_LABELS = Object.freeze({
        straight: 'Straight-line',
        seasonal: 'Seasonal',
        sum: 'Sum of lines under it',
    });

    const DAY_MS = 24 * 60 * 60 * 1000;

    /** @param {string} iso @return {number} days since 1970-01-01 */
    function dayNumber(iso) {
        const [y, m, d] = iso.split('-').map(Number);
        return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
    }

    /**
     * The same date a year earlier; Feb 29 becomes Feb 28.
     * @param {string} iso
     * @return {string}
     */
    function yearBefore(iso) {
        const [y, m, d] = iso.split('-').map(Number);
        const day = m === 2 && d === 29 ? 28 : d;
        return `${y - 1}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    /**
     * Whether history starting on a date covers a whole financial year: it
     * starts in that year's first month or earlier.
     * @param {?string} historyStart
     * @param {number} year
     * @param {number} startMonth
     */
    function coversYear(historyStart, year, startMonth) {
        if (!historyStart) return false;
        const first = Budget.fyRange(year, startMonth).start;
        const [y, m] = first.split('-').map(Number);
        const end = `${y}-${String(m).padStart(2, '0')}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
        return historyStart <= end;
    }

    /**
     * @param {Amount[]} amounts
     * @param {string} from inclusive
     * @param {string} to inclusive
     */
    function sumBetween(amounts, from, to) {
        let total = 0;
        for (const a of amounts) if (a.date >= from && a.date <= to) total += a.cents;
        return total;
    }

    /**
     * One bottom line's projection.
     * @param {Amount[]} amounts the line's dated amounts, signed toward its kind
     * @param {LineOptions} opts
     * @return {Projection}
     */
    function projectLine(amounts, opts) {
        const thisYear = Budget.periodOf(opts.today, opts.startMonth).year;
        const now = Budget.fyRange(thisYear, opts.startMonth);
        const last = Budget.fyRange(thisYear - 1, opts.startMonth);
        const daysSoFar = dayNumber(opts.today) - dayNumber(now.start) + 1;
        const daysInYear = dayNumber(now.end) - dayNumber(now.start) + 1;
        const soFar = sumBetween(amounts, now.start, opts.today);
        const full = coversYear(opts.historyStart, thisYear - 1, opts.startMonth);
        const lastYearActual = full ? sumBetween(amounts, last.start, last.end) : null;
        const used = amounts.filter((a) => a.date >= (full ? last.start : now.start) && a.date <= opts.today);

        /** @type {Basis} */
        const basis = {
            soFar, daysSoFar, daysInYear, lastYearByDate: null, share: null, added: false,
            imported: used.some((a) => a.imported),
        };
        /** @param {?number} projected @param {?string} method @return {Projection} */
        const answer = (projected, method) => ({ thisYear, lastYearActual, projectedFullYear: projected, method, basis });

        if (lastYearActual != null && lastYearActual > 0) {
            const byDate = sumBetween(amounts, last.start, yearBefore(opts.today));
            const share = byDate / lastYearActual;
            basis.lastYearByDate = byDate;
            basis.share = Math.round(share * 10000) / 10000;
            if (share >= SMALL_SHARE) return answer(Math.round(soFar / share), 'seasonal');
            basis.added = true;
            return answer(soFar + (lastYearActual - byDate), 'seasonal');
        }
        const anyThisYear = amounts.some((a) => a.date >= now.start && a.date <= opts.today);
        if (!anyThisYear) return answer(null, null);
        return answer(Math.round((soFar * daysInYear) / daysSoFar), 'straight');
    }

    /**
     * Ledger rows (and imported history) as each bottom line's dated amounts.
     * Money out counts up on a spending or savings line and money in on a
     * revenue line; the other way round is a refund and counts down. Deposits,
     * rows no line has been picked for, and rows on a line that no longer
     * exists are left out. An imported row whose id the Ledger also has counts
     * once, as the Ledger's.
     * @param {BudgetLine[]} lines
     * @param {LedgerRow[]} ledger finance_ledger rows (Planning Center history among them, marked imported)
     * @param {LedgerRow[]} [imported] imported QuickBooks spending, same shape
     * @return {Record<string, Amount[]>}
     */
    function lineAmounts(lines, ledger, imported) {
        /** @type {Record<string, BudgetLine>} */
        const byId = {};
        for (const l of lines) byId[l.id] = l;
        /** @type {Record<string, Amount[]>} */
        const out = {};
        const seen = new Set();
        /** @param {LedgerRow} row @param {boolean} fromImport */
        const add = (row, fromImport) => {
            if (row.id && seen.has(row.id)) return;
            if (row.id) seen.add(row.id);
            const line = row.lineId ? byId[row.lineId] : null;
            if (!line || row.kind === 'deposit' || !row.date) return;
            const toward = line.kind === 'revenue' ? 'in' : 'out';
            const cents = Number(row.grossCents) || 0;
            const signed = !row.direction || row.direction === toward ? cents : -cents;
            (out[line.id] = out[line.id] || []).push({ date: row.date, cents: signed, imported: fromImport || row.imported === true });
        };
        for (const row of ledger || []) add(row, false);
        for (const row of imported || []) add(row, true);
        return out;
    }

    /**
     * Every line's projection, parents summed.
     * @param {BudgetLine[]} lines
     * @param {LedgerRow[]} ledger
     * @param {LedgerRow[]} imported
     * @param {{today: string, startMonth: number, historyStart?: ?string}} opts `historyStart`
     *   is the earliest date the books hold, when the rows passed are only the recent ones
     * @return {{thisYear: number, lastYear: number, historyStart: ?string, lines: Record<string, Projection>}}
     */
    function projectAll(lines, ledger, imported, opts) {
        const amounts = lineAmounts(lines, ledger, imported);
        /** @type {?string} */
        let historyStart = opts.historyStart || null;
        for (const list of Object.values(amounts)) {
            for (const a of list) if (!historyStart || a.date < historyStart) historyStart = a.date;
        }
        const lineOpts = { today: opts.today, startMonth: opts.startMonth, historyStart };
        const thisYear = Budget.periodOf(opts.today, opts.startMonth).year;
        /** @type {Record<string, Projection>} */
        const out = {};
        /** @param {*} node @return {Projection} */
        const walk = (node) => {
            const id = node.line.id;
            if (!node.children.length) {
                out[id] = projectLine(amounts[id] || [], lineOpts);
                return out[id];
            }
            /** @type {Projection[]} */
            const kids = node.children.map(walk);
            /** @param {(p: Projection) => ?number} pick */
            const total = (pick) => {
                const known = kids.map(pick).filter((v) => v != null);
                return known.length ? known.reduce((a, b) => /** @type {number} */ (a) + /** @type {number} */ (b), 0) : null;
            };
            const projected = total((p) => p.projectedFullYear);
            out[id] = {
                thisYear,
                lastYearActual: total((p) => p.lastYearActual),
                projectedFullYear: projected,
                method: projected == null ? null : 'sum',
                basis: {
                    soFar: kids.reduce((a, p) => a + p.basis.soFar, 0),
                    daysSoFar: kids[0].basis.daysSoFar,
                    daysInYear: kids[0].basis.daysInYear,
                    lastYearByDate: null, share: null, added: false,
                    imported: kids.some((p) => p.basis.imported),
                    lines: kids.filter((p) => p.projectedFullYear != null).length,
                },
            };
            return out[id];
        };
        for (const root of Budget.buildTree(lines).roots) walk(root);
        return { thisYear, lastYear: thisYear - 1, historyStart, lines: out };
    }

    /**
     * The hover: which method, and what history it had, in plain words.
     * @param {Projection} p
     * @return {string}
     */
    function basisWords(p) {
        const b = p.basis;
        const m = Budget.formatMoney;
        const fy = `FY${p.thisYear}`;
        const imported = b.imported ? ' Includes imported history.' : '';
        if (p.method === 'straight') {
            return `${METHOD_LABELS.straight}: ${m(b.soFar)} in the first ${b.daysSoFar} of ${b.daysInYear} days of ${fy}, at the same pace for the rest of the year. No full year of history yet.${imported}`;
        }
        if (p.method === 'seasonal') {
            const pct = Math.round(/** @type {number} */ (b.share) * 100);
            const last = `FY${p.thisYear - 1}`;
            const whole = /** @type {number} */ (p.lastYearActual);
            if (!b.added) {
                return `${METHOD_LABELS.seasonal}: by this date in ${last}, that year had reached ${pct}% of its ${m(whole)}. ${fy} has ${m(b.soFar)} so far.${imported}`;
            }
            return `${METHOD_LABELS.seasonal}: by this date in ${last}, that year had reached only ${pct}% of its ${m(whole)}, so this adds the ${m(whole - /** @type {number} */ (b.lastYearByDate))} that came later to ${fy}'s ${m(b.soFar)} so far.${imported}`;
        }
        if (p.method === 'sum') {
            return `The sum of the ${b.lines} line${b.lines === 1 ? '' : 's'} under it that have a projection.${imported}`;
        }
        return 'No money on this line yet, so nothing to project from.';
    }

    const ProjectionCore = {
        SMALL_SHARE,
        METHOD_LABELS,
        projectLine,
        lineAmounts,
        projectAll,
        basisWords,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = ProjectionCore;
    } else {
        /** @type {*} */ (global).ProjectionCore = ProjectionCore;
    }
}(typeof window !== 'undefined' ? window : globalThis));
