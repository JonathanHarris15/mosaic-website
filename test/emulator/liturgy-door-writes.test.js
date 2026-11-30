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
        let patch = Core.liturgyPatch(service, {roleSlug: 'prayer', key: 'a'}, {id: 'p7', name: 'Eve'});
        await Store.saveLiturgy(db, DATE, patch, {today: TODAY, FieldValue});
        patch = Core.liturgyPatch(service, {roleSlug: 'prayer', key: 'b'}, null);
        await Store.saveLiturgy(db, DATE, patch, {today: TODAY, FieldValue});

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
            preacher: 'Dan', preacherId: 'p2', 'carriedBy.a': {id: 'p5', name: 'Cal'},
        }, {today: TODAY, FieldValue});

        const after = await read();
        assert.strictEqual(after.preacherId, 'p2');
        assert.deepStrictEqual(after.carriedBy, {a: {id: 'p5', name: 'Cal'}});
        assert.strictEqual('carriedBy.a' in after, false);
    });
});
