const {test} = require('node:test');
const assert = require('node:assert/strict');

// MOS-24 — the finance totals door (ADR 0087). An elder holding
// `finance.reports` reads the budget tree and its sums through this callable,
// because every finance_* collection is closed to them. Firestore is faked;
// the core it sums with is the real one.

const {financeTotals} = require('../functions/finance-totals.js');

/** @param {string} id @param {*} data */
function snap(id, data) {
    return {id, exists: data !== undefined, data: () => data};
}

/**
 * A query over fake rows: where (>= only), orderBy (ascending) and limit, the
 * three the totals door asks for.
 * @param {Record<string, *>} rows @param {string[]} ids @return {*}
 */
function query(rows, ids) {
    return {
        where: (/** @type {string} */ f, /** @type {string} */ op, /** @type {*} */ v) => {
            assert.equal(op, '>=');
            return query(rows, ids.filter((id) => rows[id][f] >= v));
        },
        orderBy: (/** @type {string} */ f) =>
            query(rows, ids.slice().sort((a, b) => (rows[a][f] < rows[b][f] ? -1 : rows[a][f] > rows[b][f] ? 1 : 0))),
        limit: (/** @type {number} */ n) => query(rows, ids.slice(0, n)),
        get: async () => ({docs: ids.map((id) => snap(id, rows[id]))}),
    };
}

/** @param {Record<string, Record<string, *>>} docs @return {*} a fake Firestore */
function fakeDb(docs) {
    return {
        /** @param {string} name */
        collection(name) {
            const rows = docs[name] || {};
            return Object.assign(query(rows, Object.keys(rows)), {
                doc: (/** @type {string} */ id) => ({get: async () => snap(id, rows[id])}),
            });
        },
    };
}

/** @param {string[]} keys */
function withKeys(keys) {
    /** @type {Record<string, boolean>} */
    const permissions = {};
    for (const k of keys) permissions[k] = true;
    return {accountLevelId: 'level_custom_finance', permissions};
}

const LINES = {
    a2000: {number: 2000, name: 'Facilities', parentId: null, kind: 'spending', retired: false},
    a2110: {number: 2110, name: 'Venue Lease', parentId: 'a2000', kind: 'spending', retired: false},
    a2120: {number: 2120, name: 'Office Lease', parentId: 'a2000', kind: 'spending', retired: false},
    a6100: {number: 6100, name: 'Membership Giving', parentId: null, kind: 'revenue', retired: false},
};

/** @param {*} user @param {Record<string, Record<string, *>>} [extra] */
function church(user, extra) {
    return fakeDb(Object.assign({
        users: {u1: user},
        finance_lines: LINES,
        finance_budgets: {
            2026: {year: 2026, amounts: {a2110: 100}, quarters: {}},
            2027: {year: 2027, amounts: {a2110: 1200000, a2120: 400000, a6100: 2000000},
                quarters: {a2120: [0, 0, 400000, 0]}},
        },
    }, extra || {}));
}

test('an elder with finance.reports gets the tree with budgets summed', async () => {
    const reply = await financeTotals(church(withKeys(['finance.reports'])), {uid: 'u1'}, {}, '2027-05-01');
    assert.equal(reply.year, 2027);
    assert.deepEqual(reply.years, [2026, 2027]);
    assert.equal(reply.startMonth, 1);
    assert.deepEqual(reply.range, {start: '2027-01-01', end: '2027-12-31'});
    const byNumber = Object.fromEntries(reply.lines.map((l) => [l.number, l]));
    assert.equal(byNumber[2000].budget, 1600000);
    assert.deepEqual(byNumber[2000].quarters, [300000, 300000, 700000, 300000]);
    assert.deepEqual(reply.budgetTotals, {spending: 1600000, savings: 0, revenue: 2000000, balance: 400000});
    assert.deepEqual(reply.lines.map((l) => l.number), [2000, 2110, 2120, 6100]);
});

