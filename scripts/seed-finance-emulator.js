#!/usr/bin/env node
// Seeds the Auth + Firestore emulators so the Finance page (MOS-23) can be
// looked at as each kind of account: the treasurer (a custom level, Member
// plus finance.full), an elder (live totals), a member (published report),
// a viewer (sent home), and a super admin (Admin → Accounts, Finance keys).
// Never targets production: it refuses without both emulator variables.
//
// The emails are the shared localhost ones `public/emulator-connect.js` signs
// in with, so `finance.html?emulator=1&emulatorUser=treasurer` is all a
// smoke test needs. Names are invented; this repo is public.

'use strict';

const fs = require('fs');
const path = require('path');

const Levels = require('../public/account-levels-core.js');

// Read off the page, not chosen here: the emulator keyspaces by project, so
// a seed under any other id is invisible to the page (see
// seed-resources-emulator.js for the long version).
function projectFromWebConfig() {
    const file = path.join(__dirname, '..', 'public', 'firebase-config.js');
    const src = fs.readFileSync(file, 'utf8');
    const json = src.slice(src.indexOf('{'), src.lastIndexOf('}') + 1);
    return JSON.parse(json).projectId;
}

const TREASURER_LEVEL = 'level_custom_treasurer';

const TREASURER_PERMISSIONS = Object.assign(
    Levels.buildPresetPermissions('member'), {'finance.full': true});

const ACCOUNTS = [
    {uid: 'seed-finance-treasurer', who: 'treasurer', name: 'Tobias Reyne',
        levelId: TREASURER_LEVEL, permissions: TREASURER_PERMISSIONS},
    {uid: 'seed-finance-elder', who: 'elder', name: 'Ezra Holloway', preset: 'elder'},
    {uid: 'seed-finance-member', who: 'member', name: 'Mo Lindqvist', preset: 'member'},
    {uid: 'seed-finance-viewer', who: 'viewer', name: 'Vi Okafor', preset: 'viewer'},
    {uid: 'seed-finance-super', who: 'super_admin', name: 'Sam Ardent', preset: 'super_admin'},
];

const PASSWORD = 'mosaic-emulator-pass';

/**
 * @param {any} auth
 * @param {any} db
 * @param {{uid: string, who: string, name: string, preset?: string,
 *   levelId?: string, permissions?: Record<string, boolean>}} spec
 */
async function seedAccount(auth, db, spec) {
    const email = spec.who + '@mosaic.emulator.test';
    try {
        await auth.createUser({uid: spec.uid, email, password: PASSWORD, displayName: spec.name});
    } catch (e) {
        const code = /** @type {any} */ (e).code;
        if (code !== 'auth/uid-already-exists' && code !== 'auth/email-already-exists') throw e;
        await auth.updateUser(spec.uid, {email, password: PASSWORD, displayName: spec.name});
    }
    const levelId = spec.levelId || Levels.accountLevelIdForPreset(spec.preset || 'viewer');
    await db.collection('users').doc(spec.uid).set({
        email,
        name: spec.name,
        accountLevelId: levelId,
        permissions: spec.permissions || Levels.buildPresetPermissions(spec.preset || 'viewer'),
    });
}

async function main() {
    if (!process.env.FIRESTORE_EMULATOR_HOST ||
        !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
        console.error('Refusing to seed: set FIRESTORE_EMULATOR_HOST and ' +
            'FIREBASE_AUTH_EMULATOR_HOST.');
        process.exit(1);
    }
    const admin = require('firebase-admin');
    const projectId = projectFromWebConfig();
    if (!admin.apps.length) admin.initializeApp({projectId});
    const auth = admin.auth();
    const db = admin.firestore();

    for (const level of Levels.seedBuiltinLevelDocs()) {
        await db.collection('account_levels').doc(level.id).set(level.data);
    }
    await db.collection('account_levels').doc(TREASURER_LEVEL).set({
        name: 'Treasurer',
        presetKey: 'member',
        system: false,
        custom: true,
        permissions: TREASURER_PERMISSIONS,
        lockedKeys: [],
    });
    for (const spec of ACCOUNTS) await seedAccount(auth, db, spec);

    console.log('Seeded Finance emulator accounts (password ' + PASSWORD + '):');
    ACCOUNTS.forEach((a) => console.log(`  ${a.who}@mosaic.emulator.test`));
    console.log('  open http://localhost:5005/finance.html?emulator=1&emulatorUser=treasurer');
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
