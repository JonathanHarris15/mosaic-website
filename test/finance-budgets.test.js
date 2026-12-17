const {test} = require('node:test');
const assert = require('node:assert/strict');

// The published budget door (ADR 0089): what a member reads of the church's
// budget. Firestore is faked; what is open to members is the real BudgetCore.

const {publishedBudgets} = require('../functions/finance-budgets.js');
const {fakeDb} = require('./fixtures/fake-firestore.js');
const Books = require('./fixtures/report-books.js');

/** @param {string} key */
const account = (key) => ({accountLevelId: 'level_custom', permissions: {'core.sign_in': true, [key]: true}});
const PUBLISHED = {publishedAt: '2026-01-02T15:00:00.000Z', publishedBy: 'treasurer'};

/** @param {Record<string, *>} budgets paths to add */
function church(budgets) {
    /** @type {Record<string, *>} */
    const docs = Object.assign({
        'users/member': account('finance.member_report'),
        'users/viewer': {accountLevelId: 'level_custom', permissions: {'core.sign_in': true}},
        'finance_settings/main': {fyStartMonth: 1},
    }, budgets);
    for (const {id, ...rest} of Books.LINES) docs['finance_lines/' + id] = rest;
    return fakeDb(docs);
}
/** @param {*} db @param {string} uid @param {*} [data] */
const read = (db, uid, data) => publishedBudgets(db, {uid}, data || {}, '2026-11-02');

test('only a finance reader gets in', async () => {
    const db = church({});
    await assert.rejects(publishedBudgets(db, null, {}, '2026-11-02'), {code: 'unauthenticated'});
    await assert.rejects(read(db, 'viewer'), {code: 'permission-denied'});
    await assert.rejects(read(db, 'member', {year: 'soon'}), {code: 'invalid-argument'});
});

test('a draft, and a budget nobody has published, are not there at all', async () => {
    const db = church({
        'finance_budgets/2026': Books.BUDGET_2026,
        'finance_budget_drafts/2027': Object.assign({}, Books.BUDGET_2026, {year: 2027, added: [], changes: {}}),
    });
    const reply = await read(db, 'member', {year: 2027});
    assert.deepEqual(reply, {years: [], year: null, range: null, publishedAt: null, budget: null});
});

test('closed lines never leave the door, not even by name', async () => {
    const db = church({'finance_budgets/2026': Object.assign({}, Books.BUDGET_2026, PUBLISHED, {membersSee: {l1000: true}})});
    const reply = await read(db, 'member');
    assert.equal(reply.year, 2026);
    const text = JSON.stringify(reply);
    assert.match(text, /Pastor Salary/);
    assert.doesNotMatch(text, /Hall Rent|"Building"|Partner Churches|publishedBy|treasurer/);
    const facilities = (reply.budget ? reply.budget.rows : []).find((r) => r.number === 2000);
    assert.equal(facilities.budget, 1680000);
});
