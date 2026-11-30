const {describe, test, before, beforeEach} = require('node:test');
const assert = require('node:assert');

const H = require('./harness.js');
const {recountLiturgyUsage} = require('../../functions/liturgy-usage.js');

// "Used 15× · last Nov 22" on the hymn and scripture pickers. Two bugs made
// that lie: a hymn taken off a Sunday kept that Sunday as its "last used"
// (the trigger added and subtracted instead of looking), and hymns were
// counted under a fixed list of slot names the congregation's redone
// Standard order no longer uses — so stale leftovers counted and the hymns
// actually sung did not. These pin the recount against a real Firestore: it
// finds hymns by querying nested `liturgy.<slot>.id` fields, which a fake
// would happily answer whether or not Firestore can.

const suite = H.skipReason
    ? (name) => test(name, {skip: H.skipReason}, () => {})
    : describe;

const HYMN = 'hymn_how_deep';

async function sunday(db, date, fields) {
    await db.collection('services').doc(date).set(fields);
    return fields;
}

async function hymnStat(db, id) {
    const data = (await db.collection('hymns').doc(id).get()).data();
    return {count: data.times_played, lastUsed: data.last_played_date};
}

suite('recountLiturgyUsage', () => {
    let db;

    before(() => {
        db = H.connect();
    });

    beforeEach(async () => {
        await H.wipe();
        await db.collection('hymns').doc(HYMN).set({
            hymn_name: 'How Deep the Father’s Love for Us',
            times_played: 3,
            last_played_date: '2026-11-22',
        });
    });

    test('a hymn taken off its latest Sunday falls back to the Sunday before', async () => {
        await sunday(db, '2026-11-01', {liturgy: {hymn1: {id: HYMN}}});
        await sunday(db, '2026-11-15', {liturgy: {hymnEnd1: {id: HYMN}}});
        const was = {liturgy: {hymn1: {id: HYMN}}};
        const now = await sunday(db, '2026-11-22', {liturgy: {hymn1: {id: 'other'}}});

        await recountLiturgyUsage(db, was, now);

        assert.deepStrictEqual(await hymnStat(db, HYMN), {count: 2, lastUsed: '2026-11-15'});
        const doc = (await db.collection('hymns').doc(HYMN).get()).data();
        assert.strictEqual(doc.hymn_name, 'How Deep the Father’s Love for Us',
            'the recount must not clobber the rest of the hymn');
    });

    test('a hymn taken off the only Sunday it was on reads as never used', async () => {
        const now = await sunday(db, '2026-11-22', {liturgy: {}});

        await recountLiturgyUsage(db, {liturgy: {hymn1: {id: HYMN}}}, now);

        assert.deepStrictEqual(await hymnStat(db, HYMN), {count: 0, lastUsed: null});
    });

    test('only the slots the Sunday\'s order shows are counted, not keys an older order left behind', async () => {
        await db.collection('liturgy_orders').doc('standard').set({
            name: 'Standard',
            elements: [
                {id: 'hymn', name: 'Hymn', kind: 'hymn'},
                {id: 'hymn3', name: 'Hymn 3', kind: 'hymn'},
            ],
            elementIds: ['hymn', 'hymn3'],
        });
        await db.collection('hymns').doc('sung').set({hymn_name: 'Sung', times_played: 0});
        // Nov 22 as it really is: How Deep sits under an old key nobody sees.
        const now = await sunday(db, '2026-11-22', {liturgy: {
            hymnMid2: {id: HYMN},
            hymn: {id: 'sung'},
        }});

        await recountLiturgyUsage(db, null, now);

        assert.deepStrictEqual(await hymnStat(db, 'sung'), {count: 1, lastUsed: '2026-11-22'});
        // Not changed by this save (its leftover doesn't count), so untouched.
        assert.deepStrictEqual(await hymnStat(db, HYMN), {count: 3, lastUsed: '2026-11-22'});

        await recountLiturgyUsage(db, {liturgy: {hymn: {id: HYMN}}}, now);
        assert.deepStrictEqual(await hymnStat(db, HYMN), {count: 0, lastUsed: null},
            'the leftover under hymnMid2 must not keep it alive');
    });

    test('a hymn in two slots on one Sunday counts twice, as the repair script does', async () => {
        const now = await sunday(db, '2026-11-08', {liturgy: {
            hymn1: {id: HYMN},
            hymnEnd2: {id: HYMN},
        }});

        await recountLiturgyUsage(db, null, now);

        assert.deepStrictEqual(await hymnStat(db, HYMN), {count: 2, lastUsed: '2026-11-08'});
    });

    test('a hymn id with no hymn doc is not created out of thin air', async () => {
        const now = await sunday(db, '2026-11-08', {liturgy: {hymn1: {id: 'deleted_hymn'}}});

        await recountLiturgyUsage(db, null, now);

        const doc = await db.collection('hymns').doc('deleted_hymn').get();
        assert.strictEqual(doc.exists, false);
    });

    test('a save that leaves the liturgy alone recounts nothing', async () => {
        const same = {liturgy: {hymn1: {id: HYMN}}, theme: 'old'};

        await recountLiturgyUsage(db, same, {...same, theme: 'new'});

        assert.deepStrictEqual(await hymnStat(db, HYMN), {count: 3, lastUsed: '2026-11-22'});
    });

    test('a Bible reading taken off its latest Sunday falls back too', async () => {
        await sunday(db, '2026-11-01', {liturgy: {sermon: '2 Timothy 4:17-18'}});
        await sunday(db, '2026-11-08', {liturgy: {benediction: '2 Timothy 4:17-18'}});
        const now = await sunday(db, '2026-11-22', {liturgy: {sermon: 'John 3:16'}});
        await db.collection('scripture_usage').doc('2 Timothy 4:17-18').set({
            reference: '2 Timothy 4:17-18', count: 3, lastUsed: '2026-11-22',
        });

        await recountLiturgyUsage(db, {liturgy: {sermon: '2 Timothy 4:17-18'}}, now);

        const row = (await db.collection('scripture_usage').doc('2 Timothy 4:17-18').get()).data();
        assert.deepStrictEqual(row,
            {reference: '2 Timothy 4:17-18', count: 2, lastUsed: '2026-11-08'});
        const added = (await db.collection('scripture_usage').doc('John 3:16').get()).data();
        assert.deepStrictEqual(added, {reference: 'John 3:16', count: 1, lastUsed: '2026-11-22'});
    });
});
