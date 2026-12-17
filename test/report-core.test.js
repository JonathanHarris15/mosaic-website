const { test } = require('node:test');
const assert = require('node:assert/strict');

// MOS-33 — the Budget report's model. Revenue and spending by line
// for a range and its year to date, actual against planned; net; money set
// aside from General; cash in bank by fund. The books are invented
// (test/fixtures/report-books.js), shaped like the church's real report.

const Report = require('../public/report-core.js');
const { books, BUDGET_2026 } = require('./fixtures/report-books.js');

const Q3 = { start: '2026-07-01', end: '2026-09-30' };

/** @param {*} rows @param {number} number @return {*} */
const row = (rows, number) => {
    for (const r of rows) {
        if (r.number === number) return r;
        /** @type {*} */
        const inner = r.children && row(r.children, number);
        if (inner) return inner;
    }
    return null;
};

test('a quarter: its range, the year to date, and its label', () => {
    const m = Report.build(books(Q3));
    assert.deepEqual(m.range, Q3);
    assert.deepEqual(m.ytd, { start: '2026-01-01', end: '2026-09-30' });
    assert.equal(m.label, 'FY2026 Q3');
    assert.equal(m.preparedOn, '2026-11-02');
});

test('revenue: member giving and outside giving first, actual against planned', () => {
    const m = Report.build(books(Q3));
    const numbers = m.revenue.rows.map((/** @type {*} */ r) => r.number);
    assert.deepEqual(numbers, [6100, 6200, null], 'lines with no money and retired lines are left out; registrations last');
    const member = row(m.revenue.rows, 6100);
    assert.deepEqual(member.period, { actual: 2095000, planned: 2000000, difference: 95000 });
    assert.deepEqual(member.ytd, { actual: 5995000, planned: 6000000, difference: -5000 });
    const outside = row(m.revenue.rows, 6200);
    assert.deepEqual(outside.period, { actual: 340000, planned: 350000, difference: -10000 });
    assert.deepEqual(outside.ytd, { actual: 600000, planned: 1250000, difference: -650000 });
});

test('a line with its own quarter split plans its own quarter, not a quarter of the year', () => {
    const m = Report.build(books(Q3));
    const parents = row(m.revenue.rows, 6230);
    assert.equal(parents.period.planned, 50000);
    assert.equal(parents.ytd.planned, 350000);
    assert.equal(row(m.expenses.rows, 3100).ytd.planned, 250000);
});

test('registrations sit on their own revenue line and nowhere else', () => {
    const m = Report.build(books(Q3));
    const reg = m.revenue.rows[m.revenue.rows.length - 1];
    assert.equal(reg.key, 'registrations');
    assert.equal(reg.name, 'Registrations');
    assert.deepEqual(reg.period, { actual: 35000, planned: null, difference: null });
    assert.equal(row(m.revenue.rows, 6500), null, 'the registration fee line shows nothing of its own');
    assert.equal(row(m.expenses.rows, 3100).period.actual, 62000, 'a registration on a spending line never lowers it');
    assert.deepEqual(m.revenue.total.period, { actual: 2470000, planned: 2350000, difference: 120000 });
    assert.deepEqual(m.revenue.total.ytd, { actual: 6630000, planned: 7250000, difference: -620000 });
});

test('expenses: top-level lines, with sub-lines that add up to their parent', () => {
    const m = Report.build(books(Q3));
    assert.deepEqual(m.expenses.rows.map((/** @type {*} */ r) => r.number), [1000, 2000, 3000, 4000]);
    const facilities = row(m.expenses.rows, 2000);
    assert.deepEqual(facilities.period, { actual: 435000, planned: 420000, difference: 15000 });
    assert.deepEqual(facilities.children.map((/** @type {*} */ c) => c.number), [2100, 2120]);
    assert.equal(facilities.children.reduce((/** @type {number} */ s, /** @type {*} */ c) => s + c.period.actual, 0), 435000);
    assert.deepEqual(row(m.expenses.rows, 2110).period, { actual: 360000, planned: 360000, difference: 0 });
    assert.equal(row(m.expenses.rows, 2110).depth, 2);
    assert.deepEqual(row(m.expenses.rows, 4000).period, { actual: 0, planned: 50000, difference: -50000 });
    assert.deepEqual(m.expenses.total.period, { actual: 1997000, planned: 2020000, difference: -23000 });
    assert.deepEqual(m.expenses.total.ytd, { actual: 4537000, planned: 6160000, difference: -1623000 });
});

