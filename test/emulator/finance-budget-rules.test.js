const { describe, test, before, after, beforeEach } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const Levels = require('../../public/account-levels-core.js');

// MOS-24 — Budget lines, the yearly Budget and the finance settings sit behind
// the closed finance door (ADR 0087). Only `finance.full` reads or writes them;
// an elder with `finance.reports` gets totals through the financeTotals callable
// and nothing from the collections themselves.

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
    'finance_lines/l2110': { number: 2110, name: 'Venue Lease', parentId: null, kind: 'spending', retired: false },
    'finance_budgets/2027': { year: 2027, amounts: { l2110: 1800000 }, quarters: {} },
    'finance_budget_drafts/2028': { year: 2028, amounts: { l2110: 1900000 }, quarters: {}, added: [], changes: {} },
    'finance_settings/main': { fyStartMonth: 1 },
};

suite('Budget: only finance.full opens the door', () => {
    /** @type {typeof import('@firebase/rules-unit-testing')} */
    let RT;
    /** @type {import('@firebase/rules-unit-testing').RulesTestEnvironment} */
    let env;

    before(async () => {
        RT = require('@firebase/rules-unit-testing');
        const [host, port] = HOST.split(':');
        env = await RT.initializeTestEnvironment({
            projectId: 'demo-finance-budget-rules',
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
        test(name + ' reads and writes lines, budgets and settings', async () => {
            const db = as(name);
            for (const p of Object.keys(DOCS)) await RT.assertSucceeds(db.doc(p).get());
            await RT.assertSucceeds(db.collection('finance_lines').get());
            await RT.assertSucceeds(db.doc('finance_lines/l2120').set({ number: 2120, name: 'Office', parentId: null, kind: 'spending', retired: false }));
            await RT.assertSucceeds(db.doc('finance_budgets/2028').set({ year: 2028, amounts: {}, quarters: {} }));
            await RT.assertSucceeds(db.doc('finance_settings/main').set({ fyStartMonth: 7 }));
        });
    }

    for (const name of ['reports only', 'elder', 'member']) {
        test(name + ' can neither read nor write them', async () => {
            const db = as(name);
            for (const p of Object.keys(DOCS)) {
                await RT.assertFails(db.doc(p).get());
                await RT.assertFails(db.doc(p).set({ tampered: true }));
            }
            await RT.assertFails(db.collection('finance_lines').get());
        });
    }

    test('signed out, nothing', async () => {
        const db = env.unauthenticatedContext().firestore();
        for (const p of Object.keys(DOCS)) await RT.assertFails(db.doc(p).get());
    });
});
