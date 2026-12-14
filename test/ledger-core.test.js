const { test, describe } = require('node:test');
const assert = require('node:assert');

// MOS-27 — the pure model for the Ledger, the Checks & cash entry and the
// Undeposited list.
//
// The Ledger is every movement of money, one row each. A Bank deposit is a
// row too, but never revenue: the gifts linked to it are. A check or cash
// gift waits on the Undeposited list, grouped by the day it was received,
// until it is linked to a deposit; until then it may be fixed or deleted.
//
// Names and amounts are invented. No Firestore, no browser.

const Core = require('../public/ledger-core.js');
const Funds = require('../public/funds-core.js');

/** @param {object} r */
const row = (r) => {
    /** @type {*} */
    const out = Object.assign({
        id: 'r' + Math.random(), date: '2027-01-10', direction: 'in', source: 'check', kind: 'gift',
        giverId: 'g1', who: 'Ada Lindqvist', lineId: 'l6100', fundId: Funds.GENERAL,
        grossCents: 10000, feeCents: 0, depositId: null, needsLook: false,
        check: { number: '101', date: '2027-01-08' }, receivedDate: '2027-01-10',
    }, r);
    // Net is the gift less its fee, unless a test says otherwise.
    if (!('netCents' in r)) out.netCents = out.grossCents - out.feeCents;
    return out;
};

const LINES = [
    { id: 'l3000', number: 3000, name: 'Ministry', parentId: null, kind: 'spending', retired: false },
    { id: 'l3100', number: 3100, name: 'Hospitality', parentId: 'l3000', kind: 'spending', retired: false },
    { id: 'l6000', number: 6000, name: 'Giving', parentId: null, kind: 'revenue', retired: false },
    { id: 'l6100', number: 6100, name: 'Member Giving', parentId: 'l6000', kind: 'revenue', retired: false },
    { id: 'l6290', number: 6290, name: 'Outside Giving', parentId: 'l6000', kind: 'revenue', retired: false },
];

const TODAY = '2027-01-15';

describe('a check or cash entry', () => {
    const check = { source: 'check', giverId: 'g1', grossCents: 20000, checkNumber: '2214', checkDate: '2027-01-08', receivedDate: '2027-01-10', fundId: 'general' };

    test('a whole check may be saved', () => {
        assert.deepStrictEqual(Core.entryErrors(check, TODAY), []);
    });

    test('a check needs a giver, a check number and both dates', () => {
        assert.deepStrictEqual(Core.entryErrors(Object.assign({}, check, { giverId: null }), TODAY), ['giver-missing']);
        assert.deepStrictEqual(Core.entryErrors(Object.assign({}, check, { checkNumber: ' ' }), TODAY), ['check-number']);
        assert.deepStrictEqual(Core.entryErrors(Object.assign({}, check, { checkDate: '' }), TODAY), ['check-date']);
        assert.deepStrictEqual(Core.entryErrors(Object.assign({}, check, { receivedDate: 'Jan 10' }), TODAY), ['received-date']);
    });

    test('cash may come with no giver, and needs no check number or check date', () => {
        assert.deepStrictEqual(Core.entryErrors({ source: 'cash', giverId: null, grossCents: 6000, receivedDate: '2027-01-10', fundId: 'general' }, TODAY), []);
    });

    test('an amount is whole cents above zero', () => {
        for (const grossCents of [0, -100, 12.5, null]) {
            assert.deepStrictEqual(Core.entryErrors(Object.assign({}, check, { grossCents }), TODAY), ['amount'], String(grossCents));
        }
    });

    test('a gift can\'t be received on a day that hasn\'t come yet', () => {
        assert.deepStrictEqual(Core.entryErrors(Object.assign({}, check, { receivedDate: '2027-01-16' }), TODAY), ['future-received']);
    });

    test('only checks and cash are entered by hand', () => {
        assert.deepStrictEqual(Core.entryErrors(Object.assign({}, check, { source: 'stripe' }), TODAY), ['source']);
    });

    test('every refusal has plain words', () => {
        for (const code of ['giver-missing', 'check-number', 'check-date', 'received-date', 'amount', 'future-received', 'source', 'fund', 'line', 'deposited']) {
            assert.notStrictEqual(Core.errorWords(code), Core.errorWords('nonsense'), code);
        }
        assert.match(Core.errorWords('giver-missing'), /giver/i);
    });
});

