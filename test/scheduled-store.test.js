const { test } = require('node:test');
const assert = require('node:assert/strict');

// MOS-36 — the Scheduled payments section's writes. Firestore is faked; the
// checks are the real ScheduledCore's. Payees are invented.

const Store = require('../public/scheduled-store.js');

function fakeDb() {
    /** @type {Record<string, *>} */
    const data = {};
    let n = 0;
    return {
        _data: data,
        /** @param {string} name */
        collection(name) {
            const doc = (/** @type {string} */ id) => ({
                id,
                set: async (/** @type {*} */ v) => { data[name + '/' + id] = v; },
                update: async (/** @type {*} */ v) => { Object.assign(data[name + '/' + id], v); },
                delete: async () => { delete data[name + '/' + id]; },
            });
            return {
                doc: (/** @type {string} */ id) => doc(id || 'new' + (++n)),
                where: (/** @type {string} */ field, /** @type {string} */ _op, /** @type {*} */ value) => ({
                    limit: () => ({
                        get: async () => ({ empty: !Object.keys(data).some((k) => k.startsWith(name + '/') && data[k][field] === value) }),
                    }),
                }),
            };
        },
    };
}

const EDIT = {
    payee: '  Faraway Mission Inc. ', cents: 25000, lineId: 'l-missions', rule: { day: 1, months: [9, 3] },
    method: 'link', payLink: 'https://give.example.org', note: '', start: '2027-01-01',
};

test('saving keeps the vendor key with the payee, and the months in order', async () => {
    const db = fakeDb();
    const saved = await Store.saveScheduled(db, EDIT);
    assert.equal(saved.payee, 'Faraway Mission Inc.');
    assert.equal(saved.vendorKey, 'faraway mission');
    assert.deepEqual(saved.rule, { day: 1, months: [3, 9] });
    assert.equal(db._data['finance_scheduled/' + saved.id].end, null);
});

test('a refusal is in the treasurer\'s words and writes nothing', async () => {
    const db = fakeDb();
    await assert.rejects(Store.saveScheduled(db, Object.assign({}, EDIT, { lineId: '' })), /budget line/);
    assert.deepEqual(db._data, {});
});

test('stopping gives it a last date of today, never before it started', async () => {
    const db = fakeDb();
    const saved = await Store.saveScheduled(db, EDIT);
    await Store.stopScheduled(db, saved, '2027-02-10');
    assert.equal(db._data['finance_scheduled/' + saved.id].end, '2027-02-10');
    const later = await Store.saveScheduled(db, Object.assign({}, EDIT, { start: '2027-06-01' }));
    await Store.stopScheduled(db, later, '2027-02-10');
    assert.equal(db._data['finance_scheduled/' + later.id].end, '2027-06-01');
});

test('only a payment with no marks can be deleted', async () => {
    const db = fakeDb();
    const saved = await Store.saveScheduled(db, EDIT);
    await Store.markByHand(db, saved.id, '2027-01-01', 'paid', 'u-treasurer');
    await assert.rejects(Store.removeScheduled(db, saved.id), /Stop it instead/);
    await Store.clearMark(db, saved.id + '_2027-01-01');
    await Store.removeScheduled(db, saved.id);
    assert.equal(db._data['finance_scheduled/' + saved.id], undefined);
});

test('a hand mark is keyed by the payment and the date', async () => {
    const db = fakeDb();
    await Store.markByHand(db, 's1', '2027-01-01', 'skipped', 'u-treasurer');
    const m = db._data['finance_scheduled_marks/s1_2027-01-01'];
    assert.deepEqual([m.scheduledId, m.date, m.state, m.by, m.markedBy], ['s1', '2027-01-01', 'skipped', 'hand', 'u-treasurer']);
});
