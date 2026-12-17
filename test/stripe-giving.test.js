const {test, describe} = require('node:test');
const assert = require('node:assert/strict');

// MOS-30 — online giving through Stripe, on the server.
//
// Connect Stripe, the public give door, and the webhook that turns Stripe's
// events into Ledger rows: gifts with gross, fee and net, refunds and failed
// bank payments as money back out, and payouts that link themselves to their
// QuickBooks deposit. Firestore and Stripe are faked; every name is made up.

const G = require('../functions/stripe-giving.js');
const {signFor, encode} = require('../functions/stripe-client.js');
const {fakeDb} = require('./fixtures/fake-firestore.js');

const TREASURER = {accountLevelId: 'level_custom_finance', email: 'treasurer@example.org',
    permissions: {'core.sign_in': true, 'finance.full': true}};
const MEMBER = {accountLevelId: 'level_member', personId: 'pAda', permissions: {'core.sign_in': true}};
const ORIGIN = 'https://grace.web.app';
const SECRET = 'whsec_test';
const NOW = new Date('2027-03-08T15:00:00Z');
const ACCT = 'acct_grace';

const meta = (/** @type {*} */ m) => Object.assign({
    mosaic: 'gift', portalId: 'portal1', fundId: 'general', amountCents: '10000', coverFee: 'yes',
    name: 'Ada Lindqvist', email: 'ada@example.org', address: '1 Elm St', personId: '',
}, m);

/**
 * A fake Stripe: answers by method and path, and records each call.
 * @param {*} [over]
 */
function fakeStripe(over) {
    /** @type {Array<*>} */
    const calls = [];
    /** @type {Record<string, *>} */
    const charges = {
        ch_card: {id: 'ch_card', amount: 10330, created: Date.parse('2027-03-07T18:00:00Z') / 1000, status: 'succeeded',
            payment_method_details: {type: 'card'}, balance_transaction: {id: 'txn_1', fee: 330, net: 10000},
            payment_intent: {id: 'pi_card', metadata: meta({})}, invoice: null, refunds: {data: []}},
        ch_bank: {id: 'ch_bank', amount: 5000, created: Date.parse('2027-03-07T18:00:00Z') / 1000, status: 'pending',
            payment_method_details: {type: 'us_bank_account'}, balance_transaction: null,
            payment_intent: {id: 'pi_bank', metadata: meta({email: 'new@example.org', name: 'Bo Novak', amountCents: '5000'})},
            invoice: null, refunds: {data: []}},
        ch_other: {id: 'ch_other', amount: 999, created: 1804435200, status: 'succeeded', payment_method_details: {type: 'card'},
            balance_transaction: {fee: 59, net: 940}, payment_intent: {id: 'pi_x', metadata: {}}, invoice: null},
    };
    const state = Object.assign({
        account: {id: ACCT, charges_enabled: true, business_profile: {name: 'Grace Church'}, requirements: {currently_due: []}},
        charges,
        payout: {id: 'po_1', amount: 10000, arrival_date: Date.parse('2027-03-10T00:00:00Z') / 1000},
        payoutTxns: [{id: 'txn_1', type: 'charge', source: {id: 'ch_card'}, net: 10000}, {id: 'txn_po', type: 'payout', source: 'po_1', net: -10000}],
        portals: [],
    }, over || {});
    /** @param {string} url @param {*} init */
    async function fetch(url, init) {
        const u = new URL(url);
        const method = init.method;
        const body = init.body ? Object.fromEntries(new URLSearchParams(init.body)) : {};
        calls.push({method, path: u.pathname, account: init.headers['Stripe-Account'] || null, body, query: u.search});
        const ok = (/** @type {*} */ json) => ({ok: true, status: 200, json: async () => json});
        if (method === 'POST' && u.pathname === '/v1/accounts') return ok({id: ACCT});
        if (method === 'POST' && u.pathname === '/v1/account_links') return ok({url: 'https://connect.stripe.com/setup/s/abc'});
        if (method === 'GET' && u.pathname === `/v1/accounts/${ACCT}`) return ok(state.account);
        if (method === 'POST' && u.pathname === '/v1/checkout/sessions') return ok({id: 'cs_1', client_secret: 'cs_1_secret'});
        if (method === 'GET' && u.pathname.startsWith('/v1/charges/')) return ok(state.charges[String(u.pathname.split('/').pop())]);
        if (method === 'GET' && u.pathname === '/v1/payouts/po_1') return ok(state.payout);
        if (method === 'GET' && u.pathname === '/v1/balance_transactions') return ok({data: state.payoutTxns, has_more: false});
        if (method === 'GET' && u.pathname === '/v1/billing_portal/configurations') return ok({data: state.portals});
        if (method === 'POST' && u.pathname === '/v1/billing_portal/configurations') {
            return ok({id: 'bpc_1', login_page: {enabled: true, url: 'https://billing.stripe.com/p/login/grace'}});
        }
        return {ok: false, status: 404, json: async () => ({error: {message: 'No such thing'}})};
    }
    return {fetch, calls, state};
}

