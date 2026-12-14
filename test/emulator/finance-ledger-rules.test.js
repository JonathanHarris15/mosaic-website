const { describe, test, before, after, beforeEach } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const Levels = require('../../public/account-levels-core.js');

// MOS-27 — the Ledger sits behind the closed finance door (ADR 0087).
// `finance.full` reads it; nobody writes it from a browser, the treasurer
// included: every row is written by a Cloud Function (financeEntry, the
// QuickBooks and Stripe syncs), because a check's line is decided from
// Membership Changes. An elder or member never reads who gave.
// The names below are made up.

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '';
const suite = HOST ? describe : /** @type {(name: string, body: () => void) => void} */ ((name) => test(name, { skip: 'no emulator' }, () => {}));

/** @type {Record<string, object>} */
const ACCOUNTS = {
    treasurer: { personId: 'p1', permissions: { 'core.sign_in': true, 'finance.full': true } },
    'super admin': Object.assign({ personId: 'p2' }, Levels.userWriteFromLevel('level_super_admin', null)),
    'reports only': { personId: 'p3', permissions: { 'core.sign_in': true, 'finance.reports': true } },
    elder: Object.assign({ personId: 'p4' }, Levels.userWriteFromLevel('level_elder', null)),
    member: Object.assign({ personId: 'p5' }, Levels.userWriteFromLevel('level_member', null)),
};

const DOCS = {
    'finance_ledger/x1': { date: '2027-01-10', direction: 'in', source: 'check', kind: 'gift', giverId: 'g1', who: 'Ada Lindqvist', lineId: 'l6100', fundId: 'general', grossCents: 20000, feeCents: 0, netCents: 20000, depositId: null, needsLook: false },
    'finance_ledger/x2': { date: '2027-01-10', direction: 'in', source: 'cash', kind: 'gift', giverId: null, who: 'Anonymous', lineId: 'l6100', fundId: 'general', grossCents: 6000, feeCents: 0, netCents: 6000, depositId: null, needsLook: false },
};

suite('Ledger: finance.full reads it, only Cloud Functions write it', () => {
    /** @type {typeof import('@firebase/rules-unit-testing')} */
    let RT;
    /** @type {import('@firebase/rules-unit-testing').RulesTestEnvironment} */
    let env;

    before(async () => {
        RT = require('@firebase/rules-unit-testing');
        const [host, port] = HOST.split(':');
        env = await RT.initializeTestEnvironment({
            projectId: 'demo-finance-ledger-rules',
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
            for (const [name, data] of Object.entries(ACCOUNTS)) await db.doc('users/' + name.replace(/ /g, '-')).set(data);
            for (const [p, data] of Object.entries(DOCS)) await db.doc(p).set(data);
        });
    });

    /** @param {string} name */
    function as(name) {
        return env.authenticatedContext(name.replace(/ /g, '-'), { firebase: { sign_in_provider: 'password' } }).firestore();
    }

    for (const name of ['treasurer', 'super admin']) {
        test(name + ' reads the Ledger but can\'t write it', async () => {
            const db = as(name);
            for (const p of Object.keys(DOCS)) await RT.assertSucceeds(db.doc(p).get());
            await RT.assertSucceeds(db.collection('finance_ledger').get());
            await RT.assertFails(db.doc('finance_ledger/x1').update({ lineId: 'l6290' }));
            await RT.assertFails(db.doc('finance_ledger/x2').delete());
            await RT.assertFails(db.doc('finance_ledger/new').set({ date: '2027-01-11', grossCents: 100 }));
        });
    }

    test('the treasurer still writes the other finance collections', async () => {
        await RT.assertSucceeds(as('treasurer').doc('finance_funds/f1').set({ name: 'Youth Trip', startingBalanceCents: 0, startDate: '2027-01-01', closed: false }));
    });

    for (const name of ['reports only', 'elder', 'member']) {
        test(name + ' can neither read nor write it', async () => {
            const db = as(name);
            for (const p of Object.keys(DOCS)) {
                await RT.assertFails(db.doc(p).get());
                await RT.assertFails(db.doc(p).set({ tampered: true }));
            }
            await RT.assertFails(db.collection('finance_ledger').get());
        });
    }

    test('signed out, nothing', async () => {
        const db = env.unauthenticatedContext().firestore();
        for (const p of Object.keys(DOCS)) await RT.assertFails(db.doc(p).get());
    });
});
