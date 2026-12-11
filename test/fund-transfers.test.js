const { test } = require('node:test');
const assert = require('node:assert/strict');

// MOS-25 — the daily job that writes repeating transfers as they fall due.
// Firestore is faked; the dates come from the real FundsCore.

const { writeDueTransfers } = require('../functions/fund-transfers.js');

/** @param {Record<string, *>} seed path → data @return {*} */
function fakeDb(seed) {
    /** @type {Record<string, *>} */
    const data = JSON.parse(JSON.stringify(seed));
    const ref = (/** @type {string} */ name, /** @type {string} */ id) => ({
        _key: name + '/' + id,
        id,
        get: async () => ({ id, exists: (name + '/' + id) in data, data: () => data[name + '/' + id] }),
    });
    return {
        _data: data,
        /** @param {string} name */
        collection(name) {
            return {
                doc: (/** @type {string} */ id) => ref(name, id),
                where: (/** @type {string} */ field, /** @type {string} */ _op, /** @type {*} */ value) => ({
                    get: async () => ({
                        docs: Object.keys(data)
                            .filter((k) => k.startsWith(name + '/') && data[k][field] === value)
                            .map((k) => ({ id: k.slice(name.length + 1), data: () => data[k] })),
                    }),
                }),
            };
        },
        /** @param {(tx: *) => Promise<*>} body */
        async runTransaction(body) {
            return body({
                get: (/** @type {*} */ r) => r.get(),
                set: (/** @type {*} */ r, /** @type {*} */ v) => { data[r._key] = JSON.parse(JSON.stringify(v)); },
                update: (/** @type {*} */ r, /** @type {*} */ v) => { Object.assign(data[r._key], v); },
            });
        },
    };
}

const REPEATING = {
    from: 'general', to: 'f-save', cents: 100000, note: 'Monthly savings',
    rule: { day: 1, months: null }, start: '2027-01-01', end: null, active: true, writtenThrough: null,
};

const transfersIn = (/** @type {*} */ db) => Object.keys(db._data).filter((k) => k.startsWith('finance_transfers/')).sort();

test('writes each transfer that has fallen due, and remembers how far it got', async () => {
    const db = fakeDb({ 'finance_repeating_transfers/s1': REPEATING });
    const n = await writeDueTransfers(db, '2027-03-15');
    assert.equal(n, 3);
    assert.deepEqual(transfersIn(db), [
        'finance_transfers/s1_2027-01-01', 'finance_transfers/s1_2027-02-01', 'finance_transfers/s1_2027-03-01',
    ]);
    const { enteredAt, ...written } = db._data['finance_transfers/s1_2027-02-01'];
    assert.deepEqual(written, {
        from: 'general', to: 'f-save', cents: 100000, date: '2027-02-01', note: 'Monthly savings',
        repeatingId: 's1', enteredBy: 'repeating transfer',
    });
    assert.equal(typeof enteredAt, 'number', 'the same shape as a transfer the treasurer typed');
    assert.equal(db._data['finance_repeating_transfers/s1'].writtenThrough, '2027-03-15');
});

test('running it twice for the same day writes one transfer', async () => {
    const db = fakeDb({ 'finance_repeating_transfers/s1': Object.assign({}, REPEATING, { start: '2027-03-01' }) });
    await writeDueTransfers(db, '2027-03-01');
    await writeDueTransfers(db, '2027-03-01');
    assert.deepEqual(transfersIn(db), ['finance_transfers/s1_2027-03-01']);
});

test('even when the repeating transfer\'s progress was not saved, the same day writes the same transfer', async () => {
    const db = fakeDb({ 'finance_repeating_transfers/s1': Object.assign({}, REPEATING, { start: '2027-03-01' }) });
    await writeDueTransfers(db, '2027-03-01');
    db._data['finance_repeating_transfers/s1'].writtenThrough = null;
    await writeDueTransfers(db, '2027-03-01');
    assert.deepEqual(transfersIn(db), ['finance_transfers/s1_2027-03-01']);
});

test('a transfer the treasurer took back is not written again', async () => {
    const db = fakeDb({ 'finance_repeating_transfers/s1': REPEATING });
    await writeDueTransfers(db, '2027-02-01');
    delete db._data['finance_transfers/s1_2027-01-01'];
    await writeDueTransfers(db, '2027-02-02');
    assert.deepEqual(transfersIn(db), ['finance_transfers/s1_2027-02-01']);
});

test('a stopped repeating writes nothing', async () => {
    const db = fakeDb({ 'finance_repeating_transfers/s1': Object.assign({}, REPEATING, { active: false }) });
    assert.equal(await writeDueTransfers(db, '2027-03-15'), 0);
    assert.deepEqual(transfersIn(db), []);
});

test('a long-missed repeating catches up a few hundred at a time', async () => {
    const db = fakeDb({ 'finance_repeating_transfers/s1': Object.assign({}, REPEATING, { start: '1990-01-01' }) });
    const first = await writeDueTransfers(db, '2027-03-15');
    assert.ok(first > 0 && first <= 400, 'one transaction stays under Firestore\'s write limit');
    while (await writeDueTransfers(db, '2027-03-15'));
    assert.equal(transfersIn(db).length, (2027 - 1990) * 12 + 3);
});
