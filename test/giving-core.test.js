const { test, describe } = require('node:test');
const assert = require('node:assert');

// MOS-30 — the pure model for online giving through Stripe.
//
// A church takes gifts through its own Stripe account through Payment
// portals. Each charge becomes one gift row in the Ledger with gross, fee and
// net; a refund or a failed bank payment is money back out on the same line;
// a payout links itself to the QuickBooks deposit it became.
//
// Names and amounts are invented. Charges are shaped like Stripe's test-mode
// events. No Firestore, no browser.

const Core = require('../public/giving-core.js');

describe('fees', () => {
    test('a card payment costs 2.9% and 30 cents', () => {
        assert.strictEqual(Core.feeFor('card', 10000), 320);
    });

    test('a bank payment costs 0.8%, at most $5', () => {
        assert.strictEqual(Core.feeFor('bank', 10000), 80);
        assert.strictEqual(Core.feeFor('bank', 500000), 500);
    });

    test('covering the fee charges just enough that the church gets the whole gift', () => {
        for (const method of ['card', 'bank']) {
            for (const amount of [100, 2500, 10000, 33333, 62500, 100000, 1000000]) {
                const gross = Core.coverFee(amount, method);
                assert.ok(gross - Core.feeFor(method, gross) >= amount, `${method} ${amount}: short`);
                assert.ok(gross - 1 - Core.feeFor(method, gross - 1) < amount, `${method} ${amount}: not the smallest`);
            }
        }
    });

    test('a $100 card gift with the fee covered is $103.30', () => {
        assert.strictEqual(Core.coverFee(10000, 'card'), 10330);
    });

    test('a large bank gift with the fee covered adds exactly the $5 cap', () => {
        assert.strictEqual(Core.coverFee(1000000, 'bank'), 1000500);
    });
});

describe('portals', () => {
    const funds = [{ id: 'f-bldg', name: 'Building' }, { id: 'f-old', name: 'Old appeal', closed: true }];
    const portal = (/** @type {*} */ p) => Object.assign({ slug: 'give', title: 'Give', text: '', fundIds: ['general'], active: true }, p);

    test('a portal set to General is fine', () => {
        assert.deepStrictEqual(Core.portalErrors(portal({}), funds, []), []);
    });

    test('a link must be lowercase letters, numbers and dashes, and not taken', () => {
        assert.deepStrictEqual(Core.portalErrors(portal({ slug: 'Give Now' }), funds, []), ['slug']);
        assert.deepStrictEqual(Core.portalErrors(portal({ slug: '-give' }), funds, []), ['slug']);
        assert.deepStrictEqual(Core.portalErrors(portal({}), funds, ['give']), ['slug-taken']);
    });

    test('a portal needs a title and at least one open fund', () => {
        assert.deepStrictEqual(Core.portalErrors(portal({ title: '  ' }), funds, []), ['title']);
        assert.deepStrictEqual(Core.portalErrors(portal({ fundIds: [] }), funds, []), ['funds']);
        assert.deepStrictEqual(Core.portalErrors(portal({ fundIds: ['f-old'] }), funds, []), ['fund-closed']);
        assert.deepStrictEqual(Core.portalErrors(portal({ fundIds: ['nope'] }), funds, []), ['fund-closed']);
        assert.deepStrictEqual(Core.portalErrors(portal({ fundIds: ['general', 'general'] }), funds, []), ['funds']);
    });

    test('a link is made from the title', () => {
        assert.strictEqual(Core.slugFrom('Building Fund — 2027!'), 'building-fund-2027');
        assert.strictEqual(Core.slugFrom('Café Night'), 'cafe-night');
    });

    test('a visitor sees the portal\'s open funds by name, and nothing about who made it', () => {
        const view = Core.publicPortal(
            Object.assign(portal({ fundIds: ['general', 'f-bldg', 'f-old'] }), { id: 'p1', createdBy: 'u1' }),
            funds, { canTakePayments: true, churchName: 'Grace Church' }, 'General');
        assert.deepStrictEqual(view, {
            title: 'Give', text: '', open: true, why: '', churchName: 'Grace Church',
            funds: [{ id: 'general', name: 'General' }, { id: 'f-bldg', name: 'Building' }],
        });
    });

    test('a turned-off portal is closed politely', () => {
        const view = Core.publicPortal(portal({ active: false }), funds, { canTakePayments: true }, 'General');
        assert.strictEqual(view.open, false);
        assert.match(view.why, /closed/);
    });

    test('nothing opens until the church\'s Stripe can take payments', () => {
        assert.strictEqual(Core.publicPortal(portal({}), funds, null, 'General').open, false);
        assert.strictEqual(Core.publicPortal(portal({}), funds, { canTakePayments: false }, 'General').open, false);
    });
});

