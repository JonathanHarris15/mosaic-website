'use strict';

// MOS-30. firebase deploy loads every function in functions/index.js, even
// with --only, and stops on any secret that has no value. The Stripe secrets
// are therefore declared only on the projects in STRIPE_PUBLISHABLE_KEYS, by
// project id, the one thing the deploy shows index.js when it reads which
// secrets to attach (test/emulator/stripe-deploy-gate.test.js loads index.js
// to prove it). A church deploy that has Stripe on must also ship its
// functions.

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const INDEX = fs.readFileSync(path.join(ROOT, 'functions/index.js'), 'utf8');
const TABLE = /const STRIPE_PUBLISHABLE_KEYS = \/\*\* @type \{Record<string, string>\} \*\/ \((\{[^}]*\})\);/.exec(INDEX);

/**
 * The table as data: a JSON object once its line comments and trailing
 * commas (the functions lint asks for both) are taken out.
 * @param {string} src
 * @returns {Record<string, string>}
 */
function parseTable(src) {
    return JSON.parse(src.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*\})/g, '$1'));
}
const STRIPE_FUNCTIONS = ['stripeConnectStart', 'stripeConnectCheck', 'stripeDisconnect', 'givePortal', 'stripeWebhook'];

test('the projects with Stripe on are a plain table of publishable keys', () => {
    assert.ok(TABLE, 'functions/index.js no longer lists STRIPE_PUBLISHABLE_KEYS');
    const keys = parseTable(TABLE[1]);
    for (const [project, key] of Object.entries(keys)) {
        assert.match(key, /^pk_(test|live)_[A-Za-z0-9]+$/, `${project}: only a publishable key belongs here`);
        // The church may run Stripe's test mode before it takes real gifts
        // (Dec 2026); a live key belongs nowhere else.
        if (key.startsWith('pk_live_')) {
            assert.equal(project, 'mosaic-hymn-database', `${project}: live keys on the church project only`);
        }
    }
});

const JOBS = {'firebase-deploy.yml': 'mosaic-hymn-database', 'firebase-deploy-ghost.yml': 'mosaic-manager-ghost'};
for (const [wf, project] of Object.entries(JOBS)) {
    test(`${wf}: Stripe is turned on only together with its functions`, () => {
        const src = fs.readFileSync(path.join(ROOT, '.github/workflows', wf), 'utf8');
        assert.doesNotMatch(src, /STRIPE=/, 'a dotenv switch does nothing: the deploy never shows the dotenv when it attaches secrets');
        const on = Object.keys((TABLE ? parseTable(TABLE[1]) : {})).includes(project);
        const m = /echo "targets=([^"]+)"/.exec(src);
        assert.ok(m, 'the workflow no longer echoes its targets');
        // The ghost ships every function; off, they load and refuse in plain
        // words, so only a job that names its functions needs the check.
        if (/(^|,)functions(,|$)/.test(m[1])) return;
        const named = new Set(Array.from(m[1].matchAll(/functions:([A-Za-z0-9_]+)/g), (x) => x[1]));
        assert.deepEqual(STRIPE_FUNCTIONS.filter((f) => named.has(f)), on ? STRIPE_FUNCTIONS : [],
            on ? 'Stripe is on for this project but some Stripe functions are not shipped'
                : 'Stripe functions are shipped but this project has no publishable key');
    });
}