/** @param {*} [extra] */
function church(extra) {
    return fakeDb(Object.assign({
        'users/u1': TREASURER,
        'users/u2': MEMBER,
        'people/pAda': {name: 'Ada Lindqvist', email: 'ada@example.org', address: '1 Elm St', userId: 'u2'},
        'finance_settings/main': {memberLineId: 'l4100', outsideLineId: 'l4200', churchName: 'Grace Church'},
        'finance_givers/gAda': {kind: 'person', name: 'Ada Lindqvist', email: 'ada@example.org', personIds: [],
            outsideLineId: null, needsLook: false, mergedInto: null},
        'finance_funds/fBldg': {name: 'Building'},
        'finance_portals/portal1': {slug: 'give', title: 'Give to Grace', text: 'Thank you.', fundIds: ['general'], active: true},
        'finance_portals/portal2': {slug: 'building', title: 'Building', text: '', fundIds: ['general', 'fBldg'], active: true},
        'finance_portals/portal3': {slug: 'old', title: 'Old', text: '', fundIds: ['general'], active: false},
    }, extra || {}));
}

const connected = {
    'finance_private/stripe': {accountId: ACCT},
    'finance_stripe_connection/status': {state: 'connected', canTakePayments: true, manageUrl: 'https://billing.stripe.com/p/login/grace'},
};

/** @param {*} db @param {*} s @param {*} [over] */
function deps(db, s, over) {
    return Object.assign({
        db, fetch: s.fetch, now: () => NOW, secretKey: 'sk_test_x', publishableKey: 'pk_test_x',
        webhookSecret: SECRET, allowedOrigins: [ORIGIN],
    }, over || {});
}

let evt = 0;
/** @param {string} type @param {*} object @param {*} [account] */
function event(type, object, account) {
    const body = JSON.stringify({id: 'evt_' + (++evt), type, account: account === undefined ? ACCT : account, data: {object}});
    return {body, sig: signFor(body, SECRET, Math.floor(NOW.getTime() / 1000))};
}
/** @param {*} d @param {string} type @param {*} object @param {*} [account] */
async function send(d, type, object, account) {
    const e = event(type, object, account);
    return G.handleWebhook(d, e.body, e.sig);
}

describe('connecting the church\'s Stripe', () => {
    test('Connect makes the church\'s own account and sends the treasurer to Stripe\'s onboarding', async () => {
        const db = church();
        const s = fakeStripe();
        const out = await G.connectStart(deps(db, s), {uid: 'u1'}, {origin: ORIGIN});
        assert.equal(out.url, 'https://connect.stripe.com/setup/s/abc');
        const made = s.calls.find((c) => c.path === '/v1/accounts');
        assert.equal(made.body['controller[stripe_dashboard][type]'], 'full');
        assert.equal(made.body['controller[fees][payer]'], 'account');
        assert.equal(made.account, null);
        assert.equal(db.store.get('finance_private/stripe').accountId, ACCT);
        assert.equal(db.store.get('finance_stripe_connection/status').state, 'onboarding');
        const link = s.calls.find((c) => c.path === '/v1/account_links');
        assert.equal(link.body.return_url, ORIGIN + '/finance.html?stripe=back#settings');
    });

    test('pressed again, it picks up the same account', async () => {
        const db = church({'finance_private/stripe': {accountId: ACCT}});
        const s = fakeStripe();
        await G.connectStart(deps(db, s), {uid: 'u1'}, {origin: ORIGIN});
        assert.equal(s.calls.filter((c) => c.path === '/v1/accounts').length, 0);
    });

    test('only the treasurer may connect, only from the church\'s site, only once Stripe is set up', async () => {
        const s = fakeStripe();
        await assert.rejects(G.connectStart(deps(church(), s), {uid: 'u2'}, {origin: ORIGIN}), {code: 'permission-denied'});
        await assert.rejects(G.connectStart(deps(church(), s), {uid: 'u1'}, {origin: 'https://evil.example'}), {code: 'invalid-argument'});
        await assert.rejects(G.connectStart(deps(church(), s, {secretKey: ''}), {uid: 'u1'}, {origin: ORIGIN}), {code: 'not-found'});
    });

    test('back from Stripe, Settings shows the account and that it can take payments, with its manage page', async () => {
        const db = church({'finance_private/stripe': {accountId: ACCT}, 'finance_stripe_connection/status': {state: 'onboarding'}});
        const out = await G.connectCheck(deps(db, fakeStripe()), {uid: 'u1'});
        assert.equal(out.state, 'connected');
        assert.equal(out.accountName, 'Grace Church');
        assert.equal(out.manageUrl, 'https://billing.stripe.com/p/login/grace');
    });

    test('an account still being set up is not connected yet', async () => {
        const db = church({'finance_private/stripe': {accountId: ACCT}});
        const s = fakeStripe({account: {id: ACCT, charges_enabled: false, requirements: {currently_due: ['external_account']}}});
        const out = await G.connectCheck(deps(db, s), {uid: 'u1'});
        assert.equal(out.state, 'onboarding');
        assert.equal(out.needsInfo, true);
    });

    test('Disconnect forgets the account and keeps past gifts', async () => {
        const db = church(Object.assign({'finance_ledger/stripe_ch_card': {kind: 'gift', source: 'stripe'}}, connected));
        await G.disconnect(deps(db, fakeStripe()), {uid: 'u1'});
        assert.equal(db.store.has('finance_private/stripe'), false);
        assert.equal(db.store.get('finance_stripe_connection/status').state, 'disconnected');
        assert.ok(db.store.has('finance_ledger/stripe_ch_card'));
    });
});

