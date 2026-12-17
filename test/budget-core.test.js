const { test } = require('node:test');
const assert = require('node:assert');

// MOS-24 — the pure model for Budget lines and the yearly Budget.
//
// The tree of numbered lines, how parents add up their children, what may be
// saved, how a financial year and its quarters fall on the calendar, what a
// line is budgeted for any quarter or month, starting next year from this one,
// and whether a line is retired or deleted.
//
// The fixture is the shape of the treasurer's FY2027 sheet: the same numbers,
// the same parents (including its one oddity, 6320 filed under 6200), with
// people's names taken out and amounts made up. The repo is public; the real
// sheet never comes in here. The real totals are checked by the import's dry
// run (scripts/import-budget.js), not by this suite.
//
// No Firestore, no browser.

const Core = require('../public/budget-core.js');

/** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} BudgetLine */
/** @typedef {{year?: ?number, amounts: Record<string, number>, quarters: Record<string, number[]>}} YearBudget */

// [number, name, parent number, amount in dollars] — amounts only on bottom lines.
/** @type {Array<[number, string, ?number, number?]>} */
const FY2027_SHAPE = [
    [1000, 'Staff Expenses', null],
    [1100, 'Senior Pastor Salary', 1000, 60000],
    [1200, 'Associate Pastor Salary', 1000, 0],
    [1300, 'Resident Pastor Salary', 1000, 0],
    [1400, 'Pastoral Assistant Salary', 1000, 9000],
    [1500, 'Benefits (Medical/Dental/Vision)', 1000, 0],
    [1600, 'Payroll Taxes', 1000, 0],
    [1700, 'Tuition/Professional Dev.', 1000],
    [1710, 'Pastor Tuition/Fees', 1700, 0],
    [1720, 'Pastor Books - Schooling', 1700, 0],
    [1730, 'Pastor Books - Personal Library', 1700, 0],
    [1740, 'Pastor Conferences and Travel', 1700, 3000],
    [2000, 'Facilities and Administration Expenses', null],
    [2100, 'Leases', 2000],
    [2110, 'Sunday Venue Lease', 2100, 18000],
    [2120, 'Office Space Lease', 2100, 12000],
    [2200, 'Facilities Insurance', 2000, 2000],
    [2300, 'Utilities and Cleaning', 2000, 0],
    [2400, 'Office Supplies', 2000],
    [2410, 'Paper', 2400, 2500],
    [2420, 'Printer Lease', 2400, 1200],
    [2430, 'Miscellaneous', 2400, 3000],
    [2500, 'Tech/Website/Software', 2000],
    [2510, 'Church App', 2500, 2750],
    [2520, 'PDF Editor', 2500, 312.47],
    [2530, 'Office Suite', 2500, 0],
    [2540, 'Website Host', 2500, 900],
    [2550, 'Song Licence', 2500, 215],
    [2560, 'Accounting Software', 2500, 1988.16],
    [2570, 'Audiobooks', 2500, 140],
    [2580, 'Background Checks', 2500, 650],
    [2590, 'Audio Editor', 2500, 517.35],
    [2591, 'Miscellaneous Software', 2500, 380],
    [2592, 'Internet', 2500, 1140],
    [2593, 'Shipping Membership', 2500, 160],
    [2600, 'Accounting', 2000, 0],
    [2700, 'Marketing and Signage', 2000, 1350],
    [3000, 'Ministry and Membership Expenses', null],
    [3100, 'Membership', 3000],
    [3110, 'Weekly Breakfast', 3100, 1800],
    [3120, 'Service Review Lunch', 3100, 3900],
    [3130, 'Member Meetings', 3100, 2600],
    [3140, 'Member Care and Benevolence', 3100, 2200],
    [3150, 'Elder Interviews', 3100, 0],
    [3160, 'Membership Class', 3100, 450],
    [3200, 'Pastoral Discretionary', 3000, 9500],
    [3300, 'Worship Music', 3000],
    [3310, 'Sheet Music', 3300, 0],
    [3320, 'Accompaniment', 3300, 0],
    [3400, 'Communion', 3000, 610],
    [3500, 'Kids and Youth', 3000],
    [3510, 'Kids Curriculum', 3500, 737.52],
    [3520, 'Lesson materials, snacks, and bags', 3500, 700],
    [3530, "Quarterly Kids' Event", 3500, 2400],
    [3540, "Summer Kids' Event", 3500, 0],
    [3550, 'Monthly Youth Event', 3500, 3000],
    [3560, 'Capital Expenses', 3500, 1700],
    [3600, 'Hospitality', 3000],
    [3610, 'Hospitality - Coffee', 3600, 1100],
    [3620, 'Hospitality - Member Care', 3600, 1300],
    [3630, 'Hospitality - General', 3600, 2900],
    [3700, 'Book Cart', 3000, 4800],
    [3800, 'Bible Study Groups', 3000, 1250],
    [4000, 'Sending', null],
    [4100, 'Church Planting', 4000],
    [4110, 'Planting Network', 4100, 650],
    [4200, 'Jerusalem (Local Mission)', 4000],
    [4210, 'Care and Benevolence', 4200, 1200],
    [4220, 'Counseling', 4200, 1400],
    [4230, 'Tailgate', 4200, 0],
    [4240, 'Local Baptist Network', 4200, 600],
    [4250, 'Hymn Sing', 4200, 0],
    [4260, 'Campus Ministry', 4200, 8000],
    [4300, 'Judea/Samaria (National Mission)', 4000],
    [4310, 'Care and Benevolence', 4300, 0],
    [4320, 'State Convention', 4300, 2100],
    [4330, 'Church Health Ministry', 4300, 1150],
    [4400, 'Ends of Earth (International Mission)', 4000],
    [4410, 'Care and Benevolence', 4400, 0],
    [4420, 'Missionary Family', 4400, 2600],
    [5000, 'Savings', null, 0],
    [6000, 'Revenue', null],
    [6100, 'Membership Giving', 6000, 160000],
    [6200, 'External Giving', 6000],
    [6210, 'Partner Church', 6200, 11000],
    [6320, 'External Givers', 6200, 9000],
    [6230, 'External Givers - Parents of Members', 6200, 17500],
];

