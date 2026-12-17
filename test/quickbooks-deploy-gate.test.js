'use strict';

// MOS-28. firebase deploy loads every function in functions/index.js, even
// with --only, and stops on any secret that has no value. The Intuit secrets
// are therefore declared only on the projects in QUICKBOOKS_PROJECTS
// (test/emulator/quickbooks-deploy-gate.test.js loads index.js to prove it),
// and a deploy of a project that has QuickBooks on must also ship its
// functions.

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const INDEX = fs.readFileSync(path.join(ROOT, 'functions/index.js'), 'utf8');
const PROJECTS = JSON.parse((/const QUICKBOOKS_PROJECTS = (\[[^\]]*\]);/.exec(INDEX) || [])[1] || 'null');
const QB_FUNCTIONS = ['quickbooksStart', 'quickbooksReturn', 'quickbooksDisconnect',
    'quickbooksSync', 'quickbooksRetry', 'quickbooksNightly', 'quickbooksWriteBack'];

const JOBS = {'firebase-deploy.yml': 'mosaic-hymn-database', 'firebase-deploy-ghost.yml': 'mosaic-manager-ghost'};
for (const [wf, project] of Object.entries(JOBS)) {
    test(`${wf}: QuickBooks is turned on only together with its functions`, () => {
        const src = fs.readFileSync(path.join(ROOT, '.github/workflows', wf), 'utf8');
        assert.ok(Array.isArray(PROJECTS), 'functions/index.js no longer lists QUICKBOOKS_PROJECTS');
        assert.doesNotMatch(src, /QUICKBOOKS=/, 'a dotenv switch does nothing: the deploy never shows the dotenv when it attaches secrets');
        const on = PROJECTS.includes(project);
        const m = /echo "targets=([^"]+)"/.exec(src);
        assert.ok(m, 'the workflow no longer echoes its targets');
        // The ghost ships every function; off, they load and refuse in plain
        // words, so only a job that names its functions needs the check.
        if (/(^|,)functions(,|$)/.test(m[1])) return;
        const shipped = QB_FUNCTIONS.filter((f) => m[1].includes(`functions:${f},`) || m[1].endsWith(`functions:${f}`));
        assert.deepEqual(shipped, on ? QB_FUNCTIONS : [],
            on ? 'QuickBooks is on for this project but some QuickBooks functions are not shipped'
                : 'QuickBooks functions are shipped but this project is not in QUICKBOOKS_PROJECTS');
    });
}
