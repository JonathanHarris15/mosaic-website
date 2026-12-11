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
    await seedBooks(db);

    console.log('Seeded Finance emulator accounts (password ' + PASSWORD + '):');
    ACCOUNTS.forEach((a) => console.log(`  ${a.who}@mosaic.emulator.test`));
    console.log('  open http://localhost:5005/finance.html?emulator=1&emulatorUser=treasurer');
}

/**
 * A small invented set of books (MOS-24, MOS-25): a few budget lines with a
 * FY2027 budget, and funds with transfers, a repeating transfer and a bank
 * balance, so the Budget tab has something to show. Every name and amount is
 * made up; the church's real budget never comes into this public repo.
 * @param {any} db
 */
async function seedBooks(db) {
    /** @type {Array<[string, number, string, ?string, string]>} */
    const lines = [
        ['l1000', 1000, 'Staff', null, 'spending'],
        ['l1100', 1100, 'Pastor Salary', 'l1000', 'spending'],
        ['l2000', 2000, 'Facilities', null, 'spending'],
        ['l2110', 2110, 'Hall Rent', 'l2000', 'spending'],
        ['l2120', 2120, 'Office Supplies', 'l2000', 'spending'],
        ['l3000', 3000, 'Ministry', null, 'spending'],
        ['l3100', 3100, 'Hospitality', 'l3000', 'spending'],
        ['l5000', 5000, 'Savings', null, 'savings'],
        ['l6000', 6000, 'Revenue', null, 'revenue'],
        ['l6100', 6100, 'Membership Giving', 'l6000', 'revenue'],
        ['l6200', 6200, 'Other Giving', 'l6000', 'revenue'],
    ];
    for (const [id, number, name, parentId, kind] of lines) {
        await db.collection('finance_lines').doc(id).set({number, name, parentId, kind, retired: false});
    }
    await db.collection('finance_budgets').doc('2027').set({
        year: 2027,
        amounts: {l1100: 5400000, l2110: 1440000, l2120: 120000, l3100: 300000, l5000: 600000, l6100: 7800000, l6200: 600000},
        quarters: {},
    });
    const funds = {
        'fund-benevolence': {name: 'Member Benevolence', startingBalanceCents: 325000, startDate: '2026-09-01', closed: false},
        'fund-building': {name: 'Building Savings', startingBalanceCents: 1200000, startDate: '2026-09-01', closed: false},
        'fund-youth': {name: 'Youth Trip', startingBalanceCents: 0, startDate: '2026-10-01', closed: false},
        'fund-roof': {name: 'Roof Repair', startingBalanceCents: 0, startDate: '2026-09-01', closed: true},
    };
    for (const [id, f] of Object.entries(funds)) await db.collection('finance_funds').doc(id).set(f);
    await db.collection('finance_transfer_schedules').doc('sched-building').set({
        from: 'general', to: 'fund-building', cents: 50000, note: 'Monthly building savings',
        rule: {day: 1, months: null}, start: '2026-10-01', end: null, active: true,
        writtenThrough: '2026-12-11', enteredBy: 'seed-finance-treasurer', enteredAt: 1,
    });
    const transfers = {
        'sched-building_2026-10-01': {from: 'general', to: 'fund-building', cents: 50000, date: '2026-10-01', note: 'Monthly building savings', scheduleId: 'sched-building'},
        'sched-building_2026-11-01': {from: 'general', to: 'fund-building', cents: 50000, date: '2026-11-01', note: 'Monthly building savings', scheduleId: 'sched-building'},
        'sched-building_2026-12-01': {from: 'general', to: 'fund-building', cents: 50000, date: '2026-12-01', note: 'Monthly building savings', scheduleId: 'sched-building'},
        'seed-t1': {from: 'general', to: 'fund-benevolence', cents: 100000, date: '2026-11-15', note: 'Year-end top-up', scheduleId: null},
        'seed-t2': {from: 'fund-youth', to: 'general', cents: 18000, date: '2026-12-04', note: 'Bus deposit', scheduleId: null},
    };
    for (const [id, t] of Object.entries(transfers)) {
        await db.collection('finance_transfers').doc(id).set(Object.assign({enteredBy: 'seed-finance-treasurer', enteredAt: 1}, t));
    }
    const bank = {cents: 4862517, asOf: '2026-12-08', enteredBy: 'seed-finance-treasurer', enteredAt: 2};
    await db.collection('finance_bank_balances').doc('seed-b1').set({cents: 4710000, asOf: '2026-11-30', enteredBy: 'seed-finance-treasurer', enteredAt: 1});
    await db.collection('finance_bank_balances').doc('seed-b2').set(bank);
    await db.collection('finance_settings').doc('main').set({fyStartMonth: 1, bankBalance: bank}, {merge: true});
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
