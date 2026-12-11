const {test} = require('node:test');
const assert = require('node:assert/strict');

// MOS-27 — the Checks & cash callable, `financeEntry`.
//
// A check's budget line depends on whether anyone linked to its giver was a
// Member on the day it came in, which only the server can read. So every
// write to the Ledger comes through here: the server decides the line with
// the real GiverCore and LedgerCore, and rules keep clients from writing
// finance_ledger at all. Firestore is faked. Every name is made up.

const {financeEntry} = require('../functions/finance-ledger.js');
const {fakeDb, stamp} = require('./fixtures/fake-firestore.js');

const TREASURER = {accountLevelId: 'level_custom_finance', permissions: {'core.sign_in': true, 'finance.full': true}};
const ELDER = {accountLevelId: 'level_custom_reports', permissions: {'core.sign_in': true, 'finance.reports': true}};
const AUTH = {uid: 'u1'};
const TODAY = '2027-01-15';

/** @param {Record<string, *>} [extra] */
function church(extra) {
    return fakeDb(Object.assign({
        'users/u1': TREASURER,
        'users/u2': ELDER,
        'finance_settings/main': {fyStartMonth: 1, memberLineId: 'l6100', outsideLineId: 'l6290'},
        'finance_lines/l3100': {number: 3100, name: 'Hospitality', parentId: null, kind: 'spending', retired: false},
        'finance_lines/l6000': {number: 6000, name: 'Giving', parentId: null, kind: 'revenue', retired: false},
        'finance_lines/l6100': {number: 6100, name: 'Member Giving', parentId: 'l6000', kind: 'revenue', retired: false},
        'finance_lines/l6290': {number: 6290, name: 'Outside Giving', parentId: 'l6000', kind: 'revenue', retired: false},
        'finance_funds/fund-benev': {name: 'Member Benevolence', startingBalanceCents: 0, startDate: '2027-01-01', closed: false},
        'finance_funds/fund-roof': {name: 'Roof', startingBalanceCents: 0, startDate: '2027-01-01', closed: true},
        // Ada became a Member on Jan 9, 2027 (church time).
        'people/pAda': {name: 'Ada Lindqvist', membership: {stage: 'member', inactive: false}},
        'people/pAda/shepherding_activity/a1': {kind: 'membership_change', previousStage: 'prospective_member', newStage: 'member', previousInactive: false, newInactive: false, createdAt: stamp('2027-01-09T16:00:00Z')},
        'finance_givers/gAda': {kind: 'person', name: 'Ada Lindqvist', email: '', address: '', personIds: ['pAda'], outsideLineId: null, needsLook: false, mergedInto: null},
        'finance_givers/gOld': {kind: 'person', name: 'A. Lindqvist', email: '', address: '', personIds: [], outsideLineId: null, needsLook: false, mergedInto: 'gAda'},
        'finance_givers/gHarbor': {kind: 'organization', name: 'Harbor Fellowship', email: '', address: '', personIds: [], outsideLineId: null, needsLook: false, mergedInto: null},
    }, extra || {}));
}

const CHECK = {source: 'check', giverId: 'gAda', grossCents: 20000, checkNumber: '2214', checkDate: '2027-01-08', receivedDate: '2027-01-10', fundId: 'fund-benev'};

/** @param {*} db @param {object} data */
const call = (db, data) => financeEntry(db, AUTH, data, TODAY);

test('only finance.full may call it', async () => {
    const db = church();
    await assert.rejects(financeEntry(db, null, {action: 'add'}, TODAY), {code: 'unauthenticated'});
    await assert.rejects(financeEntry(db, {uid: 'u2'}, {action: 'add', entry: CHECK}, TODAY), {code: 'permission-denied'});
    await assert.rejects(call(db, {action: 'dance'}), {code: 'invalid-argument'});
});

test('add: a check lands on the line the giver rule gives, with the reason, and every detail kept', async () => {
    const db = church();
    const reply = await call(db, {action: 'add', entry: CHECK});
    assert.equal(reply.lineId, 'l6100');
    assert.equal(reply.lineReason, 'Ada Lindqvist was a Member on Jan 10, 2027');
    const row = db.store.get('finance_ledger/' + reply.id);
    assert.equal(row.giverId, 'gAda');
    assert.equal(row.who, 'Ada Lindqvist');
    assert.equal(row.grossCents, 20000);
    assert.deepEqual(row.check, {number: '2214', date: '2027-01-08'});
    assert.equal(row.receivedDate, '2027-01-10');
    assert.equal(row.date, '2027-01-10');
    assert.equal(row.fundId, 'fund-benev');
    assert.equal(row.depositId, null);
    assert.equal(row.createdBy, 'u1');
});