/** @return {{lines: BudgetLine[], budget: YearBudget}} */
function fixture() {
    const idOf = (/** @type {number} */ n) => 'L' + n;
    /** @type {BudgetLine[]} */
    const lines = FY2027_SHAPE.map(([number, name, parent]) => ({
        id: idOf(number),
        number,
        name,
        parentId: parent == null ? null : idOf(parent),
        kind: /** @type {string} */ (Core.kindForNumber(number)),
        retired: false,
    }));
    /** @type {Record<string, number>} */
    const amounts = {};
    for (const [number, , , dollars] of FY2027_SHAPE) {
        if (dollars !== undefined) amounts[idOf(number)] = Math.round(dollars * 100);
    }
    return { lines, budget: { year: 2027, amounts, quarters: {} } };
}

// ── Kinds ───────────────────────────────────────────────────────────────────

test('a line number says what kind of line it is', () => {
    assert.strictEqual(Core.kindForNumber(1100), 'spending');
    assert.strictEqual(Core.kindForNumber(4420), 'spending');
    assert.strictEqual(Core.kindForNumber(5000), 'savings');
    assert.strictEqual(Core.kindForNumber(6230), 'revenue');
    assert.strictEqual(Core.kindForNumber(950), null);
    assert.strictEqual(Core.kindForNumber(7000), null);
});

// ── The tree ────────────────────────────────────────────────────────────────

