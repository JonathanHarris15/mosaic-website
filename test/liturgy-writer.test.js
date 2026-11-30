const { test } = require('node:test');
const assert = require('node:assert');

const Core = require('../public/events-occurrence-core.js');
const Liturgy = require('../public/liturgy-order-core.js');

// MS-831 — setting a Sunday's liturgy from any door.
//
// The draft room, the Sunday's Event page and the Services planning view all
// write the same `services/{date}` fields the Order of Service writes and the
// booklet prints. These are the patches they write, and the reads they draw.

// A church order with two prayers somebody else prays, and one the leader
// prays himself (no place for that one).
function churchCatalog() {
    const praise = Liturgy.placeKind(Liturgy.standardCatalog(), 'standard', 'prayer', 0, {
        name: 'Prayer of Praise', prayedByOther: true,
    });
    const confession = Liturgy.placeKind(praise.catalog, 'standard', 'prayer', 1, {
        name: 'Prayer of Confession', prayedByOther: true,
    });
    const own = Liturgy.placeKind(confession.catalog, 'standard', 'prayer', 2, {
        name: 'Closing Prayer',
    });
    return {
        catalog: own.catalog,
        praise: praise.element.id,
        confession: confession.element.id,
        closing: own.element.id,
    };
}

// ── Which places a Sunday has ────────────────────────────────────────────────

test('one prayer place per prayer somebody else prays in the Sunday\'s order', () => {
    const c = churchCatalog();
    assert.deepStrictEqual(Core.prayerPlaces({}, c.catalog), [
        { key: c.praise, name: 'Prayer of Praise' },
        { key: c.confession, name: 'Prayer of Confession' },
    ]);
});

test('no prayer item in the order, no prayer place', () => {
    // The Standard order has no prayer at all.
    assert.deepStrictEqual(Core.prayerPlaces({}, null), []);
    assert.deepStrictEqual(Core.prayerPlaces({ carriedBy: { prayerOfPraise: { id: 'p1', name: 'Ann' } } }), []);
});

test('the places read in booklet order, with who is in each', () => {
    const c = churchCatalog();
    const service = {
        serviceLeader: 'Mark', serviceLeaderId: 'p1',
        preacher: 'A Visitor', preacherId: null,
        musicHelpers: [{ name: 'Ann', id: 'p3' }, { name: 'Ben', id: 'p4' }],
        carriedBy: { [c.confession]: { id: 'p5', name: 'Cal' } },
    };
    const places = Core.liturgyPlaces(service, c.catalog);
    assert.deepStrictEqual(places.map(p => [p.roleSlug, p.key, p.index, p.personId, p.name]), [
        ['service_leader', null, null, 'p1', 'Mark'],
        ['preacher', null, null, null, 'A Visitor'],
        ['worship_leader', null, null, null, ''],
        ['worship_helper', null, 0, 'p3', 'Ann'],
        ['worship_helper', null, 1, 'p4', 'Ben'],
        ['prayer', c.praise, null, null, ''],
        ['prayer', c.confession, null, 'p5', 'Cal'],
    ]);
    assert.strictEqual(places[6].label, 'Prayer of Confession');
});

// ── The patch each door writes ───────────────────────────────────────────────

test('a single Role writes its name beside its id, and clearing empties both', () => {
    assert.deepStrictEqual(
        Core.liturgyPatch({}, { roleSlug: 'preacher' }, { id: 'p2', name: ' Dan ' }),
        { preacher: 'Dan', preacherId: 'p2' });
    assert.deepStrictEqual(
        Core.liturgyPatch({}, { roleSlug: 'worship_leader' }, { id: 'p2', name: 'Dan' }),
        { musicLeader: 'Dan', musicLeaderId: 'p2' });
    assert.deepStrictEqual(
        Core.liturgyPatch({ serviceLeaderId: 'p1' }, { roleSlug: 'service_leader' }, null),
        { serviceLeader: '', serviceLeaderId: null });
});

test('a Music Helper is added, replaced in place, and removed — the list written whole', () => {
    const service = { musicHelpers: [{ name: 'Ann', id: 'p3' }] };
    assert.deepStrictEqual(
        Core.liturgyPatch(service, { roleSlug: 'worship_helper', index: 1 }, { id: 'p4', name: 'Ben' }),
        { musicHelpers: [{ id: 'p3', name: 'Ann' }, { id: 'p4', name: 'Ben' }] });
    assert.deepStrictEqual(
        Core.liturgyPatch(service, { roleSlug: 'worship_helper', index: 0 }, { id: 'p4', name: 'Ben' }),
        { musicHelpers: [{ id: 'p4', name: 'Ben' }] });
    assert.deepStrictEqual(
        Core.liturgyPatch(service, { roleSlug: 'worship_helper', index: 0 }, null),
        { musicHelpers: [] });
    // Emptying the extra place that has nobody in it changes nothing.
    assert.deepStrictEqual(Core.liturgyPatch(service, { roleSlug: 'worship_helper' }, null), {});
});

