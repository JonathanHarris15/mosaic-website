// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/report-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Report Core — the pure model for the Budget report (MOS-33).
//
// The report the treasurer hands out at members meetings, built from the
// Ledger and the Budget for any range: a quarter, a month, the year, or any
// two days (CONTEXT.md, Live totals, Published report). What lives here, and
// nowhere else:
//
//   1. Revenue: each line under the revenue root that has money or a plan,
//      in number order (so member giving, then outside giving), with its
//      sub-lines for Full detail; then Registrations, one row of its own.
//      A registration is never a gift: whatever line it points at, it counts
//      only there.
//   2. Expenses: each top-level spending line (1000–4000) with its sub-lines.
//   3. Actual, planned and difference (actual less planned) for the range and
//      for the year to date, which always runs from the first day of the
//      financial year the range ends in. Planned comes from BudgetCore: a
//      quarter is the line's own split or a quarter of the year, a month a
//      third of its quarter, and a part month its share by the day.
//   4. Where things stand: net (revenue less expenses), money set aside from
//      General (transfers out of General less transfers back into it; fund to
//      fund is neither) against the savings target lines, and cash in bank
//      by fund as of the range end (or today, while the range is running).
//   5. Member view (top-level lines, and the lines under one only where the
//      budget opens it to members) and whether a published copy's figures
//      still match the live ones. What is open is frozen into the model.
//
// No giver's name or id ever enters the model: rows give it dates, lines,
// funds and cents only.
//
// Dates are YYYY-MM-DD strings, which compare as text. Money is whole cents.
//
// Loaded as a classic <script> (window.ReportCore, after budget-core.js,
// funds-core.js and ledger-core.js) and exported for Node; copied into
// functions/shared/ by scripts/sync-shared-to-functions.js.

