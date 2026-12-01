const { describe, test, before, beforeEach } = require('node:test');
const assert = require('node:assert');
const H = require('./harness.js');
const writes = require('../../functions/assignment-writes.js');

/** @typedef {import('firebase-admin/firestore').Firestore} Firestore */
/**
 * One judged place, as `judgeCover` hands it back.
 * @typedef {{id: string, permitted: boolean, reason: ?string,
 *     warning: ?string, askerName: ?string}} Judged
 */

// The cover list judged for its reader (ADR-0030 §2, as amended). Whether a
// place breaks a Role's rules can turn on who ELSE is on the team, which a
// member's page cannot read — so the server judges the list, and the page only
// shows what it says you may take, with who is asking.

const suite = H.skipReason ? /** @type {(name: string, body: () => void) => void} */ ((n) => test(n, { skip: H.skipReason }, () => {})) : describe;
const OCC = 'occ-kids';
const ANN = 'person-ann';
const BOB = 'person-bob';
const CAT = 'person-cat';
const DAN = 'person-dan';
const EVE = 'person-eve';
const COVER_ID = OCC + '__kids__s3';

/**
 * One Assignment, as the roster holds it.
 * @param {string} slotId its slot
 * @param {string} personId who holds it
 * @param {string} state pending, confirmed or declined
 * @return {object} the row
 */
const row = (slotId, personId, state) => ({ roleSlug: 'kids', slotId, personId, state, stateSetBy: null, stateSetAt: null });

/**
 * Kids, three helpers: a guy, a guy and a girl — and the girl has asked for
 * somebody to step in.
 * @param {Firestore} db the emulator
 * @param {Array<object>} restrictions the Role's rules
 * @return {Promise<void>}
 */
async function seedKids(db, restrictions) {
    await Promise.all([
        H.seedPerson(db, ANN, { name: 'Ann Guy', sex: 'male', tags: ['first_aid'] }),
        H.seedPerson(db, BOB, { name: 'Bob Guy', sex: 'male' }),
        H.seedPerson(db, CAT, { name: 'Cat Girl', sex: 'female' }),
        H.seedPerson(db, DAN, { name: 'Dan Guy', sex: 'male' }),
        H.seedPerson(db, EVE, { name: 'Eve Girl', sex: 'female' }),
    ]);
    await H.seedRole(db, {
        slug: 'kids', name: 'Kids Ministry Helper',
        slots: [{ id: 's1' }, { id: 's2' }, { id: 's3' }],
        restrictions: restrictions,
    });
    await H.seedOccurrence(db, { id: OCC, date: '2026-03-14', visibility: 'member', roster: [
        row('s1', ANN, 'confirmed'),
        row('s2', BOB, 'confirmed'),
        row('s3', CAT, 'declined'),
    ] });
    await writes.reconcileCover(db, OCC);
}

/**
 * The list as one member sees it.
 * @param {Firestore} db the emulator
 * @param {string} personId who is reading
 * @return {Promise<Array<Judged>>} the judged places
 */
const judge = (db, personId) => /** @type {Promise<Array<Judged>>} */ (writes.judgeCover(db, {
    personId, rank: 'member', coverIds: [COVER_ID, 'no-such-entry'],
}));

suite('judging the cover list for the member reading it', () => {
    /** @type {Firestore} */
    let db;
    before(() => { db = /** @type {Firestore} */ (H.connect()); });
    beforeEach(() => H.wipe());

    describe('a team that must keep at least one woman', () => {
        beforeEach(() => seedKids(db, [{ kind: 'lineup', sexes: ['either', 'either', 'female'] }]));

        test('the girl stepping out is a place a guy cannot take', async () => {
            assert.ok(await H.coverOf(db, COVER_ID), 'the decline never reached the list');
            const [place] = await judge(db, DAN);
            assert.equal(place.permitted, false, JSON.stringify(place));
            assert.equal(place.reason, 'lineupMismatch');
        });

        test('and the verdict is the one Take acts on', async () => {
            const r = /** @type {{ok: boolean}} */ (await writes.take(db, {
                personId: DAN, rank: 'member', roleSlug: 'kids', slotId: 's3',
                occurrenceId: OCC, today: '2026-03-01', now: H.now(),
            }));
            assert.equal(r.ok, false, JSON.stringify(r));
        });

        test('a woman may take it, and is told who is asking', async () => {
            const [place] = await judge(db, EVE);
            assert.equal(place.permitted, true, JSON.stringify(place));
            assert.equal(place.askerName, 'Cat Girl');
        });

        test('an entry that is not on the list is left out, not judged', async () => {
            const judged = await judge(db, EVE);
            assert.deepEqual(judged.map(j => j.id), [COVER_ID]);
        });
    });

    test('a place behind the rung names nobody', async () => {
        await seedKids(db, []);
        await db.collection('event_occurrences').doc(OCC).update({ visibility: 'elder' });
        await db.collection('cover').doc(COVER_ID).update({ visibility: 'elder' });
        const [place] = await judge(db, EVE);
        assert.equal(place.permitted, false);
        assert.equal(place.askerName, null);
    });

    test('a team that needs one first-aider counts the one already on it', async () => {
        // Ann carries the tag and is staying. The server used to load the
        // team only for a line-up, so the count saw nobody seated and refused
        // everybody untagged — a place the team already satisfied.
        await seedKids(db, [{ kind: 'atLeastTagged', tagId: 'first_aid', atLeast: 1 }]);
        const [place] = await judge(db, DAN);
        assert.equal(place.permitted, true, JSON.stringify(place));
    });
});
