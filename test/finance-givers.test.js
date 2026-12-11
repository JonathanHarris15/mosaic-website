const {test} = require('node:test');
const assert = require('node:assert/strict');

// MOS-26 — the giver callable and "member on a date" on the server.
//
// Membership Changes live in the Pastoral Record, which only elders read; a
// treasurer is often not an elder. So the server reads them and the giver
// core decides. Firestore is faked; the core is the real one. Every name is
// made up.

const {financeGiver, wasMemberOn} = require('../functions/finance-givers.js');

/** A stamp that answers toMillis/toDate like a Firestore Timestamp. @param {string} iso */
function stamp(iso) {
    const d = new Date(iso);
    return {toMillis: () => d.getTime(), toDate: () => d};
}

/**
 * A fake Firestore over a flat map of paths, enough for the callable: doc
 * get/set/update, collection get, where('==') get, and batches.
 * @param {Record<string, *>} docs path -> data
 */
function fakeDb(docs) {
    const store = new Map(Object.entries(docs).map(([k, v]) => [k, JSON.parse(JSON.stringify(v, (key, val) => val))]));
    // Restore stamps (JSON drops their functions).
    for (const [k, v] of Object.entries(docs)) if (v && v.createdAt) store.get(k).createdAt = v.createdAt;
    let n = 0;
    /** @type {Array<*>} */
    const writes = [];
    /** @param {string} path */
    function docRef(path) {
        return {
            id: path.split('/').pop(),
            path,
            get: async () => snap(path),
            /** @param {string} name */
            collection: (name) => colRef(path + '/' + name),
        };
    }
    /** @param {string} path */
    function snap(path) {
        const data = store.get(path);
        return {id: path.split('/').pop(), ref: docRef(path), exists: data !== undefined, data: () => data, get: (/** @type {string} */ f) => data && data[f]};
    }
    /** @param {string} path @param {Array<[string, *]>} filters */
    function query(path, filters) {
        return {
            where: (/** @type {string} */ f, /** @type {string} */ op, /** @type {*} */ v) => query(path, filters.concat([[f, v]])),
            get: async () => {
                const depth = path.split('/').length + 1;
                const docsHere = [...store.keys()]
                    .filter((k) => k.startsWith(path + '/') && k.split('/').length === depth)
                    .filter((k) => filters.every(([f, v]) => store.get(k)[f] === v))
                    .map(snap);
                return {docs: docsHere, size: docsHere.length, forEach: (/** @type {Function} */ fn) => docsHere.forEach((d) => fn(d))};
            },
        };
    }
    /** @param {string} path */
    function colRef(path) {
        return Object.assign(query(path, []), {
            doc: (/** @type {string} */ id) => docRef(path + '/' + (id || ('auto' + (++n)))),
        });
    }
    const db = {
        store,
        writes,
        collection: colRef,
        /** @param {Function} fn */
        async runTransaction(fn) {
            /** @type {Array<*>} */
            const ops = [];
            const tx = {
                get: (/** @type {*} */ x) => x.get(),
                set: (/** @type {*} */ ref, /** @type {*} */ data) => ops.push(['set', ref.path, data]),
                update: (/** @type {*} */ ref, /** @type {*} */ data) => ops.push(['update', ref.path, data]),
            };
            const out = await fn(tx);
            for (const [kind, path, data] of ops) {
                writes.push([kind, path]);
                store.set(path, kind === 'set' ? Object.assign({}, data) : Object.assign({}, store.get(path), data));
            }
            return out;
        },
        batch() {
            /** @type {Array<*>} */
            const ops = [];
            return {
                set: (/** @type {*} */ ref, /** @type {*} */ data) => ops.push(['set', ref.path, data]),
                update: (/** @type {*} */ ref, /** @type {*} */ data) => ops.push(['update', ref.path, data]),
                commit: async () => {
                    for (const [kind, path, data] of ops) {
                        writes.push([kind, path]);
                        store.set(path, kind === 'set' ? Object.assign({}, data) : Object.assign({}, store.get(path), data));
                    }
                },
            };
        },
    };
    return db;
}