test('add: the received date decides, not the check date', async () => {
    const db = church();
    const reply = await call(db, {action: 'add', entry: Object.assign({}, CHECK, {checkDate: '2027-01-02', receivedDate: '2027-01-08'})});
    assert.equal(reply.lineId, 'l6290', 'Ada was not yet a Member on Jan 8');
});

test('add: a gift for a merged giver goes to the one it was merged into', async () => {
    const db = church();
    const reply = await call(db, {action: 'add', entry: Object.assign({}, CHECK, {giverId: 'gOld'})});
    assert.equal(db.store.get('finance_ledger/' + reply.id).giverId, 'gAda');
});

test('add: a check without a giver, a check number or dates is refused in plain words', async () => {
    const db = church();
    await assert.rejects(call(db, {action: 'add', entry: Object.assign({}, CHECK, {giverId: null})}), {code: 'invalid-argument', message: /needs a giver/});
    await assert.rejects(call(db, {action: 'add', entry: Object.assign({}, CHECK, {checkNumber: ''})}), {message: /check number/});
    await assert.rejects(call(db, {action: 'add', entry: Object.assign({}, CHECK, {checkDate: null})}), {message: /date written on the check/});
    await assert.rejects(call(db, {action: 'add', entry: Object.assign({}, CHECK, {receivedDate: ''})}), {message: /day it came in/});
    await assert.rejects(call(db, {action: 'add', entry: Object.assign({}, CHECK, {giverId: 'nobody'})}), {code: 'not-found'});
    assert.equal(db.writes.length, 0);
});

test('preview: a check with no giver is refused, not filed as anonymous cash', async () => {
    const db = church();
    await assert.rejects(call(db, {action: 'preview', entry: {source: 'check', giverId: null, receivedDate: '2027-01-10'}}),
        {code: 'invalid-argument'});
});

test('edit: a line changed by hand is kept when the fix names no line', async () => {
    const db = church();
    const {id} = await call(db, {action: 'add', entry: CHECK});
    await call(db, {action: 'label', id, lineId: 'l6290'});
    const reply = await call(db, {action: 'edit', id, entry: Object.assign({}, CHECK, {grossCents: 21000})});
    const row = db.store.get('finance_ledger/' + id);
    assert.equal(reply.lineId, 'l6290');
    assert.equal(row.lineByHand, true);
    assert.equal(row.grossCents, 21000);
});

test('add: a closed fund or a heading line is refused', async () => {
    const db = church();
    await assert.rejects(call(db, {action: 'add', entry: Object.assign({}, CHECK, {fundId: 'fund-roof'})}), {message: /closed/});
    await assert.rejects(call(db, {action: 'add', entry: Object.assign({}, CHECK, {lineId: 'l6000'})}), {message: /nothing under it/});
});

test('add: cash with no giver lands on the Member gifts line, unless another is picked', async () => {
    const db = church();
    const cash = {source: 'cash', giverId: null, grossCents: 6000, receivedDate: '2027-01-10', fundId: 'general'};
    const a = await call(db, {action: 'add', entry: cash});
    assert.equal(a.lineId, 'l6100');
    assert.equal(db.store.get('finance_ledger/' + a.id).who, 'Anonymous');
    const b = await call(db, {action: 'add', entry: Object.assign({}, cash, {lineId: 'l6290'})});
    assert.equal(b.lineId, 'l6290');
    assert.equal(db.store.get('finance_ledger/' + b.id).lineByHand, true);
});

test('preview: says where a gift would land, and writes nothing', async () => {
    const db = church();
    const answer = await call(db, {action: 'preview', entry: {source: 'check', giverId: 'gAda', receivedDate: '2027-01-10'}});
    assert.deepEqual(answer, {lineId: 'l6100', lineReason: 'Ada Lindqvist was a Member on Jan 10, 2027'});
    const cash = await call(db, {action: 'preview', entry: {source: 'cash', giverId: null, receivedDate: '2027-01-10'}});
    assert.equal(cash.lineId, 'l6100');
    assert.equal(db.writes.length, 0);
});

