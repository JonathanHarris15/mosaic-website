const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// The emulator suite is wired up and can still be run (MS-217).
//
// ⚠ WHY THIS GUARD EXISTS. test/emulator/ needs a running Firestore emulator,
// and without one it SKIPS rather than fails — which is the right behaviour on
// a machine with no Java, and a quiet way for a whole suite to rot. A skipped
// test is one line in a run of two thousand, and nobody reads it.
//
// So the plain suite checks the things that would make the emulator suite
// unrunnable without anything going red: the script that starts it, the file it
// runs, and that the file still exercises both callables' writes.

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('npm run test:emulator exists and points at the emulator suite', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.ok(pkg.scripts['test:emulator'],
        'the only way to run these tests has gone');
    // Named run-* rather than test-*: `node --test` claims any file called
    // test-something and runs it as a test, and this is the runner, not a
    // test. It used to be scripts/test-emulator.mjs, so `npm test` executed
    // it, found no Java, and failed — on a machine where every real emulator
    // test was skipping politely two lines further down.
    assert.match(pkg.scripts['test:emulator'], /run-emulator-tests/);
    assert.ok(fs.existsSync(path.join(ROOT, 'scripts/run-emulator-tests.mjs')));
    assert.ok(!fs.existsSync(path.join(ROOT, 'scripts/test-emulator.mjs')),
        'the old name is back, and `node --test` will run it as a test again');
});

// Locally the suite skips without a word; only CI runs it every time. Until it
// did, the storage suite sat red on main for weeks and nobody saw.
test('PR CI still runs the emulator suite', () => {
    const ci = read('.github/workflows/pr-ci.yml');
    assert.match(ci, /run: npm run test:emulator/,
        'PR CI no longer runs the emulator suite, so it can go red unseen again');
    assert.match(ci, /actions\/setup-java/, 'the emulator job needs Java');
    assert.match(ci, /npm ci --prefix functions/,
        'the emulator tests load functions/ code and need its dependencies');
});

test('the emulator suite still covers the MS-725 rules doors', () => {
    const writes = read('test/emulator/permission-key-writes.test.js');
    assert.match(writes, /saved map with the key revoked may not, even as editor/,
        'revoking a key on a saved editor is no longer exercised');
    assert.match(writes, /style_presets/,
        'the Service Guide collections are no longer exercised');
    assert.match(writes, /people \(create\)/,
        'Add person is no longer exercised');
    assert.match(writes, /app_config writes with the admin dashboard key/,
        'admin settings are no longer exercised');
    const reads = read('test/emulator/presence-read.test.js');
    assert.match(reads, /services\.builder\.edit-only custom level can read presence/,
        'the presence-read exception is no longer exercised');
    assert.match(reads, /cannot read shepherding_presence/,
        'the exception leaking onto the elder collection is no longer caught');
    const types = read('test/emulator/relationship-types-read.test.js');
    assert.match(types, /roles\.manager\.edit-only custom level can read a shared type/,
        'the Roles-key type read is no longer exercised');
    assert.match(types, /neither key-only level can read a shared edge/,
        'the type-read exception leaking onto people-bearing edges is no longer caught');
});

test('the emulator suite still covers both callables’ writes', () => {
    const suite = read('test/emulator/assignment-writes.test.js');
    assert.match(suite, /writes\.answer\(/, 'answering is no longer exercised');
    assert.match(suite, /writes\.take\(/, 'taking is no longer exercised');
});

// The three unlinked invite paths MS-529's helper accepted, and the emulator
// suite never asked (MS-538). Without this, the cases can vanish and a plain
// `npm test` still greens — every emulator file skips when the host is unset.
test('the emulator invite suite still covers unlinked invitees', () => {
    const suite = read('test/emulator/trade-writes.test.js');
    [
        [/unlinked Person who is not on a members-only Event is refused/,
            'unlinked + members-only + not participant refuses'],
        [/unlinked Person already on a members-only Event is accepted/,
            'unlinked + members-only + participant accepts'],
        [/unlinked Person is accepted on a public Event/,
            'unlinked + public accepts'],
        [/assertUnlinked/,
            'setup asserts the invitee is unlinked'],
    ].forEach(([pattern, claim]) => {
        assert.match(suite, pattern, 'nothing now proves that ' + claim);
    });
});

// The four claims MS-217 was filed for. Each is a sentence in the code's own
// comments that was, until that suite, only a claim.
test('it still proves the three things that fail silently', () => {
    const suite = read('test/emulator/assignment-writes.test.js');
    [
        [/leaves none of the three written/, 'the writes are one transaction'],
        [/deletes the previous holder/, 'a place changes hands as delete + create'],
        [/at once/, 'a real race has exactly one winner'],
        [/not as a fault/, 'the loser is told plainly rather than shown a crash'],
    ].forEach(([pattern, claim]) => {
        assert.match(suite, pattern, 'nothing now proves that ' + claim);
    });
});

// The writes take a `db` rather than reaching for `admin.firestore()`. That is
// the only reason they can be pointed at an emulator at all — undone, the suite
// above cannot run and this whole ticket quietly reverses.
test('the writes still take a Firestore handle rather than reaching for one',
    () => {
        const writes = read('functions/assignment-writes.js');
        assert.ok(!/require\(["']firebase-admin["']\)/.test(writes),
            'importing the admin SDK here is how the handle stops being an ' +
            'argument, and the writes become untestable again');
        assert.match(writes, /function answer\(db, spec\)/);
        assert.match(writes, /function take\(db, spec\)/);
    });
