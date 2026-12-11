const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');

// MOS-24 — the Budget tab's writes against a real Firestore. The rules are a
// separate test (finance-budget-rules.test.js); here they're off, so this pins
// what the store itself refuses and what it writes.

const Store = require('../../public/budget-store.js');

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '';
const suite = HOST ? describe : /** @type {(name: string, body: () => void) => void} */ ((name) => test(name, { skip: 'no emulator' }, () => {}));

suite('Budget store', () => {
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
            projectId: 'demo-budget-store',
            firestore: { host, port: Number(port), rules: 'rules_version = "2"; service cloud.firestore { match /{d=**} { allow read, write: if true; } }' },
        });
    });
    after(async () => { if (env) await env.cleanup(); });

    beforeEach(async () => {
        await env.clearFirestore();
        db = env.unauthenticatedContext().firestore();
    });

    async function tree() {
        let s = await Store.loadAll(db);
        const facilities = await Store.saveLine(db, s.lines, s.budgets, { number: 2000, name: 'Facilities' });
        s = await Store.loadAll(db);
        const lease = await Store.saveLine(db, s.lines, s.budgets, { number: 2110, name: 'Venue Lease', parentId: facilities.id });
        s = await Store.loadAll(db);
        const typo = await Store.saveLine(db, s.lines, s.budgets, { number: 2190, name: 'Leese', parentId: facilities.id });
        return { facilities, lease, typo };
    }

    test('a new church starts empty, with a January year', async () => {
        const s = await Store.loadAll(db);
        assert.deepStrictEqual(s, { startMonth: 1, lines: [], budgets: {} });
    });

    test('lines are saved with the kind their number implies, and numbers stay unique', async () => {
        const { lease } = await tree();
        assert.strictEqual(lease.kind, 'spending');
        const s = await Store.loadAll(db);
        await assert.rejects(Store.saveLine(db, s.lines, s.budgets, { number: 2110, name: 'Copy', parentId: lease.parentId }),
            /Another active line already has this number/);
    });

    test('an amount goes on a bottom line only, and a split must add up', async () => {
        const { facilities, lease } = await tree();
        let s = await Store.loadAll(db);
        const fy = await Store.startYear(db, s.lines, null, 2027);
        await assert.rejects(Store.setAmount(db, s.lines, fy, facilities.id, 100, null), /can't take its own amount/);
        await assert.rejects(Store.setAmount(db, s.lines, fy, lease.id, 1200000, [0, 0, 900000, 200000]), /add up/);
        await Store.setAmount(db, s.lines, fy, lease.id, 1200000, [0, 0, 900000, 300000]);
        s = await Store.loadAll(db);
        assert.deepStrictEqual(s.budgets[2027].quarters[lease.id], [0, 0, 900000, 300000]);
    });

    test('next year starts as a copy, once', async () => {
        const { lease } = await tree();
        let s = await Store.loadAll(db);
        const fy27 = await Store.startYear(db, s.lines, null, 2027);
        await Store.setAmount(db, s.lines, fy27, lease.id, 1800000, null);
        s = await Store.loadAll(db);
        const fy28 = await Store.startYear(db, s.lines, s.budgets[2027], 2028);
        assert.strictEqual(fy28.amounts[lease.id], 1800000);
        await Store.setAmount(db, s.lines, fy28, lease.id, 2000000, null);
        s = await Store.loadAll(db);
        assert.strictEqual(s.budgets[2027].amounts[lease.id], 1800000);
        await assert.rejects(Store.startYear(db, s.lines, s.budgets[2027], 2028), /already been started/);
    });

    test('a typo is deleted, a budgeted line is retired', async () => {
        const { lease, typo } = await tree();
        let s = await Store.loadAll(db);
        const fy = await Store.startYear(db, s.lines, null, 2027);
        await Store.setAmount(db, s.lines, fy, lease.id, 100, null);
        await Store.setAmount(db, s.lines, await Store.loadAll(db).then((x) => x.budgets[2027]), typo.id, 0, null);
        s = await Store.loadAll(db);
        assert.strictEqual(await Store.removeLine(db, s.lines, s.budgets, typo.id), 'deleted');
        s = await Store.loadAll(db);
        assert.ok(!(typo.id in s.budgets[2027].amounts));
        assert.strictEqual(await Store.removeLine(db, s.lines, s.budgets, lease.id), 'retired');
        s = await Store.loadAll(db);
        assert.strictEqual(/** @type {{retired: boolean}} */ (s.lines.find((l) => l.id === lease.id)).retired, true);
    });

    test('a line holding a budget takes no lines under it; an empty entry is cleared', async () => {
        const { lease, typo } = await tree();
        let s = await Store.loadAll(db);
        const fy = await Store.startYear(db, s.lines, null, 2027);
        await Store.setAmount(db, s.lines, fy, lease.id, 500000, null);
        await Store.setAmount(db, s.lines, fy, typo.id, 0, null);
        s = await Store.loadAll(db);
        await assert.rejects(Store.saveLine(db, s.lines, s.budgets, { number: 2111, name: 'Deposit', parentId: lease.id }), /has a budget/);
        await Store.saveLine(db, s.lines, s.budgets, { number: 2191, name: 'Lease', parentId: typo.id });
        s = await Store.loadAll(db);
        assert.ok(!(typo.id in s.budgets[2027].amounts), 'the zero on the new parent is gone');
        assert.strictEqual(s.budgets[2027].amounts[lease.id], 500000);
    });

    test('two screens setting different lines keep both amounts', async () => {
        const { lease, typo } = await tree();
        const s = await Store.loadAll(db);
        const fy = await Store.startYear(db, s.lines, null, 2027);
        // Both start from the same stale copy of the year.
        await Store.setAmount(db, s.lines, fy, lease.id, 100, null);
        await Store.setAmount(db, s.lines, fy, typo.id, 200, null);
        const after = await Store.loadAll(db);
        assert.deepStrictEqual(after.budgets[2027].amounts, { [lease.id]: 100, [typo.id]: 200 });
    });

    test('the start month can be set until the first budget year exists', async () => {
        await Store.setStartMonth(db, {}, 7);
        let s = await Store.loadAll(db);
        assert.strictEqual(s.startMonth, 7);
        await Store.startYear(db, s.lines, null, 2027);
        s = await Store.loadAll(db);
        await assert.rejects(Store.setStartMonth(db, s.budgets, 1), /settled/);
    });
});
