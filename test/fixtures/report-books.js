// An invented church's books for financial year 2026 (January start), shaped
// like a real quarterly report: staff, facilities, ministry and sending
// lines, a savings target, member and outside giving (one outside line with
// its own uneven quarter split), registrations, a savings fund and a
// benevolence fund. Every name and amount is made up; the church's real
// figures never come into this public repo. Not a test file.

const LINES = [
    ['l1000', 1000, 'Staff', null, 'spending'],
    ['l1100', 1100, 'Pastor Salary', 'l1000', 'spending'],
    ['l1200', 1200, 'Assistant Salary', 'l1000', 'spending'],
    ['l2000', 2000, 'Facilities and Administration', null, 'spending'],
    ['l2100', 2100, 'Building', 'l2000', 'spending'],
    ['l2110', 2110, 'Hall Rent', 'l2100', 'spending'],
    ['l2120', 2120, 'Office Supplies', 'l2000', 'spending'],
    ['l3000', 3000, 'Ministry and Membership', null, 'spending'],
    ['l3100', 3100, 'Hospitality', 'l3000', 'spending'],
    ['l4000', 4000, 'Sending', null, 'spending'],
    ['l4100', 4100, 'Church Planting', 'l4000', 'spending'],
    ['l5000', 5000, 'Savings', null, 'savings'],
    ['l6000', 6000, 'Revenue', null, 'revenue'],
    ['l6100', 6100, 'Membership Giving', 'l6000', 'revenue'],
    ['l6200', 6200, 'Outside Giving', 'l6000', 'revenue'],
    ['l6210', 6210, 'Partner Churches', 'l6200', 'revenue'],
    ['l6230', 6230, 'Parents of Members', 'l6200', 'revenue'],
    ['l6500', 6500, 'Registration Fees', 'l6000', 'revenue'],
    ['l6900', 6900, 'Old Line', 'l6000', 'revenue'],
].map(([id, number, name, parentId, kind]) => ({ id, number, name, parentId, kind, retired: id === 'l6900' }));

const BUDGET_2026 = {
    year: 2026,
    amounts: {
        l1100: 4800000, l1200: 1200000, l2110: 1440000, l2120: 240000, l3100: 400000,
        l4100: 200000, l5000: 1200000, l6100: 8000000, l6210: 1200000, l6230: 400000,
    },
    quarters: {
        l3100: [50000, 150000, 50000, 150000],
        l6230: [250000, 50000, 50000, 50000],
    },
};

let n = 0;
/**
 * @param {string} date @param {string} lineId @param {number} gross
 * @param {Record<string, *>} [more]
 */
function gift(date, lineId, gross, more) {
    return Object.assign({ id: 'r' + (++n), date, direction: 'in', source: 'check', kind: 'gift',
        lineId, fundId: 'general', grossCents: gross, feeCents: 0, netCents: gross }, more || {});
}
/** @param {string} date @param {string} lineId @param {number} cents */
function charge(date, lineId, cents) {
    return { id: 'r' + (++n), date, direction: 'out', source: 'quickbooks', kind: 'spending',
        lineId, fundId: 'general', grossCents: cents, feeCents: 0, netCents: cents };
}

const ROWS = [
    // Q1
    gift('2026-02-08', 'l6100', 1900000),
    gift('2026-03-01', 'l6230', 260000),
    charge('2026-01-31', 'l1100', 1200000),
    // Q2
    gift('2026-05-10', 'l6100', 2000000),
    charge('2026-04-30', 'l1100', 1200000),
    charge('2026-04-02', 'l3100', 140000),
    // Q3
    gift('2026-07-05', 'l6100', 700000),
    gift('2026-08-02', 'l6100', 650000),
    gift('2026-09-06', 'l6100', 720000),
    gift('2026-09-13', 'l6100', 10000, { source: 'stripe', feeCents: 320, netCents: 9680 }),
    gift('2026-08-16', 'l6100', 15000, { fundId: 'fund-benevolence' }),
    gift('2026-08-09', 'l6210', 300000),
    gift('2026-09-20', 'l6230', 40000),
    gift('2026-07-12', 'l6500', 25000, { kind: 'registration', source: 'stripe' }),
    gift('2026-07-19', 'l3100', 10000, { kind: 'registration', source: 'stripe' }),
    charge('2026-07-31', 'l1100', 400000),
    charge('2026-08-31', 'l1100', 400000),
    charge('2026-09-30', 'l1100', 400000),
    charge('2026-07-31', 'l1200', 100000),
    charge('2026-08-31', 'l1200', 100000),
    charge('2026-09-30', 'l1200', 100000),
    charge('2026-07-01', 'l2110', 120000),
    charge('2026-08-01', 'l2110', 120000),
    charge('2026-09-01', 'l2110', 120000),
    charge('2026-07-14', 'l2120', 45000),
    charge('2026-09-02', 'l2120', 30000),
    charge('2026-08-23', 'l3100', 62000),
    // Never counted: a bank deposit (its gifts already are) and imported history.
    { id: 'qb_Deposit_9', date: '2026-08-03', direction: 'in', source: 'quickbooks', kind: 'deposit',
        lineId: null, fundId: 'general', grossCents: 1350000, feeCents: 0, netCents: 1350000 },
    gift('2026-08-14', 'l6100', 999900, { imported: true, source: 'planning_center' }),
    // Q4, after the quarter
    gift('2026-10-04', 'l6100', 500000),
];

const FUNDS = [
    { id: 'fund-savings', name: 'Savings', startingBalanceCents: 500000, startDate: '2026-01-01', closed: false },
    { id: 'fund-benevolence', name: 'Member Benevolence', startingBalanceCents: 200000, startDate: '2026-01-01', closed: false },
];

const TRANSFERS = [
    { from: 'general', to: 'fund-savings', cents: 300000, date: '2026-02-01' },
    { from: 'general', to: 'fund-savings', cents: 300000, date: '2026-05-01' },
    { from: 'general', to: 'fund-savings', cents: 100000, date: '2026-07-01' },
    { from: 'general', to: 'fund-savings', cents: 100000, date: '2026-08-01' },
    { from: 'general', to: 'fund-savings', cents: 100000, date: '2026-09-01' },
    { from: 'fund-savings', to: 'general', cents: 50000, date: '2026-09-20' },
    { from: 'fund-benevolence', to: 'fund-savings', cents: 20000, date: '2026-09-21' },
    { from: 'general', to: 'fund-savings', cents: 100000, date: '2026-10-01' },
];

const BANK = [
    { cents: 8800000, asOf: '2026-08-31', enteredAt: 1 },
    { cents: 9000000, asOf: '2026-09-28', enteredAt: 2 },
    { cents: 9400000, asOf: '2026-10-15', enteredAt: 3 },
];

/**
 * Everything ReportCore.build takes, for the given range.
 * @param {{start: string, end: string}} range @param {Record<string, *>} [more]
 * @return {*}
 */
function books(range, more) {
    return Object.assign({
        lines: LINES,
        budgets: { 2026: BUDGET_2026 },
        rows: ROWS,
        funds: FUNDS,
        transfers: TRANSFERS,
        bankBalances: BANK,
        startMonth: 1,
        range,
        today: '2026-11-02',
    }, more || {});
}

module.exports = { LINES, BUDGET_2026, ROWS, FUNDS, TRANSFERS, BANK, books };
