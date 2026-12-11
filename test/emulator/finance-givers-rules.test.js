const { describe, test, before, after, beforeEach } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const Levels = require('../../public/account-levels-core.js');

// MOS-26 — Givers sit behind the closed finance door (ADR 0087). Only
// `finance.full` reads or writes them. An elder reads People and the Pastoral
// Record, but never who gave: not with `finance.reports`, not as an elder.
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
    'finance_givers/g1': { kind: 'couple', name: 'Ben & Ada Okafor', email: '', address: '', personIds: ['p4', 'p5'], externalLineId: null, needsLook: false, mergedInto: null },
    'finance_givers/g2': { kind: 'organization', name: 'Harbor Fellowship', email: 'office@harbor.example', address: '', personIds: [], externalLineId: null, needsLook: true, mergedInto: null },
};

suite('Givers: only finance.full opens the door', () => {
    /** @type {typeof import('@firebase/rules-unit-testing')} */
    let RT;
    /** @type {import('@firebase/rules-unit-testing').RulesTestEnvironment} */
    let env;

    before(async () => {
        RT = require('@firebase/rules-unit-testing');
        const [host, port] = HOST.split(':');
        env = await RT.initializeTestEnvironment({
            projectId: 'demo-finance-givers-rules',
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
        test(name + ' reads and writes givers', async () => {
            const db = as(name);
            for (const p of Object.keys(DOCS)) await RT.assertSucceeds(db.doc(p).get());
            await RT.assertSucceeds(db.collection('finance_givers').get());
            await RT.assertSucceeds(db.doc('finance_givers/g3').set({ kind: 'person', name: 'Nell Ware', personIds: [], needsLook: true, mergedInto: null }));
        });
    }

    for (const name of ['reports only', 'elder', 'member']) {
        test(name + ' can neither read nor write them', async () => {
            const db = as(name);
            for (const p of Object.keys(DOCS)) {
                await RT.assertFails(db.doc(p).get());
                await RT.assertFails(db.doc(p).set({ tampered: true }));
            }
            await RT.assertFails(db.collection('finance_givers').get());
        });
    }

    test('signed out, nothing', async () => {
        const db = env.unauthenticatedContext().firestore();
        for (const p of Object.keys(DOCS)) await RT.assertFails(db.doc(p).get());
    });
});
