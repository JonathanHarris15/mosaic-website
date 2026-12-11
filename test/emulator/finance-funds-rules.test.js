const { describe, test, before, after, beforeEach } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const Levels = require('../../public/account-levels-core.js');

// MOS-25 — Funds, Transfers, repeating schedules and the bank balance sit behind
// the closed finance door (ADR 0087). Only `finance.full` reads or writes them;
// an elder with `finance.reports` gets fund balances through the financeTotals
// callable and nothing from the collections themselves. Amounts invented.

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
    'finance_funds/f1': { name: 'Member Benevolence', startingBalanceCents: 100000, startDate: '2027-01-01', closed: false },
    'finance_transfers/t1': { from: 'general', to: 'f1', cents: 5000, date: '2027-02-01', note: '', scheduleId: null },
    'finance_transfer_schedules/s1': { from: 'general', to: 'f1', cents: 5000, rule: { day: 1, months: null }, start: '2027-01-01', end: null, active: true, writtenThrough: null },
    'finance_bank_balances/b1': { cents: 2500000, asOf: '2027-01-03', enteredBy: 'treasurer', enteredAt: 1 },
    'finance_settings/main': { fyStartMonth: 1, bankBalance: { cents: 2500000, asOf: '2027-01-03' } },
};

suite('Funds: only finance.full opens the door', () => {
    /** @type {typeof import('@firebase/rules-unit-testing')} */
    let RT;
    /** @type {import('@firebase/rules-unit-testing').RulesTestEnvironment} */
    let env;

    before(async () => {
        RT = require('@firebase/rules-unit-testing');
        const [host, port] = HOST.split(':');
        env = await RT.initializeTestEnvironment({
            projectId: 'demo-finance-funds-rules',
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
        test(name + ' reads and writes funds, transfers, schedules and the bank balance', async () => {
            const db = as(name);
            for (const p of Object.keys(DOCS)) await RT.assertSucceeds(db.doc(p).get());
            for (const c of ['finance_funds', 'finance_transfers', 'finance_transfer_schedules', 'finance_bank_balances']) {
                await RT.assertSucceeds(db.collection(c).get());
            }
            await RT.assertSucceeds(db.doc('finance_funds/f2').set({ name: 'Savings', startingBalanceCents: 0, startDate: '2027-01-01', closed: false }));
            await RT.assertSucceeds(db.doc('finance_transfers/t2').set({ from: 'f1', to: 'f2', cents: 1, date: '2027-02-02', note: '', scheduleId: null }));
            await RT.assertSucceeds(db.doc('finance_bank_balances/b2').set({ cents: 1, asOf: '2027-02-01' }));
        });
    }

    for (const name of ['reports only', 'elder', 'member']) {
        test(name + ' can neither read nor write them', async () => {
            const db = as(name);
            for (const p of Object.keys(DOCS)) {
                await RT.assertFails(db.doc(p).get());
                await RT.assertFails(db.doc(p).set({ tampered: true }));
            }
            for (const c of ['finance_funds', 'finance_transfers', 'finance_transfer_schedules', 'finance_bank_balances']) {
                await RT.assertFails(db.collection(c).get());
            }
        });
    }

    test('signed out, nothing', async () => {
        const db = env.unauthenticatedContext().firestore();
        for (const p of Object.keys(DOCS)) await RT.assertFails(db.doc(p).get());
    });
});