const TREASURER = {accountLevelId: 'level_custom_finance', permissions: {'core.sign_in': true, 'finance.full': true}};
const ELDER = {accountLevelId: 'level_custom_reports', permissions: {'core.sign_in': true, 'finance.reports': true}};

const LINES = {
    'finance_lines/l6100': {number: 6100, name: 'Membership Giving', parentId: null, kind: 'revenue', retired: false},
    'finance_lines/l6200': {number: 6200, name: 'Outside Giving', parentId: null, kind: 'revenue', retired: false},
    'finance_lines/l6210': {number: 6210, name: 'Partner Church', parentId: 'l6200', kind: 'revenue', retired: false},
    'finance_lines/l6290': {number: 6290, name: 'Other Outside', parentId: 'l6200', kind: 'revenue', retired: false},
};

/** @param {Record<string, *>} [extra] */
function church(extra) {
    return fakeDb(Object.assign({
        'users/u1': TREASURER,
        'users/u2': ELDER,
        'finance_settings/main': {fyStartMonth: 1, memberLineId: 'l6100', outsideLineId: 'l6290'},
        // Ada became a Member on Mar 1, 2027 (church time).
        'people/pAda': {name: 'Ada Lindqvist', membership: {stage: 'member', inactive: false}, contact: {email: 'ada@example.org'}},
        'people/pAda/shepherding_activity/a1': {kind: 'membership_change', previousStage: 'prospective_member', newStage: 'member', previousInactive: false, newInactive: false, createdAt: stamp('2027-03-01T16:00:00Z')},
        'people/pAda/shepherding_activity/a2': {kind: 'note', createdAt: stamp('2027-01-01T16:00:00Z')},
        // Cy moved to Moving Membership, then was marked Inactive.
        'people/pCy': {name: 'Cy Moreau', membership: {stage: 'moving_membership', inactive: true}},
        'people/pCy/shepherding_activity/c1': {kind: 'membership_change', previousStage: 'member', newStage: 'moving_membership', previousInactive: false, newInactive: false, createdAt: stamp('2027-02-01T16:00:00Z')},
        'people/pCy/shepherding_activity/c2': {kind: 'membership_change', previousStage: 'moving_membership', newStage: 'moving_membership', previousInactive: false, newInactive: true, createdAt: stamp('2027-06-01T16:00:00Z')},
        // Dee has no change on file and is a Member now.
        'people/pDee': {name: 'Dee Varga', membership: {stage: 'member', inactive: false}},
        'finance_givers/g1': {kind: 'person', name: 'Ada Lindqvist', email: 'ada@example.org', address: '', personIds: [], outsideLineId: 'l6210', needsLook: true, mergedInto: null},
        'finance_givers/g2': {kind: 'organization', name: 'Harbor Fellowship', email: '', address: '9 Pier Rd', personIds: [], outsideLineId: 'l6210', needsLook: false, mergedInto: null},
        'finance_ledger/x1': {giverId: 'g1', who: 'Ada Lindqvist', kind: 'gift', date: '2027-02-20', lineId: 'l6210', lineReason: 'Needs a look'},
        'finance_ledger/x2': {giverId: 'g1', who: 'Ada Lindqvist', kind: 'gift', date: '2027-03-20', lineId: 'l6210', lineReason: 'Needs a look'},
        'finance_ledger/x9': {giverId: 'g1', who: 'Ada Lindqvist', kind: 'adjustment', date: '2027-03-21', lineId: null, lineReason: ''},
        'finance_ledger/x3': {giverId: 'g2', who: 'Harbor Fellowship', kind: 'gift', date: '2027-04-01', lineId: 'l6210', lineReason: 'Not linked to anyone in People'},
    }, LINES, extra || {}));
}

const AUTH = {uid: 'u1'};

// ── Member on a date ──────────────────────────────────────────────────────

test('wasMemberOn: before and on the day of joining, from the Membership Change', async () => {
    const db = church();
    assert.equal(await wasMemberOn(db, 'pAda', '2027-02-28'), false);
    assert.equal(await wasMemberOn(db, 'pAda', '2027-03-01'), true);
});