describe('a gift before Checkout', () => {
    const gift = (/** @type {*} */ g) => Object.assign({
        amountCents: 5000, frequency: 'once', method: 'card', coverFee: false,
        name: 'Ada Lindqvist', email: 'Ada@Example.org', address: '1 Elm St, Bryan TX',
    }, g);

    test('a filled-in gift to a one-fund portal is fine with no fund picked', () => {
        assert.deepStrictEqual(Core.giftErrors(gift({}), ['general']), []);
    });

    test('a several-fund portal needs one of its funds picked', () => {
        assert.deepStrictEqual(Core.giftErrors(gift({}), ['general', 'f-bldg']), ['fund']);
        assert.deepStrictEqual(Core.giftErrors(gift({ fundId: 'f-other' }), ['general', 'f-bldg']), ['fund']);
        assert.deepStrictEqual(Core.giftErrors(gift({ fundId: 'f-bldg' }), ['general', 'f-bldg']), []);
    });

    test('amount, name, email and address are required', () => {
        assert.deepStrictEqual(Core.giftErrors(gift({ amountCents: 50 }), ['general']), ['amount']);
        assert.deepStrictEqual(Core.giftErrors(gift({ amountCents: 12.5 }), ['general']), ['amount']);
        assert.deepStrictEqual(Core.giftErrors(gift({ name: ' ' }), ['general']), ['name']);
        assert.deepStrictEqual(Core.giftErrors(gift({ email: 'ada' }), ['general']), ['email']);
        assert.deepStrictEqual(Core.giftErrors(gift({ address: '' }), ['general']), ['address']);
    });

    test('a one-time card gift is a donation Checkout on card, with its details in metadata', () => {
        const p = Core.checkoutParams(gift({ coverFee: true }), { id: 'p1', fundIds: ['general'] },
            { returnUrl: 'https://x.web.app/give.html?p=give&done={CHECKOUT_SESSION_ID}', fundName: 'General', personId: 'per1' });
        assert.strictEqual(p.mode, 'payment');
        assert.strictEqual(p.ui_mode, 'embedded');
        assert.strictEqual(p.submit_type, 'donate');
        assert.deepStrictEqual(p.payment_method_types, ['card']);
        assert.strictEqual(p.line_items[0].price_data.unit_amount, 5180);
        assert.strictEqual(p.line_items[0].price_data.recurring, undefined);
        assert.strictEqual(p.customer_email, 'ada@example.org');
        assert.deepStrictEqual(p.payment_intent_data.metadata, p.metadata);
        assert.strictEqual(p.payment_intent_data.receipt_email, 'ada@example.org', 'Stripe emails the receipt');
        assert.strictEqual(p.customer_creation, undefined, 'a one-time giver is not a Stripe customer with nothing to manage');
        assert.deepStrictEqual(p.metadata, {
            mosaic: 'gift', portalId: 'p1', fundId: 'general', amountCents: '5000', coverFee: 'yes',
            name: 'Ada Lindqvist', email: 'ada@example.org', address: '1 Elm St, Bryan TX', personId: 'per1',
        });
    });

    test('a monthly bank gift is a subscription whose every charge carries the gift details', () => {
        const p = Core.checkoutParams(gift({ frequency: 'monthly', method: 'bank', fundId: 'f-bldg' }),
            { id: 'p2', fundIds: ['general', 'f-bldg'] }, { returnUrl: 'r', fundName: 'Building' });
        assert.strictEqual(p.mode, 'subscription');
        assert.deepStrictEqual(p.payment_method_types, ['us_bank_account']);
        assert.deepStrictEqual(p.line_items[0].price_data.recurring, { interval: 'month' });
        assert.strictEqual(p.line_items[0].price_data.unit_amount, 5000);
        assert.strictEqual(p.subscription_data.metadata.fundId, 'f-bldg');
        assert.strictEqual(p.payment_intent_data, undefined);
        assert.strictEqual(p.line_items[0].price_data.product_data.name, 'Gift to Building');
    });
});

