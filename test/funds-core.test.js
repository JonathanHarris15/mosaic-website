const { test, describe } = require('node:test');
const assert = require('node:assert');

// MOS-25 — the pure model for Funds, Transfers and the bank balance.
//
// A Fund is an envelope inside the church's one bank account. Its balance on a
// date is its starting balance, plus the Ledger rows labelled with it, plus
// Transfers in, less Transfers out. General is never stored: it is the bank
// balance less every other open or closed fund. A repeating Transfer is a
// schedule; the dates it falls due come from here and nowhere else.
//
// Names and amounts are invented. No Firestore, no browser.

const Core = require('../public/funds-core.js');

const BENEVOLENCE = { id: 'f-benev', name: 'Member Benevolence', startingBalanceCents: 100000, startDate: '2027-01-01', closed: false };
const SAVINGS = { id: 'f-save', name: 'Savings', startingBalanceCents: 0, startDate: '2027-01-01', closed: false };

/** @param {Partial<{id: string, from: string, to: string, cents: number, date: string, note: string}>} t */
const transfer = (t) => Object.assign({ id: 't' + Math.random(), from: Core.GENERAL, to: SAVINGS.id, cents: 50000, date: '2027-02-01', note: '' }, t);

const BANK = [{ cents: 2500000, asOf: '2027-01-03', enteredAt: 1 }];

describe('a fund\'s balance', () => {
    test('is its starting balance from its start date', () => {
        assert.strictEqual(Core.fundBalance(BENEVOLENCE, {}, '2027-01-01'), 100000);
        assert.strictEqual(Core.fundBalance(BENEVOLENCE, {}, '2026-12-31'), 0, 'not before it was started');
    });

    test('adds transfers in and takes transfers out, up to the date asked', () => {
        const transfers = [
            transfer({ to: BENEVOLENCE.id, cents: 20000, date: '2027-02-01' }),
            transfer({ from: BENEVOLENCE.id, to: SAVINGS.id, cents: 5000, date: '2027-03-01' }),
        ];
        assert.strictEqual(Core.fundBalance(BENEVOLENCE, { transfers }, '2027-01-31'), 100000);
        assert.strictEqual(Core.fundBalance(BENEVOLENCE, { transfers }, '2027-02-01'), 120000);
        assert.strictEqual(Core.fundBalance(BENEVOLENCE, { transfers }, '2027-03-01'), 115000);
        assert.strictEqual(Core.fundBalance(SAVINGS, { transfers }, '2027-03-01'), 5000);
    });

    test('adds the ledger rows labelled with it: money in raises it, money out lowers it', () => {
        const rows = [
            { fundId: BENEVOLENCE.id, date: '2027-01-10', cents: 7500 },
            { fundId: BENEVOLENCE.id, date: '2027-01-12', cents: -30000 },
            { fundId: SAVINGS.id, date: '2027-01-12', cents: 99900 },
        ];
        assert.strictEqual(Core.fundBalance(BENEVOLENCE, { rows }, '2027-01-11'), 107500);
        assert.strictEqual(Core.fundBalance(BENEVOLENCE, { rows }, '2027-01-12'), 77500);
    });

    test('can go below zero, and says so', () => {
        const transfers = [transfer({ from: SAVINGS.id, to: Core.GENERAL, cents: 12000 })];
        const bal = Core.fundBalance(SAVINGS, { transfers }, '2027-02-01');
        assert.strictEqual(bal, -12000);
    });
});

