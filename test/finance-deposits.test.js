const {test} = require('node:test');
const assert = require('node:assert/strict');

// MOS-29 — the Deposit matching callable, `financeLinkDeposit`.
//
// Linking checks and cash to a Bank deposit, unlinking them, and adding an
// Adjustment each happen in one transaction that also settles the deposit:
// Explained or not, the difference, and its split by budget line (which the
// QuickBooks write-back sends). An item belongs to one deposit only, even
// with two people clicking at once. Firestore is faked; every name is made up.

const {financeLinkDeposit} = require('../functions/finance-deposits.js');
const {financeEntry} = require('../functions/finance-ledger.js');
const {fakeDb} = require('./fixtures/fake-firestore.js');

const TREASURER = {accountLevelId: 'level_custom_finance', permissions: {'core.sign_in': true, 'finance.full': true}};
const ELDER = {accountLevelId: 'level_custom_reports', permissions: {'core.sign_in': true, 'finance.reports': true}};
const AUTH = {uid: 'u1'};

/** @param {object} r */
const gift = (r) => Object.assign({
    date: '2027-01-10', receivedDate: '2027-01-10', direction: 'in', source: 'check', kind: 'gift',
    giverId: 'gAda', who: 'Ada Lindqvist', lineId: 'l6100', lineByHand: false, fundId: 'general',
    grossCents: 10000, feeCents: 0, netCents: 10000, depositId: null, needsLook: false, imported: false,
    check: {number: '101', date: '2027-01-08'},
}, r);

/** @param {Record<string, *>} [extra] */
function church(extra) {
    return fakeDb(Object.assign({
        'users/u1': TREASURER,
        'users/u2': ELDER,
        'users/u3': TREASURER,
        'finance_settings/main': {memberLineId: 'l6100', outsideLineId: 'l6290'},
        'finance_lines/l6000': {number: 6000, name: 'Giving', parentId: null, kind: 'revenue', retired: false},
        'finance_lines/l6100': {number: 6100, name: 'Member Giving', parentId: 'l6000', kind: 'revenue', retired: false},
        'finance_lines/l6290': {number: 6290, name: 'Outside Giving', parentId: 'l6000', kind: 'revenue', retired: false},
        'finance_ledger/qb_Deposit_12': {date: '2027-01-12', kind: 'deposit', source: 'quickbooks', direction: 'in',
            who: 'Checking', grossCents: 76000, netCents: 76000, feeCents: 0, lineId: null, fundId: 'general',
            needsLook: false, status: 'unexplained', differenceCents: 76000, qbTxn: 'Deposit:12',
            quickbooks: {entity: 'Deposit', id: '12', lines: []}},
        'finance_ledger/qb_Deposit_13': {date: '2027-01-13', kind: 'deposit', source: 'quickbooks', direction: 'in',
            who: 'Checking', grossCents: 20000, netCents: 20000, feeCents: 0, lineId: null, fundId: 'general',
            needsLook: false, status: 'unexplained', differenceCents: 20000, qbTxn: 'Deposit:13',
            quickbooks: {entity: 'Deposit', id: '13', lines: []}},
        'finance_ledger/a': gift({grossCents: 20000, netCents: 20000}),
        'finance_ledger/b': gift({grossCents: 50000, netCents: 50000, giverId: 'gHarbor', who: 'Harbor Fellowship', lineId: 'l6290'}),
        'finance_ledger/c': gift({source: 'cash', giverId: null, who: 'Anonymous', grossCents: 6000, netCents: 6000, check: null}),
        'finance_ledger/old': gift({grossCents: 5000, netCents: 5000, imported: true}),
        'finance_ledger/spend': {date: '2027-01-09', kind: 'spending', source: 'quickbooks', direction: 'out', grossCents: 4218, lineId: 'l6100'},
    }, extra || {}));
}