describe('what a portal has taken', () => {
    test('a portal\'s total is its gifts less their refunds and failed bank payments', () => {
        const row = (/** @type {*} */ r) => Object.assign({ source: 'stripe', kind: 'gift', direction: 'in' }, r);
        const totals = Core.portalTotals([
            row({ grossCents: 10330, stripe: { portalId: 'p1' } }),
            row({ grossCents: 5000, stripe: { portalId: 'p1' } }),
            row({ grossCents: 5000, direction: 'out', stripe: { portalId: 'p1' } }),
            row({ grossCents: 2500, stripe: { portalId: 'p2' } }),
            row({ grossCents: 999, source: 'quickbooks' }),
            row({ grossCents: 700, kind: 'registration', stripe: { portalId: 'p2' } }),
        ]);
        assert.deepStrictEqual(totals, { p1: 10330, p2: 2500 });
    });
});

describe('a charge in the Ledger', () => {
    const meta = { mosaic: 'gift', portalId: 'p1', fundId: 'f-bldg', name: 'Ada Lindqvist', email: 'ada@example.org' };
    const ctx = { day: '2027-03-07', giver: { id: 'g1', name: 'Ada Lindqvist' }, answer: { lineId: 'l4100', reason: 'Ada was a Member on Mar 7, 2027' } };
    const charge = (/** @type {*} */ c) => Object.assign({
        id: 'ch_1', amount: 10330, created: 1804435200, status: 'succeeded',
        payment_method_details: { type: 'card' },
        balance_transaction: { id: 'txn_1', fee: 330, net: 10000 },
        payment_intent: { id: 'pi_1', metadata: meta }, invoice: null,
    }, c);

    test('a charge Mosaic did not make is not a gift', () => {
        assert.strictEqual(Core.giftMeta(charge({ payment_intent: { id: 'pi_9', metadata: {} } })), null);
        assert.strictEqual(Core.giftMeta(charge({ payment_intent: 'pi_9' })), null);
    });

    test('a card gift lands with gross, fee and net, the giver, the line and the fund', () => {
        assert.deepStrictEqual(Core.giftRow(charge({}), ctx), {
            date: '2027-03-07', receivedDate: '2027-03-07', direction: 'in', source: 'stripe', kind: 'gift',
            giverId: 'g1', who: 'Ada Lindqvist', lineId: 'l4100', lineReason: 'Ada was a Member on Mar 7, 2027',
            lineByHand: false, lineSource: null, fundId: 'f-bldg',
            grossCents: 10330, feeCents: 330, netCents: 10000, feePending: false,
            depositId: null, needsLook: false, imported: false,
            stripe: { chargeId: 'ch_1', paymentIntentId: 'pi_1', invoiceId: null, subscriptionId: null, portalId: 'p1', method: 'card', status: 'paid' },
        });
        assert.strictEqual(Core.giftRowId('ch_1'), 'stripe_ch_1');
    });

    test('a bank gift still settling shows its fee as pending', () => {
        const row = Core.giftRow(charge({ status: 'pending', balance_transaction: null, payment_method_details: { type: 'us_bank_account' } }), ctx);
        assert.strictEqual(row.feePending, true);
        assert.strictEqual(row.feeCents, null);
        assert.strictEqual(row.netCents, 10330);
        assert.strictEqual(row.stripe.method, 'bank');
        assert.strictEqual(row.stripe.status, 'pending');
    });

    test('each month of a monthly gift is read from its subscription', () => {
        const monthly = charge({
            id: 'ch_2', payment_intent: { id: 'pi_2', metadata: {} },
            invoice: { id: 'in_2', subscription: { id: 'sub_1', metadata: meta } },
        });
        assert.deepStrictEqual(Core.giftMeta(monthly), meta);
        const row = Core.giftRow(monthly, ctx);
        assert.strictEqual(row.stripe.subscriptionId, 'sub_1');
        assert.strictEqual(row.stripe.invoiceId, 'in_2');
    });

    test('a gift with no line yet needs a look', () => {
        assert.strictEqual(Core.giftRow(charge({}), Object.assign({}, ctx, { answer: { lineId: null, reason: 'No line' } })).needsLook, true);
    });

    test('a sync updates only Stripe\'s own facts', () => {
        assert.deepStrictEqual(Object.keys(Core.stripeFacts(Core.giftRow(charge({}), ctx))).sort(),
            ['feeCents', 'feePending', 'grossCents', 'netCents', 'stripe']);
    });

    test('a refund is money out on the gift\'s giver, line and fund, tied to the gift', () => {
        const gift = Object.assign(Core.giftRow(charge({}), ctx), { lineId: 'l4200', lineByHand: true, lineSource: 'person' });
        const back = Core.reversalRow(gift, { id: 'stripe_ch_1', day: '2027-03-09', amountCents: 2500, why: 'refund', refundId: 're_1' });
        assert.strictEqual(back.direction, 'out');
        assert.strictEqual(back.kind, 'gift');
        assert.strictEqual(back.giverId, 'g1');
        assert.strictEqual(back.lineId, 'l4200');
        assert.strictEqual(back.lineByHand, true);
        assert.strictEqual(back.fundId, 'f-bldg');
        assert.strictEqual(back.grossCents, 2500);
        assert.strictEqual(back.netCents, 2500);
        assert.strictEqual(back.reversalOf, 'stripe_ch_1');
        assert.strictEqual(back.stripe.refundId, 're_1');
        assert.strictEqual(Core.refundRowId('re_1'), 'stripe_re_1');
    });
});