describe('the give door', () => {
    test('a signed-out visitor sees a one-fund portal with no picker data beyond that fund', async () => {
        const out = await G.givePortal(deps(church(connected), fakeStripe()), undefined, {action: 'read', slug: 'give'});
        assert.equal(out.open, true);
        assert.deepEqual(out.funds, [{id: 'general', name: 'General'}]);
        assert.equal(out.you, null);
        assert.equal(out.manageUrl, 'https://billing.stripe.com/p/login/grace');
        assert.equal(out.id, undefined);
    });

    test('a several-fund portal shows only its funds', async () => {
        const out = await G.givePortal(deps(church(connected), fakeStripe()), undefined, {action: 'read', slug: 'building'});
        assert.deepEqual(out.funds.map((/** @type {*} */ f) => f.name), ['General', 'Building']);
    });

    test('a signed-in member\'s details are filled in', async () => {
        const out = await G.givePortal(deps(church(connected), fakeStripe()), {uid: 'u2'}, {action: 'read', slug: 'give'});
        assert.deepEqual(out.you, {personId: 'pAda', name: 'Ada Lindqvist', email: 'ada@example.org', address: '1 Elm St'});
    });

    test('a turned-off portal, or a church not connected, is closed politely and takes no money', async () => {
        const s = fakeStripe();
        const off = await G.givePortal(deps(church(connected), s), undefined, {action: 'read', slug: 'old'});
        assert.equal(off.open, false);
        assert.match(off.why, /closed/);
        const none = await G.givePortal(deps(church(), s), undefined, {action: 'read', slug: 'give'});
        assert.equal(none.open, false);
        await assert.rejects(G.givePortal(deps(church(connected), s), undefined, {action: 'checkout', slug: 'old', origin: ORIGIN,
            gift: {amountCents: 1000, frequency: 'once', method: 'card', name: 'A', email: 'a@b.co', address: 'x'}}), {code: 'failed-precondition'});
        assert.equal(s.calls.filter((c) => c.path === '/v1/checkout/sessions').length, 0);
    });

    test('checkout starts an embedded session on the church\'s own account', async () => {
        const s = fakeStripe();
        const out = await G.givePortal(deps(church(connected), s), {uid: 'u2'}, {action: 'checkout', slug: 'building', origin: ORIGIN,
            gift: {amountCents: 2500, fundId: 'fBldg', frequency: 'monthly', method: 'card', coverFee: false,
                name: 'Ada Lindqvist', email: 'ada@example.org', address: '1 Elm St'}});
        assert.deepEqual(out, {clientSecret: 'cs_1_secret', publishableKey: 'pk_test_x', accountId: ACCT});
        const call = s.calls.find((c) => c.path === '/v1/checkout/sessions');
        assert.equal(call.account, ACCT);
        assert.equal(call.body.mode, 'subscription');
        assert.equal(call.body['subscription_data[metadata][fundId]'], 'fBldg');
        assert.equal(call.body['subscription_data[metadata][personId]'], 'pAda');
        assert.equal(call.body['line_items[0][price_data][product_data][name]'], 'Gift to Building');
    });

    test('a gift that isn\'t filled in is refused in plain words', async () => {
        await assert.rejects(G.givePortal(deps(church(connected), fakeStripe()), undefined, {action: 'checkout', slug: 'building',
            origin: ORIGIN, gift: {amountCents: 2500, frequency: 'once', method: 'card', name: 'Ada', email: 'ada@example.org', address: 'x'}}),
        {code: 'invalid-argument', message: 'Pick where your gift goes.'});
    });
});

