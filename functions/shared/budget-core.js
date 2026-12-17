// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/budget-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Budget Core — the pure model for Budget lines and the yearly Budget (MOS-24).
//
// A Budget line is one of the treasurer's numbered codes (CONTEXT.md, Giving and
// finance). Lines form a tree; a parent is the sum of its children and only a
// bottom line takes money or a budget. The Budget is one financial year's
// amount for each bottom line, in whole cents, with an optional four-quarter
// split for a line whose spending comes unevenly.
//
// What lives here, and nowhere else:
//
//   1. The tree, and parents adding up their children.
//   2. What may be saved: unique numbers among active lines, no cycles, a child
//      the same kind as its parent, no amount on a parent, a quarter split that
//      adds up to the year.
//   3. The calendar. `fyRange`, `quarterRange` and `periodOf` are the ONLY place
//      dates are grouped into financial years and quarters. A year is named by
//      the calendar year it ends in; quarters count from the start month in
//      finance settings. Every other finance ticket asks here.
//   4. A line's budget for a year, a quarter or a month. A quarter is the
//      line's own split, or a quarter of the year; a month is a third of its
//      quarter. Uneven cents go to the earliest parts, so the parts always add
//      back up to the cent.
//   5. Copying a budget into a draft, and whether a line is retired or
//      deleted. A line money has touched is retired, never deleted.
//   6. What members see of a published budget: each parent line is open or
//      closed to them (`membersSee`), and a closed one shows only its sum.
//
// Money is whole cents everywhere. `formatMoney` / `parseMoney` are the only
// conversions to and from what a person types or reads.
//
// Loaded as a classic <script> (window.BudgetCore) and exported for Node;
// copied into functions/shared/ by scripts/sync-shared-to-functions.js.