test('where things stand: net, money set aside from General, cash in bank by fund', () => {
    const m = Report.build(books(Q3));
    assert.deepEqual(m.net, { period: 473000, ytd: 2093000 });
    // In from General less back to General; fund to fund is neither.
    assert.deepEqual(m.setAside.period, { actual: 250000, planned: 300000, difference: -50000 });
    assert.deepEqual(m.setAside.ytd, { actual: 850000, planned: 900000, difference: -50000 });
    assert.deepEqual(m.cash, {
        asOf: '2026-09-30',
        bank: { cents: 9000000, asOf: '2026-09-28' },
        funds: [
            { id: 'general', name: 'General', balance: 7435000 },
            { id: 'fund-benevolence', name: 'Member Benevolence', balance: 195000 },
            { id: 'fund-savings', name: 'Savings', balance: 1370000 },
        ],
    });
});

test('cash in a range still running is as of today, not the range end', () => {
    const m = Report.build(books({ start: '2026-10-01', end: '2026-12-31' }, { today: '2026-10-10' }));
    assert.equal(m.cash.asOf, '2026-10-10');
    assert.deepEqual(m.cash.bank, { cents: 9000000, asOf: '2026-09-28' });
});

test('no bank balance yet: cash and General are unknown, other funds still add up', () => {
    const m = Report.build(books(Q3, { bankBalances: [] }));
    assert.equal(m.cash.bank, null);
    assert.equal(m.cash.funds[0].balance, null);
    assert.equal(m.cash.funds[2].balance, 1370000);
});

test('a month plans a third of its quarter', () => {
    const m = Report.build(books({ start: '2026-08-01', end: '2026-08-31' }));
    assert.equal(m.label, 'August 2026');
    assert.equal(row(m.revenue.rows, 6230).period.planned, 16667);
    assert.equal(row(m.revenue.rows, 6100).period.planned, 666667);
    assert.equal(row(m.revenue.rows, 6100).ytd.planned, 5333334);
    assert.deepEqual(m.ytd, { start: '2026-01-01', end: '2026-08-31' });
});

test('a custom range adds up its months, part months by the day', () => {
    const m = Report.build(books({ start: '2026-07-16', end: '2026-08-31' }));
    assert.equal(m.label, 'Jul 16 – Aug 31, 2026');
    const member = row(m.revenue.rows, 6100);
    assert.equal(member.period.planned, 344086 + 666667);
    assert.equal(member.period.actual, 665000);
});

test('the whole year is named for itself', () => {
    const m = Report.build(books({ start: '2026-01-01', end: '2026-12-31' }));
    assert.equal(m.label, 'FY2026');
    assert.equal(row(m.revenue.rows, 6100).period.planned, BUDGET_2026.amounts.l6100);
});

test('a July year: quarters and the year to date count from July 1', () => {
    const budgets = { 2027: Object.assign({}, BUDGET_2026, { year: 2027 }) };
    const m = Report.build(books({ start: '2026-07-01', end: '2026-09-30' }, { startMonth: 7, budgets }));
    assert.equal(m.label, 'FY2027 Q1');
    assert.deepEqual(m.ytd, { start: '2026-07-01', end: '2026-09-30' });
    assert.equal(row(m.revenue.rows, 6230).period.planned, 250000, 'Q1 of the split');
    assert.equal(row(m.revenue.rows, 6100).ytd.actual, 2095000);
});