test('the reply carries lines and sums only', async () => {
    const reply = await financeTotals(church(withKeys(['finance.reports'])), {uid: 'u1'}, {}, '2027-05-01');
    assert.deepEqual(Object.keys(reply.lines[0]).sort(),
        ['actual', 'budget', 'id', 'kind', 'name', 'number', 'parentId', 'quarters', 'retired']);
});

test('a past year can be asked for', async () => {
    const reply = await financeTotals(church(withKeys(['finance.reports'])), {uid: 'u1'}, {year: 2026}, '2027-05-01');
    assert.equal(reply.year, 2026);
    assert.equal(reply.budgetTotals.spending, 100);
});

test('with a July start, today falls in next year\'s budget', async () => {
    const db = church(withKeys(['finance.full']), {finance_settings: {main: {fyStartMonth: 7}}});
    const reply = await financeTotals(db, {uid: 'u1'}, {}, '2026-08-01');
    assert.equal(reply.year, 2027);
    assert.deepEqual(reply.range, {start: '2026-07-01', end: '2027-06-30'});
});

test('with no budget yet, the reply is empty rather than an error', async () => {
    const db = fakeDb({users: {u1: withKeys(['finance.reports'])}});
    const reply = await financeTotals(db, {uid: 'u1'}, {}, '2027-05-01');
    assert.equal(reply.year, null);
    assert.deepEqual(reply.lines, []);
});

test('a member, a member-report reader, and a signed-out caller are refused', async () => {
    for (const keys of [[], ['finance.member_report']]) {
        await assert.rejects(() => financeTotals(church(withKeys(keys)), {uid: 'u1'}, {}),
            (/** @type {*} */ err) => err.code === 'permission-denied');
    }
    await assert.rejects(() => financeTotals(church({accountLevelId: 'level_member'}), {uid: 'u1'}, {}),
        (/** @type {*} */ err) => err.code === 'permission-denied');
    await assert.rejects(() => financeTotals(church({}), null, {}),
        (/** @type {*} */ err) => err.code === 'unauthenticated');
});

test('a year that isn\'t a number is refused', async () => {
    await assert.rejects(() => financeTotals(church(withKeys(['finance.reports'])), {uid: 'u1'}, {year: '2027'}),
        (/** @type {*} */ err) => err.code === 'invalid-argument');
});

// MOS-25 — fund balances join the reply under their own key, `fundBalances`.

const FUNDS = {
    finance_funds: {
        f1: {name: 'Member Benevolence', startingBalanceCents: 100000, startDate: '2027-01-01', closed: false},
        f2: {name: 'Savings', startingBalanceCents: 0, startDate: '2027-01-01', closed: false},
    },
    finance_transfers: {
        t1: {from: 'general', to: 'f2', cents: 50000, date: '2027-02-01', note: 'Set aside', repeatingId: null},
        t2: {from: 'general', to: 'f2', cents: 7000, date: '2027-06-01', note: '', repeatingId: null},
    },
    finance_bank_balances: {
        b1: {cents: 2500000, asOf: '2027-01-03', enteredBy: 'u9', enteredAt: 1},
    },
};

test('an elder sees each fund\'s balance today, General first, and the bank balance', async () => {
    const reply = await financeTotals(church(withKeys(['finance.reports']), FUNDS), {uid: 'u1'}, {}, '2027-05-01');
    assert.deepEqual(reply.fundBalances, {
        asOf: '2027-05-01',
        bank: {cents: 2500000, asOf: '2027-01-03'},
        funds: [
            {id: 'general', name: 'General', closed: false, balance: 2500000 - 100000 - 50000},
            {id: 'f1', name: 'Member Benevolence', closed: false, balance: 100000},
            {id: 'f2', name: 'Savings', closed: false, balance: 50000},
        ],
    });
});