(function (global) {
    'use strict';

    const node = typeof require === 'function' && typeof module !== 'undefined' && module.exports;
    const Budget = node ? require('./budget-core.js') : /** @type {*} */ (global).BudgetCore;
    const Funds = node ? require('./funds-core.js') : /** @type {*} */ (global).FundsCore;
    const Ledger = node ? require('./ledger-core.js') : /** @type {*} */ (global).LedgerCore;

    /** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} Line */
    /** @typedef {{start: string, end: string}} Range */
    /** @typedef {{actual: number, planned: ?number, difference: ?number}} Cells */
    /**
     * @typedef {{key: string, lineId: ?string, number: ?number, name: string, depth: number,
     *   period: Cells, ytd: Cells, children: ReportRow[], membersSee?: boolean,
     *   closedUnder?: {lineId: string, number: number, name: string}}} ReportRow
     */
    /**
     * @typedef {{range: Range, ytd: Range, kind: string, label: string, preparedOn: string, postedThrough: ?string,
     *   revenue: {rows: ReportRow[], total: {period: Cells, ytd: Cells}},
     *   expenses: {rows: ReportRow[], total: {period: Cells, ytd: Cells}},
     *   net: {period: number, ytd: number},
     *   setAside: {period: Cells, ytd: Cells},
     *   cash: {asOf: string, bank: ?{cents: number, asOf: string},
     *     funds: Array<{id: string, name: string, balance: ?number}>}}} ReportModel
     */
    /**
     * @typedef {{lines: Line[], budgets: Record<string|number, *>, rows: Array<*>,
     *   funds: Array<*>, transfers: Array<*>, bankBalances: Array<*>,
     *   startMonth: number, range: Range, today: string, postedThrough?: ?string}} Books
     */

    const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
    const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    /** @param {*} d @return {boolean} */
    const isDate = (d) => typeof d === 'string' && DATE_RE.test(d)
        && !Number.isNaN(Date.parse(d + 'T00:00:00Z'))
        && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;

    /**
     * A range a report can be built for: two real days, the first not after the last.
     * @param {*} r @return {boolean}
     */
    function isRange(r) {
        return Boolean(r) && isDate(r.start) && isDate(r.end) && r.start <= r.end;
    }

    /** @param {number} n */
    const pad = (n) => String(n).padStart(2, '0');
    /** @param {number} y @param {number} m 1–12 */
    const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

    /** @param {number} y @param {number} m 1–12 @return {Range} */
    function monthOf(y, m) {
        return { start: `${y}-${pad(m)}-01`, end: `${y}-${pad(m)}-${pad(daysIn(y, m))}` };
    }

    /**
     * The range the report opens on: the last quarter that has ended, the
     * one most likely to be handed out.
     * @param {string} today @param {number} startMonth @return {Range}
     */
    function lastQuarter(today, startMonth) {
        const p = Budget.periodOf(today, startMonth);
        const q = Budget.quarterRange(p.year, p.quarter, startMonth);
        if (q.end === today) return q;
        return p.quarter > 1
            ? Budget.quarterRange(p.year, p.quarter - 1, startMonth)
            : Budget.quarterRange(p.year - 1, 4, startMonth);
    }

    /** @param {string} date */
    function shortDay(date) {
        const [, m, d] = date.split('-').map(Number);
        return `${SHORT_MONTHS[m - 1]} ${d}`;
    }

    /**
     * What kind of range it is: a whole financial year, one of its quarters,
     * a calendar month, or any two days.
     * @param {Range} r @param {number} startMonth
     * @return {'year'|'quarter'|'month'|'custom'}
     */
    function rangeKind(r, startMonth) {
        const p = Budget.periodOf(r.start, startMonth);
        const fy = Budget.fyRange(p.year, startMonth);
        if (fy.start === r.start && fy.end === r.end) return 'year';
        const q = Budget.quarterRange(p.year, p.quarter, startMonth);
        if (q.start === r.start && q.end === r.end) return 'quarter';
        const [y, m] = r.start.split('-').map(Number);
        const mo = monthOf(y, m);
        return mo.start === r.start && mo.end === r.end ? 'month' : 'custom';
    }

    /**
     * What a range is called on the report: "FY2027 Q2", "FY2027",
     * "August 2026", or its two days.
     * @param {Range} r @param {number} startMonth @return {string}
     */
    function label(r, startMonth) {
        const p = Budget.periodOf(r.start, startMonth);
        const kind = rangeKind(r, startMonth);
        if (kind === 'year') return `FY${p.year}`;
        if (kind === 'quarter') return `FY${p.year} Q${p.quarter}`;
        const [y, m] = r.start.split('-').map(Number);
        if (kind === 'month') return `${Budget.MONTH_NAMES[m - 1]} ${y}`;
        const y2 = r.end.slice(0, 4);
        return r.start.slice(0, 4) === y2
            ? `${shortDay(r.start)} – ${shortDay(r.end)}, ${y2}`
            : `${shortDay(r.start)}, ${r.start.slice(0, 4)} – ${shortDay(r.end)}, ${y2}`;
    }

    /**
     * A financial year's periods: the whole year, its quarters, and the
     * months in each.
     * @param {number} year @param {number} startMonth
     * @return {{range: Range, quarters: Array<{quarter: number, range: Range, months: Range[]}>}}
     */
    function yearPeriods(year, startMonth) {
        return {
            range: Budget.fyRange(year, startMonth),
            quarters: [1, 2, 3, 4].map((quarter) => {
                const range = Budget.quarterRange(year, quarter, startMonth);
                const [y, m] = range.start.split('-').map(Number);
                return {
                    quarter,
                    range,
                    months: [0, 1, 2].map((i) => monthOf(y + Math.floor((m - 1 + i) / 12), ((m - 1 + i) % 12) + 1)),
                };
            }),
        };
    }

    /**
     * Where a period's report stands: published, published but the figures
     * have moved since, or not published, and then whether the period is
     * over, running or still to come. `now`: today falls in it.
     * @param {Range} range
     * @param {Array<{range: Range, publishedAt: string, changed: boolean}>} reports the published copies in force
     * @param {string} today
     * @return {{status: 'published'|'changed'|'ready'|'running'|'ahead', now: boolean, publishedAt: ?string}}
     */
    function standing(range, reports, today) {
        const now = range.start <= today && today <= range.end;
        const copy = reports.find((p) => p.range.start === range.start && p.range.end === range.end);
        if (copy) return { status: copy.changed ? 'changed' : 'published', now, publishedAt: copy.publishedAt };
        return { status: now ? 'running' : range.end < today ? 'ready' : 'ahead', now, publishedAt: null };
    }

    // ── Planned ──────────────────────────────────────────────────────────────

    /**
     * Each bottom line's planned cents over a range: every month it touches,
     * from that month's financial year budget, a part month by its share of days.
     * @param {Line[]} lines @param {Record<string|number, *>} budgets
     * @param {number} startMonth @param {Range} r
     * @return {Record<string, number>}
     */
    function planned(lines, budgets, startMonth, r) {
        const bottoms = lines.filter((l) => Budget.isBottom(lines, l.id));
        /** @type {Record<string, number>} */
        const out = {};
        let [y, m] = r.start.split('-').map(Number);
        const [ey, em] = r.end.split('-').map(Number);
        while (y < ey || (y === ey && m <= em)) {
            const month = monthOf(y, m);
            const from = r.start > month.start ? r.start : month.start;
            const to = r.end < month.end ? r.end : month.end;
            const covered = Number(to.slice(8)) - Number(from.slice(8)) + 1;
            const all = daysIn(y, m);
            const p = Budget.periodOf(month.start, startMonth);
            const budget = budgets[p.year] || null;
            for (const l of bottoms) {
                const cents = Budget.lineBudget(budget, l.id, { quarter: p.quarter, month: p.month });
                if (!cents) continue;
                out[l.id] = (out[l.id] || 0) + (covered === all ? cents : Math.round(cents * covered / all));
            }
            m += 1;
            if (m > 12) { m = 1; y += 1; }
        }
        return out;
    }

    // ── Actual ───────────────────────────────────────────────────────────────

    /** @param {*} r */
    const isRegistration = (r) => r.kind === 'registration';

    /**
     * Each line's actual over a range (gifts and spending, never a
     * registration), and the registrations' own total.
     * @param {Array<*>} rows @param {Line[]} lines @param {Range} r
     * @return {{lines: Record<string, number>, registrations: number}}
     */
    function actual(rows, lines, r) {
        const regs = rows.filter(isRegistration);
        // Ledger.actuals knows which rows count (no deposits, no imported history).
        const signed = Ledger.actuals(regs.map((x) => Object.assign({}, x, { lineId: 'registrations' })),
            [{ id: 'registrations', kind: 'revenue' }], r).lines.registrations || 0;
        return {
            lines: Ledger.actuals(rows.filter((x) => !isRegistration(x)), lines, r).lines,
            registrations: signed,
        };
    }

    /**
     * Revenue lines that registrations point at over a span and nothing else
     * reaches.
     * @param {Array<*>} rows @param {Line[]} lines @param {Range} r
     * @param {Record<string, number>} others each line's actual without registrations
     * @return {string[]}
     */
    function registrationLines(rows, lines, r, others) {
        const revenue = new Set(lines.filter((l) => l.kind === 'revenue').map((l) => l.id));
        const hit = new Set();
        for (const x of rows) {
            if (isRegistration(x) && x.imported !== true && x.date >= r.start && x.date <= r.end && revenue.has(x.lineId)) hit.add(x.lineId);
        }
        return [...hit].filter((id) => !others[id]);
    }

    // ── Rows ─────────────────────────────────────────────────────────────────

    /** @param {number} a @param {?number} p @return {Cells} */
    const cells = (a, p) => ({ actual: a, planned: p, difference: p == null ? null : a - p });

    /**
     * @param {*} node a BudgetCore tree node
     * @param {{period: {a: Record<string, number>, p: Record<string, number>}, ytd: {a: Record<string, number>, p: Record<string, number>}}} sums
     * @param {number} depth
     * @param {*} budget whose `membersSee` says which lines are open to members
     * @return {?ReportRow} null when the line has no money and no plan anywhere
     */
    function toRow(node, sums, depth, budget) {
        const id = node.line.id;
        const period = cells(sums.period.a[id] || 0, sums.period.p[id] || 0);
        const ytd = cells(sums.ytd.a[id] || 0, sums.ytd.p[id] || 0);
        if (!period.actual && !period.planned && !ytd.actual && !ytd.planned) return null;
        const children = /** @type {ReportRow[]} */ (node.children
            .map((/** @type {*} */ c) => toRow(c, sums, depth + 1, budget))
            .filter(Boolean));
        /** @type {ReportRow} */
        const row = { key: id, lineId: id, number: node.line.number, name: node.line.name, depth, period, ytd, children };
        // Only written when true, so copies published before this existed
        // still compare equal.
        if (children.length && Budget.membersSeeUnder(node.line, budget)) row.membersSee = true;
        return row;
    }

    /** @param {ReportRow[]} rows @param {'period'|'ytd'} which @return {Cells} */
    function total(rows, which) {
        let a = 0;
        let p = 0;
        for (const r of rows) {
            a += r[which].actual;
            p += r[which].planned || 0;
        }
        return cells(a, p);
    }

    // ── Savings and cash ─────────────────────────────────────────────────────

    /** @param {Array<*>} transfers @param {Range} r @return {number} */
    function setAside(transfers, r) {
        let cents = 0;
        for (const t of transfers) {
            if (t.date < r.start || t.date > r.end || t.from === t.to) continue;
            if (t.from === Funds.GENERAL) cents += t.cents;
            else if (t.to === Funds.GENERAL) cents -= t.cents;
        }
        return cents;
    }

    // ── The report ───────────────────────────────────────────────────────────

    /**
     * The report for a range.
     * @param {Books} b
     * @return {ReportModel}
     */
    function build(b) {
        if (!isRange(b.range)) throw new RangeError('A report needs a first and last day, the first not after the last.');
        const range = { start: b.range.start, end: b.range.end };
        const startMonth = b.startMonth || 1;
        const lines = b.lines;
        const fy = Budget.fyRange(Budget.periodOf(range.end, startMonth).year, startMonth);
        const ytd = { start: fy.start, end: range.end };
        // Who sees what follows the budget of the year the range ends in.
        const shownBy = b.budgets[Budget.periodOf(range.end, startMonth).year] || null;

        const periodActual = actual(b.rows, lines, range);
        const ytdActual = actual(b.rows, lines, ytd);
        const plan = { period: planned(lines, b.budgets, startMonth, range), ytd: planned(lines, b.budgets, startMonth, ytd) };
        const regPlan = { period: 0, ytd: 0 };
        // A revenue line only registrations reach this year is the
        // registrations' own line: its plan moves to the Registrations row,
        // so the line never shows a plan with nothing against it.
        for (const id of registrationLines(b.rows, lines, ytd, ytdActual.lines)) {
            regPlan.period += plan.period[id] || 0;
            regPlan.ytd += plan.ytd[id] || 0;
            delete plan.period[id];
            delete plan.ytd[id];
        }
        const sums = {
            period: { a: Budget.rollup(lines, periodActual.lines), p: Budget.rollup(lines, plan.period) },
            ytd: { a: Budget.rollup(lines, ytdActual.lines), p: Budget.rollup(lines, plan.ytd) },
        };
        /** @type {{roots: Array<*>}} */
        const tree = Budget.buildTree(lines);
        const kindOf = (/** @type {*} */ node) => node.line.kind || Budget.kindForNumber(node.line.number);
        const rowsOf = (/** @type {*[]} */ nodes) => /** @type {ReportRow[]} */ (nodes
            .map((n) => toRow(n, sums, 0, shownBy)).filter(Boolean));

        // Revenue reads one level in when its lines sit under a single root.
        const revenueRoots = tree.roots.filter((/** @type {*} */ n) => kindOf(n) === 'revenue');
        const revenueRows = revenueRoots.flatMap((/** @type {*} */ n) => {
            if (!n.children.length) return rowsOf([n]);
            const rows = rowsOf(n.children);
            if (!Budget.membersSeeUnder(n.line, shownBy)) {
                for (const r of rows) r.closedUnder = { lineId: n.line.id, number: n.line.number, name: n.line.name };
            }
            return rows;
        });
        if (periodActual.registrations || ytdActual.registrations || regPlan.ytd) {
            const regCells = (/** @type {number} */ a, /** @type {number} */ p) => cells(a, regPlan.ytd ? p : null);
            revenueRows.push({
                key: 'registrations', lineId: null, number: null, name: 'Registrations', depth: 0,
                period: regCells(periodActual.registrations, regPlan.period),
                ytd: regCells(ytdActual.registrations, regPlan.ytd),
                children: [],
            });
        }
        const expenseRows = rowsOf(tree.roots.filter((/** @type {*} */ n) => kindOf(n) === 'spending'));
        const revenue = { rows: revenueRows, total: { period: total(revenueRows, 'period'), ytd: total(revenueRows, 'ytd') } };
        const expenses = { rows: expenseRows, total: { period: total(expenseRows, 'period'), ytd: total(expenseRows, 'ytd') } };

        const savingsRoots = tree.roots.filter((/** @type {*} */ n) => kindOf(n) === 'savings');
        const savingsPlan = (/** @type {'period'|'ytd'} */ w) => savingsRoots.reduce((/** @type {number} */ s, /** @type {*} */ n) => s + (sums[w].p[n.line.id] || 0), 0);

        const asOf = b.today && b.today < range.end ? b.today : range.end;
        const moves = {
            funds: b.funds,
            transfers: b.transfers,
            rows: Ledger.fundRows(b.rows),
            bankBalances: b.bankBalances,
        };
        const bank = Funds.latestBankBalance(b.bankBalances || [], asOf);

        return {
            range,
            ytd,
            kind: rangeKind(range, startMonth),
            label: label(range, startMonth),
            preparedOn: b.today,
            postedThrough: b.postedThrough || null,
            revenue,
            expenses,
            net: {
                period: revenue.total.period.actual - expenses.total.period.actual,
                ytd: revenue.total.ytd.actual - expenses.total.ytd.actual,
            },
            setAside: {
                period: cells(setAside(b.transfers, range), savingsPlan('period')),
                ytd: cells(setAside(b.transfers, ytd), savingsPlan('ytd')),
            },
            cash: {
                asOf,
                bank: bank ? { cents: bank.cents, asOf: bank.asOf } : null,
                funds: Funds.fundList(moves, asOf)
                    .filter((/** @type {*} */ f) => !f.closed)
                    .map((/** @type {*} */ f) => ({ id: f.id, name: f.name, balance: f.balance })),
            },
        };
    }

    /**
     * What a member reads: the same figures, top-level lines, and the lines
     * under one only where it is open to members. Revenue lines whose own top
     * line is closed come back as that one line.
     * @param {ReportModel} model @return {ReportModel}
     */
    function memberView(model) {
        /** @type {(rows: ReportRow[]) => ReportRow[]} */
        const flat = (rows) => {
            /** @type {ReportRow[]} */
            const out = [];
            for (const r of rows) {
                const top = r.closedUnder;
                if (!top) {
                    out.push(Object.assign({}, r, { children: r.membersSee ? flat(r.children) : [] }));
                    continue;
                }
                const own = out.find((x) => x.key === top.lineId);
                if (!own) {
                    out.push({ key: top.lineId, lineId: top.lineId, number: top.number, name: top.name, depth: 0,
                        period: r.period, ytd: r.ytd, children: [] });
                } else {
                    own.period = total([own, r], 'period');
                    own.ytd = total([own, r], 'ytd');
                }
            }
            return out;
        };
        return Object.assign({}, model, {
            revenue: Object.assign({}, model.revenue, { rows: flat(model.revenue.rows) }),
            expenses: Object.assign({}, model.expenses, { rows: flat(model.expenses.rows) }),
        });
    }

    /**
     * A model as text with its keys in a fixed order (Firestore hands maps
     * back in any order), and without what is not a figure: the day it was
     * prepared, how far spending was posted, and the day cash was read on.
     * @param {*} v @return {string}
     */
    function figures(v) {
        /** @type {(x: *) => *} */
        const plain = (x) => {
            if (Array.isArray(x)) return x.map(plain);
            if (!x || typeof x !== 'object') return x;
            /** @type {Record<string, *>} */
            const out = {};
            for (const k of Object.keys(x).sort()) out[k] = plain(x[k]);
            return out;
        };
        const m = plain(v);
        delete m.preparedOn;
        delete m.postedThrough;
        if (m.cash) delete m.cash.asOf;
        return JSON.stringify(m);
    }

    /**
     * Whether the live figures differ from a published copy's.
     * @param {ReportModel} published @param {ReportModel} live @return {boolean}
     */
    function changed(published, live) {
        return figures(published) !== figures(live);
    }

    const ReportCore = {
        isRange, monthOf, lastQuarter, rangeKind, label, yearPeriods, standing,
        planned, build, memberView, changed,
    };

    if (node) {
        module.exports = ReportCore;
    }
    if (global) {
        /** @type {*} */ (global).ReportCore = ReportCore;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : null));