test('wasMemberOn: a change late in the evening counts on that church day, not the next UTC one', async () => {
    const db = church({
        'people/pEd': {name: 'Ed', membership: {stage: 'member', inactive: false}},
        'people/pEd/shepherding_activity/e1': {kind: 'membership_change', previousStage: 'visitor', newStage: 'member', previousInactive: false, newInactive: false, createdAt: stamp('2027-04-01T03:30:00Z')},
    });
    assert.equal(await wasMemberOn(db, 'pEd', '2027-03-31'), true);
});

test('wasMemberOn: Moving Membership counts, Inactive does not', async () => {
    const db = church();
    assert.equal(await wasMemberOn(db, 'pCy', '2027-03-01'), true);
    assert.equal(await wasMemberOn(db, 'pCy', '2027-06-01'), false);
});

test('wasMemberOn: no change on file falls back to the current stage; an unknown Person is not a member', async () => {
    const db = church();
    assert.equal(await wasMemberOn(db, 'pDee', '2020-01-01'), true);
    assert.equal(await wasMemberOn(db, 'nobody', '2027-01-01'), false);
});

// ── The door ──────────────────────────────────────────────────────────────

test('only finance.full may call it', async () => {
    const db = church();
    await assert.rejects(financeGiver(db, null, {action: 'save'}), {code: 'unauthenticated'});
    await assert.rejects(financeGiver(db, {uid: 'u2'}, {action: 'save'}), {code: 'permission-denied'});
    await assert.rejects(financeGiver(db, AUTH, {action: 'dance'}), {code: 'invalid-argument'});
});

// ── Saving ────────────────────────────────────────────────────────────────

test('save: a new couple linked to two People is created', async () => {
    const db = church();
    const reply = await financeGiver(db, AUTH, {action: 'save', giver: {kind: 'couple', name: 'Dee & Cy Varga', email: '', address: '', personIds: ['pDee', 'pCy'], outsideLineId: null}});
    const saved = db.store.get('finance_givers/' + reply.id);
    assert.deepEqual(saved.personIds, ['pDee', 'pCy']);
    assert.equal(saved.needsLook, false);
    assert.equal(saved.mergedInto, null);
    assert.equal(reply.refiled, 0);
});

test('save: a refusal comes back in plain words', async () => {
    const db = church();
    await assert.rejects(financeGiver(db, AUTH, {action: 'save', giver: {kind: 'person', name: ' ', personIds: []}}), {code: 'invalid-argument', message: /needs a name/});
    await assert.rejects(financeGiver(db, AUTH, {action: 'save', giver: {kind: 'person', name: 'X', personIds: [], outsideLineId: 'l6200'}}), {message: /revenue line with nothing under it/});
});

test('save: confirming a giver and linking it to Ada re-files its gifts by each one\'s date', async () => {
    const db = church();
    const reply = await financeGiver(db, AUTH, {action: 'save', giver: {id: 'g1', kind: 'person', name: 'Ada Lindqvist', email: 'ada@example.org', address: '', personIds: ['pAda'], outsideLineId: 'l6210', needsLook: false}});
    assert.equal(reply.refiled, 2);
    assert.equal(db.store.get('finance_ledger/x1').lineId, 'l6210');
    assert.equal(db.store.get('finance_ledger/x2').lineId, 'l6100');
    assert.equal(db.store.get('finance_ledger/x2').lineReason, 'Ada Lindqvist was a Member on Mar 20, 2027');
});

test('save: a link to someone not in People is refused, a made-up id most of all', async () => {
    const db = church();
    for (const id of ['nobody', '"><img src=x>']) {
        await assert.rejects(financeGiver(db, AUTH, {action: 'save', giver: {kind: 'person', name: 'X', personIds: [id]}}), {code: 'invalid-argument', message: /no longer in People/});
    }
});

