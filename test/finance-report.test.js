const {test} = require('node:test');
const assert = require('node:assert/strict');

// MOS-33 — the report door and publishing. Staff (finance.reports and up)
// build the Budget report as Live totals for any range through `financeReport`; the treasurer
// publishes a frozen copy; members read published copies only, through
// `publishedReports`. Firestore is faked; the report is the real ReportCore
// over invented books (test/fixtures/report-books.js).

const {financeReport, publishedReports} = require('../functions/finance-report.js');
const {fakeDb} = require('./fixtures/fake-firestore.js');
const Books = require('./fixtures/report-books.js');

/** @param {string[]} keys */
function account(keys) {
    /** @type {Record<string, boolean>} */
    const permissions = {'core.sign_in': true};
    for (const k of keys) permissions[k] = true;
    return {accountLevelId: 'level_custom', permissions};
}

const TODAY = '2026-11-02';
const NOW = new Date('2026-11-02T15:00:00Z');
const Q3 = {start: '2026-07-01', end: '2026-09-30'};

function church() {
    /** @type {Record<string, *>} */
    const docs = {
        'users/treasurer': account(['finance.full']),
        'users/elder': account(['finance.reports', 'finance.member_report']),
        'users/member': account(['finance.member_report']),
        'users/viewer': account([]),
        'finance_settings/main': {fyStartMonth: 1, churchName: 'Harbor Hill Church'},
        'finance_settings/quickbooks': {state: 'connected', postedThrough: '2026-10-28'},
        'finance_budgets/2026': Books.BUDGET_2026,
    };
    for (const l of Books.LINES) {
        const {id, ...rest} = l;
        docs['finance_lines/' + id] = rest;
    }
    for (const r of Books.ROWS) {
        const {id, ...rest} = r;
        docs['finance_ledger/' + id] = Object.assign({who: 'Someone Real', giverId: 'g1'}, rest);
    }
    for (const f of Books.FUNDS) {
        const {id, ...rest} = f;
        docs['finance_funds/' + id] = rest;
    }
    Books.TRANSFERS.forEach((t, i) => { docs['finance_transfers/t' + i] = t; });
    Books.BANK.forEach((b, i) => { docs['finance_bank_balances/b' + i] = b; });
    return fakeDb(docs);
}

/** @param {*} db @param {string} uid @param {*} data */
const report = (db, uid, data) => financeReport(db, {uid}, data, TODAY, NOW);
/** @param {*} db @param {string} uid @param {*} [data] */
const published = (db, uid, data) => publishedReports(db, {uid}, data || {});

test('Live totals: finance.reports and up, never a member', async () => {
    const db = church();
    await assert.rejects(financeReport(db, null, {range: Q3}, TODAY, NOW), {code: 'unauthenticated'});
    await assert.rejects(report(db, 'member', {range: Q3}), {code: 'permission-denied'});
    await assert.rejects(report(db, 'viewer', {range: Q3}), {code: 'permission-denied'});
    const reply = await report(db, 'elder', {range: Q3});
    assert.equal(reply.model.label, 'FY2026 Q3');
    assert.equal(reply.model.expenses.total.period.actual, 1997000);
    assert.equal(reply.startMonth, 1);
    assert.deepEqual(reply.years, [2026]);
    assert.equal(reply.postedThrough, '2026-10-28');
    assert.equal(reply.model.postedThrough, '2026-10-28', 'printed on the report too');
    assert.equal(reply.churchName, 'Harbor Hill Church');
    assert.equal(reply.published, null);
});

test('an elder sees no names: nothing a giver typed or is called leaves the door', async () => {
    const reply = await report(church(), 'elder', {range: Q3});
    assert.doesNotMatch(JSON.stringify(reply), /Someone Real|giverId|g1/);
});

test('no range asked for: the last quarter that has ended', async () => {
    const reply = await report(church(), 'elder', {});
    assert.deepEqual(reply.model.range, Q3);
});

test('refuses a range that is not one', async () => {
    const db = church();
    await assert.rejects(report(db, 'treasurer', {range: {start: '2026-09-30', end: '2026-07-01'}}), {code: 'invalid-argument'});
    await assert.rejects(report(db, 'treasurer', {range: {start: 'soon'}}), {code: 'invalid-argument'});
    await assert.rejects(report(db, 'treasurer', {action: 'dance', range: Q3}), {code: 'invalid-argument'});
});