test('a year with no budget plans nothing and still shows what happened', () => {
    const m = Report.build(books(Q3, { budgets: {} }));
    assert.equal(row(m.revenue.rows, 6100).period.planned, 0);
    assert.equal(row(m.revenue.rows, 6100).period.actual, 2095000);
});

test('refuses a range that is not one', () => {
    assert.throws(() => Report.build(books({ start: '2026-09-30', end: '2026-07-01' })), RangeError);
    assert.throws(() => Report.build(books({ start: 'soon', end: '2026-07-01' })), RangeError);
});

test('the model carries no giver and no who', () => {
    const text = JSON.stringify(Report.build(books(Q3)));
    assert.doesNotMatch(text, /giverId|"who"/);
});

test('member view keeps the top-level lines only', () => {
    const m = Report.memberView(Report.build(books(Q3)));
    for (const r of m.expenses.rows.concat(m.revenue.rows)) assert.deepEqual(r.children, []);
    assert.equal(m.expenses.total.period.actual, 1997000);
});

test('changed: a published copy against the live model, ignoring the day it was prepared', () => {
    const before = Report.build(books(Q3));
    const same = Report.build(books(Q3, { today: '2026-12-01' }));
    assert.equal(Report.changed(before, same), false);
    const more = books(Q3);
    more.rows = more.rows.concat([{ id: 'late', date: '2026-09-15', direction: 'out', source: 'quickbooks',
        kind: 'spending', lineId: 'l2120', fundId: 'general', grossCents: 1000, feeCents: 0, netCents: 1000 }]);
    assert.equal(Report.changed(before, Report.build(more)), true);
});

test('month ranges for the picker, and what kind a range is', () => {
    assert.deepEqual(Report.monthOf(2026, 2), { start: '2026-02-01', end: '2026-02-28' });
    assert.deepEqual(Report.isRange({ start: '2026-01-01', end: '2026-01-01' }), true);
    assert.deepEqual(Report.isRange({ start: '2026-01-02', end: '2026-01-01' }), false);
    assert.equal(Report.rangeKind({ start: '2026-07-01', end: '2026-09-30' }, 1), 'quarter');
    assert.equal(Report.rangeKind({ start: '2026-07-01', end: '2027-06-30' }, 7), 'year');
    assert.equal(Report.rangeKind({ start: '2026-02-01', end: '2026-02-28' }, 1), 'month');
    assert.equal(Report.rangeKind({ start: '2026-02-01', end: '2026-02-27' }, 1), 'custom');
});

test('the report opens on the last quarter that has ended', () => {
    assert.deepEqual(Report.lastQuarter('2026-11-02', 1), { start: '2026-07-01', end: '2026-09-30' });
    assert.deepEqual(Report.lastQuarter('2026-09-30', 1), { start: '2026-07-01', end: '2026-09-30' });
    assert.deepEqual(Report.lastQuarter('2026-02-10', 1), { start: '2025-10-01', end: '2025-12-31' });
    assert.deepEqual(Report.lastQuarter('2026-08-10', 7), { start: '2026-04-01', end: '2026-06-30' });
});

test('the model says what kind of range it is and how far spending was posted', () => {
    const m = Report.build(books(Q3, { postedThrough: '2026-10-28' }));
    assert.equal(m.kind, 'quarter');
    assert.equal(m.postedThrough, '2026-10-28');
});

test('a line only registrations reach hands its plan to the Registrations row', () => {
    const budgets = { 2026: Object.assign({}, BUDGET_2026, { amounts: Object.assign({}, BUDGET_2026.amounts, { l6500: 120000 }) }) };
    const m = Report.build(books(Q3, { budgets }));
    assert.equal(row(m.revenue.rows, 6500), null);
    const reg = m.revenue.rows[m.revenue.rows.length - 1];
    assert.deepEqual(reg.period, { actual: 35000, planned: 30000, difference: 5000 });
    assert.deepEqual(reg.ytd, { actual: 35000, planned: 90000, difference: -55000 });
    assert.equal(m.revenue.total.period.planned, 2380000);
});