test('save: changing only a name re-files nothing', async () => {
    const db = church();
    const reply = await financeGiver(db, AUTH, {action: 'save', giver: {id: 'g2', kind: 'organization', name: 'Harbor Fellowship Church', email: '', address: '9 Pier Rd', personIds: [], outsideLineId: 'l6210', needsLook: false}});
    assert.equal(reply.refiled, 0);
    assert.equal(db.store.get('finance_givers/g2').name, 'Harbor Fellowship Church');
});

test('save: a merged giver cannot be edited', async () => {
    const db = church({'finance_givers/g3': {kind: 'person', name: 'Old', personIds: [], needsLook: false, mergedInto: 'g2'}});
    await assert.rejects(financeGiver(db, AUTH, {action: 'save', giver: {id: 'g3', kind: 'person', name: 'Old', personIds: []}}), {code: 'failed-precondition'});
});

test('a membership change on its own changes no gift', async () => {
    const db = church();
    await financeGiver(db, AUTH, {action: 'save', giver: {id: 'g1', kind: 'person', name: 'Ada Lindqvist', email: 'ada@example.org', address: '', personIds: ['pAda'], outsideLineId: 'l6210', needsLook: false}});
    const before = JSON.stringify([...db.store.entries()].filter(([k]) => k.startsWith('finance_ledger/')));
    db.store.set('people/pAda', {name: 'Ada Lindqvist', membership: {stage: 'previous_member', inactive: false}});
    db.store.set('people/pAda/shepherding_activity/a3', {kind: 'membership_change', previousStage: 'member', newStage: 'previous_member', createdAt: stamp('2027-03-10T16:00:00Z')});
    assert.equal(JSON.stringify([...db.store.entries()].filter(([k]) => k.startsWith('finance_ledger/'))), before);
});

// ── Moving and merging ────────────────────────────────────────────────────

test('moveGift: the gift goes to the other giver and its line is decided again', async () => {
    const db = church({'finance_givers/g4': {kind: 'person', name: 'Dee Varga', email: '', address: '', personIds: ['pDee'], outsideLineId: null, needsLook: false, mergedInto: null}});
    const reply = await financeGiver(db, AUTH, {action: 'moveGift', giftId: 'x3', toGiverId: 'g4'});
    const row = db.store.get('finance_ledger/x3');
    assert.deepEqual([row.giverId, row.who, row.lineId], ['g4', 'Dee Varga', 'l6100']);
    assert.equal(reply.lineId, 'l6100');
});

test('moveGift: to a merged giver lands on its survivor; a missing gift is refused', async () => {
    const db = church({'finance_givers/g3': {kind: 'person', name: 'Old', personIds: [], needsLook: false, mergedInto: 'g2'}});
    await financeGiver(db, AUTH, {action: 'moveGift', giftId: 'x1', toGiverId: 'g3'});
    assert.equal(db.store.get('finance_ledger/x1').giverId, 'g2');
    await assert.rejects(financeGiver(db, AUTH, {action: 'moveGift', giftId: 'nope', toGiverId: 'g2'}), {code: 'not-found'});
});

test('merge: every gift moves to the survivor, re-filed, and the merged giver points at it', async () => {
    const db = church({'finance_givers/g4': {kind: 'person', name: 'Ada L.', email: '', address: '', personIds: ['pAda'], outsideLineId: null, needsLook: false, mergedInto: null}});
    const reply = await financeGiver(db, AUTH, {action: 'merge', fromId: 'g1', intoId: 'g4'});
    assert.equal(reply.moved, 2);
    assert.equal(db.store.get('finance_givers/g1').mergedInto, 'g4');
    assert.deepEqual(db.store.get('finance_givers/g4').email, 'ada@example.org');
    assert.deepEqual(['x1', 'x2'].map((id) => db.store.get('finance_ledger/' + id).giverId), ['g4', 'g4']);
    assert.deepEqual(['x1', 'x2'].map((id) => db.store.get('finance_ledger/' + id).lineId), ['l6290', 'l6100']);
    await assert.rejects(financeGiver(db, AUTH, {action: 'merge', fromId: 'g1', intoId: 'g4'}), {code: 'failed-precondition'});
});
