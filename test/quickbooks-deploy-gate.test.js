'use strict';

// MOS-28. firebase deploy loads every function in functions/index.js, even
// with --only, and stops on any secret that has no value. The Intuit secrets
// are therefore declared only where the deploy's dotenv says QUICKBOOKS=on
// (test/emulator/quickbooks-deploy-gate.test.js loads index.js to prove it),
// and a deploy that turns QuickBooks on must also ship its functions.

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const QB_FUNCTIONS = ['quickbooksStart', 'quickbooksFinish', 'quickbooksDisconnect',
    'quickbooksSync', 'quickbooksRetry', 'quickbooksNightly', 'quickbooksWriteBack'];

for (const wf of ['firebase-deploy.yml', 'firebase-deploy-ghost.yml']) {
    test(`${wf}: QuickBooks is turned on only together with its functions`, () => {
        const src = fs.readFileSync(path.join(ROOT, '.github/workflows', wf), 'utf8');
        const on = /'QUICKBOOKS=on'/.test(src);
        const m = /echo "targets=([^"]+)"/.exec(src);
        assert.ok(m, 'the workflow no longer echoes its targets');
        // The ghost ships every function; off, they load and refuse in plain
        // words, so only a job that names its functions needs the check.
        if (/(^|,)functions(,|$)/.test(m[1])) return;
        const shipped = QB_FUNCTIONS.filter((f) => m[1].includes(`functions:${f},`) || m[1].endsWith(`functions:${f}`));
        assert.deepEqual(shipped, on ? QB_FUNCTIONS : [],
            on ? 'QUICKBOOKS=on but some QuickBooks functions are not shipped'
                : 'QuickBooks functions are shipped but QUICKBOOKS=on is not written');
    });
}