test('a transfer changes no revenue or spending total', async () => {
    const without = await financeTotals(church(withKeys(['finance.reports'])), {uid: 'u1'}, {}, '2027-05-01');
    const withFunds = await financeTotals(church(withKeys(['finance.reports']), FUNDS), {uid: 'u1'}, {}, '2027-05-01');
    assert.deepEqual(withFunds.budgetTotals, without.budgetTotals);
});

test('with no bank balance typed in, General is unknown', async () => {
    const extra = Object.assign({}, FUNDS, {finance_bank_balances: {}});
    const reply = await financeTotals(church(withKeys(['finance.reports']), extra), {uid: 'u1'}, {}, '2027-05-01');
    assert.equal(reply.fundBalances.bank, null);
    assert.equal(reply.fundBalances.funds[0].balance, null);
});

test('the reply carries no who-entered-it', async () => {
    const reply = await financeTotals(church(withKeys(['finance.reports']), FUNDS), {uid: 'u1'}, {}, '2027-05-01');
    assert.ok(!JSON.stringify(reply.fundBalances).includes('u9'));
});

// MOS-27 — actuals from the Ledger: each line's sum for the year (headings
// sum their lines), each fund's money in less money out, and the Ledger's
// rows move fund balances. Never a giver's name.

const LEDGER = {
    finance_ledger: {
        r1: {date: '2027-01-10', direction: 'in', source: 'check', kind: 'gift', giverId: 'g1', who: 'Ada Lindqvist', lineId: 'a6100', fundId: 'f1', grossCents: 20000, feeCents: 0, netCents: 20000, depositId: 'd1'},
        r2: {date: '2027-03-02', direction: 'out', source: 'quickbooks', kind: 'spending', giverId: null, who: 'Corner Hall Rentals', lineId: 'a2110', fundId: 'general', grossCents: 150000, feeCents: 0, netCents: 150000, depositId: null},
        r3: {date: '2027-03-05', direction: 'out', source: 'quickbooks', kind: 'spending', giverId: null, who: 'Paper Shop', lineId: 'a2120', fundId: 'general', grossCents: 2500, feeCents: 0, netCents: 2500, depositId: null},
        r4: {date: '2026-12-30', direction: 'in', source: 'cash', kind: 'gift', giverId: null, who: 'Anonymous', lineId: 'a6100', fundId: 'general', grossCents: 999, feeCents: 0, netCents: 999, depositId: null},
        d1: {date: '2027-01-12', direction: 'in', source: 'quickbooks', kind: 'deposit', giverId: null, who: 'Bank deposit', lineId: null, fundId: 'general', grossCents: 20000, feeCents: 0, netCents: 20000, depositId: null},
    },
};

test('each line carries its actual for the year, headings summing their lines; a deposit is never revenue', async () => {
    const reply = await financeTotals(church(withKeys(['finance.reports']), Object.assign({}, FUNDS, LEDGER)), {uid: 'u1'}, {}, '2027-05-01');
    const byNumber = Object.fromEntries(reply.lines.map((l) => [l.number, l.actual]));
    assert.deepEqual(byNumber, {2000: 152500, 2110: 150000, 2120: 2500, 6100: 20000});
    assert.deepEqual(reply.actuals, {range: {start: '2027-01-01', end: '2027-12-31'}, funds: {f1: 20000, general: -152500}});
});

test('Ledger rows labelled with a fund move its balance', async () => {
    const reply = await financeTotals(church(withKeys(['finance.reports']), Object.assign({}, FUNDS, LEDGER)), {uid: 'u1'}, {}, '2027-05-01');
    const f1 = reply.fundBalances.funds.find((f) => f.id === 'f1');
    assert.equal(f1 && f1.balance, 100000 + 20000);
});

test('the actuals carry no giver or vendor name', async () => {
    const reply = await financeTotals(church(withKeys(['finance.reports']), Object.assign({}, FUNDS, LEDGER)), {uid: 'u1'}, {}, '2027-05-01');
    const text = JSON.stringify(reply);
    for (const name of ['Ada', 'Corner Hall', 'Paper Shop', 'Anonymous', 'g1']) assert.ok(!text.includes(name), name);
});