(function (global) {
    'use strict';

    /** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} BudgetLine */
    /** @typedef {{year?: ?number, amounts: Record<string, number>, quarters: Record<string, number[]>, membersSee?: Record<string, boolean>}} YearBudget */
    /** @typedef {{id: string, number: number, name: string, kind: string, depth: number, budget: number}} MemberRow */
    /** @typedef {{number?: number, name?: string, parentId?: ?string, retired?: boolean}} LineChange */
    /** @typedef {{line: BudgetLine, children: TreeNode[], depth: number}} TreeNode */
    /** @typedef {{start: string, end: string}} DateSpan */
    /** @typedef {{quarter?: number, month?: number}} Period */
    /** @typedef {{code: string, lineId: string}} BudgetError */

    const KINDS = Object.freeze(['spending', 'savings', 'revenue']);

    const KIND_LABELS = Object.freeze({
        spending: 'Spending',
        savings: 'Savings target',
        revenue: 'Revenue',
    });

    /**
     * The kind a line's number implies: 1000–4999 spending, 5000s savings, 6000s revenue.
     * @param {number} number
     * @return {?string}
     */
    function kindForNumber(number) {
        if (!Number.isInteger(number)) return null;
        if (number >= 1000 && number < 5000) return 'spending';
        if (number >= 5000 && number < 6000) return 'savings';
        if (number >= 6000 && number < 7000) return 'revenue';
        return null;
    }

    /** @param {BudgetLine} a @param {BudgetLine} b */
    function byNumber(a, b) {
        return a.number - b.number;
    }

    // ── The tree ────────────────────────────────────────────────────────────

    /**
     * Build the tree. Lines whose parent is missing (or that sit in a cycle)
     * are shown at the top rather than dropped, so a bad save never hides a line.
     * @param {BudgetLine[]} lines
     * @return {{roots: TreeNode[], byId: Record<string, TreeNode>}}
     */
    function buildTree(lines) {
        /** @type {Record<string, TreeNode>} */
        const byId = {};
        for (const line of lines) byId[line.id] = { line, children: [], depth: 0 };
        /** @type {TreeNode[]} */
        const roots = [];
        for (const line of lines.slice().sort(byNumber)) {
            const node = byId[line.id];
            const parent = line.parentId ? byId[line.parentId] : null;
            if (parent && !inCycle(lines, line.id)) parent.children.push(node);
            else roots.push(node);
        }
        /** @type {(node: TreeNode, depth: number) => void} */
        const setDepth = (node, depth) => {
            node.depth = depth;
            for (const child of node.children) setDepth(child, depth + 1);
        };
        for (const root of roots) setDepth(root, 0);
        return { roots, byId };
    }

    /**
     * Every node in display order: each parent before its children.
     * @param {{roots: TreeNode[]}} tree
     * @return {TreeNode[]}
     */
    function flatten(tree) {
        /** @type {TreeNode[]} */
        const out = [];
        /** @type {(node: TreeNode) => void} */
        const walk = (node) => {
            out.push(node);
            for (const child of node.children) walk(child);
        };
        for (const root of tree.roots) walk(root);
        return out;
    }

    /** @param {BudgetLine[]} lines @param {string} id */
    function childrenOf(lines, id) {
        return lines.filter((l) => l.parentId === id);
    }

    /**
     * A bottom line has no children at all, retired ones included.
     * @param {BudgetLine[]} lines
     * @param {string} id
     */
    function isBottom(lines, id) {
        return !lines.some((l) => l.parentId === id);
    }

    /** @param {BudgetLine[]} lines @param {string} id */
    function inCycle(lines, id) {
        /** @type {Record<string, BudgetLine>} */
        const byId = {};
        for (const l of lines) byId[l.id] = l;
        const seen = new Set();
        let cur = byId[id] && byId[id].parentId;
        while (cur && byId[cur]) {
            if (cur === id) return true;
            if (seen.has(cur)) return false;
            seen.add(cur);
            cur = byId[cur].parentId;
        }
        return false;
    }

    /**
     * Each line's total: a bottom line its own value, a parent the sum of its children.
     * @param {BudgetLine[]} lines
     * @param {Record<string, number>} leafValues cents per bottom line
     * @return {Record<string, number>} cents per line
     */
    function rollup(lines, leafValues) {
        const tree = buildTree(lines);
        /** @type {Record<string, number>} */
        const out = {};
        /** @type {(node: TreeNode) => number} */
        const sum = (node) => {
            if (!node.children.length) {
                out[node.line.id] = (leafValues && leafValues[node.line.id]) || 0;
            } else {
                out[node.line.id] = node.children.reduce((acc, child) => acc + sum(child), 0);
            }
            return out[node.line.id];
        };
        for (const root of tree.roots) sum(root);
        return out;
    }

    /**
     * Each line's budget for a period (whole year when period is omitted), parents summed.
     * @param {BudgetLine[]} lines
     * @param {?YearBudget} budget
     * @param {Period} [period]
     * @return {Record<string, number>}
     */
    function rollupFor(lines, budget, period) {
        /** @type {Record<string, number>} */
        const leaves = {};
        for (const line of lines) {
            if (isBottom(lines, line.id)) leaves[line.id] = lineBudget(budget, line.id, period);
        }
        return rollup(lines, leaves);
    }

    /**
     * The Budget's own totals (planned, not Live totals from the Ledger):
     * spending, savings target and revenue, and the budget balance left after both.
     * @param {BudgetLine[]} lines
     * @param {Record<string, number>} leafValues
     * @return {{spending: number, savings: number, revenue: number, balance: number}}
     */
    function budgetTotals(lines, leafValues) {
        const sums = rollup(lines, leafValues);
        const tree = buildTree(lines);
        /** @type {Record<string, number>} */
        const out = { spending: 0, savings: 0, revenue: 0 };
        for (const root of tree.roots) {
            const kind = root.line.kind || kindForNumber(root.line.number);
            if (kind && kind in out) out[kind] += sums[root.line.id] || 0;
        }
        return { spending: out.spending, savings: out.savings, revenue: out.revenue, balance: out.revenue - out.spending - out.savings };
    }

    // ── Validation ──────────────────────────────────────────────────────────

    /**
     * @param {BudgetLine[]} lines
     * @return {BudgetError[]}
     */
    function validateLines(lines) {
        /** @type {BudgetError[]} */
        const errors = [];
        /** @type {Record<string, BudgetLine>} */
        const byId = {};
        for (const l of lines) byId[l.id] = l;
        /** @type {Record<number, boolean>} */
        const seenNumbers = {};
        for (const line of lines.slice().sort(byNumber)) {
            if (!Number.isInteger(line.number) || line.number <= 0) {
                errors.push({ code: 'bad-number', lineId: line.id });
            }
            if (!line.name || !String(line.name).trim()) errors.push({ code: 'no-name', lineId: line.id });
            if (KINDS.indexOf(line.kind) === -1) errors.push({ code: 'bad-kind', lineId: line.id });
            else if (Number.isInteger(line.number)) {
                const numbered = kindForNumber(line.number);
                if (numbered && numbered !== line.kind) errors.push({ code: 'number-kind', lineId: line.id });
            }
            if (!line.retired && Number.isInteger(line.number)) {
                if (seenNumbers[line.number]) errors.push({ code: 'duplicate-number', lineId: line.id });
                seenNumbers[line.number] = true;
            }
            if (line.parentId) {
                const parent = byId[line.parentId];
                if (!parent) errors.push({ code: 'missing-parent', lineId: line.id });
                else if (inCycle(lines, line.id)) errors.push({ code: 'cycle', lineId: line.id });
                else if (parent.kind !== line.kind) errors.push({ code: 'kind-mismatch', lineId: line.id });
            }
        }
        return errors;
    }

    /** @param {*} value */
    function isCents(value) {
        return Number.isInteger(value) && value >= 0;
    }

    /**
     * @param {BudgetLine[]} lines
     * @param {?YearBudget} budget
     * @return {BudgetError[]}
     */
    function validateBudget(lines, budget) {
        /** @type {BudgetError[]} */
        const errors = [];
        /** @type {Record<string, boolean>} */
        const known = {};
        for (const l of lines) known[l.id] = true;
        const amounts = (budget && budget.amounts) || {};
        const quarters = (budget && budget.quarters) || {};
        for (const id of Object.keys(amounts)) {
            if (!known[id]) errors.push({ code: 'unknown-line', lineId: id });
            else if (!isBottom(lines, id)) errors.push({ code: 'amount-on-parent', lineId: id });
            else if (!isCents(amounts[id])) errors.push({ code: 'bad-amount', lineId: id });
        }
        for (const id of Object.keys(quarters)) {
            const split = quarters[id];
            const ok = Array.isArray(split) && split.length === 4 && split.every(isCents)
                && split.reduce((a, b) => a + b, 0) === (amounts[id] || 0);
            if (!ok) errors.push({ code: 'quarters-dont-add-up', lineId: id });
        }
        return errors;
    }

    /** @type {Readonly<Record<string, string>>} */
    const ERROR_WORDS = Object.freeze({
        'bad-number': 'A line number is a whole number.',
        'no-name': 'Every line needs a name.',
        'bad-kind': 'A line is spending, savings target or revenue.',
        'duplicate-number': 'Another active line already has this number.',
        'missing-parent': 'This line\'s parent no longer exists.',
        'cycle': 'A line can\'t sit under itself.',
        'kind-mismatch': 'A line must be the same kind as the line it sits under.',
        'number-kind': 'That number belongs to another section: 1000–4999 spending, 5000s savings target, 6000s revenue.',
        'unknown-line': 'This budget names a line that doesn\'t exist.',
        'amount-on-parent': 'A line with lines under it adds them up; it can\'t take its own amount.',
        'bad-amount': 'Amounts are dollars and cents, not below zero.',
        'quarters-dont-add-up': 'The four quarters must add up to the year\'s amount.',
    });

    /** @param {string} code */
    function errorWords(code) {
        return ERROR_WORDS[code] || 'This can\'t be saved.';
    }

    // ── The financial year ──────────────────────────────────────────────────

    /** @param {number} startMonth */
    function checkStartMonth(startMonth) {
        if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) {
            throw new RangeError('The year\'s start month must be 1 to 12.');
        }
    }

    /** @param {number} q */
    function checkQuarter(q) {
        if (!Number.isInteger(q) || q < 1 || q > 4) throw new RangeError('A quarter is 1 to 4.');
    }

    /** @param {number} n */
    function pad(n) {
        return String(n).padStart(2, '0');
    }

    /** @param {number} year @param {number} month */
    function lastDay(year, month) {
        return new Date(Date.UTC(year, month, 0)).getUTCDate();
    }

    /**
     * Calendar year and month of the financial year's nth month (0-based).
     * @param {number} fyYear @param {number} startMonth @param {number} offset
     */
    function monthAt(fyYear, startMonth, offset) {
        const firstYear = startMonth === 1 ? fyYear : fyYear - 1;
        const zero = (startMonth - 1) + offset;
        return { year: firstYear + Math.floor(zero / 12), month: (zero % 12) + 1 };
    }

    /**
     * @param {number} fyYear @param {number} startMonth @param {number} fromOffset @param {number} months
     * @return {DateSpan}
     */
    function span(fyYear, startMonth, fromOffset, months) {
        const a = monthAt(fyYear, startMonth, fromOffset);
        const b = monthAt(fyYear, startMonth, fromOffset + months - 1);
        return {
            start: `${a.year}-${pad(a.month)}-01`,
            end: `${b.year}-${pad(b.month)}-${pad(lastDay(b.year, b.month))}`,
        };
    }

    /**
     * First and last day (inclusive, YYYY-MM-DD) of financial year `year`.
     * @param {number} year @param {number} startMonth
     * @return {DateSpan}
     */
    function fyRange(year, startMonth) {
        checkStartMonth(startMonth);
        return span(year, startMonth, 0, 12);
    }

    /**
     * First and last day (inclusive) of quarter `q` of financial year `year`.
     * @param {number} year @param {number} q @param {number} startMonth
     * @return {DateSpan}
     */
    function quarterRange(year, q, startMonth) {
        checkStartMonth(startMonth);
        checkQuarter(q);
        return span(year, startMonth, (q - 1) * 3, 3);
    }

    /**
     * The financial year, quarter (1–4) and month of the quarter (1–3) a YYYY-MM-DD date falls in.
     * @param {string} date @param {number} startMonth
     * @return {{year: number, quarter: number, month: number}}
     */
    function periodOf(date, startMonth) {
        checkStartMonth(startMonth);
        const [y, m] = String(date).split('-').map(Number);
        const offset = (m - startMonth + 12) % 12;
        const year = (startMonth === 1 || m < startMonth) ? y : y + 1;
        return { year, quarter: Math.floor(offset / 3) + 1, month: (offset % 3) + 1 };
    }

    /**
     * The start month is settled once any budget year exists; moving it would regroup history.
     * @param {Array<number|string>} budgetYears
     */
    function canChangeStartMonth(budgetYears) {
        return !budgetYears || budgetYears.length === 0;
    }

    /**
     * The year the Budget opens on: the one asked for if it exists, else the
     * year today falls in if it has a budget, else the latest. Null with no years.
     * @param {number[]} years @param {string} today YYYY-MM-DD
     * @param {number} startMonth @param {?number} [asked]
     * @return {?number}
     */
    function openingYear(years, today, startMonth, asked) {
        if (asked != null && years.indexOf(asked) !== -1) return asked;
        const current = periodOf(today, startMonth).year;
        if (years.indexOf(current) !== -1) return current;
        return years.length ? Math.max.apply(null, years) : null;
    }

    const MONTH_NAMES = Object.freeze([
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December',
    ]);


    // ── A line's budget for a period ────────────────────────────────────────

    /**
     * Split whole cents into n parts that add back up exactly; the earliest parts take the spare cents.
     * @param {number} total @param {number} n
     * @return {number[]}
     */
    function splitEven(total, n) {
        const base = Math.floor(total / n);
        const spare = total - base * n;
        const parts = [];
        for (let i = 0; i < n; i++) parts.push(base + (i < spare ? 1 : 0));
        return parts;
    }

    /**
     * A line's budget in cents for the year, a quarter, or a month of a quarter.
     * @param {?YearBudget} budget
     * @param {string} lineId
     * @param {Period} [period]
     * @return {number}
     */
    function lineBudget(budget, lineId, period) {
        const year = (budget && budget.amounts && budget.amounts[lineId]) || 0;
        if (!period || !period.quarter) return year;
        checkQuarter(period.quarter);
        const split = budget && budget.quarters && budget.quarters[lineId];
        const quarter = Array.isArray(split) && split.length === 4
            ? split[period.quarter - 1]
            : splitEven(year, 4)[period.quarter - 1];
        if (!period.month) return quarter;
        return splitEven(quarter, 3)[period.month - 1];
    }

    // ── Copying a budget into a draft ───────────────────────────────────────

    /**
     * A budget copied into a draft, nothing shared. For another year, every
     * active bottom line's amount and split. For the same year (changing a
     * published budget), a retired line keeps its amount too, or the totals
     * would move before anyone changed a thing.
     * @param {?YearBudget} budget @param {BudgetLine[]} lines @param {number} year
     * @return {YearBudget}
     */
    function copyYear(budget, lines, year) {
        /** @type {Record<string, boolean>} */
        const active = {};
        const sameYear = budget != null && budget.year === year;
        for (const l of lines) if ((sameYear || !l.retired) && isBottom(lines, l.id)) active[l.id] = true;
        /** @type {Record<string, number>} */
        const amounts = {};
        /** @type {Record<string, number[]>} */
        const quarters = {};
        const fromAmounts = (budget && budget.amounts) || {};
        const fromQuarters = (budget && budget.quarters) || {};
        for (const id of Object.keys(fromAmounts)) if (active[id]) amounts[id] = fromAmounts[id];
        for (const id of Object.keys(fromQuarters)) if (active[id]) quarters[id] = fromQuarters[id].slice();
        const membersSee = Object.assign({}, budget && budget.membersSee);
        return { year, amounts, quarters, membersSee };
    }

    /**
     * The church's lines as a draft would leave them: its renames, moves and
     * retirings applied, its own new lines added. Nothing is changed in place.
     * @param {BudgetLine[]} lines
     * @param {?{added?: BudgetLine[], changes?: Record<string, LineChange>}} draft
     * @return {BudgetLine[]}
     */
    function draftLines(lines, draft) {
        const changes = (draft && draft.changes) || {};
        return lines.map((l) => Object.assign({}, l, changes[l.id])).concat((draft && draft.added) || []);
    }

    // ── What members see ────────────────────────────────────────────────────

    /**
     * Whether members see the lines under this one, or only its sum. Closed
     * until someone opens it, except a top revenue line: members have always
     * read revenue one level in (member giving, outside giving).
     * @param {BudgetLine} line @param {?YearBudget} budget
     * @return {boolean}
     */
    function membersSeeUnder(line, budget) {
        const set = budget && budget.membersSee && budget.membersSee[line.id];
        if (typeof set === 'boolean') return set;
        return line.kind === 'revenue' && !line.parentId;
    }

    /**
     * The lines members can't see because a line above them, at any level,
     * shows only its sum. Opening one of these changes nothing for members.
     * @param {BudgetLine[]} lines @param {?YearBudget} budget
     * @return {Set<string>}
     */
    function hiddenFromMembers(lines, budget) {
        /** @type {Set<string>} */
        const hidden = new Set();
        /** @param {TreeNode} node @param {boolean} under a closed line */
        const walk = (node, under) => {
            if (under) hidden.add(node.line.id);
            const closed = under || !membersSeeUnder(node.line, budget);
            node.children.forEach((child) => walk(child, closed));
        };
        buildTree(lines).roots.forEach((root) => walk(root, false));
        return hidden;
    }

    /**
     * A budget as members read it: lines with money on them, down to where a
     * line is closed. A closed line's own lines never appear, not even by name.
     * @param {BudgetLine[]} lines @param {?YearBudget} budget
     * @return {{rows: MemberRow[], totals: {spending: number, savings: number, revenue: number, balance: number}}}
     */
    function memberBudget(lines, budget) {
        const sums = rollupFor(lines, budget);
        /** @type {MemberRow[]} */
        const rows = [];
        /** @param {TreeNode} node */
        const walk = (node) => {
            const l = node.line;
            if (!sums[l.id]) return;
            rows.push({ id: l.id, number: l.number, name: l.name, kind: l.kind, depth: node.depth, budget: sums[l.id] });
            if (membersSeeUnder(l, budget)) node.children.forEach(walk);
        };
        buildTree(lines).roots.forEach(walk);
        return { rows, totals: budgetTotals(lines, (budget && budget.amounts) || {}) };
    }

    // ── Retire or delete ────────────────────────────────────────────────────

    /**
     * Whether any year gives the line a budget: a non-zero amount or quarter.
     * Such a line can't be deleted, and can't take lines under it.
     * @param {Array<?YearBudget>} budgets @param {string} id
     * @return {boolean}
     */
    function holdsBudget(budgets, id) {
        return budgets.some((b) => {
            const amount = b && b.amounts && b.amounts[id];
            const split = b && b.quarters && b.quarters[id];
            return Boolean(amount && amount > 0) || (Array.isArray(split) && split.some((v) => v > 0));
        });
    }

    /**
     * What removing a line means.
     *  - 'has-children': it still has active lines under it; deal with those first.
     *  - 'retire': money, a budget, or a line under it has touched it; history keeps it.
     *  - 'delete': nothing ever pointed at it (a typo).
     * Until the Ledger exists, budget amounts are the only money that can touch a
     * line; later tickets pass what else points at lines in `usedLineIds`.
     * @param {BudgetLine[]} lines
     * @param {string} id
     * @param {{budgets?: Array<?YearBudget>, usedLineIds?: string[]}} uses
     * @return {'has-children'|'retire'|'delete'}
     */
    function removal(lines, id, uses) {
        const kids = childrenOf(lines, id);
        if (kids.some((l) => !l.retired)) return 'has-children';
        if (kids.length) return 'retire';
        const used = ((uses && uses.usedLineIds) || []).indexOf(id) !== -1;
        const budgeted = holdsBudget((uses && uses.budgets) || [], id);
        return used || budgeted ? 'retire' : 'delete';
    }

    /**
     * Lines new money may be labelled with: active bottom lines, by number.
     * @param {BudgetLine[]} lines
     */
    function pickable(lines) {
        return lines.filter((l) => !l.retired && isBottom(lines, l.id)).sort(byNumber);
    }

    // ── Money ───────────────────────────────────────────────────────────────

    /**
     * "$12,000", "$11,872.53", "−$9,051.17".
     * @param {number} cents
     */
    function formatMoney(cents) {
        const value = Math.abs(Math.round(cents || 0));
        const dollars = Math.floor(value / 100).toLocaleString('en-US');
        const rest = value % 100;
        const text = rest ? `$${dollars}.${pad(rest)}` : `$${dollars}`;
        return cents < 0 ? `−${text}` : text;
    }

    /**
     * Typed dollars to cents: "$1,020.00" → 102000. Null when it isn't an amount.
     * @param {*} text
     * @return {?number}
     */
    function parseMoney(text) {
        const clean = String(text == null ? '' : text).replace(/[$,\s]/g, '');
        if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
        const [whole, frac = ''] = clean.split('.');
        return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
    }

    const BudgetCore = {
        KINDS,
        KIND_LABELS,
        MONTH_NAMES,
        kindForNumber,
        // tree
        buildTree,
        flatten,
        isBottom,
        rollup,
        rollupFor,
        budgetTotals,
        // validation
        validateLines,
        validateBudget,
        errorWords,
        // calendar
        fyRange,
        quarterRange,
        periodOf,
        canChangeStartMonth,
        openingYear,
        // budgets
        splitEven,
        lineBudget,
        copyYear,
        draftLines,
        membersSeeUnder,
        hiddenFromMembers,
        memberBudget,
        holdsBudget,
        removal,
        pickable,
        // money
        formatMoney,
        parseMoney,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = BudgetCore;
    } else {
        /** @type {*} */ (global).BudgetCore = BudgetCore;
    }
}(typeof window !== 'undefined' ? window : globalThis));