test('changed ignores key order, the prepared day, and the day cash was read on', () => {
    const a = Report.build(books({ start: '2026-10-01', end: '2026-12-31' }, { today: '2026-10-20' }));
    const b = Report.build(books({ start: '2026-10-01', end: '2026-12-31' }, { today: '2026-10-21' }));
    assert.notEqual(a.cash.asOf, b.cash.asOf);
    assert.equal(Report.changed(a, b), false);
    const reordered = Object.fromEntries(Object.entries(a).reverse());
    assert.equal(Report.changed(/** @type {*} */ (reordered), b), false);
});

// ── Lines open to members ───────────────────────────────────────────────────

/** @param {Record<string, boolean>} membersSee @return {*} */
const openBooks = (membersSee) => Object.assign({}, books(Q3), { budgets: { 2026: Object.assign({}, BUDGET_2026, { membersSee }) } });

test('Member view opens a line only where the budget does', () => {
    const m = Report.memberView(Report.build(openBooks({ l1000: true })));
    const staff = m.expenses.rows.find((/** @type {*} */ r) => r.number === 1000);
    const buildings = m.expenses.rows.find((/** @type {*} */ r) => r.number === 2000);
    assert.deepEqual(staff?.children.map((/** @type {*} */ r) => r.number), [1100, 1200]);
    assert.deepEqual(buildings?.children, []);
    assert.doesNotMatch(JSON.stringify(m), /Hall Rent/);
});

test('closing the top revenue line leaves one row with the same sum', () => {
    const open = Report.memberView(Report.build(openBooks({})));
    const closed = Report.memberView(Report.build(openBooks({ l6000: false })));
    const sum = (/** @type {*} */ m) => m.revenue.rows.reduce((/** @type {number} */ a, /** @type {*} */ r) => a + r.ytd.actual, 0);
    assert.ok(open.revenue.rows.length > 2);
    assert.deepEqual(closed.revenue.rows.filter((/** @type {*} */ r) => r.lineId).map((/** @type {*} */ r) => r.number), [6000]);
    assert.equal(sum(closed), sum(open));
    assert.deepEqual(closed.revenue.total, open.revenue.total);
    assert.doesNotMatch(JSON.stringify(closed), /Outside Giving/);
});

test('a copy published before lines could be opened still matches', () => {
    assert.ok(!/membersSee|closedUnder/.test(JSON.stringify(Report.build(books(Q3)))));
});

test('a year has four quarters of three months, whatever month it starts in', () => {
    const y = Report.yearPeriods(2027, 10);
    assert.equal(y.quarters.length, 4);
    assert.equal(y.quarters[0].range.start, y.range.start);
    assert.equal(y.quarters[3].range.end, y.range.end);
    for (const q of y.quarters) {
        assert.equal(q.months.length, 3);
        assert.equal(q.months[0].start, q.range.start);
        assert.equal(q.months[2].end, q.range.end);
    }
});

test('where a period stands', () => {
    const [q1, q2, q3, q4] = Report.yearPeriods(2026, 1).quarters.map((/** @type {*} */ q) => q.range);
    const copies = [{ range: q1, publishedAt: 'a', changed: false }, { range: q2, publishedAt: 'b', changed: true }];
    const at = (/** @type {*} */ r, /** @type {string} */ today) => { const s = Report.standing(r, copies, today); return [s.status, s.now]; };
    assert.deepEqual(at(q1, '2026-08-10'), ['published', false]);
    assert.deepEqual(at(q2, '2026-06-30'), ['changed', true], 'published early, and still running');
    assert.deepEqual(at(q3, '2026-09-30'), ['running', true], 'its last day is still in it');
    assert.deepEqual(at(q3, '2026-10-01'), ['ready', false]);
    assert.deepEqual(at(q4, '2026-08-10'), ['ahead', false]);
});