describe('General', () => {
    test('is the bank balance less every other fund', () => {
        const b = Core.balances({ funds: [BENEVOLENCE, SAVINGS], bankBalances: BANK }, '2027-01-05');
        assert.strictEqual(b.general, 2500000 - 100000);
        assert.deepStrictEqual(b.funds, { [BENEVOLENCE.id]: 100000, [SAVINGS.id]: 0 });
    });

    test('a new fund with a starting balance lowers General by that much', () => {
        const before = Core.balances({ funds: [SAVINGS], bankBalances: BANK }, '2027-01-05').general;
        const after = Core.balances({ funds: [SAVINGS, BENEVOLENCE], bankBalances: BANK }, '2027-01-05').general;
        assert.strictEqual(/** @type {number} */ (before) - /** @type {number} */ (after), 100000);
    });

    test('a transfer out of General raises the fund and lowers General by the same', () => {
        const transfers = [transfer({ cents: 50000 })];
        const before = Core.balances({ funds: [BENEVOLENCE, SAVINGS], bankBalances: BANK }, '2027-02-01');
        const after = Core.balances({ funds: [BENEVOLENCE, SAVINGS], bankBalances: BANK, transfers }, '2027-02-01');
        assert.strictEqual(after.funds[SAVINGS.id] - before.funds[SAVINGS.id], 50000);
        assert.strictEqual(/** @type {number} */ (before.general) - /** @type {number} */ (after.general), 50000);
        assert.strictEqual(after.funds[BENEVOLENCE.id], before.funds[BENEVOLENCE.id]);
    });

    test('a transfer between two other funds leaves General alone', () => {
        const transfers = [transfer({ from: BENEVOLENCE.id, to: SAVINGS.id, cents: 1000 })];
        const b = Core.balances({ funds: [BENEVOLENCE, SAVINGS], bankBalances: BANK, transfers }, '2027-02-01');
        assert.strictEqual(b.general, 2500000 - 100000);
    });

    test('changing the bank balance changes General by the same and nothing else', () => {
        const a = Core.balances({ funds: [BENEVOLENCE, SAVINGS], bankBalances: BANK }, '2027-02-01');
        const later = BANK.concat([{ cents: 2600000, asOf: '2027-01-31', enteredAt: 2 }]);
        const b = Core.balances({ funds: [BENEVOLENCE, SAVINGS], bankBalances: later }, '2027-02-01');
        assert.strictEqual(/** @type {number} */ (b.general) - /** @type {number} */ (a.general), 100000);
        assert.deepStrictEqual(b.funds, a.funds);
    });

    test('a closed fund still counts: its money is still in the bank until moved', () => {
        const closed = Object.assign({}, SAVINGS, { closed: true, startingBalanceCents: 0 });
        const b = Core.balances({ funds: [closed], bankBalances: BANK }, '2027-02-01');
        assert.strictEqual(b.general, 2500000);
    });

    test('is unknown until a bank balance is typed in', () => {
        const b = Core.balances({ funds: [BENEVOLENCE] }, '2027-02-01');
        assert.strictEqual(b.general, null);
        assert.strictEqual(b.bank, null);
    });

    test('uses the bank balance with the latest date on or before the day asked', () => {
        const entries = [
            { cents: 100, asOf: '2027-01-03', enteredAt: 1 },
            { cents: 300, asOf: '2027-03-01', enteredAt: 2 },
            { cents: 200, asOf: '2027-02-01', enteredAt: 3 },
        ];
        assert.strictEqual(/** @type {*} */ (Core.latestBankBalance(entries, '2027-02-15')).cents, 200);
        assert.strictEqual(/** @type {*} */ (Core.latestBankBalance(entries, '2027-03-02')).cents, 300);
        assert.strictEqual(Core.latestBankBalance(entries, '2027-01-01'), null);
    });

    test('a correction for the same date wins over the first entry', () => {
        const entries = [
            { cents: 100, asOf: '2027-01-03', enteredAt: 1 },
            { cents: 150, asOf: '2027-01-03', enteredAt: 2 },
        ];
        assert.strictEqual(/** @type {*} */ (Core.latestBankBalance(entries, '2027-01-03')).cents, 150);
    });

    test('ledger rows labelled General do not move General: it is always bank less the rest', () => {
        const rows = [{ fundId: Core.GENERAL, date: '2027-01-10', cents: 5000 }];
        const b = Core.balances({ funds: [], bankBalances: BANK, rows }, '2027-02-01');
        assert.strictEqual(b.general, 2500000);
    });
});