test('only the treasurer publishes, and members then read it', async () => {
    const db = church();
    await assert.rejects(report(db, 'elder', {action: 'publish', range: Q3}), {code: 'permission-denied'});
    assert.deepEqual((await published(db, 'member')).reports, []);
    const done = await report(db, 'treasurer', {action: 'publish', range: Q3});
    assert.equal(done.label, 'FY2026 Q3');
    const doc = db.store.get('finance_published_reports/' + done.id);
    assert.equal(doc.publishedBy, 'treasurer');
    assert.equal(doc.publishedAt, NOW.toISOString());
    assert.equal(doc.superseded, false);
    const read = await published(db, 'member');
    assert.deepEqual(read.reports.map((/** @type {*} */ r) => r.label), ['FY2026 Q3']);
    assert.equal(read.report.id, done.id);
    assert.equal(read.report.churchName, 'Harbor Hill Church');
    assert.equal(read.report.model.postedThrough, '2026-10-28', 'frozen with the copy');
    assert.equal(read.report.model.expenses.total.period.actual, 1997000);
});

test('members read the Member view only; staff keep Full detail', async () => {
    const db = church();
    await report(db, 'treasurer', {action: 'publish', range: Q3});
    const member = await published(db, 'member');
    for (const r of member.report.model.expenses.rows) assert.deepEqual(r.children, []);
    const elder = await published(db, 'elder');
    assert.ok(elder.report.model.expenses.rows[1].children.length > 0);
});

test('later changes never alter the published copy, and staff are told it changed', async () => {
    const db = church();
    const done = await report(db, 'treasurer', {action: 'publish', range: Q3});
    let live = await report(db, 'treasurer', {range: Q3});
    assert.deepEqual(live.published, {id: done.id, publishedAt: NOW.toISOString(), changed: false});

    db.store.set('finance_ledger/late', {date: '2026-09-15', direction: 'out', source: 'quickbooks', kind: 'spending',
        lineId: 'l2120', fundId: 'general', grossCents: 5000, feeCents: 0, netCents: 5000});
    const member = await published(db, 'member');
    assert.equal(member.report.model.expenses.total.period.actual, 1997000, 'frozen');
    live = await report(db, 'treasurer', {range: Q3});
    assert.equal(live.model.expenses.total.period.actual, 2002000);
    assert.equal(live.published.changed, true);
});

test('staff are told where every published period stands, whichever one they look at', async () => {
    const db = church();
    const Q2 = {start: '2026-04-01', end: '2026-06-30'};
    await report(db, 'treasurer', {action: 'publish', range: Q2});
    await report(db, 'treasurer', {action: 'publish', range: Q3});
    db.store.set('finance_ledger/late', {date: '2026-09-15', direction: 'out', source: 'quickbooks', kind: 'spending',
        lineId: 'l2120', fundId: 'general', grossCents: 5000, feeCents: 0, netCents: 5000});
    const live = await report(db, 'elder', {range: {start: '2026-01-01', end: '2026-03-31'}});
    assert.equal(live.today, TODAY);
    assert.equal(live.published, null);
    assert.deepEqual(live.reports.map((/** @type {*} */ r) => [r.label, r.changed]), [['FY2026 Q3', true], ['FY2026 Q2', false]]);
    assert.ok(!('model' in live.reports[0]));
});

test('republishing replaces what members read and keeps the old copy for staff', async () => {
    const db = church();
    const first = await report(db, 'treasurer', {action: 'publish', range: Q3});
    db.store.set('finance_ledger/late', {date: '2026-09-15', direction: 'out', source: 'quickbooks', kind: 'spending',
        lineId: 'l2120', fundId: 'general', grossCents: 5000, feeCents: 0, netCents: 5000});
    const second = await financeReport(db, {uid: 'treasurer'}, {action: 'publish', range: Q3}, TODAY, new Date('2026-11-03T15:00:00Z'));
    assert.equal(db.store.get('finance_published_reports/' + first.id).superseded, true);
    const member = await published(db, 'member');
    assert.deepEqual(member.reports.map((/** @type {*} */ r) => r.id), [second.id]);
    assert.equal(member.report.model.expenses.total.period.actual, 2002000);
    await assert.rejects(published(db, 'member', {id: first.id}), {code: 'not-found'});
    const staff = await published(db, 'elder', {id: first.id});
    assert.equal(staff.report.model.expenses.total.period.actual, 1997000);
    assert.equal(staff.report.superseded, true);
});

test('published reports are listed newest range first', async () => {
    const db = church();
    await report(db, 'treasurer', {action: 'publish', range: {start: '2026-04-01', end: '2026-06-30'}});
    await report(db, 'treasurer', {action: 'publish', range: Q3});
    const read = await published(db, 'member');
    assert.deepEqual(read.reports.map((/** @type {*} */ r) => r.label), ['FY2026 Q3', 'FY2026 Q2']);
    assert.equal(read.report.label, 'FY2026 Q3');
    const q2 = await published(db, 'member', {id: read.reports[1].id});
    assert.equal(q2.report.label, 'FY2026 Q2');
});

test('published reports: any finance key, never a viewer', async () => {
    const db = church();
    await assert.rejects(published(db, 'viewer'), {code: 'permission-denied'});
    await assert.rejects(publishedReports(db, null, {}), {code: 'unauthenticated'});
    assert.deepEqual(await published(db, 'treasurer'), {reports: [], report: null});
});