describe('the row an entry makes', () => {
    const giverAnswer = { lineId: 'l6100', member: true, reason: 'Ada Lindqvist was a Member on Jan 10, 2027' };

    test('a check lands on the giver rule\'s line, with its reason, dated the day it was received', () => {
        const r = Core.entryRow(
            { source: 'check', giverId: 'g1', grossCents: 20000, checkNumber: '2214', checkDate: '2027-01-08', receivedDate: '2027-01-10', fundId: 'fund-benev' },
            { giver: { id: 'g1', name: 'Ada Lindqvist' }, answer: giverAnswer });
        assert.deepStrictEqual(r, {
            date: '2027-01-10', direction: 'in', source: 'check', kind: 'gift',
            giverId: 'g1', who: 'Ada Lindqvist', lineId: 'l6100', lineReason: giverAnswer.reason, lineByHand: false, lineSource: null,
            fundId: 'fund-benev', grossCents: 20000, feeCents: 0, netCents: 20000,
            check: { number: '2214', date: '2027-01-08' }, receivedDate: '2027-01-10',
            depositId: null, needsLook: false, imported: false,
        });
    });

    test('a giver with no line yet leaves the row needing a look', () => {
        const r = Core.entryRow({ source: 'check', giverId: 'g1', grossCents: 100, checkNumber: '1', checkDate: '2027-01-08', receivedDate: '2027-01-10', fundId: 'general' },
            { giver: { id: 'g1', name: 'Ada' }, answer: { lineId: null, member: true, reason: 'No line for Member gifts chosen yet.' } });
        assert.strictEqual(r.lineId, null);
        assert.strictEqual(r.needsLook, true);
    });

    test('anonymous cash lands on the Member gifts line unless another is picked', () => {
        const cash = { source: 'cash', giverId: null, grossCents: 6000, receivedDate: '2027-01-10', fundId: 'general' };
        const r = Core.entryRow(cash, { memberLineId: 'l6100' });
        assert.strictEqual(r.lineId, 'l6100');
        assert.strictEqual(r.who, 'Anonymous');
        assert.strictEqual(r.giverId, null);
        assert.strictEqual(r.check, null);
        assert.strictEqual(r.lineByHand, false);
        assert.match(String(r.lineReason), /cash with no giver/i);

        const picked = Core.entryRow(Object.assign({}, cash, { lineId: 'l6290' }), { memberLineId: 'l6100' });
        assert.strictEqual(picked.lineId, 'l6290');
        assert.strictEqual(picked.lineByHand, true);
        assert.strictEqual(picked.lineSource, 'person');
    });

    test('a line picked on the form wins over the giver rule, and says so', () => {
        const r = Core.entryRow({ source: 'check', giverId: 'g1', grossCents: 100, checkNumber: '1', checkDate: '2027-01-08', receivedDate: '2027-01-10', fundId: 'general', lineId: 'l6290' },
            { giver: { id: 'g1', name: 'Ada' }, answer: giverAnswer });
        assert.strictEqual(r.lineId, 'l6290');
        assert.strictEqual(r.lineByHand, true);
        assert.strictEqual(r.lineReason, 'Changed by hand');
    });
});