describe('repeating transfers', () => {
    const monthly = {
        id: 's1', from: Core.GENERAL, to: SAVINGS.id, cents: 100000, note: 'Monthly savings',
        rule: { day: 1 }, start: '2027-01-01', end: null, active: true,
    };

    test('a monthly schedule falls due once a month on its day', () => {
        const due = Core.dueTransfers(monthly, null, '2027-03-15');
        assert.deepStrictEqual(due.map((t) => t.date), ['2027-01-01', '2027-02-01', '2027-03-01']);
        assert.deepStrictEqual(due[0], {
            id: 's1_2027-01-01', from: Core.GENERAL, to: SAVINGS.id, cents: 100000,
            date: '2027-01-01', note: 'Monthly savings', scheduleId: 's1',
        });
    });

    test('only what falls after the date already written, through the day asked', () => {
        const due = Core.dueTransfers(monthly, '2027-02-01', '2027-04-01');
        assert.deepStrictEqual(due.map((t) => t.date), ['2027-03-01', '2027-04-01']);
        assert.deepStrictEqual(Core.dueTransfers(monthly, '2027-04-01', '2027-04-01'), []);
    });

    test('a day past the end of a short month falls on its last day', () => {
        const ends = Object.assign({}, monthly, { rule: { day: 31 } });
        const due = Core.dueTransfers(ends, null, '2028-04-30');
        assert.deepStrictEqual(due.map((t) => t.date).slice(0, 4), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
        assert.ok(due.map((t) => t.date).includes('2028-02-29'), 'leap year');
    });

    test('chosen months only', () => {
        const quarterly = Object.assign({}, monthly, { rule: { day: 15, months: [3, 6, 9, 12] } });
        const due = Core.dueTransfers(quarterly, null, '2027-12-31');
        assert.deepStrictEqual(due.map((t) => t.date), ['2027-03-15', '2027-06-15', '2027-09-15', '2027-12-15']);
    });

    test('nothing before its start or after its end', () => {
        const short = Object.assign({}, monthly, { start: '2027-01-02', end: '2027-03-01' });
        assert.deepStrictEqual(Core.dueTransfers(short, null, '2027-12-31').map((t) => t.date), ['2027-02-01', '2027-03-01']);
    });

    test('a stopped schedule falls due never', () => {
        assert.deepStrictEqual(Core.dueTransfers(Object.assign({}, monthly, { active: false }), null, '2027-12-31'), []);
    });

    test('the same schedule and day always make the same transfer id', () => {
        assert.strictEqual(Core.transferId('s1', '2027-01-01'), 's1_2027-01-01');
    });

    test('says when it next falls due', () => {
        assert.strictEqual(Core.nextDue(monthly, '2027-02-02'), '2027-03-01');
        assert.strictEqual(Core.nextDue(monthly, '2027-03-01'), '2027-03-01');
        assert.strictEqual(Core.nextDue(Object.assign({}, monthly, { end: '2027-02-01' }), '2027-02-02'), null);
    });

    test('says in plain words how often', () => {
        assert.strictEqual(Core.ruleWords({ day: 1 }), 'Monthly on the 1st');
        assert.strictEqual(Core.ruleWords({ day: 31 }), 'Monthly on the last day');
        assert.strictEqual(Core.ruleWords({ day: 22 }), 'Monthly on the 22nd');
        assert.strictEqual(Core.ruleWords({ day: 15, months: [3, 6, 9, 12] }), 'On the 15th of Mar, Jun, Sep and Dec');
    });
});

describe('what may be saved', () => {
    const funds = [BENEVOLENCE, SAVINGS];

    test('a fund needs a name no other fund has, and General is taken', () => {
        assert.deepStrictEqual(Core.fundErrors({ name: '  ' }, funds), ['name-missing']);
        assert.deepStrictEqual(Core.fundErrors({ name: 'savings' }, funds), ['name-taken']);
        assert.deepStrictEqual(Core.fundErrors({ name: 'General' }, funds), ['name-taken']);
        assert.deepStrictEqual(Core.fundErrors({ id: SAVINGS.id, name: 'Savings' }, funds), [], 'its own name is fine');
        assert.deepStrictEqual(Core.fundErrors({ name: 'Missions', startingBalanceCents: 1.5 }, funds), ['bad-amount']);
    });

    test('General can\'t be renamed, closed or given a starting balance', () => {
        assert.deepStrictEqual(Core.fundErrors({ id: Core.GENERAL, name: 'Main' }, funds), ['general-fixed']);
        assert.strictEqual(Core.closeError(Core.GENERAL, 0, []), 'general-fixed');
    });

    test('a fund closes only at zero, and not while a repeating transfer uses it', () => {
        assert.strictEqual(Core.closeError(SAVINGS.id, 100, []), 'not-empty');
        assert.strictEqual(Core.closeError(SAVINGS.id, -100, []), 'not-empty');
        assert.strictEqual(Core.closeError(SAVINGS.id, 0, [{ from: Core.GENERAL, to: SAVINGS.id, active: true }]), 'has-schedule');
        assert.strictEqual(Core.closeError(SAVINGS.id, 0, [{ from: Core.GENERAL, to: SAVINGS.id, active: false }]), null);
    });

    test('a transfer moves a positive whole amount between two different open funds', () => {
        const ok = { from: Core.GENERAL, to: SAVINGS.id, cents: 500, date: '2027-02-01' };
        assert.deepStrictEqual(Core.transferErrors(ok, funds), []);
        assert.deepStrictEqual(Core.transferErrors(Object.assign({}, ok, { cents: 0 }), funds), ['bad-amount']);
        assert.deepStrictEqual(Core.transferErrors(Object.assign({}, ok, { to: Core.GENERAL }), funds), ['same-fund']);
        assert.deepStrictEqual(Core.transferErrors(Object.assign({}, ok, { to: 'nope' }), funds), ['no-such-fund']);
        assert.deepStrictEqual(Core.transferErrors(Object.assign({}, ok, { date: '2/1/27' }), funds), ['bad-date']);
        const closed = [Object.assign({}, SAVINGS, { closed: true })];
        assert.deepStrictEqual(Core.transferErrors(ok, closed), ['fund-closed']);
    });

    test('a repeating transfer needs a day 1–31, real months, and an end after its start', () => {
        const ok = { from: Core.GENERAL, to: SAVINGS.id, cents: 500, rule: { day: 1 }, start: '2027-01-01', end: null };
        assert.deepStrictEqual(Core.scheduleErrors(ok, funds), []);
        assert.deepStrictEqual(Core.scheduleErrors(Object.assign({}, ok, { rule: { day: 0 } }), funds), ['bad-rule']);
        assert.deepStrictEqual(Core.scheduleErrors(Object.assign({}, ok, { rule: { day: 1, months: [] } }), funds), ['bad-rule']);
        assert.deepStrictEqual(Core.scheduleErrors(Object.assign({}, ok, { rule: { day: 1, months: [13] } }), funds), ['bad-rule']);
        assert.deepStrictEqual(Core.scheduleErrors(Object.assign({}, ok, { end: '2026-12-01' }), funds), ['end-before-start']);
    });

    test('every error has plain words', () => {
        for (const code of ['name-missing', 'name-taken', 'bad-amount', 'general-fixed', 'not-empty', 'has-schedule',
            'same-fund', 'no-such-fund', 'fund-closed', 'bad-date', 'bad-rule', 'end-before-start']) {
            assert.ok(Core.errorWords(code).length > 10, code);
        }
    });
});