test('the tree puts every line under its parent, in number order', () => {
    const { lines } = fixture();
    const tree = Core.buildTree(lines);
    assert.deepStrictEqual(tree.roots.map((n) => n.line.number), [1000, 2000, 3000, 4000, 5000, 6000]);
    const external = tree.byId.L6200;
    // 6320 is the sheet's own typo for 6220; it stays where the sheet filed it.
    assert.deepStrictEqual(external.children.map((n) => n.line.number), [6210, 6230, 6320]);
    assert.strictEqual(tree.byId.L2591.depth, 2);
    assert.ok(Core.isBottom(lines, 'L2110'));
    assert.ok(!Core.isBottom(lines, 'L2100'));
});

test('parents add up their children, all the way up', () => {
    const { lines, budget } = fixture();
    const sums = Core.rollup(lines, budget.amounts);
    assert.strictEqual(sums.L2100, 3000000);
    // 2500 is software at awkward monthly prices; cents must not be lost.
    assert.strictEqual(sums.L2500, 915298);
    assert.strictEqual(sums.L2000, sums.L2100 + 200000 + 0 + sums.L2400 + sums.L2500 + 0 + 135000);
    assert.strictEqual(sums.L1000, 7200000);
});

test('section totals and the budget balance', () => {
    const { lines, budget } = fixture();
    const t = Core.budgetTotals(lines, budget.amounts);
    const sums = Core.rollup(lines, budget.amounts);
    assert.strictEqual(t.spending, sums.L1000 + sums.L2000 + sums.L3000 + sums.L4000);
    assert.strictEqual(t.revenue, 19750000);
    assert.strictEqual(t.savings, 0);
    assert.strictEqual(t.balance, t.revenue - t.spending - t.savings);
});

// ── Validation ──────────────────────────────────────────────────────────────

test('the real tree is valid', () => {
    const { lines, budget } = fixture();
    assert.deepStrictEqual(Core.validateLines(lines), []);
    assert.deepStrictEqual(Core.validateBudget(lines, budget), []);
});

test('two active lines cannot share a number, but a retired one gives its number up', () => {
    const { lines } = fixture();
    const dup = lines.concat([{ id: 'X', number: 2110, name: 'Copy', parentId: 'L2100', kind: 'spending', retired: false }]);
    assert.deepStrictEqual(Core.validateLines(dup).map((e) => e.code), ['duplicate-number']);
    const old = lines.map((l) => (l.id === 'L2110' ? { ...l, retired: true } : l));
    assert.deepStrictEqual(Core.validateLines(old.concat([dup[dup.length - 1]])), []);
});

test('a line cannot be its own ancestor', () => {
    const { lines } = fixture();
    const loop = lines.map((l) => (l.id === 'L2100' ? { ...l, parentId: 'L2110' } : l));
    assert.ok(Core.validateLines(loop).some((e) => e.code === 'cycle'));
});

test('a parent must exist, and a child is the same kind as its parent', () => {
    const { lines } = fixture();
    const orphan = lines.concat([{ id: 'Y', number: 9100, name: 'Lost', parentId: 'nope', kind: 'spending', retired: false }]);
    assert.ok(Core.validateLines(orphan).some((e) => e.code === 'missing-parent'));
    // A number must sit in its kind's range, so renumbering 2110 to 6110 is refused.
    const renumbered = lines.map((l) => (l.id === 'L2110' ? { ...l, number: 6110 } : l));
    assert.ok(Core.validateLines(renumbered).some((e) => e.code === 'number-kind' && e.lineId === 'L2110'));
    const mixed = lines.concat([{ id: 'Z', number: 6400, name: 'Odd', parentId: 'L1000', kind: 'revenue', retired: false }]);
    assert.ok(Core.validateLines(mixed).some((e) => e.code === 'kind-mismatch'));
});

test('a number must be a whole number and a name is required', () => {
    const bad = [{ id: 'A', number: 12.5, name: '', parentId: null, kind: 'spending', retired: false }];
    const codes = Core.validateLines(bad).map((e) => e.code).sort();
    assert.deepStrictEqual(codes, ['bad-number', 'no-name']);
});