describe('the webhook', () => {
    test('an unsigned or tampered call is refused, and writes nothing', async () => {
        const db = church(connected);
        const d = deps(db, fakeStripe());
        const e = event('charge.succeeded', {id: 'ch_card'});
        assert.equal((await G.handleWebhook(d, e.body, '')).status, 400);
        assert.equal((await G.handleWebhook(d, e.body.replace('ch_card', 'ch_bank'), e.sig)).status, 400);
        assert.equal((await G.handleWebhook(d, e.body, signFor(e.body, 'whsec_other', Math.floor(NOW.getTime() / 1000)))).status, 400);
        assert.deepEqual(db.writes, []);
    });

    test('a card gift lands with gross, fee and net, on the matched giver\'s line', async () => {
        const db = church(connected);
        const out = await send(deps(db, fakeStripe()), 'charge.succeeded', {id: 'ch_card'});
        assert.deepEqual(out, {status: 200, result: 'gift added'});
        const row = db.store.get('finance_ledger/stripe_ch_card');
        assert.equal(row.giverId, 'gAda');
        assert.equal(row.grossCents, 10330);
        assert.equal(row.feeCents, 330);
        assert.equal(row.netCents, 10000);
        assert.equal(row.lineId, 'l4200');
        assert.equal(row.date, '2027-03-07');
        assert.equal(row.source, 'stripe');
    });

    test('a repeated event is processed once', async () => {
        const db = church(connected);
        const d = deps(db, fakeStripe());
        const e = event('charge.succeeded', {id: 'ch_card'});
        await G.handleWebhook(d, e.body, e.sig);
        const writes = db.writes.length;
        assert.deepEqual(await G.handleWebhook(d, e.body, e.sig), {status: 200, result: 'repeat'});
        assert.equal(db.writes.length, writes);
    });

    test('another church\'s event, or a payment Mosaic didn\'t make, is left alone', async () => {
        const db = church(connected);
        const d = deps(db, fakeStripe());
        assert.equal((await send(d, 'charge.succeeded', {id: 'ch_card'}, 'acct_other')).result, 'not ours');
        assert.equal((await send(d, 'charge.succeeded', {id: 'ch_other'})).result, 'not a gift');
        assert.equal(db.store.has('finance_ledger/stripe_ch_other'), false);
    });

    test('a new giver is made and flagged Needs a look; a bank gift waits for its fee', async () => {
        const db = church(connected);
        const s = fakeStripe();
        await send(deps(db, s), 'charge.pending', {id: 'ch_bank'});
        const row = db.store.get('finance_ledger/stripe_ch_bank');
        assert.equal(row.feePending, true);
        assert.equal(row.netCents, 5000);
        const giver = db.store.get('finance_givers/' + row.giverId);
        assert.equal(giver.name, 'Bo Novak');
        assert.equal(giver.needsLook, true);
        assert.equal(giver.address, '1 Elm St');

        s.state.charges.ch_bank = Object.assign({}, s.state.charges.ch_bank, {status: 'succeeded', balance_transaction: {fee: 40, net: 4960}});
        assert.equal((await send(deps(db, s), 'charge.succeeded', {id: 'ch_bank'})).result, 'gift updated');
        const settled = db.store.get('finance_ledger/stripe_ch_bank');
        assert.equal(settled.feePending, false);
        assert.equal(settled.netCents, 4960);
        assert.equal(settled.giverId, row.giverId);
    });

    test('a gift whose email is on two givers goes to one and flags it Needs a look', async () => {
        const db = church(Object.assign({}, connected, {
            'finance_givers/gAda2': {kind: 'person', name: 'Ada L.', email: 'ada@example.org', personIds: [],
                outsideLineId: null, needsLook: false, mergedInto: null},
        }));
        await send(deps(db, fakeStripe()), 'charge.succeeded', {id: 'ch_card'});
        const row = db.store.get('finance_ledger/stripe_ch_card');
        assert.equal(db.store.get('finance_givers/' + row.giverId).needsLook, true);
    });

    test('a bank payment that fails after it was counted is money back out, tied to the gift', async () => {
        const db = church(connected);
        const s = fakeStripe();
        await send(deps(db, s), 'charge.pending', {id: 'ch_bank'});
        assert.equal((await send(deps(db, s), 'charge.failed', {id: 'ch_bank'})).result, 'bank payment failed');
        const back = db.store.get('finance_ledger/stripe_failed_ch_bank');
        assert.equal(back.direction, 'out');
        assert.equal(back.grossCents, 5000);
        assert.equal(back.reversalOf, 'stripe_ch_bank');
        assert.equal(db.store.get('finance_ledger/stripe_ch_bank').stripe.status, 'failed');
    });

    test('a refund adds a money-out row tied to the gift, once', async () => {
        const db = church(connected);
        const s = fakeStripe();
        await send(deps(db, s), 'charge.succeeded', {id: 'ch_card'});
        s.state.charges.ch_card = Object.assign({}, s.state.charges.ch_card,
            {refunds: {data: [{id: 're_1', amount: 2500, status: 'succeeded', created: Date.parse('2027-03-08T12:00:00Z') / 1000}]}});
        await send(deps(db, s), 'charge.refunded', {id: 'ch_card'});
        await send(deps(db, s), 'charge.refunded', {id: 'ch_card'});
        const back = db.store.get('finance_ledger/stripe_re_1');
        assert.equal(back.direction, 'out');
        assert.equal(back.grossCents, 2500);
        assert.equal(back.lineId, 'l4200');
        assert.equal(db.writes.filter(([k, p]) => p === 'finance_ledger/stripe_re_1').length, 1);
    });

    test('a refund heard before its gift brings the gift in first, so neither is lost', async () => {
        const db = church(connected);
        const s = fakeStripe();
        s.state.charges.ch_card = Object.assign({}, s.state.charges.ch_card,
            {refunds: {data: [{id: 're_1', amount: 2500, status: 'succeeded', created: Date.parse('2027-03-08T12:00:00Z') / 1000}]}});
        await send(deps(db, s), 'charge.refunded', {id: 'ch_card'});
        assert.equal(db.store.get('finance_ledger/stripe_ch_card').grossCents, 10330);
        assert.equal(db.store.get('finance_ledger/stripe_re_1').reversalOf, 'stripe_ch_card');
    });

    test('Stripe ending the connection shows Not connected', async () => {
        const db = church(connected);
        await send(deps(db, fakeStripe()), 'account.application.deauthorized', {id: 'ca_1'});
        assert.equal(db.store.get('finance_stripe_connection/status').state, 'disconnected');
        assert.equal(db.store.has('finance_private/stripe'), false);
    });
});

