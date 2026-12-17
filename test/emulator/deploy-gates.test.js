'use strict';

// MOS-28, MOS-30. firebase deploy loads every function in functions/index.js, even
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
        env: Object.assign({}, process.env, {MCP_ISSUER_URL: 'https://example.test', QUICKBOOKS: '', STRIPE: '',
            STRIPE_PUBLISHABLE_KEY: 'pk_test_x'}, env),
        encoding: 'utf8',
    });
    return JSON.parse(out.slice(out.lastIndexOf('[')));
}

test('without QUICKBOOKS=on no Intuit secret is declared, so a deploy needs none',
    {skip: INSTALLED ? false : 'functions/ is not installed'}, () => {
    const off = declaredSecrets({});
    assert.deepEqual(off.filter((n) => n.startsWith('INTUIT_')), []);
    const on = declaredSecrets({QUICKBOOKS: 'on'});
    assert.deepEqual(on.filter((n) => n.startsWith('INTUIT_')).sort(),
        ['INTUIT_CLIENT_ID', 'INTUIT_CLIENT_SECRET']);
});


test('without STRIPE=on no Stripe secret is declared, so a deploy needs none',
    {skip: INSTALLED ? false : 'functions/ is not installed'}, () => {
    const off = declaredSecrets({});
    assert.deepEqual(off.filter((n) => n.startsWith('STRIPE_')), []);
    const on = declaredSecrets({STRIPE: 'on'});
    assert.deepEqual(on.filter((n) => n.startsWith('STRIPE_')).sort(),
        ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']);
});