test('nobody is a Music Helper twice: putting a helper in another helper place moves them', () => {
    const service = { musicHelpers: [{ name: 'Ann', id: 'p3' }, { name: 'Ben', id: 'p4' }] };
    assert.deepStrictEqual(
        Core.liturgyPatch(service, { roleSlug: 'worship_helper' }, { id: 'p3', name: 'Ann' }).musicHelpers,
        [{ id: 'p4', name: 'Ben' }, { id: 'p3', name: 'Ann' }]);
    assert.deepStrictEqual(
        Core.liturgyPatch(service, { roleSlug: 'worship_helper', index: 1 }, { id: 'p3', name: 'Ann' }).musicHelpers,
        [{ id: 'p3', name: 'Ann' }]);
});

test('a prayer leader is one dotted path, so the other prayers survive the write', () => {
    assert.deepStrictEqual(
        Core.liturgyPatch({}, { roleSlug: 'prayer', key: 'praise1' }, { id: 'p5', name: 'Cal' }),
        { 'carriedBy.praise1': { id: 'p5', name: 'Cal' } });
    // Emptied: the leader slot comes off rather than standing blank (MS-808).
    assert.deepStrictEqual(
        Core.liturgyPatch({}, { roleSlug: 'prayer', key: 'praise1' }, null),
        { 'carriedBy.praise1': null });
    // No key, no place.
    assert.deepStrictEqual(Core.liturgyPatch({}, { roleSlug: 'prayer' }, { id: 'p5', name: 'Cal' }), {});
    assert.deepStrictEqual(Core.liturgyPatch({}, { roleSlug: 'sound_desk' }, { id: 'p5', name: 'Cal' }), {});
});

test('a patch applied gives the Sunday the screen shows next', () => {
    const service = { preacherId: 'p1', preacher: 'Old', carriedBy: { a: { id: 'p5', name: 'Cal' }, b: { id: 'p6', name: 'Dee' } } };
    const next = Core.applyLiturgyPatch(service, { preacher: 'New', preacherId: 'p2', 'carriedBy.a': null, 'carriedBy.c': { id: 'p7', name: 'Eve' } });
    assert.deepStrictEqual(next, {
        preacherId: 'p2', preacher: 'New',
        carriedBy: { b: { id: 'p6', name: 'Dee' }, c: { id: 'p7', name: 'Eve' } },
    });
    // The input is not touched.
    assert.strictEqual(service.carriedBy.a.id, 'p5');
});

test('a patch for a Sunday with no document yet is nested, not dotted', () => {
    assert.deepStrictEqual(Core.nestedLiturgyPatch({
        preacher: 'Dan', preacherId: 'p2', 'carriedBy.a': { id: 'p5', name: 'Cal' }, 'carriedBy.b': null,
    }), { preacher: 'Dan', preacherId: 'p2', carriedBy: { a: { id: 'p5', name: 'Cal' } } });
});

test('what changed between two versions of a Sunday is only the liturgy that moved', () => {
    const before = {
        theme: 'Grace', preacher: 'Dan', preacherId: 'p2', serviceLeader: 'Mark', serviceLeaderId: 'p1',
        musicHelpers: [{ name: 'Ann', id: 'p3' }],
        carriedBy: { reading: { id: 'p9', name: 'Ida' }, a: { id: 'p5', name: 'Cal' } },
    };
    assert.deepStrictEqual(Core.liturgyChanges(before, before), {});
    const after = Object.assign({}, before, {
        theme: 'Changed elsewhere',
        preacher: '', preacherId: null,
        musicHelpers: [{ name: 'Ann', id: 'p3' }, { name: 'Ben', id: 'p4' }],
        carriedBy: { reading: { id: 'p9', name: 'Ida' }, b: { id: 'p6', name: 'Dee' } },
    });
    assert.deepStrictEqual(Core.liturgyChanges(before, after), {
        preacher: '', preacherId: null,
        musicHelpers: [{ id: 'p3', name: 'Ann' }, { id: 'p4', name: 'Ben' }],
        'carriedBy.a': null,
        'carriedBy.b': { id: 'p6', name: 'Dee' },
    });
    // A blank slot and no slot are the same nobody.
    assert.deepStrictEqual(Core.liturgyChanges({ carriedBy: { a: { id: null, name: '' } } }, {}), {});
});

// ── The Warning, at a place ──────────────────────────────────────────────────

