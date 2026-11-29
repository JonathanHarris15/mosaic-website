const { describe, test, before, after, beforeEach } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const Levels = require('../../public/account-levels-core.js');

// A member's own rows, as a member holding a saved permissions map.
//
// Every rule here lets a member in through a cheap "this row is yours" clause,
// and several used to put the costly rank helpers in front of it. Firestore
// refuses an evaluation that runs out of budget outright, so the clause at the
// end was never reached for an account holding a map — the same trap as
// calendar-read-rules.test.js, on the rows a member reads about themselves.

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '';
const suite = HOST ? describe : /** @type {(name: string, body: () => void) => void} */ ((name) => test(name, { skip: 'no emulator' }, () => {}));

/** @type {Record<string, object>} */
const MEMBERS = {
    'member, saved map': Object.assign({ personId: 'p1' }, Levels.userWriteFromLevel('level_member', null)),
    'member, preset only': { personId: 'p1', accountLevelId: 'level_member' },
    'viewer, saved map': Object.assign({ personId: 'p1' }, Levels.userWriteFromLevel('level_viewer', null)),
};

suite('A member\'s own rows: what the rules let each account read', () => {
    /** @type {typeof import('@firebase/rules-unit-testing')} */
    let RT;
    /** @type {import('@firebase/rules-unit-testing').RulesTestEnvironment} */
    let env;

    before(async () => {
        RT = require('@firebase/rules-unit-testing');
        const [host, port] = HOST.split(':');
        env = await RT.initializeTestEnvironment({
            projectId: 'demo-member-own-rows',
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
            for (const [name, data] of Object.entries(MEMBERS)) {
                await db.doc('users/' + uidFor(name)).set(data);
            }
            await db.doc('users/uid-other').set(Object.assign({ personId: 'p2' }, Levels.userWriteFromLevel('level_member', null)));
            await db.doc('event_occurrences/o1').set({ date: '2026-12-09', visibility: 'member', participantIds: ['p1', 'p2'], rosterShared: false });
            await db.doc('event_occurrences/o1/roster/r1').set({ roleSlug: 'ushers', personId: 'p1', state: 'pending' });
            await db.doc('event_occurrences/o1/roster/r2').set({ roleSlug: 'ushers', personId: 'p2', state: 'pending' });
            await db.doc('event_occurrences/o1/attendance/p1').set({ markedAt: 1 });
            await db.doc('people/p1').set({ name: 'Ann' });
            await db.doc('people/p1/away/a1').set({ from: '2026-12-01', to: '2026-12-05' });
            await db.doc('trades/t1').set({ holderId: 'p1', counterpartyId: 'p2', state: 'offered' });
            await db.doc('cover/c1').set({ visibility: 'member', occurrenceId: 'o1' });
            await db.doc('themes/default').set({ name: 'Default' });
            await db.doc('resources/r1').set({ name: 'Guide' });
        });
    });

    for (const name of Object.keys(MEMBERS)) {
        const as = () => env.authenticatedContext(uidFor(name), { firebase: { sign_in_provider: 'password' } }).firestore();

        test(name + ': their own roster row, on the Event and across Events', async () => {
            const db = as();
            await RT.assertSucceeds(db.doc('event_occurrences/o1/roster/r1').get());
            await RT.assertSucceeds(db.collection('event_occurrences/o1/roster').where('personId', '==', 'p1').get());
            await RT.assertSucceeds(db.collectionGroup('roster').where('personId', '==', 'p1').get());
            // and still nobody else's
            await RT.assertFails(db.doc('event_occurrences/o1/roster/r2').get());
        });

        test(name + ': a fellow participant\'s row once the roster is shared', async () => {
            await env.withSecurityRulesDisabled(async (c) => {
                await c.firestore().doc('event_occurrences/o1').update({ rosterShared: true });
            });
            await RT.assertSucceeds(as().doc('event_occurrences/o1/roster/r2').get());
        });

        test(name + ': their own attendance mark', async () => {
            await RT.assertSucceeds(as().doc('event_occurrences/o1/attendance/p1').get());
        });

        test(name + ': their own Away', async () => {
            await RT.assertSucceeds(as().collection('people/p1/away').get());
        });

        test(name + ': their own directory request', async () => {
            await RT.assertSucceeds(as().doc('directory_requests/' + uidFor(name) + '_link').get());
        });

        test(name + ': a Trade they are party to', async () => {
            const db = as();
            const allowed = name.startsWith('member');
            const read = db.collection('trades').where('holderId', '==', 'p1').get();
            await (allowed ? RT.assertSucceeds(read) : RT.assertFails(read));
        });
    }
});

/** @param {string} name */
function uidFor(name) { return 'uid-' + name.replace(/[^a-z]+/gi, '-'); }
