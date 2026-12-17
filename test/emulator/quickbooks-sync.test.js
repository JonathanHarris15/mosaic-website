const {describe, test, beforeEach} = require('node:test');
const assert = require('node:assert/strict');

// MOS-28 — the QuickBooks connection, run for real against the Firestore
// emulator and a fake QuickBooks (test/fixtures/fake-quickbooks.js). Only
// Intuit is faked; the sync, the core and Firestore are the real ones.

const H = require('./harness.js');
/** @type {*} */
const QB = require('../../functions/quickbooks-sync.js');
const Intuit = require('../../functions/quickbooks-client.js');
const {fakeQuickBooks} = require('../fixtures/fake-quickbooks.js');
const F = require('../fixtures/quickbooks-company.js');
const {financeLinkDeposit} = require('../../functions/finance-deposits.js');
const Seal = require('../../functions/quickbooks-seal.js');

const suite = H.skipReason
    ? (/** @type {string} */ name, /** @type {Function} */ _fn) => test(name, {skip: H.skipReason}, () => {})
    : describe;

const ORIGIN = 'https://church.example';
const TOKEN_KEY = Buffer.alloc(32, 7).toString('base64');
const TREASURER = {uid: 'treasurer'};

suite('MOS-28: QuickBooks connection', () => {
    /** @type {*} */ let db;
    /** @type {*} */ let qb;
    /** @type {*} */ let deps;
    let clock = new Date('2027-03-01T15:00:00Z');
    const later = (/** @type {number} */ minutes) => { clock = new Date(clock.getTime() + minutes * 60000); };

    beforeEach(async () => {
        db = H.connect();
        await H.wipe();
        clock = new Date('2027-03-01T15:00:00Z');
        qb = fakeQuickBooks({now: () => clock});
        deps = {
            db, fetch: qb.fetch, now: () => clock, wait: async () => {},
            app: {clientId: 'test-client', clientSecret: 'test-secret'},
            apiBase: Intuit.API_SANDBOX, allowedOrigins: [ORIGIN], tokenKey: TOKEN_KEY,
        };
        await db.doc('users/treasurer').set({accountLevelId: 'level_custom_t', permissions: {'finance.full': true}});
        await db.doc('users/elder').set({accountLevelId: 'level_custom_e', permissions: {'finance.reports': true}});
        await db.doc('finance_settings/main').set({fyStartMonth: 1});
        for (const l of F.LINES) {
            const {id, ...rest} = l;
            await db.doc(`finance_lines/${id}`).set(rest);
        }
        qb.put('Purchase', F.PURCHASE_ONE);
        qb.put('Bill', F.BILL_SPLIT);
        qb.put('Deposit', F.DEPOSIT);
        qb.put('Purchase', F.PURCHASE_ITEM);
        qb.put('JournalEntry', F.JOURNAL);
        // Dated before the church brings transactions in: never read.
        qb.put('Purchase', Object.assign({}, F.PURCHASE_ONE, {Id: '90', TxnDate: '2026-12-30'}));
    });

    /** Press Connect, sign in to Intuit, come back. */
    async function connect() {
        const {url} = await QB.start(deps, TREASURER, {origin: ORIGIN});
        const state = String(new URL(url).searchParams.get('state'));
        return QB.finish(deps, {code: 'good-code', state, realmId: qb.realmId});
    }
    async function rows() {
        const snap = await db.collection('finance_ledger').get();
        return Object.fromEntries(snap.docs.map((/** @type {*} */ d) => [d.id, d.data()]));
    }
    const status = async () => (await db.doc('finance_settings/quickbooks').get()).data();

    test('Connect sends the treasurer to Intuit and back, and Settings names the company', async () => {
        const {url} = await QB.start(deps, TREASURER, {origin: ORIGIN});
        const u = new URL(url);
        assert.equal(u.origin + u.pathname, 'https://appcenter.intuit.com/connect/oauth2');
        assert.equal(u.searchParams.get('scope'), 'com.intuit.quickbooks.accounting');
        assert.equal(u.searchParams.get('redirect_uri'), ORIGIN + '/finance/connect/quickbooks');
        const state = String(u.searchParams.get('state'));

        const done = await QB.finish(deps, {code: 'good-code', state, realmId: qb.realmId});
        assert.equal(done.companyName, 'Grace Fellowship (sample)');
        const s = await status();
        assert.equal(s.state, 'connected');
        assert.equal(s.companyName, 'Grace Fellowship (sample)');
        assert.equal(s.since, '2027-01-01', 'from the start of the financial year');
        const priv = (await db.doc('finance_private/quickbooks').get()).data();
        // Intuit's security requirements: stored locked, never in the clear.
        assert.equal(Seal.open(TOKEN_KEY, priv.realmId), qb.realmId);
        assert.equal(Seal.open(TOKEN_KEY, priv.refreshToken), qb.auth.refreshToken);
        assert.ok(!JSON.stringify(priv).includes(qb.auth.refreshToken), 'the refresh token is not stored in the clear');
        assert.ok(!JSON.stringify(priv).includes(qb.realmId), 'the company id is not stored in the clear');
        assert.ok(!JSON.stringify(s).includes(qb.realmId), 'Settings never holds the company id');

        await assert.rejects(QB.finish(deps, {code: 'good-code', state, realmId: qb.realmId}),
            /run out/, 'a sign-in is used once');
    });

    test('a site with no Intuit app says so instead of sending anyone to Intuit', async () => {
        await assert.rejects(QB.start(Object.assign({}, deps, {app: null}), TREASURER, {origin: ORIGIN}),
            (/** @type {*} */ e) => e.code === 'not-found' && /isn't set up/.test(e.message));
    });

    test('only finance.full may connect, from the church\'s own site', async () => {
        await assert.rejects(QB.start(deps, {uid: 'elder'}, {origin: ORIGIN}), {code: 'permission-denied'});
        await assert.rejects(QB.start(deps, null, {origin: ORIGIN}), {code: 'unauthenticated'});
        await assert.rejects(QB.start(deps, TREASURER, {origin: 'https://evil.example'}), {code: 'invalid-argument'});
        const {url} = await QB.start(deps, TREASURER, {origin: ORIGIN});
        const state = String(new URL(url).searchParams.get('state'));
        await db.doc('users/treasurer').set({accountLevelId: 'level_custom_t', permissions: {'finance.reports': true}});
        await assert.rejects(QB.finish(deps, {code: 'good-code', state, realmId: qb.realmId}),
            {code: 'permission-denied'}, 'whoever pressed Connect must still hold finance.full when Intuit answers');
    });

    test('a sync brings every posted charge and deposit in, one row per line', async () => {
        await connect();
        const result = await QB.sync(deps, {authCtx: TREASURER});
        assert.deepEqual(
            {added: result.added, updated: result.updated, removed: result.removed, needsLook: result.needsLook},
            {added: 7, updated: 0, removed: 0, needsLook: 2});
        const r = await rows();
        assert.deepEqual(Object.keys(r).sort(), [
            'qb_Bill_202_1', 'qb_Bill_202_2', 'qb_Bill_202_3', 'qb_Deposit_301',
            'qb_JournalEntry_401_0', 'qb_Purchase_101_1', 'qb_Purchase_104_1',
        ]);
        assert.equal(r.qb_Bill_202_1.lineId, 'l2110');
        assert.equal(r.qb_Bill_202_3.needsLook, true);
        assert.equal(r.qb_Deposit_301.kind, 'deposit');
        assert.equal(r.qb_Deposit_301.grossCents, 84525);
        const s = await status();
        assert.equal(s.postedThrough, '2027-02-20');
        assert.equal(s.lastSyncError, null);
        assert.ok(s.lastSyncAt);
    });

    test('running sync twice creates no duplicates', async () => {
        await connect();
        await QB.sync(deps, {authCtx: TREASURER});
        later(10);
        const again = await QB.sync(deps, {});
        assert.deepEqual([again.added, again.updated, again.removed], [0, 0, 0]);
        assert.equal(Object.keys(await rows()).length, 7);
    });

    test('an edit in QuickBooks updates the row; a deletion removes it', async () => {
        await connect();
        await QB.sync(deps, {});
        later(60);
        qb.editInQuickBooks('Purchase', '101', (/** @type {*} */ t) => { t.Line[0].Amount = 50; });
        qb.editInQuickBooks('Bill', '202', (/** @type {*} */ t) => { t.Line = t.Line.slice(0, 2); });
        qb.remove('JournalEntry', '401');
        later(60);
        const result = await QB.sync(deps, {});
        assert.deepEqual([result.added, result.updated, result.removed], [0, 1, 2]);
        const r = await rows();
        assert.equal(r.qb_Purchase_101_1.grossCents, 5000);
        assert.equal(r.qb_Bill_202_3, undefined);
        assert.equal(r.qb_JournalEntry_401_0, undefined);
    });

    test('a deleted deposit that gifts point at stays, flagged', async () => {
        await connect();
        await QB.sync(deps, {});
        await db.doc('finance_ledger/gift1').set({kind: 'gift', source: 'check', depositId: 'qb_Deposit_301', grossCents: 80000});
        later(60);
        qb.remove('Deposit', '301');
        later(60);
        await QB.sync(deps, {});
        const r = await rows();
        assert.equal(r.qb_Deposit_301.needsLook, true);
        assert.equal(r.qb_Deposit_301.quickbooks.deleted, true);
    });

    test('rows keep the fund Mosaic Manager gave them through a sync', async () => {
        await connect();
        await QB.sync(deps, {});
        await db.doc('finance_ledger/qb_Purchase_101_1').update({fundId: 'missions'});
        later(60);
        qb.editInQuickBooks('Purchase', '101', (/** @type {*} */ t) => { t.PrivateNote = 'x'; t.Line[0].Description = 'Toner'; });
        later(60);
        await QB.sync(deps, {});
        const r = await rows();
        assert.equal(r.qb_Purchase_101_1.fundId, 'missions');
        assert.equal(r.qb_Purchase_101_1.memo, 'Toner');
    });

    test('a charge that needed a look is placed once its budget line is added', async () => {
        await connect();
        await QB.sync(deps, {});
        await db.doc('finance_lines/l3999').set({number: 3999, name: 'Bank Fees', parentId: 'l3000', kind: 'spending', retired: false});
        later(60);
        const result = await QB.sync(deps, {}); // reads only what changed: nothing did
        const r = await rows();
        assert.equal(r.qb_Bill_202_3.lineId, 'l3999');
        assert.equal(r.qb_Bill_202_3.needsLook, false);
        assert.equal(result.needsLook, 1);
    });

    test('Disconnect during a sync ends it quietly', async () => {
        await connect();
        await QB.sync(deps, {});
        later(60);
        qb.editInQuickBooks('Purchase', '101', (/** @type {*} */ t) => { t.PrivateNote = 'y'; });
        // The treasurer presses Disconnect while QuickBooks is answering.
        const realFetch = deps.fetch;
        deps.fetch = async (/** @type {*} */ url, /** @type {*} */ init) => {
            if (String(url).includes('/cdc')) await QB.disconnect(Object.assign({}, deps, {fetch: realFetch}), TREASURER);
            return realFetch(url, init);
        };
        const result = await QB.sync(deps, {});
        assert.equal(result.state, 'disconnected');
        assert.equal((await status()).lastSyncError, null);
    });

    test('an hour later the access token is refreshed, once, and the new refresh token kept', async () => {
        await connect();
        later(120);
        await QB.sync(deps, {});
        assert.equal(qb.auth.refreshes, 1);
        const priv = (await db.doc('finance_private/quickbooks').get()).data();
        assert.equal(Seal.open(TOKEN_KEY, priv.refreshToken), qb.auth.refreshToken);
    });

    test('a token that will not unlock (another key, or stored in the clear) shows Reconnect', async () => {
        await connect();
        await db.doc('finance_private/quickbooks').update({refreshToken: 'stored-in-the-clear', accessToken: null});
        await QB.sync(deps, {});
        assert.equal((await status()).state, 'expired');
        assert.equal(qb.auth.refreshes, 0, 'nothing unreadable is sent to Intuit');
    });

    test('removing Mosaic from QuickBooks shows Reconnect, and the nightly run stops quietly', async () => {
        await connect();
        await QB.sync(deps, {});
        qb.revokeFromQuickBooks();
        later(120);
        assert.deepEqual(await QB.sync(deps, {}), {state: 'expired'});
        const s = await status();
        assert.equal(s.state, 'expired');
        assert.equal(s.lastSyncError, null);
        const priv = (await db.doc('finance_private/quickbooks').get()).data();
        assert.equal(priv.refreshToken, null);
        const calls = qb.calls.length;
        later(24 * 60);
        assert.deepEqual(await QB.sync(deps, {}), {state: 'expired'});
        assert.equal(qb.calls.length, calls, 'no calls to QuickBooks once it said no');
        assert.equal(Object.keys(await rows()).length, 7, 'rows stay');

        qb.auth.codes.add('good-code');
        await connect();
        assert.equal((await status()).state, 'connected', 'Reconnect works');
    });

    test('QuickBooks being down is said once and tried again next time', async () => {
        await connect();
        qb.failNext(1);
        await assert.rejects(QB.sync(deps, {}));
        const s = await status();
        assert.equal(s.state, 'connected');
        assert.match(s.lastSyncError, /try again tonight/);
        const ok = await QB.sync(deps, {});
        assert.equal(ok.added, 7);
        assert.equal((await status()).lastSyncError, null);
    });

    test('a charge from a Scheduled payment\'s vendor marks its date paid (MOS-36)', async () => {
        await db.doc('finance_scheduled/s-paper').set({
            payee: 'Paper Planet', vendorKey: 'paper planet', cents: 5000, lineId: 'l1100',
            rule: {day: 1}, method: 'autopay', payLink: '', note: '', start: '2027-01-01', end: null,
        });
        await connect();
        const result = await QB.sync(deps, {});
        assert.equal(result.scheduledPaid, 1);
        const mark = (await db.doc('finance_scheduled_marks/s-paper_2027-02-01').get()).data();
        assert.deepEqual(mark, {scheduledId: 's-paper', date: '2027-02-01', state: 'paid', by: 'quickbooks', rowId: 'qb_Purchase_101_1'});
        assert.equal((await QB.sync(deps, {})).scheduledPaid, 0, 'a second sync marks nothing twice');
    });

    test('Disconnect revokes at Intuit, stops syncs and keeps the rows; Connect works again', async () => {
        await connect();
        await QB.sync(deps, {});
        await QB.disconnect(deps, TREASURER);
        assert.equal(qb.auth.revokes, 1);
        assert.equal((await db.doc('finance_private/quickbooks').get()).exists, false);
        assert.equal((await status()).state, 'disconnected');
        assert.deepEqual(await QB.sync(deps, {}), {state: 'disconnected'});
        assert.equal(Object.keys(await rows()).length, 7);
        await assert.rejects(QB.disconnect(deps, {uid: 'elder'}), {code: 'permission-denied'});

        qb.auth.codes.add('good-code');
        await connect();
        const again = await QB.sync(deps, {});
        assert.equal(again.added, 0, 'the same company: rows are recognised, not doubled');
    });

    test('a different company is refused once rows from the first exist', async () => {
        await connect();
        await QB.sync(deps, {});
        await QB.disconnect(deps, TREASURER);
        qb.auth.codes.add('good-code');
        const {url} = await QB.start(deps, TREASURER, {origin: ORIGIN});
        const state = String(new URL(url).searchParams.get('state'));
        await assert.rejects(QB.finish(deps, {code: 'good-code', state, realmId: '42'}),
            /different QuickBooks company/);
    });

    test('a person moving a charge to another line changes its account in QuickBooks', async () => {
        await connect();
        await QB.sync(deps, {});
        const ref = db.doc('finance_ledger/qb_Bill_202_1');
        const before = (await ref.get()).data();
        await ref.update({lineId: 'l3120', lineByHand: true, lineReason: 'Moved by the treasurer'});
        const after = (await ref.get()).data();
        assert.deepEqual(await QB.onLedgerChange(deps, 'qb_Bill_202_1', before, after), {state: 'saved'});
        const bill = qb.books.Bill.get('202');
        assert.equal(bill.Line[0].AccountBasedExpenseLineDetail.AccountRef.value, '11');
        assert.equal(bill.Line[1].AccountBasedExpenseLineDetail.AccountRef.value, '12', 'other lines untouched');
        assert.equal((await ref.get()).data().writeBack.state, 'saved');

        later(60);
        await QB.sync(deps, {});
        const row = (await ref.get()).data();
        assert.equal(row.lineId, 'l3120');
        assert.equal(row.lineByHand, true);
    });

    test('a write QuickBooks refuses is shown on the row, and Retry saves it', async () => {
        await connect();
        await QB.sync(deps, {});
        const ref = db.doc('finance_ledger/qb_Purchase_101_1');
        const before = (await ref.get()).data();
        await ref.update({lineId: 'l2110', lineByHand: true});
        qb.failNext(1);
        const out = await QB.onLedgerChange(deps, 'qb_Purchase_101_1', before, (await ref.get()).data());
        assert.equal(out && out.state, 'failed');
        assert.equal((await ref.get()).data().writeBack.state, 'failed');

        later(60);
        await QB.sync(deps, {});
        assert.equal((await ref.get()).data().lineId, 'l2110', 'a sync does not undo the unsaved pick');

        assert.deepEqual(await QB.retry(deps, TREASURER, {rowId: 'qb_Purchase_101_1'}), {state: 'saved'});
        assert.equal(qb.books.Purchase.get('101').Line[0].AccountBasedExpenseLineDetail.AccountRef.value, '10');
        await assert.rejects(QB.retry(deps, {uid: 'elder'}, {rowId: 'qb_Purchase_101_1'}), {code: 'permission-denied'});
    });

    // ── MOS-29: an explained deposit's split by budget line ────────────────

    /** A deposit of two checks, on one income line, tied to no payments. */
    const PLAIN = {
        Id: '302', SyncToken: '0', TxnDate: '2027-02-15', TotalAmt: 250,
        DepositToAccountRef: {value: '20', name: 'Checking'},
        Line: [{Id: '1', Amount: 250, DetailType: 'DepositLineDetail',
            DepositLineDetail: {AccountRef: {value: '30', name: 'Membership Giving'}}}],
    };

    /** Sync, add two checks, and link them to the plain deposit. */
    async function explainPlain() {
        qb.accounts.push({Id: '32', Name: 'Outside Giving', AcctNum: '6290', AccountType: 'Income', Classification: 'Revenue', Active: true});
        await db.doc('finance_lines/l6290').set({number: 6290, name: 'Outside Giving', parentId: null, kind: 'revenue', retired: false});
        qb.put('Deposit', PLAIN);
        await connect();
        await QB.sync(deps, {});
        const check = {date: '2027-02-14', receivedDate: '2027-02-14', direction: 'in', source: 'check', kind: 'gift',
            fundId: 'general', feeCents: 0, depositId: null, imported: false, needsLook: false};
        await db.doc('finance_ledger/ada').set(Object.assign({}, check, {who: 'Ada Lindqvist', lineId: 'l6100', grossCents: 20000, netCents: 20000}));
        await db.doc('finance_ledger/harbor').set(Object.assign({}, check, {who: 'Harbor Fellowship', lineId: 'l6290', grossCents: 5000, netCents: 5000}));
        const ref = db.doc('finance_ledger/qb_Deposit_302');
        const before = (await ref.get()).data();
        assert.equal(before.status, 'unexplained');
        const reply = await financeLinkDeposit(db, TREASURER, {action: 'link', depositId: 'qb_Deposit_302', itemIds: ['ada', 'harbor']});
        assert.equal(reply.status, 'explained');
        return {ref, before, after: (await ref.get()).data()};
    }

    test('an explained deposit is split by budget line in QuickBooks, and unlinking puts it back', async () => {
        const {ref, before, after} = await explainPlain();
        assert.deepEqual(await QB.onLedgerChange(deps, 'qb_Deposit_302', before, after), {state: 'saved'});
        const lines = qb.books.Deposit.get('302').Line;
        assert.deepEqual(lines.map((/** @type {*} */ l) => [l.Amount, l.DepositLineDetail.AccountRef.value]), [[200, '30'], [50, '32']]);
        assert.equal(qb.books.Deposit.get('302').TotalAmt, 250);
        const saved = (await ref.get()).data();
        assert.equal(saved.writeBack.state, 'saved');
        assert.equal(saved.qbOriginalLines.length, 1);

        // A sync reading the split back changes nothing Mosaic Manager wrote.
        later(60);
        await QB.sync(deps, {});
        const synced = (await ref.get()).data();
        assert.equal(synced.status, 'explained');
        assert.equal(synced.writeBack.state, 'saved');

        await financeLinkDeposit(db, TREASURER, {action: 'unlink', depositId: 'qb_Deposit_302'});
        const unlinked = (await ref.get()).data();
        assert.deepEqual(await QB.onLedgerChange(deps, 'qb_Deposit_302', synced, unlinked), {state: 'saved'});
        assert.deepEqual(qb.books.Deposit.get('302').Line.map((/** @type {*} */ l) => [l.Amount, l.DepositLineDetail.AccountRef.value]), [[250, '30']]);
        assert.equal((await ref.get()).data().qbOriginalLines, null);
    });

    test('a deposit split QuickBooks refuses is shown on the row, and Retry saves it', async () => {
        const {ref, before, after} = await explainPlain();
        qb.failNext(1);
        const out = await QB.onLedgerChange(deps, 'qb_Deposit_302', before, after);
        assert.equal(out && out.state, 'failed');
        assert.equal((await ref.get()).data().writeBack.state, 'failed');
        assert.deepEqual(await QB.retry(deps, TREASURER, {rowId: 'qb_Deposit_302'}), {state: 'saved'});
        assert.equal(qb.books.Deposit.get('302').Line.length, 2);
    });

    test('a deposit tied to payments in QuickBooks is never rewritten', async () => {
        await connect();
        await QB.sync(deps, {});
        await db.doc('finance_ledger/gift').set({date: '2027-02-07', receivedDate: '2027-02-07', direction: 'in', source: 'check',
            kind: 'gift', lineId: 'l6100', grossCents: 84525, netCents: 84525, depositId: null, imported: false});
        const ref = db.doc('finance_ledger/qb_Deposit_301');
        const before = (await ref.get()).data();
        await financeLinkDeposit(db, TREASURER, {action: 'link', depositId: 'qb_Deposit_301', itemIds: ['gift']});
        const out = await QB.onLedgerChange(deps, 'qb_Deposit_301', before, (await ref.get()).data());
        assert.equal(out && out.state, 'kept', 'said, with no Retry that could never work');
        assert.match(out.message, /tied to payments/);
        assert.equal(qb.books.Deposit.get('301').Line.length, 2, 'untouched');
    });

    test('a deposit whose amount changes in QuickBooks is not explained any more', async () => {
        await explainPlain();
        later(60);
        qb.editInQuickBooks('Deposit', '302', (/** @type {*} */ t) => { t.TotalAmt = 260; t.Line[0].Amount = 210; });
        later(60);
        await QB.sync(deps, {});
        const row = (await db.doc('finance_ledger/qb_Deposit_302').get()).data();
        assert.equal(row.grossCents, 26000);
        assert.equal(row.status, 'unexplained');
        assert.equal(row.differenceCents, 1000);
    });

    test('a sync moving a line is never written back', async () => {
        await connect();
        await QB.sync(deps, {});
        const before = (await db.doc('finance_ledger/qb_Purchase_101_1').get()).data();
        const after = Object.assign({}, before, {lineId: 'l2110'});
        assert.equal(await QB.onLedgerChange(deps, 'qb_Purchase_101_1', before, after), null);
    });
});