test('a parent cannot carry an amount', () => {
    const { lines, budget } = fixture();
    const bad = { ...budget, amounts: { ...budget.amounts, L2100: 100 } };
    assert.deepStrictEqual(Core.validateBudget(lines, bad).map((e) => e.code), ['amount-on-parent']);
});

test('amounts are whole, non-negative cents', () => {
    const { lines, budget } = fixture();
    const bad = { ...budget, amounts: { ...budget.amounts, L2110: 10.5, L2120: -1 } };
    assert.deepStrictEqual(Core.validateBudget(lines, bad).map((e) => e.code), ['bad-amount', 'bad-amount']);
});

test('quarter amounts that do not add up to the year cannot be saved', () => {
    const { lines, budget } = fixture();
    const ok = { ...budget, quarters: { L3530: [0, 0, 180000, 60000] } };
    assert.deepStrictEqual(Core.validateBudget(lines, ok), []);
    const bad = { ...budget, quarters: { L3530: [0, 0, 180000, 50000] } };
    assert.deepStrictEqual(Core.validateBudget(lines, bad).map((e) => e.code), ['quarters-dont-add-up']);
    const short = { ...budget, quarters: { L3530: [0, 200000] } };
    assert.deepStrictEqual(Core.validateBudget(lines, short).map((e) => e.code), ['quarters-dont-add-up']);
});

// ── The financial year ──────────────────────────────────────────────────────

test('with the default January start, FY2027 is the calendar year 2027', () => {
    assert.deepStrictEqual(Core.fyRange(2027, 1), { start: '2027-01-01', end: '2027-12-31' });
    assert.deepStrictEqual(Core.quarterRange(2027, 1, 1), { start: '2027-01-01', end: '2027-03-31' });
    assert.deepStrictEqual(Core.quarterRange(2027, 4, 1), { start: '2027-10-01', end: '2027-12-31' });
});

test('with a July start, FY2027 runs July 2026 to June 2027 and Q1 is July to September', () => {
    assert.deepStrictEqual(Core.fyRange(2027, 7), { start: '2026-07-01', end: '2027-06-30' });
    assert.deepStrictEqual(Core.quarterRange(2027, 1, 7), { start: '2026-07-01', end: '2026-09-30' });
    assert.deepStrictEqual(Core.quarterRange(2027, 3, 7), { start: '2027-01-01', end: '2027-03-31' });
    assert.deepStrictEqual(Core.quarterRange(2027, 4, 7), { start: '2027-04-01', end: '2027-06-30' });
});

test('a quarter ends on the right day, leap years included', () => {
    assert.deepStrictEqual(Core.quarterRange(2028, 4, 3), { start: '2027-12-01', end: '2028-02-29' });
});

test('a date falls in exactly one financial year and quarter', () => {
    assert.deepStrictEqual(Core.periodOf('2027-03-31', 1), { year: 2027, quarter: 1, month: 3 });
    assert.deepStrictEqual(Core.periodOf('2026-07-01', 7), { year: 2027, quarter: 1, month: 1 });
    assert.deepStrictEqual(Core.periodOf('2026-12-15', 7), { year: 2027, quarter: 2, month: 3 });
    assert.deepStrictEqual(Core.periodOf('2027-06-30', 7), { year: 2027, quarter: 4, month: 3 });
    assert.deepStrictEqual(Core.periodOf('2027-07-01', 7), { year: 2028, quarter: 1, month: 1 });
});

test('the start month must be a month', () => {
    assert.throws(() => Core.fyRange(2027, 0), /start month/);
    assert.throws(() => Core.fyRange(2027, 13), /start month/);
    assert.throws(() => Core.quarterRange(2027, 5, 1), /quarter/);
});

