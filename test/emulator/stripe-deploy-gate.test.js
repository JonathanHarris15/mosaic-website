'use strict';

// MOS-30. firebase deploy loads every function in functions/index.js, even
// with --only, and stops on any secret that has no value. Loading index.js
// the way the deploy does, with the project id and nothing from the dotenv,
// shows which Stripe secrets each project needs. Here rather than in test/
// because it needs functions/ installed; no emulator is used.

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const FUNCTIONS = path.join(__dirname, '..', '..', 'functions');
const INSTALLED = fs.existsSync(path.join(FUNCTIONS, 'node_modules', 'firebase-functions'));
const INDEX = fs.readFileSync(path.join(FUNCTIONS, 'index.js'), 'utf8');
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

/**
 * The Stripe secrets functions/index.js declares for this project.
 * @param {string} project
 * @return {string[]}
 */
function stripeSecrets(project) {
    const script = `
        const params = require(require.resolve('firebase-functions/params', {paths: [process.cwd()]}));
        require(process.cwd() + '/index.js');
        process.stdout.write(JSON.stringify(params.declaredParams
            .filter((p) => p.constructor && p.constructor.name === 'SecretParam')
            .map((p) => p.name)));
        process.exit(0);`;
    const out = execFileSync(process.execPath, ['-e', script], {
        cwd: FUNCTIONS,
        // A dotenv STRIPE=on is passed too, to show it changes nothing.
        env: Object.assign({}, process.env, {MCP_ISSUER_URL: 'https://example.test', STRIPE: 'on',
            GCLOUD_PROJECT: project}),
        encoding: 'utf8',
    });
    return JSON.parse(out.slice(out.lastIndexOf('['))).filter((/** @type {string} */ n) => n.startsWith('STRIPE_')).sort();
}

test('Stripe secrets are declared only on the projects with a publishable key, by project id alone',
    {skip: INSTALLED ? false : 'functions/ is not installed'}, () => {
    const on = Object.keys((TABLE ? parseTable(TABLE[1]) : {}));
    for (const project of ['mosaic-hymn-database', 'mosaic-manager-ghost', 'some-other-project']) {
        assert.deepEqual(stripeSecrets(project),
            on.includes(project) ? ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'] : [], project);
    }
});