describe('what may change', () => {
    test('an undeposited check or cash gift may be fixed or deleted', () => {
        assert.strictEqual(Core.mayChange(row({})), true);
        assert.strictEqual(Core.mayChange(row({ source: 'cash' })), true);
    });

    test('once linked to a deposit it can\'t, until unlinked', () => {
        assert.strictEqual(Core.mayChange(row({ depositId: 'd1' })), false);
    });

    test('rows from QuickBooks or Stripe are never fixed here; only their line and fund', () => {
        assert.strictEqual(Core.mayChange(row({ source: 'quickbooks', kind: 'spending' })), false);
        assert.strictEqual(Core.mayRelabel(row({ source: 'quickbooks', kind: 'spending' })), true);
        assert.strictEqual(Core.mayRelabel(row({ depositId: 'd1' })), true, 'a linked gift may still change line or fund');
    });

    test('a bank deposit has no line or fund of its own', () => {
        assert.strictEqual(Core.mayRelabel(row({ kind: 'deposit', source: 'quickbooks' })), false);
    });

    test('a new line must be one a row can land on; a new fund must be open', () => {
        const funds = [{ id: 'fund-benev', name: 'Member Benevolence', closed: false }, { id: 'fund-roof', name: 'Roof', closed: true }];
        assert.deepStrictEqual(Core.labelErrors({ lineId: 'l6290' }, LINES, funds), []);
        assert.deepStrictEqual(Core.labelErrors({ lineId: 'l6000' }, LINES, funds), ['line'], 'a heading line has lines under it');
        assert.deepStrictEqual(Core.labelErrors({ fundId: 'general' }, LINES, funds), []);
        assert.deepStrictEqual(Core.labelErrors({ fundId: 'fund-benev' }, LINES, funds), []);
        assert.deepStrictEqual(Core.labelErrors({ fundId: 'fund-roof' }, LINES, funds), ['fund']);
        assert.deepStrictEqual(Core.labelErrors({ fundId: 'nope' }, LINES, funds), ['fund']);
    });

    test('a hand change of line marks the row, so QuickBooks is written back', () => {
        const patch = Core.relabel(row({ lineId: 'l6100', needsLook: true }), { lineId: 'l6290' });
        assert.deepStrictEqual(patch, { lineId: 'l6290', lineReason: 'Changed by hand', lineByHand: true, lineSource: 'person', needsLook: false });
        assert.deepStrictEqual(Core.relabel(row({ fundId: 'general' }), { fundId: 'fund-benev' }), { fundId: 'fund-benev' });
        assert.deepStrictEqual(Core.relabel(row({ lineId: 'l6100' }), { lineId: 'l6100' }), {}, 'the same line is no change');
    });
});

describe('the Undeposited list', () => {
    test('is checks and cash not yet linked, grouped by the day received, newest first', () => {
        const rows = [
            row({ id: 'a', receivedDate: '2027-01-03', date: '2027-01-03', grossCents: 25000 }),
            row({ id: 'b', receivedDate: '2027-01-10', date: '2027-01-10', grossCents: 20000 }),
            row({ id: 'c', receivedDate: '2027-01-10', date: '2027-01-10', source: 'cash', giverId: null, who: 'Anonymous', grossCents: 6000 }),
            row({ id: 'd', receivedDate: '2027-01-10', depositId: 'dep1' }),
            row({ id: 'e', source: 'stripe' }),
            row({ id: 'f', source: 'quickbooks', kind: 'spending', direction: 'out' }),
        ];
        const u = Core.undeposited(rows);
        assert.deepStrictEqual(u.groups.map((g) => [g.date, g.rows.map((r) => r.id), g.cents]),
            [['2027-01-10', ['b', 'c'], 26000], ['2027-01-03', ['a'], 25000]]);
        assert.strictEqual(u.count, 3);
        assert.strictEqual(u.cents, 51000);
    });
});