describe('payouts', () => {
    const deposit = {date: '2027-03-11', kind: 'deposit', source: 'quickbooks', direction: 'in', who: 'Checking',
        grossCents: 10000, netCents: 10000, feeCents: 0, lineId: null, fundId: 'general', status: 'unexplained',
        differenceCents: 10000, giftCount: 0, adjustmentCount: 0, quickbooks: {entity: 'Deposit', id: '40', lines: []}};

    test('a payout\'s QuickBooks deposit is linked to exactly its gifts and shows Explained', async () => {
        const db = church(Object.assign({'finance_ledger/qb_Deposit_40': deposit}, connected));
        const s = fakeStripe();
        await send(deps(db, s), 'charge.succeeded', {id: 'ch_card'});
        assert.equal((await send(deps(db, s), 'payout.paid', {id: 'po_1'})).result, 'payout linked');
        assert.equal(db.store.get('finance_ledger/stripe_ch_card').depositId, 'qb_Deposit_40');
        const dep = db.store.get('finance_ledger/qb_Deposit_40');
        assert.equal(dep.status, 'explained');
        assert.equal(dep.differenceCents, 0);
        assert.deepEqual(dep.split, [{lineId: 'l4200', cents: 10000}]);
        assert.equal(db.store.get('finance_stripe_payouts/po_1').depositId, 'qb_Deposit_40');
    });

    test('a payout whose deposit hasn\'t come from QuickBooks yet waits, and links once it does', async () => {
        const db = church(connected);
        const s = fakeStripe();
        await send(deps(db, s), 'charge.succeeded', {id: 'ch_card'});
        assert.equal((await send(deps(db, s), 'payout.paid', {id: 'po_1'})).result, 'payout waiting for its deposit');
        db.store.set('finance_ledger/qb_Deposit_40', JSON.parse(JSON.stringify(deposit)));
        assert.equal(await G.linkPayouts(db), 1);
        assert.equal(db.store.get('finance_ledger/qb_Deposit_40').status, 'explained');
    });
});

test('the form encoding Stripe reads', () => {
    assert.equal(decodeURIComponent(encode({a: {b: [{c: 1}]}, d: true, e: undefined})), 'a[b][0][c]=1&d=true');
});