test('the start month can be changed only while no budget year exists', () => {
    assert.strictEqual(Core.canChangeStartMonth([]), true);
    assert.strictEqual(Core.canChangeStartMonth([2027]), false);
});

// ── A line's budget for a quarter or a month ────────────────────────────────

test('without a split, a $12,000 line budgets $3,000 a quarter and $1,000 a month', () => {
    const budget = { year: 2027, amounts: { A: 1200000 }, quarters: {} };
    assert.strictEqual(Core.lineBudget(budget, 'A'), 1200000);
    assert.strictEqual(Core.lineBudget(budget, 'A', { quarter: 2 }), 300000);
    assert.strictEqual(Core.lineBudget(budget, 'A', { quarter: 2, month: 3 }), 100000);
});

test('with a split of 0 / 0 / 9,000 / 3,000, Q3 budgets $9,000 and each Q3 month $3,000', () => {
    const budget = { year: 2027, amounts: { A: 1200000 }, quarters: { A: [0, 0, 900000, 300000] } };
    assert.strictEqual(Core.lineBudget(budget, 'A', { quarter: 1 }), 0);
    assert.strictEqual(Core.lineBudget(budget, 'A', { quarter: 3 }), 900000);
    assert.deepStrictEqual([1, 2, 3].map((month) => Core.lineBudget(budget, 'A', { quarter: 3, month })), [300000, 300000, 300000]);
});

test('an amount that does not divide evenly still adds back up to the cent', () => {
    // 26,329 cents splits unevenly four and twelve ways; nothing may be lost.
    const budget = { year: 2027, amounts: { A: 31749 }, quarters: {} };
    const qs = [1, 2, 3, 4].map((quarter) => Core.lineBudget(budget, 'A', { quarter }));
    assert.strictEqual(qs.reduce((a, b) => a + b, 0), 31749);
    const months = [];
    for (let q = 1; q <= 4; q++) for (let m = 1; m <= 3; m++) months.push(Core.lineBudget(budget, 'A', { quarter: q, month: m }));
    assert.strictEqual(months.reduce((a, b) => a + b, 0), 31749);
    assert.ok(Math.max(...months) - Math.min(...months) <= 1);
});

test('a line with no amount budgets nothing', () => {
    const budget = { year: 2027, amounts: {}, quarters: {} };
    assert.strictEqual(Core.lineBudget(budget, 'A', { quarter: 1 }), 0);
    assert.strictEqual(Core.lineBudget(null, 'A'), 0);
});

test('a parent budgets the sum of its children for a quarter too', () => {
    const { lines, budget } = fixture();
    const split = { ...budget, quarters: { L3530: [0, 0, 180000, 60000] } };
    const q3 = Core.rollupFor(lines, split, { quarter: 3 });
    assert.strictEqual(q3.L3530, 180000);
    const kids = ['L3510', 'L3520', 'L3540', 'L3550', 'L3560']
        .reduce((sum, id) => sum + Core.lineBudget(split, id, { quarter: 3 }), 0);
    assert.strictEqual(q3.L3500, kids + 180000);
});

// ── Starting next year ──────────────────────────────────────────────────────

test('starting FY2028 copies every active line, its split included, and leaves FY2027 alone', () => {
    const { lines, budget } = fixture();
    const fy27 = { ...budget, quarters: { L3530: [0, 0, 180000, 60000] } };
    const retiredLines = lines.map((l) => (l.id === 'L2592' ? { ...l, retired: true } : l));
    const fy28 = Core.copyYear(fy27, retiredLines, 2028);
    assert.strictEqual(fy28.year, 2028);
    assert.strictEqual(fy28.amounts.L2110, fy27.amounts.L2110);
    assert.deepStrictEqual(fy28.quarters.L3530, [0, 0, 180000, 60000]);
    assert.ok(!('L2592' in fy28.amounts), 'a retired line starts the new year with no budget');
    fy28.amounts.L2110 = 1;
    fy28.quarters.L3530[0] = 7;
    assert.strictEqual(fy27.amounts.L2110, 1800000);
    assert.deepStrictEqual(fy27.quarters.L3530, [0, 0, 180000, 60000]);
});