describe('filters', () => {
    const rows = [
        row({ id: 'gift', date: '2027-01-10' }),
        row({ id: 'benev', date: '2027-01-11', fundId: 'fund-benev' }),
        row({ id: 'spend', date: '2027-01-08', direction: 'out', source: 'quickbooks', kind: 'spending', lineId: 'l3100', giverId: null, who: 'Corner Cafe' }),
        row({ id: 'look', date: '2027-01-05', direction: 'out', source: 'quickbooks', kind: 'spending', lineId: null, needsLook: true }),
        row({ id: 'feb', date: '2027-02-01' }),
    ];
    const ids = (/** @type {*} */ f) => Core.filterRows(rows, f).map((r) => r.id);

    test('newest first, all of them', () => {
        assert.deepStrictEqual(ids({}), ['feb', 'benev', 'gift', 'spend', 'look']);
    });

    test('money in, money out, needs a look', () => {
        assert.deepStrictEqual(ids({ show: 'in' }), ['feb', 'benev', 'gift']);
        assert.deepStrictEqual(ids({ show: 'out' }), ['spend', 'look']);
        assert.deepStrictEqual(ids({ show: 'look' }), ['look']);
    });

    test('by fund, General included', () => {
        assert.deepStrictEqual(ids({ fundId: 'fund-benev' }), ['benev']);
        assert.deepStrictEqual(ids({ fundId: 'general', show: 'in' }), ['feb', 'gift']);
    });

    test('by date range, both ends included', () => {
        assert.deepStrictEqual(ids({ from: '2027-01-08', to: '2027-01-10' }), ['gift', 'spend']);
    });
});

describe('the rows a screen draws', () => {
    test('gifts linked to a bank deposit sit under it; the deposit takes its own place', () => {
        const rows = [
            row({ id: 'dep', kind: 'deposit', source: 'quickbooks', date: '2027-01-12', grossCents: 26000, giverId: null, who: 'Bank deposit', lineId: null }),
            row({ id: 'g1', date: '2027-01-10', depositId: 'dep', grossCents: 20000 }),
            row({ id: 'g2', date: '2027-01-10', depositId: 'dep', grossCents: 6000, source: 'cash' }),
            row({ id: 'g3', date: '2027-01-11' }),
        ];
        const view = Core.nest(Core.filterRows(rows, {}));
        assert.deepStrictEqual(view.map((v) => [v.row.id, v.children.map((c) => c.id)]), [['dep', ['g1', 'g2']], ['g3', []]]);
    });

    test('a gift whose deposit is filtered away still shows on its own', () => {
        const rows = [row({ id: 'g1', depositId: 'dep-elsewhere' })];
        assert.deepStrictEqual(Core.nest(rows).map((v) => v.row.id), ['g1']);
    });

    test('where it came from, in a few words', () => {
        assert.strictEqual(Core.cameFrom(row({ check: { number: '2214', date: '2027-01-08' }, receivedDate: '2027-01-10' })), 'Check #2214 · rec\'d Jan 10');
        assert.strictEqual(Core.cameFrom(row({ source: 'cash', check: null, receivedDate: '2027-01-10' })), 'Cash · rec\'d Jan 10');
        assert.strictEqual(Core.cameFrom(row({ source: 'quickbooks', kind: 'spending' })), 'QuickBooks');
        assert.strictEqual(Core.cameFrom(row({ source: 'stripe' })), 'Stripe');
    });
});

