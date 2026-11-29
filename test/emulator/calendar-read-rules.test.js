const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const Store = require('../../public/events-store.js');
const AccessCore = require('../../public/access-core.js');
const Levels = require('../../public/account-levels-core.js');

// The Calendar's own read, as each kind of account, against the real rules.
//
// Firestore refuses a WHOLE query if any row it could return would fail the
// rule, so a query that asks for one rung too many is not a smaller calendar,
// it is "The calendar could not be read". The text-shape tests cannot catch
// that; only the rules engine can.

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '';
const suite = HOST ? describe : /** @type {(name: string, body: () => void) => void} */ ((name) => test(name, { skip: 'no emulator' }, () => {}));

const RANGE = { from: '2026-10-01', to: '2027-02-28' };

/** @type {Record<string, object>} */
const ACCOUNTS = {
    'member, preset only': { personId: 'p1', accountLevelId: 'level_member' },
    'member, saved map': Object.assign({ personId: 'p1' }, Levels.userWriteFromLevel('level_member', null)),
    'viewer, preset only': { personId: 'p1', accountLevelId: 'level_viewer' },
    'viewer, saved map': Object.assign({ personId: 'p1' }, Levels.userWriteFromLevel('level_viewer', null)),
    'editor, saved map': Object.assign({ personId: 'p1' }, Levels.userWriteFromLevel('level_editor', null)),
    'admin, saved map': Object.assign({ personId: 'p1' }, Levels.userWriteFromLevel('level_admin', null)),
    'elder, saved map': Object.assign({ personId: 'p1' }, Levels.userWriteFromLevel('level_elder', null)),
    'pastoral assistant, saved map': Object.assign({ personId: 'p1' }, Levels.userWriteFromLevel('level_pastoral_assistant', null)),
    'hymns-only custom level': { personId: 'p1', permissions: { 'core.sign_in': true, 'hymns.edit': true } },
    'roles-manager custom level': { personId: 'p1', permissions: { 'core.sign_in': true, 'roles.manager.edit': true } },
    'calendar-editor custom level': { personId: 'p1', permissions: { 'core.sign_in': true, 'visibility.rung.public': true, 'visibility.rung.member': true, 'calendar.view': true, 'calendar.events.edit': true } },
    'participant-rung custom level': { personId: 'p1', permissions: { 'core.sign_in': true, 'visibility.rung.public': true, 'visibility.rung.member': true, 'visibility.rung.participant': true, 'directory.view': true } },
    'elder-rung custom level': { personId: 'p1', permissions: { 'core.sign_in': true, 'visibility.rung.public': true, 'visibility.rung.member': true, 'visibility.rung.elder': true, 'directory.view': true } },
};

