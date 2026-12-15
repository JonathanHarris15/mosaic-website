const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');

// MOS-25 — the Funds tab's writes against a real Firestore. The rules are a
// separate test (finance-funds-rules.test.js); here they're off, so this pins
// what the store itself refuses and what it writes. Names and amounts invented.

const Store = require('../../public/funds-store.js');
const Core = require('../../public/funds-core.js');

const TODAY = '2027-03-01';

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '';
const suite = HOST ? describe : /** @type {(name: string, body: () => void) => void} */ ((name) => test(name, { skip: 'no emulator' }, () => {}));

suite('Funds store', () => {
    /** @type {typeof import('@firebase/rules-unit-testing')} */
    let RT;
    /** @type {import('@firebase/rules-unit-testing').RulesTestEnvironment} */
    let env;
    /** @type {*} Firestore handle */
    let db;

    before(async () => {
        RT = require('@firebase/rules-unit-testing');
        const [host, port] = HOST.split(':');
        env = await RT.initializeTestEnvironment({
            projectId: 'demo-funds-store',
            firestore: { host, port: Number(port), rules: 'rules_version = "2"; service cloud.firestore { match /{d=**} { allow read, write: if true; } }' },
        });
    });
    after(async () => { if (env) await env.cleanup(); });

    beforeEach(async () => {
        await env.clearFirestore();
        db = env.unauthenticatedContext().firestore();
    });

    test('a new church has no funds and no bank balance', async () => {
        const s = await Store.loadAll(db);
        assert.deepStrictEqual(s, { funds: [], transfers: [], repeating: [], bankBalances: [], rows: [] });
        assert.strictEqual(Core.balances(s, '2027-01-05').general, null);
    });

    test('a fund with a starting balance lowers General by that much', async () => {
        await Store.setBankBalance(db, { cents: 2500000, asOf: '2027-01-03' }, 'uid-t', TODAY);
        await Store.saveFund(db, [], { name: 'Member Benevolence', startingBalanceCents: 100000, startDate: '2027-01-01' });
        const s = await Store.loadAll(db);
        const b = Core.balances(s, '2027-01-05');
        assert.strictEqual(b.funds[s.funds[0].id], 100000);
        assert.strictEqual(b.general, 2400000);
    });

    test('a Ledger row labelled with a fund moves its balance, as the Ledger and financeTotals count it', async () => {
        await Store.setBankBalance(db, { cents: 2500000, asOf: '2027-01-03' }, 'uid-t', TODAY);
        await Store.saveFund(db, [], { name: 'Member Benevolence', startingBalanceCents: 100000, startDate: '2027-01-01' });
        const fundId = (await Store.loadAll(db)).funds[0].id;
        const L = db.collection('finance_ledger');
        await L.doc('gift').set({ date: '2027-01-10', source: 'check', direction: 'in', kind: 'gift', grossCents: 20000, netCents: 20000, fundId, lineId: 'l1' });
        await L.doc('spend').set({ date: '2027-01-12', source: 'quickbooks', direction: 'out', kind: 'spending', grossCents: 64000, netCents: 64000, fundId, lineId: 'l2' });
        await L.doc('general').set({ date: '2027-01-12', source: 'cash', direction: 'in', kind: 'gift', grossCents: 999, netCents: 999, fundId: 'general', lineId: 'l1' });
        const s = await Store.loadAll(db);
        const b = Core.balances(s, '2027-02-01');
        assert.strictEqual(b.funds[fundId], 100000 + 20000 - 64000);
        assert.strictEqual(b.general, 2500000 - (100000 + 20000 - 64000));
    });

    test('the bank balance keeps its history, and an older date does not replace the latest', async () => {
        await Store.setBankBalance(db, { cents: 100, asOf: '2027-02-01' }, 'uid-t', TODAY);
        await Store.setBankBalance(db, { cents: 50, asOf: '2027-01-01' }, 'uid-t', TODAY);
        const s = await Store.loadAll(db);
        assert.strictEqual(s.bankBalances.length, 2);
        assert.strictEqual(s.bankBalances.every((b) => b.enteredBy === 'uid-t'), true);
        assert.strictEqual(/** @type {*} */ (Core.latestBankBalance(s.bankBalances, TODAY)).cents, 100);
    });

    test('a bank balance must be whole cents on a day that has come', async () => {
        await assert.rejects(Store.setBankBalance(db, { cents: 1.5, asOf: '2027-01-01' }, 'u', TODAY), /amount/);
        await assert.rejects(Store.setBankBalance(db, { cents: 100, asOf: '' }, 'u', TODAY), /date/);
        await assert.rejects(Store.setBankBalance(db, { cents: 100, asOf: '2027-12-01' }, 'u', TODAY), /hasn't come/);
    });

    test('names are checked against every fund, and General is taken', async () => {
        await Store.saveFund(db, [], { name: 'Savings', startingBalanceCents: 0, startDate: '2027-01-01' });
        const s = await Store.loadAll(db);
        await assert.rejects(Store.saveFund(db, s.funds, { name: 'savings', startDate: '2027-01-01' }), /already has that name/);
        await assert.rejects(Store.saveFund(db, s.funds, { name: 'General', startDate: '2027-01-01' }), /already has that name/);
        await assert.rejects(Store.saveFund(db, s.funds, { id: Core.GENERAL, name: 'Main' }), /General/);
        await Store.saveFund(db, s.funds, { id: s.funds[0].id, name: 'Building Savings' });
        assert.strictEqual((await Store.loadAll(db)).funds[0].name, 'Building Savings');
        assert.strictEqual((await Store.loadAll(db)).funds[0].startDate, '2027-01-01', 'a rename keeps the start date');
    });

    test('a transfer moves money and is stamped with who made it', async () => {
        await Store.saveFund(db, [], { name: 'Savings', startingBalanceCents: 0, startDate: '2027-01-01' });
        const s = await Store.loadAll(db);
        const savings = s.funds[0].id;
        await Store.addTransfer(db, s.funds, { from: Core.GENERAL, to: savings, cents: 50000, date: '2027-02-01', note: 'Set aside' }, 'uid-t');
        const t = (await Store.loadAll(db)).transfers;
        assert.strictEqual(t.length, 1);
        assert.strictEqual(t[0].enteredBy, 'uid-t');
        assert.strictEqual(t[0].repeatingId, null);
        await assert.rejects(Store.addTransfer(db, s.funds, { from: savings, to: savings, cents: 1, date: '2027-02-01' }, 'u'), /different/);
    });

    test('a fund closes only at zero, and can be opened again', async () => {
        await Store.saveFund(db, [], { name: 'Savings', startingBalanceCents: 1000, startDate: '2027-01-01' });
        let s = await Store.loadAll(db);
        const id = s.funds[0].id;
        await assert.rejects(Store.closeFund(db, s, id, '2027-02-01'), /empty/);
        await Store.addTransfer(db, s.funds, { from: id, to: Core.GENERAL, cents: 1000, date: '2027-02-01' }, 'u');
        s = await Store.loadAll(db);
        await Store.closeFund(db, s, id, '2027-02-01');
        s = await Store.loadAll(db);
        assert.strictEqual(s.funds[0].closed, true);
        s = await Store.loadAll(db);
        await assert.rejects(Store.saveFund(db, s.funds, { id, name: 'Savings', startingBalanceCents: 5 }), /closed/);
        await assert.rejects(Store.removeTransfer(db, s, s.transfers[0].id), /closed/, 'taking back what emptied it would refill a closed fund');
        await Store.reopenFund(db, id);
        assert.strictEqual((await Store.loadAll(db)).funds[0].closed, false);
    });

    test('a fund at zero today but refilled by a later transfer can\'t be closed', async () => {
        await Store.saveFund(db, [], { name: 'Savings', startingBalanceCents: 0, startDate: '2027-01-01' });
        let s = await Store.loadAll(db);
        await Store.addTransfer(db, s.funds, { from: Core.GENERAL, to: s.funds[0].id, cents: 100, date: '2027-06-01' }, 'u');
        s = await Store.loadAll(db);
        await assert.rejects(Store.closeFund(db, s, s.funds[0].id, '2027-02-01'), /empty/);
    });

    test('a repeating transfer is saved, stopped, and keeps the date it was written through', async () => {
        await Store.saveFund(db, [], { name: 'Savings', startingBalanceCents: 0, startDate: '2027-01-01' });
        let s = await Store.loadAll(db);
        const sched = await Store.startRepeating(db, s.funds, { from: Core.GENERAL, to: s.funds[0].id, cents: 100000, rule: { day: 1 }, start: '2027-02-01', end: null, note: '' }, 'u');
        s = await Store.loadAll(db);
        assert.strictEqual(s.repeating[0].active, true);
        assert.strictEqual(s.repeating[0].writtenThrough, null);
        await assert.rejects(Store.closeFund(db, s, s.funds[0].id, '2027-01-15'), /repeating/);
        await Store.stopRepeating(db, sched.id);
        assert.strictEqual((await Store.loadAll(db)).repeating[0].active, false);
    });

    test('a one-off transfer can be taken back', async () => {
        await Store.saveFund(db, [], { name: 'Savings', startingBalanceCents: 0, startDate: '2027-01-01' });
        const s = await Store.loadAll(db);
        const t = await Store.addTransfer(db, s.funds, { from: Core.GENERAL, to: s.funds[0].id, cents: 5, date: '2027-02-01' }, 'u');
        await Store.removeTransfer(db, await Store.loadAll(db), t.id);
        assert.strictEqual((await Store.loadAll(db)).transfers.length, 0);
    });
});