test('starting a year copies no amount left on a parent', () => {
    const { lines, budget } = fixture();
    const stale = { ...budget, amounts: { ...budget.amounts, L2100: 0 } };
    assert.ok(!('L2100' in Core.copyYear(stale, lines, 2028).amounts));
});

// ── Which year opens ────────────────────────────────────────────────────────

test('the Budget opens on the year asked for, else this year, else the latest', () => {
    assert.strictEqual(Core.openingYear([2026, 2027], '2027-05-01', 1, 2026), 2026);
    assert.strictEqual(Core.openingYear([2026, 2027], '2027-05-01', 1), 2027);
    assert.strictEqual(Core.openingYear([2026, 2027], '2027-05-01', 1, 2030), 2027);
    assert.strictEqual(Core.openingYear([2026], '2027-05-01', 1), 2026);
    // With a July start, August 2027 is already FY2028.
    assert.strictEqual(Core.openingYear([2027, 2028], '2027-08-01', 7), 2028);
    assert.strictEqual(Core.openingYear([], '2027-05-01', 1), null);
});

// ── Retire or delete ────────────────────────────────────────────────────────

test('a line holds a budget when any year gives it a non-zero amount or quarter', () => {
    const { budget } = fixture();
    assert.ok(Core.holdsBudget([budget], 'L2110'));
    assert.ok(!Core.holdsBudget([budget], 'L2530'));
    assert.ok(Core.holdsBudget([null, { amounts: { A: 0 }, quarters: { A: [0, 0, 0, 5] } }], 'A'));
});

test('a line nothing has touched can be deleted', () => {
    const { lines } = fixture();
    assert.strictEqual(Core.removal(lines, 'L2530', { budgets: [/** @type {*} */ ({ amounts: {} })] }), 'delete');
});

test('a line with a budget amount in any year can only be retired', () => {
    const { lines, budget } = fixture();
    assert.strictEqual(Core.removal(lines, 'L2110', { budgets: [budget] }), 'retire');
});

test('a zero budget amount does not count as money touching the line', () => {
    const { lines, budget } = fixture();
    assert.strictEqual(budget.amounts.L2530, 0);
    assert.strictEqual(Core.removal(lines, 'L2530', { budgets: [budget] }), 'delete');
});

test('a line something else points at can only be retired', () => {
    const { lines } = fixture();
    assert.strictEqual(Core.removal(lines, 'L2530', { budgets: [], usedLineIds: ['L2530'] }), 'retire');
});

test('a parent with active children can be neither', () => {
    const { lines } = fixture();
    assert.strictEqual(Core.removal(lines, 'L2100', { budgets: [] }), 'has-children');
    const kidsRetired = lines.map((l) => (l.parentId === 'L2100' ? { ...l, retired: true } : l));
    assert.strictEqual(Core.removal(kidsRetired, 'L2100', { budgets: [] }), 'retire');
});

test('pickers offer only active bottom lines', () => {
    const { lines } = fixture();
    const retired = lines.map((l) => (l.id === 'L2592' ? { ...l, retired: true } : l));
    const ids = Core.pickable(retired).map((l) => l.id);
    assert.ok(ids.includes('L2110'));
    assert.ok(!ids.includes('L2100'));
    assert.ok(!ids.includes('L2592'));
});

// ── Money in words ─────────────────────────────────────────────────────────