suite('Calendar read: what the rules let each account load', () => {
    /** @type {typeof import('@firebase/rules-unit-testing')} */
    let RT;
    /** @type {import('@firebase/rules-unit-testing').RulesTestEnvironment} */
    let env;

    before(async () => {
        RT = require('@firebase/rules-unit-testing');
        const [host, port] = HOST.split(':');
        env = await RT.initializeTestEnvironment({
            projectId: 'demo-calendar-read-rules',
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
            const rungs = ['public', 'member', 'participant', 'editor', 'elder'];
            for (const v of rungs) {
                await db.doc('events/s_' + v).set({
                    name: 'Series ' + v, visibility: v, roleSlugs: ['ushers'],
                    recurrence: { freq: 'weekly', weekday: 3, startDate: '2026-01-07' },
                });
                await db.doc('event_occurrences/s_' + v + '__2026-12-09').set({
                    seriesId: 's_' + v, date: '2026-12-09', visibility: v,
                    participantIds: ['p1'], rosterShared: false,
                });
                await db.doc('event_occurrences/s_' + v + '__2026-12-09/roster/ushers__s1__p1').set({
                    roleSlug: 'ushers', slotId: 's1', personId: 'p1', state: 'pending',
                });
            }
            await db.doc('events/sunday_service').set({ name: 'Sunday Service', roleSlugs: [] });
            for (const [name, data] of Object.entries(ACCOUNTS)) {
                await db.doc('users/' + uidFor(name)).set(data);
            }
        });
    });

    for (const name of Object.keys(ACCOUNTS)) {
        test(name + ' can load the calendar', async () => {
            const db = env.authenticatedContext(uidFor(name), { firebase: { sign_in_provider: 'password' } }).firestore();
            const flags = AccessCore.pageFlags(ACCOUNTS[name]);
            const rows = await Store.loadCalendar(db, {
                rank: flags.account,
                personId: ACCOUNTS[name].personId,
                from: RANGE.from,
                to: RANGE.to,
                staffingFrom: AccessCore.writesAsEditor(flags.account) ? '2026-11-29' : null,
            });
            const mine = rows.filter(o => o.id === 's_participant__2026-12-09');
            assert.strictEqual(mine.length, 1, 'the participant-only Event they are on is on their calendar');
        });
    }

    // The Files tab on that same Event. Same rule shape, same trap.
    test('a member on a participant-only Event can open its files and documents', async () => {
        const name = 'member, saved map';
        await env.withSecurityRulesDisabled(async (c) => {
            const occ = c.firestore().doc('event_occurrences/s_participant__2026-12-09');
            await occ.collection('attachments').doc('a1').set({ name: 'flyer.pdf' });
            await occ.collection('documents').doc('d1').set({ title: 'Plan' });
        });
        const db = env.authenticatedContext(uidFor(name), { firebase: { sign_in_provider: 'password' } }).firestore();
        const occ = db.doc('event_occurrences/s_participant__2026-12-09');
        await RT.assertSucceeds(occ.collection('attachments').get());
        await RT.assertSucceeds(occ.collection('documents').get());
    });

    // isKiosk() sits LAST in these rules now, behind the cheap clauses. The
    // church's kiosk account holds a saved map too, so it must still get there.
    test('the kiosk still reads every Event, its attendance and its files', async () => {
        await env.withSecurityRulesDisabled(async (c) => {
            const db = c.firestore();
            await db.doc('users/uid-kiosk').set(Levels.userWriteFromLevel('level_kiosk', null));
            await db.doc('event_occurrences/s_elder__2026-12-09/attendance/p1').set({ markedAt: 1 });
            await db.doc('event_occurrences/s_elder__2026-12-09/attachments/a1').set({ name: 'flyer.pdf' });
        });
        const db = env.authenticatedContext('uid-kiosk', { firebase: { sign_in_provider: 'password' } }).firestore();
        await RT.assertSucceeds(Store.loadKioskOccurrences(db));
        await RT.assertSucceeds(Store.loadKioskSeries(db));
        await RT.assertSucceeds(db.collection('event_occurrences/s_elder__2026-12-09/attendance').get());
        await RT.assertSucceeds(db.collection('event_occurrences/s_elder__2026-12-09/attachments').get());
    });

    // ── Nothing widened ─────────────────────────────────────────────────────

    test('a member still cannot list participant-only Events they are not on', async () => {
        const db = env.authenticatedContext(uidFor('member, saved map'), { firebase: { sign_in_provider: 'password' } }).firestore();
        await RT.assertFails(db.collection('event_occurrences').where('visibility', '==', 'participant').get());
        await RT.assertFails(db.collection('event_occurrences').where('visibility', 'in', ['editor', 'elder']).get());
    });

    test('a member not on a participant-only Event cannot read it or its files', async () => {
        await env.withSecurityRulesDisabled(async (c) => {
            const db = c.firestore();
            await db.doc('users/uid-outsider').set(Object.assign({ personId: 'p2' }, Levels.userWriteFromLevel('level_member', null)));
            await db.doc('event_occurrences/s_participant__2026-12-09/attachments/a1').set({ name: 'flyer.pdf' });
        });
        const db = env.authenticatedContext('uid-outsider', { firebase: { sign_in_provider: 'password' } }).firestore();
        await RT.assertFails(db.doc('event_occurrences/s_participant__2026-12-09').get());
        await RT.assertFails(db.doc('event_occurrences/s_participant__2026-12-09/attachments/a1').get());
    });
});

/** @param {string} name */
function uidFor(name) { return 'uid-' + name.replace(/[^a-z]+/gi, '-'); }
