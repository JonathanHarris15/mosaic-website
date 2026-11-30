const { test } = require('node:test');
const assert = require('node:assert');

const Core = require('../public/events-occurrence-core.js');
const Liturgy = require('../public/liturgy-order-core.js');

// MS-831 — setting a Sunday's liturgy from any door.
//
// The draft room, the Sunday's Event page and the Services planning view all
// write the same `services/{date}` fields the Order of Service writes and the
// booklet prints. These are the changes they write, and the reads they draw.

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

const helpers = (/** @type {any} */ change) => change.helpers;

// ── Which places a Sunday has ────────────────────────────────────────────────

test('one prayer place per prayer element somebody else prays in the Sunday\'s order', () => {
    const c = churchCatalog();
    assert.deepStrictEqual(Core.prayerElements({}, c.catalog), [
        { key: c.praise, name: 'Prayer of Praise' },
        { key: c.confession, name: 'Prayer of Confession' },
    ]);
});

test('no prayer item in the order, no prayer place', () => {
    // The Standard order has no prayer at all.
    assert.deepStrictEqual(Core.prayerElements({}, null), []);
    assert.deepStrictEqual(Core.prayerElements({ carriedBy: { prayerOfPraise: { id: 'p1', name: 'Ann' } } }), []);
});

test('every place, empty ones included, in booklet order, with who is in each', () => {
    const c = churchCatalog();
    const service = {
        serviceLeader: 'Mark', serviceLeaderId: 'p1',
        preacher: 'A Visitor', preacherId: null,
        musicHelpers: [{ name: 'Ann', id: 'p3' }, { name: 'Ben', id: 'p4' }],
        carriedBy: { [c.confession]: { id: 'p5', name: 'Cal' } },
    };
    const places = Core.liturgyPlaceList(service, c.catalog);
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

test('the place a planning-view cell edits, from its field', () => {
    assert.deepStrictEqual(Core.liturgyPlaceForField('preacher'), { roleSlug: 'preacher' });
    assert.deepStrictEqual(Core.liturgyPlaceForField('musicLeader'), { roleSlug: 'worship_leader' });
    assert.deepStrictEqual(Core.liturgyPlaceForField('musicHelpers.2'), { roleSlug: 'worship_helper', index: 2 });
    assert.deepStrictEqual(Core.liturgyPlaceForField('carriedBy.praise1'), { roleSlug: 'prayer', key: 'praise1' });
    assert.strictEqual(Core.liturgyPlaceForField('theme'), null);
    assert.strictEqual(Core.liturgyPlaceForField('musicHelpers.x'), null);
});

// ── The change each door writes ──────────────────────────────────────────────

test('a single Role writes its name beside its id, and clearing empties both', () => {
    assert.deepStrictEqual(
        Core.liturgyChange({}, { roleSlug: 'preacher' }, { id: 'p2', name: ' Dan ' }).fields,
        { preacher: 'Dan', preacherId: 'p2' });
    assert.deepStrictEqual(
        Core.liturgyChange({}, { roleSlug: 'worship_leader' }, { id: null, name: 'A Visitor' }).fields,
        { musicLeader: 'A Visitor', musicLeaderId: null });
    assert.deepStrictEqual(
        Core.liturgyChange({ serviceLeaderId: 'p1' }, { roleSlug: 'service_leader' }, null).fields,
        { serviceLeader: '', serviceLeaderId: null });
});

test('a Music Helper edit is who comes off and who goes on — never a position', () => {
    const service = { musicHelpers: [{ name: 'Ann', id: 'p3' }] };
    assert.deepStrictEqual(helpers(Core.liturgyChange(service, { roleSlug: 'worship_helper', index: 1 }, { id: 'p4', name: 'Ben' })),
        { add: [{ id: 'p4', name: 'Ben' }], remove: [] });
    assert.deepStrictEqual(helpers(Core.liturgyChange(service, { roleSlug: 'worship_helper', index: 0 }, { id: 'p4', name: 'Ben' })),
        { add: [{ id: 'p4', name: 'Ben' }], remove: [{ id: 'p3', name: 'Ann' }] });
    assert.deepStrictEqual(helpers(Core.liturgyChange(service, { roleSlug: 'worship_helper', index: 0 }, null)),
        { add: [], remove: [{ id: 'p3', name: 'Ann' }] });
    // Emptying the extra place that has nobody in it changes nothing.
    assert.strictEqual(Core.isEmptyChange(Core.liturgyChange(service, { roleSlug: 'worship_helper', index: 1 }, null)), true);
});

test('helper changes land on the list as it is stored, so somebody else\'s helper survives', () => {
    const mine = { musicHelpers: [{ name: 'Ann', id: 'p3' }] };
    const change = Core.liturgyChange(mine, { roleSlug: 'worship_helper', index: 0 }, { id: 'p4', name: 'Ben' });
    // Meanwhile somebody else added Cal and a typed-in visitor.
    const stored = { musicHelpers: [{ name: 'Ann', id: 'p3' }, { name: 'Cal', id: 'p5' }, { name: 'Visitor', id: null }] };
    assert.deepStrictEqual(Core.applyLiturgyChange(stored, change).musicHelpers,
        [{ id: 'p5', name: 'Cal' }, { id: null, name: 'Visitor' }, { id: 'p4', name: 'Ben' }]);
    // Nobody is a helper twice.
    const again = Core.liturgyChange({}, { roleSlug: 'worship_helper', index: 0 }, { id: 'p5', name: 'Cal' });
    assert.strictEqual(Core.applyLiturgyChange(stored, again).musicHelpers.length, 3);
    // An id-less helper is matched by name.
    const offVisitor = Core.liturgyChange(stored, { roleSlug: 'worship_helper', index: 2 }, null);
    assert.deepStrictEqual(Core.applyLiturgyChange(stored, offVisitor).musicHelpers.map((/** @type {any} */ h) => h.name), ['Ann', 'Cal']);
});

test('a prayer leader is one dotted path, so the other prayers survive the write', () => {
    assert.deepStrictEqual(
        Core.liturgyChange({}, { roleSlug: 'prayer', key: 'praise1' }, { id: 'p5', name: 'Cal' }).fields,
        { 'carriedBy.praise1': { id: 'p5', name: 'Cal' } });
    // Emptied: the leader slot comes off rather than standing blank (MS-808).
    assert.deepStrictEqual(
        Core.liturgyChange({}, { roleSlug: 'prayer', key: 'praise1' }, null).fields,
        { 'carriedBy.praise1': null });
    // No key, no place; not liturgy, nothing.
    assert.strictEqual(Core.isEmptyChange(Core.liturgyChange({}, { roleSlug: 'prayer' }, { id: 'p5', name: 'Cal' })), true);
    assert.strictEqual(Core.isEmptyChange(Core.liturgyChange({}, { roleSlug: 'sound_desk' }, { id: 'p5', name: 'Cal' })), true);
});

test('a change applied gives the Sunday the screen shows next, and leaves its input alone', () => {
    const service = { preacherId: 'p1', preacher: 'Old', carriedBy: { a: { id: 'p5', name: 'Cal' }, b: { id: 'p6', name: 'Dee' } } };
    const next = Core.applyLiturgyChange(service, {
        fields: { preacher: 'New', preacherId: 'p2', 'carriedBy.a': null, 'carriedBy.c': { id: 'p7', name: 'Eve' } },
        helpers: { add: [], remove: [] },
    });
    assert.deepStrictEqual(next, {
        preacherId: 'p2', preacher: 'New',
        carriedBy: { b: { id: 'p6', name: 'Dee' }, c: { id: 'p7', name: 'Eve' } },
    });
    assert.strictEqual(service.carriedBy.a.id, 'p5');
});

test('the change between two versions of a Sunday is only the liturgy that moved', () => {
    const before = {
        theme: 'Grace', preacher: 'Dan', preacherId: 'p2', serviceLeader: 'Mark', serviceLeaderId: 'p1',
        musicHelpers: [{ name: 'Ann', id: 'p3' }, { name: 'Ben', id: 'p4' }],
        carriedBy: { reading: { id: 'p9', name: 'Ida' }, a: { id: 'p5', name: 'Cal' } },
    };
    assert.strictEqual(Core.isEmptyChange(Core.liturgyChangeBetween(before, before)), true);
    const after = Object.assign({}, before, {
        theme: 'Changed elsewhere',
        preacher: '', preacherId: null,
        musicHelpers: [{ name: 'Ben', id: 'p4' }, { name: 'Eve', id: 'p7' }],
        carriedBy: { reading: { id: 'p9', name: 'Ida' }, b: { id: 'p6', name: 'Dee' } },
    });
    assert.deepStrictEqual(Core.liturgyChangeBetween(before, after), {
        fields: {
            preacher: '', preacherId: null,
            'carriedBy.a': null,
            'carriedBy.b': { id: 'p6', name: 'Dee' },
        },
        helpers: { add: [{ id: 'p7', name: 'Eve' }], remove: [{ id: 'p3', name: 'Ann' }] },
    });
    // A blank slot and no slot are the same nobody.
    assert.strictEqual(Core.isEmptyChange(Core.liturgyChangeBetween({ carriedBy: { a: { id: null, name: '' } } }, {})), true);
});

// ── The Warning, at a place ──────────────────────────────────────────────────

test('a place\'s Warning ignores the place being filled', () => {
    const service = { preacherId: 'p2', musicHelpers: [{ id: 'p4', name: 'Ben' }] };
    const roster = [{ personId: 'p9', roleSlug: 'sound_desk' }];
    assert.deepStrictEqual(Core.placeClashes({ personId: 'p2', place: { roleSlug: 'preacher' }, service, roster }), []);
    assert.deepStrictEqual(Core.placeClashes({ personId: 'p2', place: { roleSlug: 'worship_leader' }, service, roster }),
        [{ roleSlug: 'preacher', liturgical: true }]);
    assert.deepStrictEqual(Core.placeClashes({ personId: 'p4', place: { roleSlug: 'worship_helper', index: 0 }, service, roster }), []);
    assert.deepStrictEqual(Core.placeClashes({ personId: 'p9', place: { roleSlug: 'prayer', key: 'a' }, service, roster }),
        [{ roleSlug: 'sound_desk', liturgical: false }]);
});

test('who is in one place, and just the people of a Sunday\'s liturgy', () => {
    const service = {
        theme: 'Grace', guide: { big: true }, liturgy: { hymn1: { id: 'h1' } },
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
    assert.deepStrictEqual(Object.keys(Core.liturgyHoldersOf(service)).sort(),
        ['carriedBy', 'liturgyOrderId', 'musicHelpers', 'preacher', 'preacherId']);
});

// ── The write ────────────────────────────────────────────────────────────────

const Store = require('../public/events-store.js');

const FAKE_FIELD_VALUE = {
    serverTimestamp: () => 'NOW',
    delete: () => 'DELETE',
    increment: (/** @type {number} */ n) => ({ inc: n }),
};

// A Firestore that holds one service record and people's serve records, and
// runs a transaction the way the real one reads it: against what is stored.
function fakeDb(/** @type {any} */ service, /** @type {any} */ involvement) {
    /** @type {Array<any>} */
    const calls = [];
    const state = { service: service, involvement: involvement || [] };
    let autoId = 0;
    const serviceRef = {
        path: 'services/D',
    };
    const person = (/** @type {string} */ id) => ({
        path: 'people/' + id,
        collection: () => ({
            where(/** @type {string} */ f1, /** @type {string} */ _o1, /** @type {any} */ v1) {
                /** @type {Array<[string, any]>} */
                const filters = [[f1, v1]];
                const q = {
                    where(/** @type {string} */ f, /** @type {string} */ _o, /** @type {any} */ v) { filters.push([f, v]); return q; },
                    async get() {
                        const rows = state.involvement.filter((/** @type {any} */ r) => r.personId === id && filters.every(([f, v]) => (
                            f === 'metadata.prayer_type' ? (r.metadata || {}).prayer_type === v : r[f] === v)));
                        return { docs: rows.map((/** @type {any} */ r) => ({ ref: { path: 'inv/' + r.id, row: r } })) };
                    },
                };
                return q;
            },
            doc: () => ({ path: 'people/' + id + '/involvement/new' + (++autoId), personId: id }),
        }),
    });
    const db = {
        collection: (/** @type {string} */ name) => ({
            doc: (/** @type {string} */ id) => (name === 'services' ? Object.assign(serviceRef, { id: id }) : person(id)),
        }),
        async runTransaction(/** @type {any} */ fn) {
            await fn({
                get: async () => ({ exists: !!state.service, data: () => state.service }),
                update: (/** @type {any} */ _ref, /** @type {any} */ data) => calls.push({ op: 'update', data }),
                set: (/** @type {any} */ _ref, /** @type {any} */ data, /** @type {any} */ options) => calls.push({ op: 'set', data, options }),
            });
        },
        batch() {
            /** @type {Array<any>} */
            const ops = [];
            return {
                delete: (/** @type {any} */ ref) => ops.push(['delete', ref.path]),
                update: (/** @type {any} */ ref, /** @type {any} */ data) => ops.push(['update', ref.path, data]),
                set: (/** @type {any} */ ref, /** @type {any} */ data) => ops.push(['set', ref.personId, data.type, data.serviceDate, data.seriesId]),
                async commit() { calls.push({ op: 'batch', ops: ops }); },
            };
        },
    };
    return { db, calls };
}

const save = (/** @type {any} */ db, /** @type {string} */ date, /** @type {any} */ change) =>
    Store.saveLiturgy(db, date, change, { today: '2026-11-30', FieldValue: FAKE_FIELD_VALUE });

test('the write updates only the changed paths, takes a leader off with a delete, and helpers from the stored list', async () => {
    const stored = { preacherId: 'p1', musicHelpers: [{ id: 'p3', name: 'Ann' }, { id: 'p5', name: 'Cal' }] };
    const { db, calls } = fakeDb(stored);
    const change = {
        fields: { preacher: 'Dan', preacherId: 'p2', 'carriedBy.a': null },
        helpers: { add: [{ id: 'p4', name: 'Ben' }], remove: [{ id: 'p3', name: 'Ann' }] },
    };
    await save(db, '2026-12-06', change);
    assert.deepStrictEqual(calls[0], {
        op: 'update',
        data: {
            preacher: 'Dan', preacherId: 'p2', 'carriedBy.a': 'DELETE',
            involvementDeferred: true, updatedAt: 'NOW',
            musicHelpers: [{ id: 'p5', name: 'Cal' }, { id: 'p4', name: 'Ben' }],
        },
    });
});

test('single-field edits leave the helpers out of the write altogether', async () => {
    const { db, calls } = fakeDb({ musicHelpers: [{ id: 'p3', name: 'Ann' }] });
    await save(db, '2026-12-06', Core.liturgyChange({}, { roleSlug: 'preacher' }, { id: 'p2', name: 'Dan' }));
    assert.strictEqual('musicHelpers' in calls[0].data, false);
});

test('a Sunday with no document yet is created with the nested shape', async () => {
    const { db, calls } = fakeDb(null);
    await save(db, '2026-12-06', Core.liturgyChange({}, { roleSlug: 'prayer', key: 'a' }, { id: 'p5', name: 'Cal' }));
    assert.deepStrictEqual(calls[0], {
        op: 'set', options: { merge: true },
        data: { carriedBy: { a: { id: 'p5', name: 'Cal' } }, involvementDeferred: true, updatedAt: 'NOW' },
    });
});

test('a Sunday ahead loses any serve record already written for its old and new holders, and adds none', async () => {
    const { db, calls } = fakeDb({ preacherId: 'p1' }, [
        { id: 'r1', personId: 'p1', serviceDate: '2026-12-06', type: 'preacher' },
        { id: 'r2', personId: 'p1', serviceDate: '2026-11-29', type: 'preacher' },
    ]);
    await save(db, '2026-12-06', Core.liturgyChange({}, { roleSlug: 'preacher' }, { id: 'p2', name: 'Dan' }));
    assert.deepStrictEqual(calls[1], { op: 'batch', ops: [
        ['delete', 'inv/r1'],
        ['update', 'people/p1', { totalInvolvements: { inc: -1 } }],
    ] });
});

test('a Sunday that has passed moves the serve record from the old holder to the new', async () => {
    const { db, calls } = fakeDb({ preacherId: 'p1' }, [
        { id: 'r1', personId: 'p1', serviceDate: '2026-11-22', type: 'preacher' },
    ]);
    await save(db, '2026-11-22', Core.liturgyChange({}, { roleSlug: 'preacher' }, { id: 'p2', name: 'Dan' }));
    assert.strictEqual(calls[0].data.involvementDeferred, false);
    assert.deepStrictEqual(calls[1], { op: 'batch', ops: [
        ['delete', 'inv/r1'],
        ['update', 'people/p1', { totalInvolvements: { inc: -1 } }],
        ['set', 'p2', 'preacher', '2026-11-22', 'sunday_service'],
        ['update', 'people/p2', { totalInvolvements: { inc: 1 } }],
    ] });
});

test('an empty change writes nothing, and a missing today is refused', async () => {
    const { db, calls } = fakeDb({});
    assert.strictEqual(await save(db, '2026-12-06', Core.liturgyChange({}, { roleSlug: 'sound_desk' }, null)), null);
    assert.strictEqual(calls.length, 0);
    await assert.rejects(Store.saveLiturgy(db, '2026-12-06', Core.liturgyChange({}, { roleSlug: 'preacher' }, null), {}));
});