/** @param {*} db @param {object} data @param {*} [auth] */
const call = (db, data, auth) => financeLinkDeposit(db, auth || AUTH, data);
/** @param {*} db @param {string} id */
const row = (db, id) => db.store.get('finance_ledger/' + id);

test('only finance.full may call it', async () => {
    const db = church();
    await assert.rejects(financeLinkDeposit(db, null, {action: 'link'}), {code: 'unauthenticated'});
    await assert.rejects(call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['a']}, {uid: 'u2'}), {code: 'permission-denied'});
    await assert.rejects(call(db, {action: 'dance'}), {code: 'invalid-argument'});
});

test('link: three items that add up make the deposit Explained, split by budget line', async () => {
    const db = church();
    const reply = await call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['a', 'b', 'c']});
    assert.equal(reply.status, 'explained');
    for (const id of ['a', 'b', 'c']) assert.equal(row(db, id).depositId, 'qb_Deposit_12');
    const d = row(db, 'qb_Deposit_12');
    assert.equal(d.status, 'explained');
    assert.equal(d.differenceCents, 0);
    assert.equal(d.giftCount, 3);
    assert.deepEqual(d.split, [{lineId: 'l6100', cents: 26000}, {lineId: 'l6290', cents: 50000}]);
    assert.equal(d.updatedBy, 'u1');
});

test('link: one cent short stays Not explained, with the difference', async () => {
    const db = church({'finance_ledger/a': gift({grossCents: 19999, netCents: 19999})});
    const reply = await call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['a', 'b', 'c']});
    assert.equal(reply.status, 'unexplained');
    assert.equal(row(db, 'qb_Deposit_12').differenceCents, 1);
    assert.equal(row(db, 'qb_Deposit_12').split, null);
});

test('link: more can be added to a deposit that already has some', async () => {
    const db = church();
    await call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['a']});
    assert.equal(row(db, 'qb_Deposit_12').differenceCents, 56000);
    await call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['b', 'c']});
    assert.equal(row(db, 'qb_Deposit_12').status, 'explained');
});

test('link: refuses what is not a check or cash gift waiting, and a row that is not a deposit', async () => {
    const db = church();
    await assert.rejects(call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['old']}), {code: 'failed-precondition'});
    await assert.rejects(call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['spend']}), {code: 'failed-precondition'});
    await assert.rejects(call(db, {action: 'link', depositId: 'a', itemIds: ['b']}), {code: 'failed-precondition'});
    await assert.rejects(call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: []}), {code: 'invalid-argument'});
    await assert.rejects(call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['gone']}), {code: 'not-found'});
    assert.equal(row(db, 'b').depositId, null, 'nothing was half-linked');
});

test('link: an item already in another deposit is refused', async () => {
    const db = church();
    await call(db, {action: 'link', depositId: 'qb_Deposit_13', itemIds: ['a']});
    await assert.rejects(call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['a', 'b']}), {code: 'failed-precondition'});
    assert.equal(row(db, 'a').depositId, 'qb_Deposit_13');
    assert.equal(row(db, 'b').depositId, null);
});

test('link: two people linking the same check to two deposits at once: one wins, the other is told', async () => {
    const db = church();
    const results = await Promise.allSettled([
        call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['a']}),
        call(db, {action: 'link', depositId: 'qb_Deposit_13', itemIds: ['a']}, {uid: 'u3'}),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const lost = /** @type {PromiseRejectedResult} */ (results.find((r) => r.status === 'rejected'));
    assert.equal(lost.reason.code, 'failed-precondition');
    const won = row(db, 'a').depositId;
    const other = won === 'qb_Deposit_12' ? 'qb_Deposit_13' : 'qb_Deposit_12';
    assert.equal(row(db, won).giftCount, 1);
    assert.equal(row(db, other).giftCount, undefined, 'the loser never counted it');
});

test('link: a deposit deleted in QuickBooks takes no more', async () => {
    const db = church();
    db.store.get('finance_ledger/qb_Deposit_12').quickbooks.deleted = true;
    await assert.rejects(call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['a']}), {code: 'failed-precondition'});
});

