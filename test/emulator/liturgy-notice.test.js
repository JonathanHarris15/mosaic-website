const {describe, test, before, beforeEach} = require('node:test');
const assert = require('node:assert');

const H = require('./harness.js');
const {
    noticeLiturgyWrite,
    sweepLiturgyNotices,
} = require('../../functions/liturgy-notice-firestore.js');

// The liturgical Role texts (MS-829) against a real Firestore. The hold is
// two triggers racing on one Person's notice record — a pick and its undo
// saved seconds apart — and the sweep's fresh read of the Service; a fake
// would only prove the fake agrees with itself. The clock is injected, so
// "15 minutes later" is a number, and the send is a recorder.

const suite = H.skipReason
    ? (/** @type {string} */ name, /** @type {*} */ _body) => test(name, {skip: H.skipReason}, () => {})
    : describe;

const DATE = '2026-12-06';
const CONFIG = 'app_config/prayer_request_sms';
const T0 = Date.parse('2026-11-30T15:00:00Z');
const MIN = 60 * 1000;

suite('liturgy notices', () => {
    /** @type {*} */
    let db;
    /** @type {number} */
    let clock = T0;
    /** @type {Array<*>} */
    let sent = [];

    const deps = () => ({
        origin: 'https://example.test',
        configDoc: CONFIG,
        today: () => '2026-11-30',
        nowMs: () => clock,
        tellPerson: async (/** @type {*} */ _notifier, /** @type {*} */ request) => {
            sent.push(request);
            return {sent: true, accepted: true, channel: 'text'};
        },
        notifierDeps: {},
    });

    /**
     * Save the Sunday the way the Order of Service does, and fire the trigger.
     * @param {Object<string, *>} fields
     * @param {string=} eventId
     * @return {Promise<{outcome: string, change: *}>}
     */
    async function save(fields, eventId) {
        const ref = db.collection('services').doc(DATE);
        const snap = await ref.get();
        const was = snap.exists ? snap.data() : null;
        await ref.set(fields);
        const change = {date: DATE, before: was, after: fields, eventId: eventId || null};
        return {outcome: await noticeLiturgyWrite(db, deps(), change), change: change};
    }

    before(() => {
        db = H.connect();
    });

    beforeEach(async () => {
        await H.wipe();
        await db.doc(CONFIG).set({nudgeEnabled: true});
        clock = T0;
        sent = [];
    });

    test('put on, then swept after the hold: one message', async () => {
        assert.strictEqual((await save({musicHelpers: [{name: 'Ann', id: 'p1'}]})).outcome, 'kept');

        clock = T0 + 14 * MIN;
        assert.strictEqual(await sweepLiturgyNotices(db, deps()), 0, 'still in its hold');
        assert.strictEqual(sent.length, 0);

        clock = T0 + 15 * MIN;
        assert.strictEqual(await sweepLiturgyNotices(db, deps()), 1);
        assert.strictEqual(sent.length, 1);
        assert.strictEqual(sent[0].personId, 'p1');
        assert.strictEqual(sent[0].values.message,
            'You\'re on the booklet as Music Helper on Sunday, December 6.');

        clock = T0 + 30 * MIN;
        await sweepLiturgyNotices(db, deps());
        assert.strictEqual(sent.length, 1, 'told once');
        const notice = (await db.collection('liturgy_notices').doc('p1').get()).data();
        assert.deepStrictEqual(notice.pending, []);
        assert.strictEqual(notice.hasPending, false);
    });

    test('put on then off within the hold: nothing to anybody', async () => {
        await save({preacherId: 'p1'});
        clock = T0 + 2 * MIN;
        await save({preacherId: 'p2'});

        clock = T0 + 20 * MIN;
        await sweepLiturgyNotices(db, deps());
        assert.deepStrictEqual(sent.map((r) => r.personId), ['p2'],
            'p1 hears neither the put-on nor a taken-off; p2 is told they are on');
    });

    test('outside the church\'s hours the change is kept for a later sweep', async () => {
        await save({preacherId: 'p1'});
        clock = T0 + 15 * MIN;
        const closed = Object.assign(deps(), {
            tellPerson: async () => ({sent: false, skipped: 'window', accepted: false}),
        });
        await sweepLiturgyNotices(db, closed);
        const notice = (await db.collection('liturgy_notices').doc('p1').get()).data();
        assert.strictEqual(notice.pending.length, 1);

        await sweepLiturgyNotices(db, deps());
        assert.strictEqual(sent.length, 1);
    });

    test('an undo saved while the put-on is being sent is told as a taken-off', async () => {
        await save({preacherId: 'p1'}, 'e1');
        clock = T0 + 15 * MIN;
        const slow = Object.assign(deps(), {
            tellPerson: async (/** @type {*} */ _n, /** @type {*} */ request) => {
                // Another sweep starting now finds the claim and sends nothing.
                assert.strictEqual(await sweepLiturgyNotices(db, deps()), 0);
                // The editor takes p1 off while the put-on is on its way.
                const was = (await db.collection('services').doc(DATE).get()).data();
                await db.collection('services').doc(DATE).set({});
                await noticeLiturgyWrite(db, deps(), {date: DATE, before: was, after: {}, eventId: 'e2'});
                sent.push(request);
                return {sent: true, accepted: true, channel: 'text'};
            },
        });
        await sweepLiturgyNotices(db, slow);
        assert.strictEqual(sent.length, 1, 'two sweeps at once send the put-on once');

        clock = T0 + 31 * MIN;
        await sweepLiturgyNotices(db, deps());
        assert.deepStrictEqual(sent.map((r) => r.values.message), [
            "You're on the booklet as Preacher on Sunday, December 6.",
            "You're no longer Preacher on Sunday, December 6. No action needed.",
        ]);
    });

    test('a trigger delivered twice counts once: an undone pick stays untold', async () => {
        await save({preacherId: 'p1'}, 'e1');
        clock = T0 + 2 * MIN;
        const off = await save({}, 'e2');
        assert.strictEqual(await noticeLiturgyWrite(db, deps(), off.change), 'seen');

        clock = T0 + 20 * MIN;
        await sweepLiturgyNotices(db, deps());
        assert.strictEqual(sent.length, 0, 'never told on, so never told off');
    });

    test('a send that throws is retried, then given up after 3', async () => {
        await save({preacherId: 'p1'});
        /** @type {Array<string>} */
        const logs = [];
        const broken = Object.assign(deps(), {
            tellPerson: async () => { throw new Error('provider down'); },
            log: (/** @type {string} */ m) => logs.push(m),
        });
        for (let i = 0; i < 3; i++) {
            clock = T0 + (15 + i * 10) * MIN;
            await sweepLiturgyNotices(db, broken);
        }
        const notice = (await db.collection('liturgy_notices').doc('p1').get()).data();
        assert.deepStrictEqual(notice.pending, []);
        assert.ok(logs.some((m) => /gave up/.test(m)));
    });
});
