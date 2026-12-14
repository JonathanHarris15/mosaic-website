const { describe, test, before, after, beforeEach } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const Levels = require('../../public/account-levels-core.js');

// MOS-33 — a published report is frozen (ADR 0087). `finance.full` may read
// the copies, but nobody writes them from a browser, the treasurer included:
// financeReport writes them, and members read them through publishedReports.

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '';
const suite = HOST ? describe : /** @type {(name: string, body: () => void) => void} */ ((name) => test(name, { skip: 'no emulator' }, () => {}));

/** @type {Record<string, object>} */
const ACCOUNTS = {
    treasurer: { personId: 'p1', permissions: { 'core.sign_in': true, 'finance.full': true } },
    elder: Object.assign({ personId: 'p4' }, Levels.userWriteFromLevel('level_elder', null)),
    member: Object.assign({ personId: 'p5' }, Levels.userWriteFromLevel('level_member', null)),
};

const COPY = 'finance_published_reports/r1';

suite('Published reports: only Cloud Functions write them', () => {
    /** @type {typeof import('@firebase/rules-unit-testing')} */
    let RT;
    /** @type {import('@firebase/rules-unit-testing').RulesTestEnvironment} */
    let env;

    before(async () => {
        RT = require('@firebase/rules-unit-testing');
        const [host, port] = HOST.split(':');
        env = await RT.initializeTestEnvironment({
            projectId: 'demo-finance-published-rules',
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
            await db.doc(COPY).set({ label: 'FY2026 Q3', range: { start: '2026-07-01', end: '2026-09-30' }, superseded: false, model: {} });
        });
    });

    /** @param {string} name */
    const as = (name) => env.authenticatedContext(name, { firebase: { sign_in_provider: 'password' } }).firestore();

    test('the treasurer reads a copy but can\'t change, delete or add one', async () => {
        const db = as('treasurer');
        await RT.assertSucceeds(db.doc(COPY).get());
        await RT.assertFails(db.doc(COPY).update({ label: 'FY2026 Q4' }));
        await RT.assertFails(db.doc(COPY).delete());
        await RT.assertFails(db.doc('finance_published_reports/r2').set({ label: 'made up' }));
    });

    for (const name of ['elder', 'member']) {
        test(name + ' reads it only through the function', async () => {
            await RT.assertFails(as(name).doc(COPY).get());
            await RT.assertFails(as(name).collection('finance_published_reports').get());
        });
    }
});