describe('payouts', () => {
    test('a payout carried the gifts, refunds and failed bank payments in it', () => {
        assert.deepStrictEqual(Core.payoutRows([
            { type: 'charge', source: 'ch_1', net: 10000 },
            { type: 'payment', source: { id: 'py_2' }, net: 4920 },
            { type: 'refund', source: 're_1', net: -2500 },
            { type: 'payment_failure_refund', source: { id: 'pfr_1', charge: 'py_3' }, net: -3000 },
            { type: 'adjustment', source: 'adj_1', net: -1500 },
            { type: 'payout', source: 'po_1', net: -7920 },
        ]), {
            rowIds: ['stripe_ch_1', 'stripe_py_2', 'stripe_re_1', 'stripe_failed_py_3'],
            otherCents: -1500,
        });
    });

    const dep = (/** @type {*} */ d) => Object.assign({ id: 'qb_Deposit_1', date: '2027-03-10', grossCents: 12420, giftCount: 0, adjustmentCount: 0 }, d);

    test('a payout becomes the one deposit of the same amount a few days either side', () => {
        const payout = { amountCents: 12420, arrivalDay: '2027-03-09' };
        assert.strictEqual(Core.payoutDeposit(payout, [dep({}), dep({ id: 'qb_Deposit_2', grossCents: 999 })]), 'qb_Deposit_1');
        assert.strictEqual(Core.payoutDeposit(payout, [dep({ date: '2027-03-20' })]), null);
    });

    test('a deposit already linked, or two that fit, are left for a person', () => {
        const payout = { amountCents: 12420, arrivalDay: '2027-03-09' };
        assert.strictEqual(Core.payoutDeposit(payout, [dep({ giftCount: 3 })]), null);
        assert.strictEqual(Core.payoutDeposit(payout, [dep({}), dep({ id: 'qb_Deposit_2', date: '2027-03-08' })]), null);
    });
});

describe('the connection', () => {
    test('Settings shows the account\'s name and whether it can take payments yet', () => {
        assert.deepStrictEqual(Core.accountStatus({
            charges_enabled: true, business_profile: { name: 'Grace Church' }, requirements: { currently_due: [] },
        }), { accountName: 'Grace Church', canTakePayments: true, needsInfo: false });
        assert.deepStrictEqual(Core.accountStatus({
            charges_enabled: false, settings: { dashboard: { display_name: 'Grace' } }, requirements: { currently_due: ['external_account'] },
        }), { accountName: 'Grace', canTakePayments: false, needsInfo: true });
    });
});