test('cents read as dollars, and typed dollars become cents', () => {
    assert.strictEqual(Core.formatMoney(1187253), '$11,872.53');
    assert.strictEqual(Core.formatMoney(1200000), '$12,000');
    assert.strictEqual(Core.formatMoney(-905117), '−$9,051.17');
    assert.strictEqual(Core.parseMoney('$1,020.00'), 102000);
    assert.strictEqual(Core.parseMoney('312.47'), 31247);
    assert.strictEqual(Core.parseMoney(' 4000 '), 400000);
    assert.strictEqual(Core.parseMoney(''), null);
    assert.strictEqual(Core.parseMoney('abc'), null);
    assert.strictEqual(Core.parseMoney('1.234'), null);
});

// ── Drafts and what members see ─────────────────────────────────────────────

test('changing a budget copies it whole, a retired line\'s amount included', () => {
    const { lines, budget } = fixture();
    const year = /** @type {number} */ (budget.year);
    const retired = lines.map((l) => (l.id === 'L2110' ? { ...l, retired: true } : l));
    const same = Core.copyYear({ ...budget, membersSee: { L2100: true } }, retired, year);
    assert.strictEqual(same.amounts.L2110, budget.amounts.L2110);
    assert.deepStrictEqual(same.membersSee, { L2100: true });
    assert.ok(!('L2110' in Core.copyYear(budget, retired, year + 1).amounts));
});

/** @type {Array<{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}>} */
const CHURCH = [
    { id: 's', number: 1000, name: 'Staff', parentId: null, kind: 'spending', retired: false },
    { id: 's1', number: 1100, name: 'Pastor', parentId: 's', kind: 'spending', retired: false },
    { id: 's2', number: 1200, name: 'Interns', parentId: 's', kind: 'spending', retired: false },
    { id: 's21', number: 1210, name: 'Summer', parentId: 's2', kind: 'spending', retired: false },
    { id: 's3', number: 1300, name: 'Nobody yet', parentId: 's', kind: 'spending', retired: false },
    { id: 'r', number: 6000, name: 'Revenue', parentId: null, kind: 'revenue', retired: false },
    { id: 'r1', number: 6100, name: 'Giving', parentId: 'r', kind: 'revenue', retired: false },
];
const PLAN = { year: 2027, amounts: { s1: 500, s21: 100, s3: 0, r1: 900 }, quarters: {} };
const seen = (/** @type {Record<string, boolean>} */ membersSee) =>
    Core.memberBudget(CHURCH, { ...PLAN, membersSee }).rows.map((/** @type {*} */ r) => r.id);

test('members see sums only, until a line is opened to them', () => {
    assert.deepStrictEqual(seen({}), ['s', 'r', 'r1'], 'spending closed, revenue one level in');
    assert.deepStrictEqual(seen({ s: true }), ['s', 's1', 's2', 'r', 'r1'], 'one level at a time, and no line without money');
    assert.deepStrictEqual(seen({ s: true, s2: true }), ['s', 's1', 's2', 's21', 'r', 'r1']);
    assert.deepStrictEqual(seen({ s2: true }), ['s', 'r', 'r1'], 'an open line under a closed one stays hidden');
    assert.deepStrictEqual(seen({ r: false }), ['s', 'r']);
});

test('a line under a closed one is hidden, whatever its own setting', () => {
    /** @param {Record<string, boolean>} membersSee */
    const hidden = (membersSee) => [...Core.hiddenFromMembers(CHURCH, { ...PLAN, membersSee })];
    assert.ok(['s1', 's2', 's21'].every((id) => hidden({ s: false, s2: true }).includes(id)));
    assert.ok(!hidden({ s: false }).includes('s'), 'the closed line itself shows its sum');
    assert.ok(!hidden({ s: true }).includes('s2'));
    assert.ok(hidden({ s: true }).includes('s21'));
    assert.ok(!hidden({ s: true, s2: true }).includes('s21'));
});

test('hiding lines never changes a sum', () => {
    const m = Core.memberBudget(CHURCH, { ...PLAN, membersSee: {} });
    assert.strictEqual(m.rows[0].budget, 600);
    assert.deepStrictEqual(m.totals, { spending: 600, savings: 0, revenue: 900, balance: 300 });
});
