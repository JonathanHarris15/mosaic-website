const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');

// MOS-24 — the Budget tab's writes against a real Firestore (drafts: ADR 0089). The rules are a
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

    const load = () => Store.loadAll(db);
    /** @type {Record<number, string>} the draft each year's calls go to */
    const ids = {};
    /** Start a draft and leave it open. @param {number} year @param {*} [from] @param {string} [name] */
    const draft = async (year, from, name) => {
        ids[year] = (await Store.createDraft(db, (await load()).lines, year, from || null, name || 'Draft 1')).id;
    };
    /** Start changing a year's budget in use. @param {number} year */
    const edits = async (year) => {
        const s = await load();
        ids[year] = (await Store.startEdits(db, s.lines, /** @type {*} */ (s.budgets[year]))).id;
    };
    /** @param {number} year @param {*} edit */
    const line = async (year, edit) => (await Store.saveLine(db, await load(), ids[year], edit)).line;
    /** @param {number} year @param {string} id @param {number} cents @param {?number[]} [quarters] */
    const amount = async (year, id, cents, quarters) => Store.setAmount(db, (await load()).lines, ids[year], id, cents, quarters || null);
    /** @param {number} year */
    const publish = async (year) => {
        await Store.publishDraft(db, await load(), ids[year], 'u1', new Date('2026-12-16T18:00:00Z'));
        return load();
    };
    /** Money spent on a line. @param {string} lineId @param {string} date */
    const spend = (lineId, date) => db.collection('finance_ledger').doc().set({ lineId, date, grossCents: 100 });
    /** @param {*} s @param {string} id */
    const find = (s, id) => s.lines.find((/** @type {*} */ l) => l.id === id);

    /** FY2026 published: Facilities over a Venue Lease with $18,000 on it and an Office line with nothing. */
    async function church() {
        await draft(2026);
        const facilities = await line(2026, { number: 2000, name: 'Facilities' });
        const lease = await line(2026, { number: 2110, name: 'Venue Lease', parentId: facilities.id });
        const office = await line(2026, { number: 2120, name: 'Office', parentId: facilities.id });
        await amount(2026, lease.id, 1800000);
        await amount(2026, office.id, 0);
        await publish(2026);
        return { facilities, lease, office };
    }

    test('a new church starts empty, with a January year', async () => {
        assert.deepStrictEqual(await load(), { startMonth: 1, lines: [], budgets: {}, drafts: {} });
    });

    test('nothing in a draft is in use until it is published', async () => {
        await draft(2027);
        const top = await line(2027, { number: 2000, name: 'Facilities' });
        const lease = await line(2027, { number: 2110, name: 'Lease', parentId: top.id });
        assert.strictEqual(lease.kind, 'spending');
        await amount(2027, lease.id, 1200000, [0, 0, 900000, 300000]);
        let s = await load();
        assert.deepStrictEqual([s.lines, s.budgets], [[], {}]);
        s = await publish(2027);
        assert.deepStrictEqual(find(s, lease.id), { id: lease.id, number: 2110, name: 'Lease', parentId: top.id, kind: 'spending', retired: false });
        assert.deepStrictEqual(s.budgets[2027].quarters[lease.id], [0, 0, 900000, 300000]);
        assert.strictEqual(s.budgets[2027].publishedAt, '2026-12-16T18:00:00.000Z');
        assert.strictEqual(s.budgets[2027].publishedBy, 'u1');
        assert.deepStrictEqual(s.drafts, {}, 'publishing uses the draft up');
    });

    test('what may be saved: unique numbers, amounts on bottom lines, splits that add up', async () => {
        const { facilities, lease } = await church();
        await draft(2027);
        await assert.rejects(line(2027, { number: 2110, name: 'Copy', parentId: facilities.id }), /Another active line already has this number/);
        await assert.rejects(amount(2027, facilities.id, 100), /can't take its own amount/);
        await assert.rejects(amount(2027, lease.id, 1200000, [0, 0, 900000, 200000]), /add up/);
    });

    test('a draft copied from last year leaves it alone', async () => {
        const { lease } = await church();
        await draft(2027, (await load()).budgets[2026]);
        await amount(2027, lease.id, 2000000);
        const s = await load();
        assert.strictEqual(s.drafts[ids[2027]].amounts[lease.id], 2000000);
        assert.strictEqual(s.budgets[2026].amounts[lease.id], 1800000);
    });

    test('a year has one published budget: its other drafts become obsolete', async () => {
        const { lease } = await church();
        await draft(2027, null, 'Lean');
        const lean = ids[2027];
        await amount(2027, lease.id, 100);
        await draft(2027, null, 'Full');
        await amount(2027, lease.id, 900);
        let s = await load();
        assert.deepStrictEqual(Object.values(s.drafts).map((d) => [d.name, Store.obsolete(d, s.budgets)]).sort(), [['Full', false], ['Lean', false]]);
        s = await publish(2027);
        assert.strictEqual(s.budgets[2027].amounts[lease.id], 900);
        assert.strictEqual(Store.obsolete(s.drafts[lean], s.budgets), true);
        await assert.rejects(Store.publishDraft(db, s, lean, 'u1'), /already published from another draft/);
        await assert.rejects(draft(2027), /already published. Edit that budget instead/);
        await edits(2027);
        s = await load();
        assert.strictEqual(Store.obsolete(s.drafts[ids[2027]], s.budgets), false);
        await assert.rejects(edits(2027), /already being changed/);
        await amount(2027, lease.id, 950);
        s = await publish(2027);
        assert.strictEqual(s.budgets[2027].amounts[lease.id], 950);
        assert.deepStrictEqual(Object.keys(s.drafts), [lean]);
    });

    test('editing a published budget changes nothing until it is published again', async () => {
        const { facilities, lease } = await church();
        await edits(2026);
        await amount(2026, lease.id, 5);
        await line(2026, { id: lease.id, number: 2111, name: 'Hall', parentId: facilities.id });
        await Store.setMembersSee(db, ids[2026], facilities.id, true);
        let s = await load();
        assert.strictEqual(s.budgets[2026].amounts[lease.id], 1800000);
        assert.strictEqual(find(s, lease.id).name, 'Venue Lease');
        s = await publish(2026);
        assert.strictEqual(s.budgets[2026].amounts[lease.id], 5);
        assert.deepStrictEqual(s.budgets[2026].membersSee, { [facilities.id]: true });
        assert.deepStrictEqual([find(s, lease.id).number, find(s, lease.id).name], [2111, 'Hall']);
    });

    test('a line with money in it this year stays: renamed or moved, never taken out', async () => {
        const { facilities, lease } = await church();
        await spend(lease.id, '2026-03-02');
        await edits(2026);
        await assert.rejects(Store.removeLine(db, await load(), ids[2026], lease.id), /has money in it for FY2026, so it can't be taken out/);
        const places = await line(2026, { number: 2100, name: 'Places', parentId: facilities.id });
        await line(2026, { id: lease.id, number: 2110, name: 'Venue Lease', parentId: places.id });
        const s = await publish(2026);
        assert.strictEqual(find(s, lease.id).parentId, places.id);
        assert.strictEqual(s.budgets[2026].amounts[lease.id], 1800000, 'its amount goes with it');
    });

    test('a line with money of its own can\'t take lines under it', async () => {
        const { lease, office } = await church();
        await spend(office.id, '2025-03-02');
        await draft(2027);
        await assert.rejects(line(2027, { number: 2121, name: 'Paper', parentId: office.id }), /Make a new line and move Office into that/);
        await assert.rejects(line(2027, { number: 2111, name: 'Deposit', parentId: lease.id }), /has a budget in another year/);
    });

    test('money that lands after the edit still stops the publish', async () => {
        const { office } = await church();
        await edits(2026);
        await Store.removeLine(db, await load(), ids[2026], office.id);
        await spend(office.id, '2026-12-01');
        await assert.rejects(publish(2026), /has money in it for FY2026/);
        assert.ok((await load()).drafts[ids[2026]], 'the draft is still there to fix');
    });

    test('left out of next year: a line with history retires, one nothing touched is deleted', async () => {
        const { lease, office } = await church();
        await draft(2027, (await load()).budgets[2026]);
        await Store.removeLine(db, await load(), ids[2027], lease.id);
        await Store.removeLine(db, await load(), ids[2027], office.id);
        assert.strictEqual(find(await load(), lease.id).retired, false, 'not yet');
        const s = await publish(2027);
        assert.strictEqual(find(s, lease.id).retired, true);
        assert.strictEqual(find(s, office.id), undefined);
        assert.ok(!(office.id in s.budgets[2026].amounts), 'its empty entry is gone too');
        assert.strictEqual(s.budgets[2026].publishedAt, '2026-12-16T18:00:00.000Z');
    });

    test('a line taken out can be put back, and a line over others can\'t go first', async () => {
        const { facilities, office } = await church();
        await draft(2027);
        await assert.rejects(Store.removeLine(db, await load(), ids[2027], facilities.id), /lines under this one first/);
        await Store.removeLine(db, await load(), ids[2027], office.id);
        await Store.restoreLine(db, await load(), ids[2027], office.id);
        assert.deepStrictEqual((await load()).drafts[ids[2027]].changes, {});
    });

    test('a retired line comes back when the draft that brings it back is published', async () => {
        const { lease } = await church();
        await draft(2027);
        await Store.removeLine(db, await load(), ids[2027], lease.id);
        await publish(2027);
        await draft(2028);
        await Store.restoreLine(db, await load(), ids[2028], lease.id);
        assert.strictEqual(find(await publish(2028), lease.id).retired, false);
    });

    test('a deleted draft stays deleted', async () => {
        const { lease } = await church();
        await draft(2027);
        const s = await load();
        await Store.deleteDraft(db, ids[2027]);
        await assert.rejects(Store.setAmount(db, s.lines, ids[2027], lease.id, 5, null), /no longer here/);
        await assert.rejects(Store.publishDraft(db, s, ids[2027], 'u1'), /no longer here/);
        assert.deepStrictEqual((await load()).drafts, {});
    });

    test('two screens setting different lines keep both amounts', async () => {
        const { lease, office } = await church();
        await draft(2027);
        const s = await load();
        await Promise.all([Store.setAmount(db, s.lines, ids[2027], lease.id, 100, null), Store.setAmount(db, s.lines, ids[2027], office.id, 200, null)]);
        assert.deepStrictEqual((await load()).drafts[ids[2027]].amounts, { [lease.id]: 100, [office.id]: 200 });
    });

    test('a draft opened and left alone is the same as its budget', async () => {
        const { lease } = await church();
        await edits(2026);
        let s = await load();
        assert.strictEqual(Store.draftChanged(s.drafts[ids[2026]], s.budgets[2026], s.lines), false);
        await amount(2026, lease.id, 1);
        s = await load();
        assert.strictEqual(Store.draftChanged(s.drafts[ids[2026]], s.budgets[2026], s.lines), true);
    });

    test('the start month can be set until the first budget is published', async () => {
        await Store.setStartMonth(db, {}, 7);
        await draft(2027);
        assert.strictEqual((await load()).startMonth, 7);
        await Store.setStartMonth(db, (await load()).budgets, 1);
        const s = await publish(2027);
        await assert.rejects(Store.setStartMonth(db, s.budgets, 1), /settled/);
    });
});
