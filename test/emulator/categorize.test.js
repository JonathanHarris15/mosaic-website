const {describe, test, beforeEach} = require('node:test');
const assert = require('node:assert/strict');

// MOS-32 — the spending categorizer, run for real inside the QuickBooks sync
// against the Firestore emulator, a fake QuickBooks and a fake Jev. Every
// vendor and amount is made up.

const H = require('./harness.js');
/** @type {*} */
const QB = require('../../functions/quickbooks-sync.js');
// The address functions/categorize.js puts Jev's questions to.
const JEV_ENDPOINT = 'https://api.typesafe.ai/v1/systemone';
const Intuit = require('../../functions/quickbooks-client.js');
const {fakeQuickBooks} = require('../fixtures/fake-quickbooks.js');
const F = require('../fixtures/quickbooks-company.js');

const suite = H.skipReason
    ? (/** @type {string} */ name, /** @type {Function} */ _fn) => test(name, {skip: H.skipReason}, () => {})
    : describe;

const ORIGIN = 'https://church.example';
const TREASURER = {uid: 'treasurer'};

suite('MOS-32: spending categorizer', () => {
    /** @type {*} */ let db;
    /** @type {*} */ let qb;
    /** @type {*} */ let deps;
    /** @type {Array<*>} */ let jevCalls;
    /** @type {(body: *) => *} what the fake Jev answers; a number is an HTTP status */
    let jevAnswers;
    let clock = new Date('2027-03-01T15:00:00Z');

    beforeEach(async () => {
        db = H.connect();
        await H.wipe();
        clock = new Date('2027-03-01T15:00:00Z');
        qb = fakeQuickBooks({now: () => clock});
        jevCalls = [];
        jevAnswers = () => ({answers: {}});
        const fetch = async (/** @type {string} */ url, /** @type {*} */ init) => {
            if (url !== JEV_ENDPOINT) return qb.fetch(url, init);
            const body = JSON.parse(init.body);
            jevCalls.push(body);
            const answer = jevAnswers(body);
            if (typeof answer === 'number') return {ok: false, status: answer, json: async () => ({})};
            return {ok: true, status: 200, json: async () => answer};
        };
        deps = {
            db, fetch, now: () => clock, wait: async () => {}, jevKey: 'test-key',
            app: {clientId: 'test-client', clientSecret: 'test-secret'},
            apiBase: Intuit.API_SANDBOX, allowedOrigins: [ORIGIN],
            tokenKey: Buffer.alloc(32, 7).toString('base64'),
        };
        await db.doc('users/treasurer').set({accountLevelId: 'level_custom_t', permissions: {'finance.full': true}});
        await db.doc('finance_settings/main').set({fyStartMonth: 1});
        for (const l of F.LINES) {
            const {id, ...rest} = l;
            await db.doc(`finance_lines/${id}`).set(rest);
        }
        qb.put('Purchase', F.PURCHASE_ONE);
        qb.put('Bill', F.BILL_SPLIT);
        qb.put('Purchase', F.PURCHASE_ITEM);
    });

    async function connect() {
        const {url} = await QB.start(deps, TREASURER, {origin: ORIGIN});
        const state = String(new URL(url).searchParams.get('state'));
        await QB.finish(deps, {code: 'good-code', state, realmId: qb.realmId});
    }
    const row = async (/** @type {string} */ id) => (await db.doc(`finance_ledger/${id}`).get()).data();
    const history = async (/** @type {string} */ key) => (await db.doc(`finance_vendor_history/${key}`).get()).data();

    /** Jev picks `lineId` for the Hymnal House charge with probability `p`. */
    const jevPicks = (/** @type {string} */ lineId, /** @type {number} */ p) => (/** @type {*} */ body) => {
        /** @type {Record<string, *>} */
        const answers = {};
        for (const qid of Object.keys(body.questions)) {
            answers[qid] = {type: 'choice', choice: lineId, confidence: p,
                probabilities: {[lineId]: p, none: 1 - p}};
        }
        return {answers};
    };

    test('a vendor filed to one line 3 times before is filed there by history, without asking Jev', async () => {
        await db.doc('finance_vendor_history/hymnal house').set({who: 'Hymnal House', filings: [
            {rowId: 'old1', lineId: 'l3210', date: '2027-01-10', source: 'person'},
            {rowId: 'old2', lineId: 'l3210', date: '2026-12-10', source: 'person'},
            {rowId: 'old3', lineId: 'l3210', date: '2026-11-10', source: 'account'},
        ]});
        await connect();
        const result = await QB.sync(deps, {});
        const r = await row('qb_Purchase_104_1');
        assert.equal(r.lineId, 'l3210');
        assert.equal(r.needsLook, false);
        assert.equal(r.lineSource, 'habit');
        assert.equal(r.linePast, 3);
        assert.equal(result.autoFiled, 1);
        assert.equal(result.needsLook, 1);
        // Only the Northside Hall late fee went to Jev.
        assert.equal(jevCalls.length, 1);
        assert.deepEqual(Object.keys(jevCalls[0].questions), ['row_qb_Bill_202_3']);
    });

    test('Jev at 95% files a new vendor', async () => {
        jevAnswers = jevPicks('l3210', 0.95);
        await connect();
        await QB.sync(deps, {});
        const sure = await row('qb_Purchase_104_1');
        assert.equal(sure.lineId, 'l3210');
        assert.equal(sure.lineSource, 'jev');
        assert.equal(sure.lineConfidence, 0.95);
    });

    test('Jev at 70% leaves it in Needs a look with the pick and reason', async () => {
        jevAnswers = jevPicks('l3210', 0.7);
        await connect();
        await QB.sync(deps, {});
        const unsure = await row('qb_Purchase_104_1');
        assert.equal(unsure.needsLook, true);
        assert.equal(unsure.lineId, null);
        assert.equal(unsure.pick.lineId, 'l3210');
        assert.equal(unsure.pick.reason, 'Jev thinks 3210 Missions Support (70% sure)');
        assert.equal(unsure.pick.held, 'Jev is 70% sure; it files by itself at 90%');
        // Why it needed a look stays, and a later sync keeps the pick.
        assert.match(unsure.lineReason, /product/);
        clock = new Date(clock.getTime() + 3600000);
        qb.editInQuickBooks('Purchase', '104', (/** @type {*} */ t) => { t.PrivateNote = 'touched'; });
        clock = new Date(clock.getTime() + 60000);
        await QB.sync(deps, {});
        assert.equal((await row('qb_Purchase_104_1')).pick.lineId, 'l3210');
    });

    test('a raised dollar limit is read on the next sync, no deploy', async () => {
        const big = (/** @type {string} */ id) => Object.assign({}, F.PURCHASE_ITEM, {Id: id, TotalAmt: 180,
            Line: [Object.assign({}, F.PURCHASE_ITEM.Line[0], {Amount: 180})]});
        qb.put('Purchase', big('105'));
        jevAnswers = jevPicks('l3210', 0.99);
        await connect();
        await QB.sync(deps, {});
        assert.equal((await row('qb_Purchase_105_1')).needsLook, true, 'over $150');
        assert.equal((await row('qb_Purchase_104_1')).needsLook, false, '$60 is under');

        await db.doc('finance_settings/main').set({autoFileLimitCents: 20000}, {merge: true});
        clock = new Date(clock.getTime() + 3600000);
        qb.put('Purchase', big('106'));
        clock = new Date(clock.getTime() + 60000);
        await QB.sync(deps, {});
        assert.equal((await row('qb_Purchase_106_1')).lineSource, 'jev');
    });

    test('a Jev outage leaves rows in Needs a look, the sync succeeds, and Jev is asked again next time', async () => {
        jevAnswers = () => 503;
        await connect();
        const result = await QB.sync(deps, {});
        assert.equal(result.state, 'connected');
        const r = await row('qb_Purchase_104_1');
        assert.equal(r.needsLook, true);
        assert.equal(r.pick, undefined);
        const status = (await db.doc('finance_settings/quickbooks').get()).data();
        assert.equal(status.lastSyncError, null);

        jevAnswers = jevPicks('l3210', 0.95);
        clock = new Date(clock.getTime() + 3600000);
        await QB.sync(deps, {});
        assert.equal((await row('qb_Purchase_104_1')).lineSource, 'jev');
    });

    test('a habit that forms later files a charge Jev was unsure of', async () => {
        jevAnswers = jevPicks('l3210', 0.6);
        await connect();
        await QB.sync(deps, {});
        assert.equal((await row('qb_Purchase_104_1')).needsLook, true);
        await db.doc('finance_vendor_history/hymnal house').set({who: 'Hymnal House', filings: [
            {rowId: 'a', lineId: 'l3120', date: '2027-01-03', source: 'person'},
            {rowId: 'b', lineId: 'l3120', date: '2027-01-02', source: 'person'},
            {rowId: 'c', lineId: 'l3120', date: '2027-01-01', source: 'person'},
        ]});
        clock = new Date(clock.getTime() + 3600000);
        await QB.sync(deps, {});
        const r = await row('qb_Purchase_104_1');
        assert.equal(r.lineId, 'l3120');
        assert.equal(r.lineSource, 'habit');
        assert.equal(jevCalls.length, 1);
    });

    test('a person\'s pick made before the categorizer writes is never overwritten', async () => {
        await connect();
        await QB.sync(deps, {});
        // The person picks while a later sync is deciding: the decision is dropped.
        const before = Object.assign(await row('qb_Purchase_104_1'), {pick: null});
        await db.doc('finance_ledger/qb_Purchase_104_1').update({lineId: 'l3120', lineByHand: true, needsLook: false});
        jevAnswers = jevPicks('l3210', 0.99);
        const rows = new Map([['qb_Purchase_104_1', before]]);
        await require('../../functions/categorize.js').afterSync(deps, rows, F.LINES);
        const r = await row('qb_Purchase_104_1');
        assert.equal(r.lineId, 'l3120');
        assert.equal(r.lineByHand, true);
        assert.equal(r.lineSource, null);
        assert.equal(jevCalls.length, 2, 'Jev was asked; its answer was dropped');
    });

    test('a malformed or off-list answer is no pick', async () => {
        jevAnswers = (/** @type {*} */ body) => ({answers: {[Object.keys(body.questions)[0]]: {choice: 'l3300', probabilities: {l3300: 1}}}});
        await connect();
        await QB.sync(deps, {});
        const r = await row('qb_Purchase_104_1');
        assert.equal(r.pick.lineId, null);
        assert.equal(r.pick.held, 'Neither its history nor Jev settled on a line');
    });

    test('a charge already asked about is not asked again until it changes', async () => {
        jevAnswers = jevPicks('l3210', 0.6);
        await connect();
        await QB.sync(deps, {});
        assert.equal(jevCalls.length, 1);
        clock = new Date(clock.getTime() + 3600000);
        await QB.sync(deps, {});
        assert.equal(jevCalls.length, 1);
    });

    test('charges QuickBooks placed by account, and a person\'s fix, teach the history', async () => {
        await connect();
        await QB.sync(deps, {});
        const planet = await history('paper planet');
        assert.deepEqual(planet.filings.map((/** @type {*} */ f) => [f.rowId, f.lineId, f.source]),
            [['qb_Purchase_101_1', 'l3120', 'account']]);

        const before = await row('qb_Bill_202_3');
        const after = Object.assign({}, before, {lineId: 'l2110', lineByHand: true, needsLook: false});
        await db.doc('finance_ledger/qb_Bill_202_3').set(after);
        await QB.onLedgerChange(deps, 'qb_Bill_202_3', before, after);
        const hall = await history('northside hall');
        assert.deepEqual(hall.filings.find((/** @type {*} */ f) => f.rowId === 'qb_Bill_202_3'),
            {rowId: 'qb_Bill_202_3', lineId: 'l2110', date: '2027-02-10', source: 'person'});
    });

    test('no key means no Jev call and nothing fails', async () => {
        deps.jevKey = '';
        await connect();
        await QB.sync(deps, {});
        assert.equal(jevCalls.length, 0);
        assert.equal((await row('qb_Purchase_104_1')).needsLook, true);
    });
});
