'use strict';

// MOS-28. firebase deploy loads every function in functions/index.js, even
// with --only, and stops on any secret that has no value. The Intuit secrets
// are therefore declared only where the deploy's dotenv says QUICKBOOKS=on,
// and a deploy that turns QuickBooks on must also ship its functions.

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const FUNCTIONS = path.join(ROOT, 'functions');
const QB_FUNCTIONS = ['quickbooksStart', 'quickbooksFinish', 'quickbooksDisconnect',
    'quickbooksSync', 'quickbooksRetry', 'quickbooksNightly', 'quickbooksWriteBack'];

/**
 * The secrets functions/index.js declares when loaded with this environment.
 * @param {Record<string, string>} env
 * @return {string[]}
 */
function declaredSecrets(env) {
    const script = `
        const params = require(require.resolve('firebase-functions/params', {paths: [process.cwd()]}));
        require(process.cwd() + '/index.js');
        process.stdout.write(JSON.stringify(params.declaredParams
            .filter((p) => p.constructor && p.constructor.name === 'SecretParam')
            .map((p) => p.name)));
        process.exit(0);`;
    const out = execFileSync(process.execPath, ['-e', script], {
        cwd: FUNCTIONS,
        env: Object.assign({}, process.env, {MCP_ISSUER_URL: 'https://example.test', QUICKBOOKS: ''}, env),
        encoding: 'utf8',
    });
    return JSON.parse(out.slice(out.lastIndexOf('[')));
}

test('without QUICKBOOKS=on no Intuit secret is declared, so a deploy needs none', () => {
    const off = declaredSecrets({});
    assert.deepEqual(off.filter((n) => n.startsWith('INTUIT_')), []);
    const on = declaredSecrets({QUICKBOOKS: 'on'});
    assert.deepEqual(on.filter((n) => n.startsWith('INTUIT_')).sort(),
        ['INTUIT_CLIENT_ID', 'INTUIT_CLIENT_SECRET']);
});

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
