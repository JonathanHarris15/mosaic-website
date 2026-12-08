const { test } = require('node:test');
const assert = require('node:assert');

const Rekey = require('../scripts/rekey-pastoral-prayer-history.js');

const HADDON = 'oOM2fvQHxN7nFI6YT5mV';
const LEGACY = 'pqQzllkVmlr9jzX8UFxw';

/** @typedef {{ path: string }} FakeRef */

function fakeDb() {
    /** @type {any[][][]} */
    const commits = [];
    return {
        commits,
        /** @param {string} name */
        collection(name) {
            return { doc: (/** @type {string} */ id) => ({ collection: (/** @type {string} */ sub) => ({ doc: (/** @type {string} */ d) => ({ path: `${name}/${id}/${sub}/${d}` }) }) }) };
        },
        batch() {
            /** @type {any[][]} */
            const ops = [];
            return {
                /** @param {FakeRef} ref @param {any} data */
                set(ref, data) { ops.push(['set', ref.path, data]); },
                /** @param {FakeRef} ref */
                delete(ref) { ops.push(['delete', ref.path]); },
                async commit() { commits.push(ops); },
            };
        },
    };
}

test('a dry run plans the move and writes nothing', async () => {
    let wrote = false;
    const result = await Rekey.rekeyFromDocs(
        [{ personId: HADDON, id: LEGACY, data: { serviceDate: '2026-01-18' } }],
        { apply: false, write: () => { wrote = true; } });
    assert.strictEqual(result.wrote, false);
    assert.strictEqual(wrote, false);
    assert.deepStrictEqual(Rekey.formatPlan(result.plan),
        [`move ${HADDON} ${LEGACY} -> 2026-01-18`]);
});

test('apply copies to the date id and deletes the old record in the same batch', async () => {
    const db = fakeDb();
    const result = await Rekey.rekeyFromDocs(
        [{ personId: HADDON, id: LEGACY, data: { serviceDate: '2026-01-18', createdAt: 'T' } }],
        { apply: true, write: (/** @type {any} */ plan) => Rekey.applyPlan(db, plan) });
    assert.strictEqual(result.wrote, true);
    assert.deepStrictEqual(db.commits, [[
        ['set', `people/${HADDON}/pastoral_prayer_history/2026-01-18`, { serviceDate: '2026-01-18', createdAt: 'T' }],
        ['delete', `people/${HADDON}/pastoral_prayer_history/${LEGACY}`],
    ]]);
});

test('apply is opt-in', () => {
    assert.strictEqual(Rekey.wantsApply(['--project', 'x']), false);
    assert.strictEqual(Rekey.wantsApply(['--commit']), true);
});
