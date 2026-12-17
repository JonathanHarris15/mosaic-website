const { describe, test, before, after, beforeEach } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const Levels = require('../../public/account-levels-core.js');

// MOS-30 — online giving (ADR 0051, ADR 0087). A giver is signed out and
// reads nothing here: the give page goes through givePortal. The treasurer
// writes Payment portals; only the Stripe webhook writes what a payout
// carried and which events it has seen; nobody reads the church's account id.

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '';
const suite = HOST ? describe : /** @type {(name: string, body: () => void) => void} */ ((name) => test(name, { skip: 'no emulator' }, () => {}));

/** @type {Record<string, object>} */
const ACCOUNTS = {
    treasurer: { personId: 'p1', permissions: { 'core.sign_in': true, 'finance.full': true } },
    member: Object.assign({ personId: 'p5' }, Levels.userWriteFromLevel('level_member', null)),
};

const PORTAL = 'finance_portals/pt1';
const PAYOUT = 'finance_stripe_payouts/po_1';
const EVENT = 'finance_stripe_events/evt_1';
const ACCOUNT = 'finance_private/stripe';
const STATUS = 'finance_stripe_connection/status';

suite('Online giving: what a browser may touch', () => {
    /** @type {typeof import('@firebase/rules-unit-testing')} */
    let RT;
    /** @type {import('@firebase/rules-unit-testing').RulesTestEnvironment} */
    let env;

    before(async () => {
        RT = require('@firebase/rules-unit-testing');
        const [host, port] = HOST.split(':');
        env = await RT.initializeTestEnvironment({
            projectId: 'demo-finance-stripe-rules',
            firestore: {
                host, port: Number(port),
                rules: fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8'),
            },
        });
    });
    after(async () => { if (env) await env.cleanup(); });

    beforeEach(async () => {
        await env.clearFirestore();
        await env.withSecurityRulesDisabled(async (c) => {
            const db = c.firestore();
            for (const [name, data] of Object.entries(ACCOUNTS)) await db.doc('users/' + name).set(data);
            await db.doc(PORTAL).set({ slug: 'give', title: 'Give', fundIds: ['general'], active: true });
            await db.doc(PAYOUT).set({ amountCents: 10000, arrivalDay: '2026-12-01', rowIds: ['stripe_ch_1'], depositId: null });
            await db.doc(EVENT).set({ type: 'charge.succeeded' });
            await db.doc(ACCOUNT).set({ accountId: 'acct_1' });
            await db.doc(STATUS).set({ state: 'connected', manageUrl: 'https://billing.stripe.com/p/login/x' });
        });
    });

    /** @param {string} name */
    const as = (name) => env.authenticatedContext(name, { firebase: { sign_in_provider: 'password' } }).firestore();

    test('a signed-out giver reads no portal, payout or event', async () => {
        const db = env.unauthenticatedContext().firestore();
        await RT.assertFails(db.doc(PORTAL).get());
        await RT.assertFails(db.doc(PAYOUT).get());
        await RT.assertFails(db.doc(EVENT).get());
    });

    test('a member reads none of it either', async () => {
        const db = as('member');
        await RT.assertFails(db.doc(PORTAL).get());
        await RT.assertFails(db.doc(PAYOUT).get());
    });

    test('the treasurer makes and changes Payment portals', async () => {
        const db = as('treasurer');
        await RT.assertSucceeds(db.doc(PORTAL).get());
        await RT.assertSucceeds(db.doc(PORTAL).update({ active: false }));
        await RT.assertSucceeds(db.doc('finance_portals/pt2').set({ slug: 'missions', title: 'Missions', fundIds: ['general'], active: true }));
    });

    test('the treasurer reads payouts but can\'t change one or mark an event seen', async () => {
        const db = as('treasurer');
        await RT.assertSucceeds(db.doc(PAYOUT).get());
        await RT.assertFails(db.doc(PAYOUT).update({ depositId: 'dep_x' }));
        await RT.assertFails(db.doc('finance_stripe_events/evt_2').set({ type: 'charge.succeeded' }));
    });

    test('the treasurer reads the connection\'s status but can\'t point givers somewhere else', async () => {
        const db = as('treasurer');
        await RT.assertSucceeds(db.doc(STATUS).get());
        await RT.assertFails(db.doc(STATUS).update({ manageUrl: 'https://example.test/not-stripe' }));
    });

    test('nobody reads the church\'s Stripe account id, the treasurer included', async () => {
        await RT.assertFails(as('treasurer').doc(ACCOUNT).get());
        await RT.assertFails(as('treasurer').doc(ACCOUNT).set({ accountId: 'acct_2' }));
    });
});
