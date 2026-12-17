'use strict';

// MOS-28, MOS-30. firebase deploy loads every function in functions/index.js,
// even with --only, and stops on any secret that has no value. The Intuit and
// Stripe secrets are therefore declared only where the deploy's dotenv turns
// them on (test/emulator/deploy-gates.test.js loads index.js to prove it),
// and a deploy that turns one on must also ship its functions.

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const GATES = [
    {name: 'QuickBooks', flag: 'QUICKBOOKS=on', functions: ['quickbooksStart',
        'quickbooksReturn', 'quickbooksDisconnect', 'quickbooksSync',
        'quickbooksRetry', 'quickbooksNightly', 'quickbooksWriteBack']},
    {name: 'Stripe', flag: 'STRIPE=on', functions: ['stripeConnectStart',
        'stripeConnectCheck', 'stripeDisconnect', 'givePortal', 'stripeWebhook']},
];

for (const wf of ['firebase-deploy.yml', 'firebase-deploy-ghost.yml']) {
    for (const gate of GATES) {
        test(`${wf}: ${gate.name} is turned on only together with its functions`, () => {
            const src = fs.readFileSync(path.join(ROOT, '.github/workflows', wf), 'utf8');
            const on = src.includes(`'${gate.flag}'`);
            const m = /echo "targets=([^"]+)"/.exec(src);
            assert.ok(m, 'the workflow no longer echoes its targets');
            // The ghost ships every function; off, they load and refuse in
            // plain words, so only a job that names its functions needs the
            // check.
            if (/(^|,)functions(,|$)/.test(m[1])) return;
            const named = new Set(Array.from(m[1].matchAll(/functions:([A-Za-z0-9_]+)/g), (x) => x[1]));
            const shipped = gate.functions.filter((f) => named.has(f));
            assert.deepEqual(shipped, on ? gate.functions : [],
                on ? `${gate.flag} but some ${gate.name} functions are not shipped`
                    : `${gate.name} functions are shipped but ${gate.flag} is not written`);
        });
    }
}
