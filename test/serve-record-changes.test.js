const { test } = require('node:test');
const assert = require('node:assert');

const Involvement = require('../public/service-involvement-core.js');
const Liturgy = require('../public/liturgy-order-core.js');

// MS-831 — what a save does to the serve records, stated once.
//
// These are the Order of Service's rules exactly as its save applied them
// before they moved here (service-builder.js save(), MS-160): every door
// that sets a Sunday's liturgy now asks this one function, so a Sunday's
// serve history is kept the same way whichever door changed it.

const changes = (/** @type {any} */ before, /** @type {any} */ after, /** @type {any} */ passed, /** @type {any} */ catalog) =>
    Involvement.serveRecordChanges(before, after, { passed: passed, catalog: catalog });

// ── A Sunday that has passed ─────────────────────────────────────────────────

test('passed: a single Role whose person changed moves the record from old to new', () => {
    const out = changes({ preacherId: 'p1' }, { preacherId: 'p2' }, true);
    assert.deepStrictEqual(out.remove, [{ personId: 'p1', type: 'preacher' }]);
    assert.deepStrictEqual(out.add, [{ personId: 'p2', type: 'preacher' }]);
    assert.strictEqual(out.deferred, false);
});

test('passed: an unchanged Role touches nothing, a cleared one only removes, a filled one only adds', () => {
    assert.deepStrictEqual(changes({ preacherId: 'p1' }, { preacherId: 'p1' }, true), { remove: [], add: [], deferred: false });
    assert.deepStrictEqual(changes({ serviceLeaderId: 'p1' }, {}, true).remove, [{ personId: 'p1', type: 'service_leader' }]);
    assert.deepStrictEqual(changes({}, { musicLeaderId: 'p3' }, true).add, [{ personId: 'p3', type: 'worship_leader' }]);
    // elements and other are serving too, as the Order of Service counted them.
    assert.deepStrictEqual(changes({ elementsId: 'a' }, { elementsId: 'b', otherId: 'c' }, true).add,
        [{ personId: 'b', type: 'elements' }, { personId: 'c', type: 'other' }]);
});

test('passed: Music Helpers as a set — position and duplicates do not matter, id-less names are nobody', () => {
    const out = changes(
        { musicHelpers: [{ id: 'p1' }, { id: 'p2' }, { name: 'Visitor' }] },
        { musicHelpers: [{ id: 'p2' }, { id: 'p3' }, { id: 'p3' }] }, true);
    assert.deepStrictEqual(out.remove, [{ personId: 'p1', type: 'worship_helper' }]);
    assert.deepStrictEqual(out.add, [{ personId: 'p3', type: 'worship_helper' }]);
});

test('passed: a prayer leader changes like a single Role, by prayer kind', () => {
    const out = changes(
        { carriedBy: { prayerOfPraise: { id: 'p1', name: 'A' } } },
        { carriedBy: { prayerOfPraise: { id: 'p2', name: 'B' }, prayerOfConfession: { id: 'p3', name: 'C' } } }, true);
    assert.deepStrictEqual(out.remove, [{ personId: 'p1', type: 'prayer', metadata: { prayer_type: 'praise' } }]);
    assert.deepStrictEqual(out.add, [
        { personId: 'p2', type: 'prayer', metadata: { prayer_type: 'praise' } },
        { personId: 'p3', type: 'prayer', metadata: { prayer_type: 'confession' } },
    ]);
});

test('a church\'s own prayer element counts when the catalog is given', () => {
    const made = Liturgy.placeKind(Liturgy.standardCatalog(), 'standard', 'prayer', 0, {
        name: 'Prayer of Confession', prayedByOther: true,
    });
    const key = made.element.id;
    const out = changes({}, { carriedBy: { [key]: { id: 'p4', name: 'D' } } }, true, made.catalog);
    assert.deepStrictEqual(out.add, [{ personId: 'p4', type: 'prayer', metadata: { prayer_type: 'confession' } }]);
});

// ── A Sunday still ahead ─────────────────────────────────────────────────────

test('ahead: nothing is written for a single Role, and old and new both lose any record for that Sunday', () => {
    const out = changes({ preacherId: 'p1', serviceLeaderId: 'p5' }, { preacherId: 'p2', serviceLeaderId: 'p5' }, false);
    assert.deepStrictEqual(out.add, []);
    assert.deepStrictEqual(out.remove, [
        { personId: 'p5', type: 'service_leader' },
        { personId: 'p1', type: 'preacher' },
        { personId: 'p2', type: 'preacher' },
    ]);
    assert.strictEqual(out.deferred, true);
});

test('ahead: every helper either side loses any record for that Sunday', () => {
    const out = changes({ musicHelpers: [{ id: 'p1' }, { id: 'p2' }] }, { musicHelpers: [{ id: 'p2' }, { id: 'p3' }] }, false);
    assert.deepStrictEqual(out.add, []);
    assert.deepStrictEqual(out.remove.map(r => r.personId), ['p1', 'p2', 'p3']);
});