test('a place\'s Warning ignores the place being filled', () => {
    const service = { preacherId: 'p2', musicHelpers: [{ id: 'p4', name: 'Ben' }] };
    const roster = [{ personId: 'p9', roleSlug: 'sound_desk' }];
    // The preacher re-put as preacher clashes with nothing.
    assert.deepStrictEqual(Core.placeClashes({ personId: 'p2', place: { roleSlug: 'preacher' }, service, roster }), []);
    // The preacher put on music clashes with preaching.
    assert.deepStrictEqual(Core.placeClashes({ personId: 'p2', place: { roleSlug: 'worship_leader' }, service, roster }),
        [{ roleSlug: 'preacher', liturgical: true }]);
    // A helper moved within the helpers is not twice a helper.
    assert.deepStrictEqual(Core.placeClashes({ personId: 'p4', place: { roleSlug: 'worship_helper', index: 0 }, service, roster }), []);
    // Somebody on the sound desk.
    assert.deepStrictEqual(Core.placeClashes({ personId: 'p9', place: { roleSlug: 'prayer', key: 'a' }, service, roster }),
        [{ roleSlug: 'sound_desk', liturgical: false }]);
});

// ── The write ────────────────────────────────────────────────────────────────

const Store = require('../public/events-store.js');

const FAKE_FIELD_VALUE = {
    serverTimestamp: () => 'NOW',
    delete: () => 'DELETE',
};

function fakeServices(/** @type {any} */ exists) {
    /** @type {Array<{ op: string, data: any, options?: any }>} */
    const calls = [];
    const db = {
        collection: (/** @type {string} */ name) => ({
            doc: (/** @type {string} */ id) => ({
                async update(/** @type {any} */ data) {
                    calls.push({ op: 'update', data, path: name + '/' + id });
                    if (!exists) throw Object.assign(new Error('No document to update'), { code: 'not-found' });
                },
                async set(/** @type {any} */ data, /** @type {any} */ options) {
                    calls.push({ op: 'set', data, options, path: name + '/' + id });
                },
            }),
        }),
    };
    return { db, calls };
}

test('the write is an update of only the patched paths, a taken-off leader deleted', async () => {
    const { db, calls } = fakeServices(true);
    const wrote = await Store.saveLiturgy(db, '2026-12-06', {
        preacher: 'Dan', preacherId: 'p2', 'carriedBy.a': null,
    }, { today: '2026-11-30', FieldValue: FAKE_FIELD_VALUE });
    assert.strictEqual(wrote, true);
    assert.deepStrictEqual(calls, [{
        op: 'update', path: 'services/2026-12-06',
        data: { preacher: 'Dan', preacherId: 'p2', 'carriedBy.a': 'DELETE', updatedAt: 'NOW', involvementDeferred: true },
    }]);
});

test('a Sunday with no document yet is created with the nested shape', async () => {
    const { db, calls } = fakeServices(false);
    await Store.saveLiturgy(db, '2026-12-06', { 'carriedBy.a': { id: 'p5', name: 'Cal' } },
        { today: '2026-11-30', FieldValue: FAKE_FIELD_VALUE });
    assert.deepStrictEqual(calls[1], {
        op: 'set', path: 'services/2026-12-06', options: { merge: true },
        data: { carriedBy: { a: { id: 'p5', name: 'Cal' } }, updatedAt: 'NOW', involvementDeferred: true },
    });
});

test('a past Sunday is not stamped as owing serve records, and an empty patch writes nothing', async () => {
    const { db, calls } = fakeServices(true);
    await Store.saveLiturgy(db, '2026-11-22', { preacher: 'Dan', preacherId: 'p2' },
        { today: '2026-11-30', FieldValue: FAKE_FIELD_VALUE });
    assert.strictEqual('involvementDeferred' in calls[0].data, false);
    assert.strictEqual(await Store.saveLiturgy(db, '2026-11-22', {}, { FieldValue: FAKE_FIELD_VALUE }), false);
    assert.strictEqual(calls.length, 1);
});

test('who is in one place, and just the liturgy of a Sunday', () => {
    const service = {
        theme: 'Grace', guide: { big: true },
        preacher: 'A Visitor', preacherId: null,
        musicHelpers: [{ name: 'Ann', id: 'p3' }],
        carriedBy: { a: { id: 'p5', name: 'Cal' } },
        liturgyOrderId: 'evening',
    };
    assert.deepStrictEqual(Core.liturgyHolderAt(service, { roleSlug: 'preacher' }), { id: null, name: 'A Visitor' });
    assert.deepStrictEqual(Core.liturgyHolderAt(service, { roleSlug: 'worship_helper', index: 0 }), { id: 'p3', name: 'Ann' });
    assert.strictEqual(Core.liturgyHolderAt(service, { roleSlug: 'worship_helper', index: 1 }), null);
    assert.deepStrictEqual(Core.liturgyHolderAt(service, { roleSlug: 'prayer', key: 'a' }), { id: 'p5', name: 'Cal' });
    assert.strictEqual(Core.liturgyHolderAt(service, { roleSlug: 'service_leader' }), null);
    assert.deepStrictEqual(Object.keys(Core.liturgyOf(service)).sort(),
        ['carriedBy', 'liturgyOrderId', 'musicHelpers', 'preacher', 'preacherId']);
});