// MOS-37 — the budget projection joins the reply under its own key,
// `projections`: last year's actual and this year's projected full year for
// every line, parents summed. Imported QuickBooks spending (MOS-38) counts.

/** @param {string} date @param {string} lineId @param {number} cents @param {string} [direction] */
const row = (date, lineId, cents, direction) =>
    ({date, lineId, grossCents: cents, direction: direction || 'out', kind: 'spending', who: 'A vendor', giverId: null});

const BOOKS = {
    finance_ledger: {
        r1: row('2027-03-01', 'a2110', 600000),
        r2: row('2027-04-01', 'a2120', 100000),
        r3: {date: '2027-02-01', lineId: 'a6100', grossCents: 900000, direction: 'in', kind: 'gift', giverId: 'g1', who: 'A giver'},
        old: row('2025-06-01', 'a2110', 1),
    },
    finance_import_spending: {
        // Imported QuickBooks history: FY2026 venue lease, half by June 30.
        q1: row('2026-03-01', 'a2110', 500000),
        q2: row('2026-09-01', 'a2110', 500000),
    },
};

test('an elder gets each line\'s projection, parents summed, under its own key', async () => {
    const reply = await financeTotals(church(withKeys(['finance.reports']), BOOKS), {uid: 'u1'}, {}, '2027-06-30');
    const p = reply.projections;
    assert.equal(p.thisYear, 2027);
    assert.equal(p.lastYear, 2026);
    assert.equal(p.historyStart, '2025-06-01', 'the books go back to 2025');
    assert.equal(p.lines.a2110.method, 'seasonal');
    assert.equal(p.lines.a2110.lastYearActual, 1000000);
    assert.equal(p.lines.a2110.projectedFullYear, 1200000);
    assert.equal(p.lines.a2110.basis.imported, true);
    assert.equal(p.lines.a2120.method, 'straight');
    assert.equal(p.lines.a2000.projectedFullYear,
        p.lines.a2110.projectedFullYear + p.lines.a2120.projectedFullYear);
    assert.equal(p.lines.a6100.lastYearActual, 0);
    assert.equal(p.lines.a6100.method, 'straight');
});

test('the projection never touches the budget', async () => {
    const without = await financeTotals(church(withKeys(['finance.reports'])), {uid: 'u1'}, {}, '2027-06-30');
    const withBooks = await financeTotals(church(withKeys(['finance.reports']), BOOKS), {uid: 'u1'}, {}, '2027-06-30');
    // Lines carry the Ledger's actual too (MOS-27); the budget side must not move.
    const plan = (/** @type {Array<*>} */ ls) => ls.map(({actual, ...rest}) => rest);
    assert.deepEqual(plan(withBooks.lines), plan(without.lines));
    assert.deepEqual(withBooks.budgetTotals, without.budgetTotals);
});

test('the projection carries no giver and no vendor', async () => {
    const reply = await financeTotals(church(withKeys(['finance.reports']), BOOKS), {uid: 'u1'}, {}, '2027-06-30');
    const text = JSON.stringify(reply.projections);
    assert.ok(!text.includes('A giver') && !text.includes('A vendor') && !text.includes('g1'));
});

test('projections follow today, not the year asked for', async () => {
    const reply = await financeTotals(church(withKeys(['finance.full']), BOOKS), {uid: 'u1'}, {year: 2026}, '2027-06-30');
    assert.equal(reply.year, 2026);
    assert.equal(reply.projections.thisYear, 2027);
});

test('with no books yet, every line has no projection', async () => {
    const reply = await financeTotals(church(withKeys(['finance.reports'])), {uid: 'u1'}, {}, '2027-06-30');
    assert.equal(reply.projections.historyStart, null);
    assert.equal(reply.projections.lines.a2110.projectedFullYear, null);
});