describe('headline figures', () => {
    const funds = [
        { id: 'fund-benev', name: 'Member Benevolence', startingBalanceCents: 100000, startDate: '2027-01-01', closed: false },
        { id: 'fund-roof', name: 'Roof', startingBalanceCents: 0, startDate: '2027-01-01', closed: true },
    ];
    const bankBalances = [{ cents: 11300000, asOf: '2027-01-03', enteredAt: 1 }];

    test('bank, General and each open fund match FundsCore, with Ledger rows counted', () => {
        const rows = [
            row({ id: 'a', fundId: 'fund-benev', grossCents: 20000, netCents: 20000, date: '2027-01-10' }),
            row({ id: 'b', fundId: 'fund-benev', direction: 'out', kind: 'spending', source: 'quickbooks', grossCents: 64000, netCents: 64000, date: '2027-01-07' }),
            row({ id: 'c', fundId: 'general', needsLook: true }),
            row({ id: 'dep', kind: 'deposit', fundId: 'fund-benev', grossCents: 999999, netCents: 999999 }),
        ];
        const h = Core.headline({ funds, transfers: [], bankBalances, rows }, TODAY);
        const expected = Funds.balances({ funds, transfers: [], bankBalances, rows: Core.fundRows(rows) }, TODAY);
        assert.deepStrictEqual(h.bank, { cents: 11300000, asOf: '2027-01-03' });
        assert.strictEqual(h.general, expected.general);
        assert.deepStrictEqual(h.funds, [{ id: 'fund-benev', name: 'Member Benevolence', balance: 100000 + 20000 - 64000 }]);
        assert.strictEqual(h.needsLook, 1);
    });

    test('a deposit moves no fund; a gift moves its fund by what reached the bank', () => {
        assert.deepStrictEqual(Core.fundRows([
            row({ fundId: 'f', grossCents: 10000, feeCents: 320, netCents: 9680 }),
            row({ fundId: 'f', direction: 'out', kind: 'spending', grossCents: 500, netCents: 500 }),
            row({ fundId: 'f', kind: 'deposit' }),
        ]).map((r) => r.cents), [9680, -500]);
    });

    test('no bank balance yet: General is unknown', () => {
        const h = Core.headline({ funds, transfers: [], bankBalances: [], rows: [] }, TODAY);
        assert.strictEqual(h.bank, null);
        assert.strictEqual(h.general, null);
    });
});

describe('actuals for the totals door', () => {
    test('each line sums its rows in the range, the way its kind reads; a deposit is never revenue', () => {
        const rows = [
            row({ lineId: 'l6100', grossCents: 20000, date: '2027-01-10' }),
            row({ lineId: 'l6100', grossCents: 5000, date: '2027-03-01', fundId: 'fund-benev' }),
            row({ lineId: 'l6100', grossCents: 999, date: '2026-12-31' }),
            row({ lineId: 'l3100', direction: 'out', kind: 'spending', grossCents: 4218, date: '2027-01-08' }),
            row({ lineId: 'l3100', direction: 'in', kind: 'spending', grossCents: 1000, date: '2027-01-09' }),
            row({ kind: 'deposit', lineId: null, grossCents: 25000, date: '2027-01-12' }),
        ];
        const a = Core.actuals(rows, LINES, { start: '2027-01-01', end: '2027-12-31' });
        assert.deepStrictEqual(a.lines, { l6100: 25000, l3100: 3218 });
        assert.deepStrictEqual(a.funds, { general: 20000 - 4218 + 1000, 'fund-benev': 5000 });
    });

    test('Imported history counts toward no actual and no fund balance', () => {
        const old = row({ imported: true, source: 'planning_center', grossCents: 7000, date: '2027-01-05', depositId: null });
        const a = Core.actuals([old], LINES, { start: '2027-01-01', end: '2027-12-31' });
        assert.deepStrictEqual(a, { lines: {}, funds: {} });
        assert.deepStrictEqual(Core.fundRows([old]), []);
        assert.strictEqual(Core.undeposited([row({ imported: true, depositId: null })]).count, 0);
    });

    test('a gift with a fee: its line counts the full gift, its fund what reached the bank', () => {
        const a = Core.actuals([row({ source: 'stripe', lineId: 'l6100', grossCents: 10000, feeCents: 320, netCents: 9680, date: '2027-01-10' })],
            LINES, { start: '2027-01-01', end: '2027-12-31' });
        assert.deepStrictEqual(a.lines, { l6100: 10000 });
        assert.deepStrictEqual(a.funds, { general: 9680 });
    });
});