test('ahead: prayer is synced as on a passed Sunday, as the Order of Service always has', () => {
    const out = changes({}, { carriedBy: { prayerOfPraise: { id: 'p2', name: 'B' } } }, false);
    assert.deepStrictEqual(out.add, [{ personId: 'p2', type: 'prayer', metadata: { prayer_type: 'praise' } }]);
});

// ── The Order of Service save is unchanged ───────────────────────────────────
//
// Its save used to compute these calls inline. That code is restated here,
// verbatim in its decisions, and run against the shared function over many
// Sundays: the same records are removed and added, so the Order of Service
// behaves exactly as it did before it started asking the shared function.

function oldOrderOfServiceCalls(/** @type {any} */ original, /** @type {any} */ current, /** @type {any} */ hasHappened, /** @type {any} */ catalog) {
    const calls = [];
    const remove = (/** @type {any} */ personId, /** @type {any} */ type, /** @type {any} */ metadata) => calls.push(['remove', personId, type, metadata ? metadata.prayer_type : null]);
    const addRec = (/** @type {any} */ personId, /** @type {any} */ type, /** @type {any} */ metadata) => calls.push(['add', personId, type, metadata ? metadata.prayer_type : null]);
    const roles = [
        { field: 'serviceLeaderId', role: 'service_leader' },
        { field: 'musicLeaderId', role: 'worship_leader' },
        { field: 'preacherId', role: 'preacher' },
        { field: 'elementsId', role: 'elements' },
        { field: 'otherId', role: 'other' },
    ];
    const ids = (/** @type {any} */ list) => new Set((Array.isArray(list) ? list : []).map(r => r && r.id).filter(Boolean));
    const syncPrayer = () => {
        const prayerRecords = (/** @type {any} */ doc) => Involvement.servingInvolvement(doc, catalog).filter(r => r.type === 'prayer');
        const oldList = prayerRecords(original);
        const newList = prayerRecords(current);
        ['praise', 'confession'].forEach(kind => {
            const oldId = (oldList.find(r => r.metadata && r.metadata.prayer_type === kind) || {}).personId || null;
            const newId = (newList.find(r => r.metadata && r.metadata.prayer_type === kind) || {}).personId || null;
            if (oldId === newId) return;
            if (oldId) remove(oldId, 'prayer', { prayer_type: kind });
            if (newId) addRec(newId, 'prayer', { prayer_type: kind });
        });
    };
    if (hasHappened) {
        roles.forEach(({ field, role }) => {
            const oldId = original[field] || null;
            const newId = current[field] || null;
            if (oldId !== newId) {
                if (oldId) remove(oldId, role);
                if (newId) addRec(newId, role);
            }
        });
        const o = ids(original.musicHelpers);
        const n = ids(current.musicHelpers);
        [...o].filter(id => !n.has(id)).forEach(id => remove(id, 'worship_helper'));
        [...n].filter(id => !o.has(id)).forEach(id => addRec(id, 'worship_helper'));
        syncPrayer();
    } else {
        roles.forEach(({ field, role }) => {
            const oldId = original[field] || null;
            const newId = current[field] || null;
            if (oldId) remove(oldId, role);
            if (newId && newId !== oldId) remove(newId, role);
        });
        new Set([...ids(original.musicHelpers), ...ids(current.musicHelpers)]).forEach(id => remove(id, 'worship_helper'));
        syncPrayer();
    }
    return calls.map(c => c.join('|')).sort();
}

test('the shared rules make exactly the calls the Order of Service save made', () => {
    const people = [null, 'p1', 'p2', 'p3'];
    let seed = 7;
    const pick = (/** @type {any} */ list) => { seed = (seed * 1103515245 + 12345) % 2147483648; return list[seed % list.length]; };
    const sunday = () => ({
        serviceLeaderId: pick(people), musicLeaderId: pick(people), preacherId: pick(people),
        elementsId: pick(people), otherId: pick(people),
        musicHelpers: [pick(people), pick(people)].map(id => ({ id: id, name: id ? 'N' + id : 'Typed' })),
        carriedBy: { prayerOfPraise: { id: pick(people), name: 'x' }, prayerOfConfession: { id: pick(people), name: 'y' } },
    });
    for (let i = 0; i < 400; i++) {
        const before = sunday();
        const after = sunday();
        const passed = i % 2 === 0;
        const shared = Involvement.serveRecordChanges(before, after, { passed: passed });
        const calls = shared.remove.map(r => ['remove', r.personId, r.type, r.metadata ? r.metadata.prayer_type : null])
            .concat(shared.add.map(r => ['add', r.personId, r.type, r.metadata ? r.metadata.prayer_type : null]))
            .map(c => c.join('|')).sort();
        assert.deepStrictEqual(calls, oldOrderOfServiceCalls(before, after, passed, null));
    }
});