test('edit: an undeposited check is fixed and its line decided again', async () => {
    const db = church();
    const {id} = await call(db, {action: 'add', entry: CHECK});
    const reply = await call(db, {action: 'edit', id, entry: Object.assign({}, CHECK, {giverId: 'gHarbor', grossCents: 25000})});
    const row = db.store.get('finance_ledger/' + id);
    assert.equal(row.grossCents, 25000);
    assert.equal(row.who, 'Harbor Fellowship');
    assert.equal(reply.lineId, 'l6290');
    assert.equal(row.createdBy, 'u1', 'who first entered it is kept');
});

test('edit and remove: a check linked to a deposit can\'t, until unlinked', async () => {
    const db = church();
    const {id} = await call(db, {action: 'add', entry: CHECK});
    db.store.get('finance_ledger/' + id).depositId = 'qb_Deposit_9';
    await assert.rejects(call(db, {action: 'edit', id, entry: CHECK}), {code: 'failed-precondition', message: /Unlink it first/});
    await assert.rejects(call(db, {action: 'remove', id}), {code: 'failed-precondition'});
    assert.ok(db.store.has('finance_ledger/' + id));
});

test('remove: an undeposited entry is deleted; a QuickBooks row never is', async () => {
    const db = church({
        'finance_ledger/qb_Purchase_1_1': {date: '2027-01-08', direction: 'out', source: 'quickbooks', kind: 'spending', lineId: 'l3100', fundId: 'general', grossCents: 4218, netCents: 4218, depositId: null},
    });
    const {id} = await call(db, {action: 'add', entry: CHECK});
    await call(db, {action: 'remove', id});
    assert.equal(db.store.has('finance_ledger/' + id), false);
    await assert.rejects(call(db, {action: 'remove', id: 'qb_Purchase_1_1'}), {code: 'failed-precondition'});
    await assert.rejects(call(db, {action: 'remove', id: 'gone'}), {code: 'not-found'});
});

test('label: changing a QuickBooks row\'s line marks it changed by hand, so it is written back', async () => {
    const db = church({
        'finance_ledger/qb_Purchase_1_1': {date: '2027-01-08', direction: 'out', source: 'quickbooks', kind: 'spending', lineId: null, needsLook: true, lineByHand: false, fundId: 'general', grossCents: 4218, netCents: 4218, depositId: null},
    });
    await call(db, {action: 'label', id: 'qb_Purchase_1_1', lineId: 'l3100', fundId: 'fund-benev'});
    const row = db.store.get('finance_ledger/qb_Purchase_1_1');
    assert.equal(row.lineId, 'l3100');
    assert.equal(row.lineByHand, true);
    assert.equal(row.needsLook, false);
    assert.equal(row.fundId, 'fund-benev');
    assert.equal(row.updatedBy, 'u1');
});

test('label: a deposit has no line or fund; a bad line or fund is refused', async () => {
    const db = church({
        'finance_ledger/qb_Deposit_9': {date: '2027-01-12', direction: 'in', source: 'quickbooks', kind: 'deposit', lineId: null, fundId: 'general', grossCents: 26000, netCents: 26000},
        'finance_ledger/x1': {date: '2027-01-10', direction: 'in', source: 'check', kind: 'gift', lineId: 'l6100', fundId: 'general', grossCents: 100, netCents: 100, depositId: 'qb_Deposit_9'},
    });
    await assert.rejects(call(db, {action: 'label', id: 'qb_Deposit_9', lineId: 'l6100'}), {code: 'failed-precondition'});
    await assert.rejects(call(db, {action: 'label', id: 'x1', lineId: 'l6000'}), {code: 'invalid-argument'});
    await assert.rejects(call(db, {action: 'label', id: 'x1', fundId: 'fund-roof'}), {code: 'invalid-argument'});
    await call(db, {action: 'label', id: 'x1', fundId: 'fund-benev'});
    assert.equal(db.store.get('finance_ledger/x1').fundId, 'fund-benev', 'a linked gift may still change fund');
});
