const {test} = require('node:test');
const assert = require('node:assert/strict');

// MOS-36 — the read-only door to Scheduled payments (ADR 0087). An elder
// holding `finance.reports` reads the payments and their paid or skipped
// marks through this callable, because every finance_* collection is closed to
// them. Pay links, notes and which Ledger row paid a date stay behind the door.
// Payees and amounts are invented.

const {financeScheduled} = require('../functions/finance-scheduled.js');

/** @param {string} id @param {*} data */
const snap = (id, data) => ({id, exists: data !== undefined, data: () => data});

/** @param {Record<string, Record<string, *>>} docs */
function fakeDb(docs) {
    return {
        /** @param {string} name */
        collection(name) {
            const rows = docs[name] || {};
            return {
                doc: (/** @type {string} */ id) => ({get: async () => snap(id, rows[id])}),
                get: async () => ({docs: Object.keys(rows).map((id) => snap(id, rows[id]))}),
            };
        },
    };
}

/** @param {string[]} keys */
function withKeys(keys) {
    /** @type {Record<string, boolean>} */
    const permissions = {};
    for (const k of keys) permissions[k] = true;
    return {accountLevelId: 'level_custom_finance', permissions};
}

/** @param {*} user */
const church = (user) => fakeDb({
    users: {u1: user},
    finance_scheduled: {
        s1: {payee: 'Faraway Mission', vendorKey: 'faraway mission', cents: 25000, lineId: 'l-missions',
            rule: {day: 1}, method: 'link', payLink: 'https://give.example.org/acct-0042', note: 'Account 0042',
            start: '2026-01-01', end: null},
    },
    finance_scheduled_marks: {
        's1_2026-12-01': {scheduledId: 's1', date: '2026-12-01', state: 'paid', by: 'quickbooks', rowId: 'qb_Purchase_7_1'},
    },
});

test('an elder reads the payments and their marks', async () => {
    const reply = await financeScheduled(church(withKeys(['finance.reports'])), {uid: 'u1'});
    assert.deepEqual(reply, {
        scheduled: [{id: 's1', payee: 'Faraway Mission', vendorKey: 'faraway mission', cents: 25000,
            lineId: 'l-missions', rule: {day: 1}, method: 'link', payLink: '', note: '', start: '2026-01-01', end: null}],
        marks: [{id: 's1_2026-12-01', scheduledId: 's1', date: '2026-12-01', state: 'paid', by: 'quickbooks'}],
    });
});

test('no pay link, note or Ledger row leaves the door', async () => {
    const text = JSON.stringify(await financeScheduled(church(withKeys(['finance.reports'])), {uid: 'u1'}));
    assert.ok(!text.includes('0042'));
    assert.ok(!text.includes('qb_Purchase'));
});

test('a member, a member-report reader, and a signed-out caller are refused', async () => {
    await assert.rejects(financeScheduled(church({accountLevelId: 'member'}), {uid: 'u1'}), {code: 'permission-denied'});
    await assert.rejects(financeScheduled(church(withKeys(['finance.member_report'])), {uid: 'u1'}), {code: 'permission-denied'});
    await assert.rejects(financeScheduled(church({}), null), {code: 'unauthenticated'});
});