test('unlink: items go back to Undeposited and the deposit is Not explained again', async () => {
    const db = church();
    await call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['a', 'b', 'c']});
    const reply = await call(db, {action: 'unlink', depositId: 'qb_Deposit_12', itemIds: ['c']});
    assert.equal(reply.status, 'unexplained');
    assert.equal(row(db, 'c').depositId, null);
    assert.equal(row(db, 'a').depositId, 'qb_Deposit_12');
    assert.equal(row(db, 'qb_Deposit_12').differenceCents, 6000);
    assert.equal(row(db, 'qb_Deposit_12').split, null);
});

test('unlink with no items unlinks everything and deletes its adjustments', async () => {
    const db = church();
    await call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['a', 'b']});
    const adj = await call(db, {action: 'adjust', depositId: 'qb_Deposit_12', cents: 6000, lineId: 'l6100', note: 'Loose cash, no envelope'});
    assert.equal(row(db, 'qb_Deposit_12').status, 'explained');
    await call(db, {action: 'unlink', depositId: 'qb_Deposit_12'});
    assert.equal(row(db, 'a').depositId, null);
    assert.equal(row(db, 'b').depositId, null);
    assert.equal(row(db, adj.id), undefined);
    assert.equal(row(db, 'qb_Deposit_12').giftCount, 0);
    assert.equal(row(db, 'qb_Deposit_12').differenceCents, 76000);
});

test('adjust: an Adjustment with a note makes the difference zero and the deposit Explained', async () => {
    const db = church({'finance_ledger/a': gift({grossCents: 19999, netCents: 19999})});
    await call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['a', 'b', 'c']});
    const reply = await call(db, {action: 'adjust', depositId: 'qb_Deposit_12', cents: 1, lineId: 'l6100', note: 'Bank rounded up a cent'});
    assert.equal(reply.status, 'explained');
    const adj = row(db, reply.id);
    assert.equal(adj.kind, 'adjustment');
    assert.equal(adj.note, 'Bank rounded up a cent');
    assert.equal(adj.depositId, 'qb_Deposit_12');
    assert.equal(adj.createdBy, 'u1');
    assert.deepEqual(row(db, 'qb_Deposit_12').split, [{lineId: 'l6100', cents: 26000}, {lineId: 'l6290', cents: 50000}]);
});

test('adjust: refuses no note, no amount, or a line with lines under it', async () => {
    const db = church();
    await assert.rejects(call(db, {action: 'adjust', depositId: 'qb_Deposit_12', cents: 100, lineId: 'l6100', note: ' '}), {code: 'invalid-argument'});
    await assert.rejects(call(db, {action: 'adjust', depositId: 'qb_Deposit_12', cents: 0, lineId: 'l6100', note: 'x'}), {code: 'invalid-argument'});
    await assert.rejects(call(db, {action: 'adjust', depositId: 'qb_Deposit_12', cents: 100, lineId: 'l6000', note: 'x'}), {code: 'invalid-argument'});
});

test('a deposited gift moved to another line changes the deposit\'s split', async () => {
    const db = church();
    await call(db, {action: 'link', depositId: 'qb_Deposit_12', itemIds: ['a', 'b', 'c']});
    await financeEntry(db, AUTH, {action: 'label', id: 'a', lineId: 'l6290'}, '2027-01-15');
    assert.deepEqual(row(db, 'qb_Deposit_12').split, [{lineId: 'l6100', cents: 6000}, {lineId: 'l6290', cents: 70000}]);
});

test('an Adjustment can be relabelled but not fixed or deleted as a check would be', async () => {
    const db = church();
    const reply = await call(db, {action: 'adjust', depositId: 'qb_Deposit_13', cents: 20000, lineId: 'l6100', note: 'Transfer in'});
    await assert.rejects(financeEntry(db, AUTH, {action: 'remove', id: reply.id}, '2027-01-15'), {code: 'failed-precondition'});
});
