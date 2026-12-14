const { test } = require('node:test');
const assert = require('node:assert/strict');

// MOS-36 — after each QuickBooks sync, charges that pay a Scheduled payment
// mark its date paid and link the Ledger row. Firestore is faked; the matching
// comes from the real ScheduledCore. Payees and amounts are invented.

const { matchScheduled } = require('../functions/scheduled-match.js');

/** @param {Record<string, *>} seed path → data @return {*} */
function fakeDb(seed) {
    /** @type {Record<string, *>} */
    const data = JSON.parse(JSON.stringify(seed));
    const all = (/** @type {string} */ name) => Object.keys(data).filter((k) => k.startsWith(name + '/'))
        .map((k) => ({ id: k.slice(name.length + 1), data: () => data[k] }));
    return {
        _data: data,
        /** @param {string} name */
        collection(name) {
            return {
                doc: (/** @type {string} */ id) => ({ _key: name + '/' + id }),
                get: async () => ({ docs: all(name) }),
                where: (/** @type {string} */ field, /** @type {string} */ _op, /** @type {*} */ value) => ({
                    get: async () => ({ docs: all(name).filter((d) => d.data()[field] === value) }),
                }),
            };
        },
        batch() {
            /** @type {Array<() => void>} */
            const ops = [];
            return {
                set: (/** @type {*} */ r, /** @type {*} */ v) => ops.push(() => { data[r._key] = JSON.parse(JSON.stringify(v)); }),
                commit: async () => ops.forEach((op) => op()),
            };
        },
    };
}

const MISSION = {
    payee: 'Faraway Mission', vendorKey: 'faraway mission', cents: 25000, lineId: 'l-missions',
    rule: { day: 1 }, method: 'link', payLink: '', note: '', start: '2026-01-01', end: null,
};

/** @param {string} date @param {Partial<*>} [more] */
const row = (date, more) => Object.assign({
    date, kind: 'spending', direction: 'out', source: 'quickbooks', who: 'Faraway Mission', netCents: 25000, lineId: 'l-missions',
}, more || {});

test('a matching charge marks the date paid and links the row', async () => {
    const db = fakeDb({
        'finance_scheduled/s1': MISSION,
        'finance_ledger/qb_Purchase_7_1': row('2026-12-03'),
        'finance_ledger/qb_Purchase_8_1': row('2026-12-04', { who: 'Corner Bakery' }),
    });
    const written = await matchScheduled(db, '2026-12-11');
    assert.equal(written, 1);
    assert.deepEqual(db._data['finance_scheduled_marks/s1_2026-12-01'], {
        scheduledId: 's1', date: '2026-12-01', state: 'paid', by: 'quickbooks', rowId: 'qb_Purchase_7_1',
    });
});

test('a second run writes nothing new', async () => {
    const db = fakeDb({ 'finance_scheduled/s1': MISSION, 'finance_ledger/qb_Purchase_7_1': row('2026-12-03') });
    await matchScheduled(db, '2026-12-11');
    assert.equal(await matchScheduled(db, '2026-12-11'), 0);
});

test('a date the treasurer skipped stays skipped', async () => {
    const skipped = { scheduledId: 's1', date: '2026-12-01', state: 'skipped', by: 'hand' };
    const db = fakeDb({
        'finance_scheduled/s1': MISSION,
        'finance_scheduled_marks/s1_2026-12-01': skipped,
        'finance_ledger/qb_Purchase_7_1': row('2026-12-03'),
    });
    assert.equal(await matchScheduled(db, '2026-12-11'), 0);
    assert.deepEqual(db._data['finance_scheduled_marks/s1_2026-12-01'], skipped);
});

test('with nothing scheduled it reads no Ledger at all', async () => {
    const db = fakeDb({});
    db.collection = ((orig) => (/** @type {string} */ name) => {
        if (name === 'finance_ledger') throw new Error('read the ledger');
        return orig(name);
    })(db.collection);
    assert.equal(await matchScheduled(db, '2026-12-11'), 0);
});
