'use strict';

// MOS-28. firebase deploy loads every function in functions/index.js, even
// with --only, and stops on any secret that has no value. Loading index.js
// the way the deploy does shows which secrets a deploy needs. Here rather
// than in test/ because it needs functions/ installed; no emulator is used.

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const FUNCTIONS = path.join(__dirname, '..', '..', 'functions');
// Plain `npm test` runs without functions/ installed; the emulator job has it.
const INSTALLED = fs.existsSync(path.join(FUNCTIONS, 'node_modules', 'firebase-functions'));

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
        // Only what firebase deploy passes when it reads the secrets to
        // attach: GCLOUD_PROJECT and FIREBASE_CONFIG, never the dotenv.
        env: Object.assign({}, process.env, {MCP_ISSUER_URL: 'https://example.test', QUICKBOOKS: 'on'}, env),
        encoding: 'utf8',
    });
    return JSON.parse(out.slice(out.lastIndexOf('[')));
}

test('Intuit secrets are declared only on the projects that have them, by project id alone',
    {skip: INSTALLED ? false : 'functions/ is not installed'}, () => {
    const ghost = declaredSecrets({GCLOUD_PROJECT: 'mosaic-manager-ghost'});
    assert.deepEqual(ghost.filter((n) => n.startsWith('INTUIT_') || n === 'QUICKBOOKS_TOKEN_KEY'), [],
        'a dotenv QUICKBOOKS=on must not turn it on: the deploy never shows the dotenv');
    const church = declaredSecrets({GCLOUD_PROJECT: 'mosaic-hymn-database'});
    assert.deepEqual(church.filter((n) => n.startsWith('INTUIT_') || n === 'QUICKBOOKS_TOKEN_KEY').sort(),
        ['INTUIT_CLIENT_ID', 'INTUIT_CLIENT_SECRET', 'QUICKBOOKS_TOKEN_KEY']);
});
