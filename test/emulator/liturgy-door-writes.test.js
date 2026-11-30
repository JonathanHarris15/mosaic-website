const {describe, test, before, beforeEach} = require('node:test');
const assert = require('node:assert');

const H = require('./harness.js');
const Store = require('../../functions/shared/events-store.js');
const Core = require('../../functions/shared/events-occurrence-core.js');

// MS-831: the liturgy write every door shares, against a real Firestore.
//
// ⚠ WHAT ONLY A REAL DATABASE CAN SHOW. The patch is pure and tested beside
// the core. What a fake cannot prove is how Firestore reads it: that an
// `update` takes `carriedBy.<key>` as a PATH, so one prayer leader changes and
// the others stay — and that a Sunday with no document yet lands the nested
// shape rather than a field literally named "carriedBy.a".

const DATE = '2026-12-06';
const TODAY = '2026-11-30';

const suite = H.skipReason
    ? (/** @type {any} */ name) => test(name, {skip: H.skipReason}, () => {})
    : describe;

suite('the shared liturgy write', () => {
    let db, FieldValue;

    before(() => {
        db = H.connect();
        FieldValue = require('firebase-admin').firestore.FieldValue;
    });

    beforeEach(async () => {
        await H.wipe();
    });

    const read = async () => (await db.collection('services').doc(DATE).get()).data();

    test('changes only the patched fields, and the other prayer leaders survive', async () => {
        await db.collection('services').doc(DATE).set({
            theme: 'Grace',
            preacher: 'Dan', preacherId: 'p2',
            musicHelpers: [{name: 'Ann', id: 'p3'}],
            liturgy: {hymn1: {id: 'h1', name: 'Holy Holy Holy'}},
            carriedBy: {a: {id: 'p5', name: 'Cal'}, b: {id: 'p6', name: 'Dee'}, reading: {id: 'p9', name: 'Ida'}},
        });

        const service = await read();
        let change = Core.liturgyChange(service, {roleSlug: 'prayer', key: 'a'}, {id: 'p7', name: 'Eve'});
        await Store.saveLiturgy(db, DATE, change, {today: TODAY, FieldValue});
        change = Core.liturgyChange(service, {roleSlug: 'prayer', key: 'b'}, null);
        await Store.saveLiturgy(db, DATE, change, {today: TODAY, FieldValue});

        const after = await read();
        assert.deepStrictEqual(after.carriedBy, {a: {id: 'p7', name: 'Eve'}, reading: {id: 'p9', name: 'Ida'}});
        assert.strictEqual(after.theme, 'Grace');
        assert.strictEqual(after.preacherId, 'p2');
        assert.deepStrictEqual(after.musicHelpers, [{name: 'Ann', id: 'p3'}]);
        assert.deepStrictEqual(after.liturgy, {hymn1: {id: 'h1', name: 'Holy Holy Holy'}});
        assert.strictEqual(after.involvementDeferred, true);
        assert.ok(after.updatedAt);
    });

    test('a Sunday with no document yet lands the nested shape', async () => {
        await Store.saveLiturgy(db, DATE, {
            fields: {preacher: 'Dan', preacherId: 'p2', 'carriedBy.a': {id: 'p5', name: 'Cal'}},
            helpers: {add: [], remove: []},
        }, {today: TODAY, FieldValue});

        const after = await read();
        assert.strictEqual(after.preacherId, 'p2');
        assert.deepStrictEqual(after.carriedBy, {a: {id: 'p5', name: 'Cal'}});
        assert.strictEqual('carriedBy.a' in after, false);
    });
    test('a helper edit lands on the list as stored, so a helper added meanwhile survives', async () => {
        await db.collection('services').doc(DATE).set({musicHelpers: [{name: 'Ann', id: 'p3'}]});
        const seen = await read();
        // Somebody else adds Cal after this door read the Sunday.
        await db.collection('services').doc(DATE).update({
            musicHelpers: [{name: 'Ann', id: 'p3'}, {name: 'Cal', id: 'p5'}],
        });
        const change = Core.liturgyChange(seen, {roleSlug: 'worship_helper', index: 0}, {id: 'p4', name: 'Ben'});
        await Store.saveLiturgy(db, DATE, change, {today: TODAY, FieldValue});
        assert.deepStrictEqual((await read()).musicHelpers, [{id: 'p5', name: 'Cal'}, {id: 'p4', name: 'Ben'}]);
    });

    test('a passed Sunday moves the serve record; one ahead clears it', async () => {
        const PAST = '2026-11-22';
        const people = db.collection('people');
        await people.doc('p1').set({name: 'Pat', totalInvolvements: 1});
        await people.doc('p2').set({name: 'Dan', totalInvolvements: 0});
        await people.doc('p1').collection('involvement').add({serviceDate: PAST, type: 'preacher'});
        await db.collection('services').doc(PAST).set({preacher: 'Pat', preacherId: 'p1'});

        await Store.saveLiturgy(db, PAST, Core.liturgyChange({}, {roleSlug: 'preacher'}, {id: 'p2', name: 'Dan'}),
            {today: TODAY, FieldValue});
        const records = async (/** @type {string} */ id) => (await people.doc(id).collection('involvement')
            .where('serviceDate', '==', PAST).get()).docs.map((/** @type {any} */ d) => d.data().type);
        assert.deepStrictEqual(await records('p1'), []);
        assert.deepStrictEqual(await records('p2'), ['preacher']);
        assert.strictEqual((await people.doc('p2').get()).data().totalInvolvements, 1);
        assert.strictEqual((await db.collection('services').doc(PAST).get()).data().involvementDeferred, false);

        // Ahead: an old-style record written early is cleared, nothing new written.
        await people.doc('p2').collection('involvement').add({serviceDate: DATE, type: 'preacher'});
        await db.collection('services').doc(DATE).set({preacher: 'Dan', preacherId: 'p2'});
        await Store.saveLiturgy(db, DATE, Core.liturgyChange({}, {roleSlug: 'preacher'}, {id: 'p1', name: 'Pat'}),
            {today: TODAY, FieldValue});
        const ahead = async (/** @type {string} */ id) => (await people.doc(id).collection('involvement')
            .where('serviceDate', '==', DATE).get()).size;
        assert.strictEqual(await ahead('p2'), 0);
        assert.strictEqual(await ahead('p1'), 0);
    });
});
