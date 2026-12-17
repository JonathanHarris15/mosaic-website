#!/usr/bin/env node
// Seeds the Auth + Firestore emulators so the Finance page (MOS-23) can be
// looked at as each kind of account: the treasurer (a custom level, Member
// plus finance.full), an elder (live totals), a member (published report),
// a viewer (sent home), and a super admin (Admin → Accounts, Finance keys).
// Never targets production: it refuses without both emulator variables.
//
// It also seeds a made-up congregation's giving (MOS-26): revenue lines, the
// two church gift lines, People with Membership Changes, givers of every
// kind (one that needs a look) and gifts that landed on each line.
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

const LINES = [
    ['l6000', 6000, 'Revenue', null],
    ['l6100', 6100, 'Membership Giving', 'l6000'],
    ['l6200', 6200, 'Outside Giving', 'l6000'],
    ['l6210', 6210, 'Partner Churches', 'l6200'],
    ['l6230', 6230, 'Parents of Members', 'l6200'],
    ['l6290', 6290, 'Other Outside Giving', 'l6200'],
    ['l6500', 6500, 'Registration Fees', 'l6000'],
];

// [id, name, email, stage now, [day, from, to] changes]
const PEOPLE = [
    ['gp-ada', 'Ada Lindqvist', 'ada@example.org', 'member', [['2026-03-01', 'prospective_member', 'member']]],
    ['gp-ben', 'Ben Okafor', 'ben@example.org', 'member', [['2021-09-12', 'prospective_member', 'member']]],
    ['gp-cleo', 'Cleo Okafor', 'cleo@example.org', 'regular_attender', []],
    ['gp-dov', 'Dov Marsh', 'dov@example.org', 'previous_member', [['2019-02-03', 'prospective_member', 'member'], ['2026-08-30', 'member', 'previous_member']]],
    ['gp-eli', 'Eli Varga', 'eli@example.org', 'visitor', []],
];

const GIVERS = [
    ['g-ada', 'person', 'Ada Lindqvist', 'ada@example.org', '14 Larch St, Bryan TX', ['gp-ada'], null, false],
    ['g-okafor', 'couple', 'Ben & Cleo Okafor', 'ben@example.org', '220 Pine Ave, College Station TX', ['gp-ben', 'gp-cleo'], null, false],
    ['g-harbor', 'organization', 'Harbor Fellowship', 'office@harbor.example', 'PO Box 41, Harbor TX', [], 'l6210', false],
    ['g-dov', 'person', 'Dov Marsh', 'dov@example.org', '', ['gp-dov'], null, false],
    ['g-varga', 'couple', 'Ruth & Sol Varga', 'vargas@example.net', 'Lubbock TX', [], 'l6230', false],
    ['g-nell', 'person', 'Nell Ware', 'nell.ware@example.com', '', [], null, true],
];

// [id, giverId, date, cents, lineId, reason]
const GIFTS = [
    ['s1', 'g-ada', '2026-02-08', 15000, 'l6290', 'No one linked was a Member on Feb 8, 2026'],
    ['s2', 'g-ada', '2026-03-08', 15000, 'l6100', 'Ada Lindqvist was a Member on Mar 8, 2026'],
    ['s3', 'g-ada', '2026-10-04', 20000, 'l6100', 'Ada Lindqvist was a Member on Oct 4, 2026'],
    ['s4', 'g-okafor', '2026-01-11', 50000, 'l6100', 'Ben Okafor was a Member on Jan 11, 2026'],
    ['s5', 'g-okafor', '2026-07-12', 50000, 'l6100', 'Ben Okafor was a Member on Jul 12, 2026'],
    ['s6', 'g-harbor', '2026-04-01', 250000, 'l6210', 'Not linked to anyone in People'],
    ['s7', 'g-dov', '2026-05-03', 10000, 'l6100', 'Dov Marsh was a Member on May 3, 2026'],
    ['s8', 'g-dov', '2026-11-01', 10000, 'l6290', 'No one linked was a Member on Nov 1, 2026'],
    ['s9', 'g-varga', '2026-06-21', 30000, 'l6230', 'Not linked to anyone in People'],
    ['s10', 'g-nell', '2026-11-29', 7500, 'l6290', 'Needs a look: on the outside line until confirmed'],
];

/** @param {any} db @param {any} admin */
async function seedGiving(db, admin) {
    for (const [id, number, name, parentId] of LINES) {
        await db.collection('finance_lines').doc(id).set({number, name, parentId, kind: 'revenue', retired: false});
    }
    await db.collection('finance_settings').doc('main').set(
        {fyStartMonth: 1, memberLineId: 'l6100', outsideLineId: 'l6290'}, {merge: true});
    for (const [id, name, email, stage, changes] of PEOPLE) {
        const ref = db.collection('people').doc(id);
        await ref.set({name, contact: {email, phone: '', address: ''},
            membership: {stage, inactive: false}, tags: []});
        let n = 0;
        for (const [day, from, to] of changes) {
            await ref.collection('shepherding_activity').doc('seed-mc-' + (++n)).set({
                kind: 'membership_change', previousStage: from, newStage: to,
                previousInactive: false, newInactive: false, authorUid: null,
                authorName: 'Seed', source: 'seed', explanation: '',
                createdAt: admin.firestore.Timestamp.fromDate(new Date(day + 'T17:00:00Z')),
            });
        }
    }
    for (const [id, kind, name, email, address, personIds, outsideLineId, needsLook] of GIVERS) {
        await db.collection('finance_givers').doc(id).set(
            {kind, name, email, address, personIds, outsideLineId, needsLook, mergedInto: null});
    }
    const giverName = Object.fromEntries(GIVERS.map((g) => [g[0], g[2]]));
    let checkNo = 1000;
    for (const [id, giverId, date, cents, lineId, lineReason] of GIFTS) {
        // Older gifts went to the bank long ago: give them a deposit id, so
        // they stay off the Undeposited list (MOS-27).
        await db.collection('finance_ledger').doc('seed-' + id).set({
            date, direction: 'in', source: 'check', giverId, who: giverName[giverId],
            lineId, lineReason, lineByHand: false, fundId: 'general', kind: 'gift',
            grossCents: cents, feeCents: 0, netCents: cents, depositId: 'seed-history',
            check: {number: String(++checkNo), date}, receivedDate: date,
            needsLook: false, imported: false,
        });
    }
}

/**
 * This month's Ledger (MOS-27, MOS-29), made up: a QuickBooks deposit with
 * the Sunday gifts linked to it (Explained, split sent to QuickBooks), one a
 * cent off, two nothing is linked to yet (each with checks on the
 * Undeposited list that add up to it), spending (one needing a look, one
 * from the Member Benevolence fund), and checks and cash still waiting.
 * @param {any} db
 */
async function seedLedger(db) {
    /** A QuickBooks deposit nothing is linked to yet. @param {string} date @param {number} cents */
    const deposit = (date, cents) => ({date, direction: 'in', source: 'quickbooks', kind: 'deposit', giverId: null, who: 'Checking',
        lineId: null, lineReason: '', fundId: 'general', grossCents: cents, netCents: cents, depositId: null,
        status: 'unexplained', differenceCents: cents, giftCount: 0, adjustmentCount: 0, split: null,
        quickbooks: {entity: 'Deposit', id: date, bankAccountName: 'Checking', lines: []}});
    const base = {feeCents: 0, needsLook: false, imported: false, lineByHand: false, check: null, receivedDate: null};
    /** @type {Record<string, object>} */
    const rows = {
        'qb_Deposit_seed1': Object.assign(deposit('2026-12-08', 81000), {status: 'explained', differenceCents: 0, giftCount: 3, adjustmentCount: 0,
            split: [{lineId: 'l6100', cents: 81000}], writeBack: {state: 'saved', split: [{lineId: 'l6100', cents: 81000}]}}),
        'seed-d1': {date: '2026-12-07', direction: 'in', source: 'check', kind: 'gift', giverId: 'g-ada', who: 'Ada Lindqvist', lineId: 'l6100', lineReason: 'Ada Lindqvist was a Member on Dec 7, 2026', fundId: 'fund-benevolence', grossCents: 20000, netCents: 20000, depositId: 'qb_Deposit_seed1', check: {number: '2214', date: '2026-12-05'}, receivedDate: '2026-12-07'},
        'seed-d2': {date: '2026-12-07', direction: 'in', source: 'check', kind: 'gift', giverId: 'g-okafor', who: 'Ben & Cleo Okafor', lineId: 'l6100', lineReason: 'Ben Okafor was a Member on Dec 7, 2026', fundId: 'general', grossCents: 55000, netCents: 55000, depositId: 'qb_Deposit_seed1', check: {number: '881', date: '2026-12-06'}, receivedDate: '2026-12-07'},
        'seed-d3': {date: '2026-12-07', direction: 'in', source: 'cash', kind: 'gift', giverId: null, who: 'Anonymous', lineId: 'l6100', lineReason: 'Cash with no giver: on the Member gifts line', fundId: 'general', grossCents: 6000, netCents: 6000, depositId: 'qb_Deposit_seed1', receivedDate: '2026-12-07'},
        'qb_Deposit_seed2': deposit('2026-12-05', 25000),
        'qb_Deposit_seed3': deposit('2026-12-11', 160000),
        'qb_Deposit_seed4': Object.assign(deposit('2026-12-09', 48001), {differenceCents: 1, giftCount: 1}),
        'seed-d4': {date: '2026-12-07', direction: 'in', source: 'cash', kind: 'gift', giverId: null, who: 'Anonymous', lineId: 'l6100', lineReason: 'Cash with no giver: on the Member gifts line', fundId: 'general', grossCents: 48000, netCents: 48000, depositId: 'qb_Deposit_seed4', receivedDate: '2026-12-07'},
        'qb_Purchase_seed1_1': {date: '2026-12-09', direction: 'out', source: 'quickbooks', kind: 'spending', giverId: null, who: 'Corner Cafe', lineId: 'l3100', lineReason: 'QuickBooks account 3100 Hospitality', fundId: 'general', grossCents: 4218, netCents: 4218, depositId: null},
        'qb_Purchase_seed2_1': {date: '2026-12-06', direction: 'out', source: 'quickbooks', kind: 'spending', giverId: null, who: 'The Larch family', lineId: 'l3100', lineReason: 'QuickBooks account 3100 Hospitality', fundId: 'fund-benevolence', grossCents: 64000, netCents: 64000, depositId: null},
        'qb_Purchase_seed3_1': {date: '2026-12-04', direction: 'out', source: 'quickbooks', kind: 'spending', giverId: null, who: 'Paper Barn', lineId: null, lineReason: 'QuickBooks account 9999 has no budget line', fundId: 'general', grossCents: 31240, netCents: 31240, depositId: null, needsLook: true},
        'qb_Purchase_seed4_1': {date: '2026-12-01', direction: 'out', source: 'quickbooks', kind: 'spending', giverId: null, who: 'Elm Street Hall', lineId: 'l2110', lineReason: 'QuickBooks account 2110 Hall Rent', fundId: 'general', grossCents: 120000, netCents: 120000, depositId: null},
        'seed-u1': {date: '2026-12-10', direction: 'in', source: 'check', kind: 'gift', giverId: 'g-dov', who: 'Dov Marsh', lineId: 'l6290', lineReason: 'No one linked was a Member on Dec 10, 2026', fundId: 'general', grossCents: 10000, netCents: 10000, depositId: null, check: {number: '330', date: '2026-12-08'}, receivedDate: '2026-12-10'},
        'seed-u2': {date: '2026-12-10', direction: 'in', source: 'check', kind: 'gift', giverId: 'g-harbor', who: 'Harbor Fellowship', lineId: 'l6210', lineReason: 'Not linked to anyone in People', fundId: 'general', grossCents: 150000, netCents: 150000, depositId: null, check: {number: '5120', date: '2026-12-01'}, receivedDate: '2026-12-10'},
        'seed-u3': {date: '2026-12-03', direction: 'in', source: 'check', kind: 'gift', giverId: 'g-varga', who: 'Ruth & Sol Varga', lineId: 'l6230', lineReason: 'Not linked to anyone in People', fundId: 'general', grossCents: 25000, netCents: 25000, depositId: null, check: {number: '77', date: '2026-11-30'}, receivedDate: '2026-12-03'},
    };
    for (const [id, row] of Object.entries(rows)) {
        await db.collection('finance_ledger').doc(id).set(Object.assign({}, base, row));
    }
}

/**
 * Year-end statements (MOS-34), as they might stand in December: the letter
 * saved, the year's statements made on Dec 10, then a check for Dov
 * entered after (so his needs a corrected one), and Nell's never made. A
 * registration and monthly gifts make the list look like a real year.
 * @param {any} db
 * @param {any} admin
 */
async function seedStatements(db, admin) {
    const Statement = require('../public/statement-core.js');
    const year = 2026;
    const base = {direction: 'in', source: 'check', kind: 'gift', lineByHand: false, feeCents: 0,
        depositId: 'seed-history', needsLook: false, imported: false};
    for (let m = 2; m <= 11; m++) {
        const date = `${year}-${String(m).padStart(2, '0')}-0${(m % 3) + 2}`;
        if (m === 7) continue;
        await db.collection('finance_ledger').doc(`seed-st-okafor-${m}`).set(Object.assign({}, base, {
            date, giverId: 'g-okafor', who: 'Ben & Cleo Okafor', lineId: 'l6100', lineReason: 'Seed',
            fundId: 'general', grossCents: 50000, netCents: 50000, receivedDate: date}));
    }
    await db.collection('finance_ledger').doc('seed-st-varga-online').set(Object.assign({}, base, {
        date: `${year}-12-02`, source: 'stripe', giverId: 'g-varga', who: 'Ruth & Sol Varga', lineId: 'l6230',
        lineReason: 'Seed', fundId: 'fund-benevolence', grossCents: 10000, feeCents: 320, netCents: 9680}));
    await db.collection('finance_ledger').doc('seed-st-registration').set(Object.assign({}, base, {
        date: `${year}-06-02`, source: 'stripe', kind: 'registration', giverId: 'g-varga', who: 'Ruth & Sol Varga',
        lineId: 'l6500', lineReason: 'Retreat registration', fundId: 'general', grossCents: 8500, netCents: 8200}));
    await db.collection('finance_settings').doc('statementTemplate').set({
        body: Statement.DEFAULT_TEMPLATE.body,
        church: 'Grace Hill Church',
        churchAddress: '200 Main Street\nSpringfield, TX 77000',
        logo: null,
    });
    // Made before Dov's check came in, so a second run of this seed still
    // leaves his statement needing a correction.
    await db.collection('finance_ledger').doc('seed-st-dov-late').delete();
    const docs = async (/** @type {string} */ name) => (await db.collection(name).get()).docs
        .map((/** @type {any} */ d) => Object.assign({id: d.id}, d.data()));
    const models = Statement.statements(year, await docs('finance_givers'), await docs('finance_ledger'));
    const made = admin.firestore.Timestamp.fromDate(new Date('2026-12-10T16:00:00Z'));
    for (const s of models) {
        if (s.giverId === 'g-nell') continue;
        await db.collection('finance_statements').doc(`${year}_${s.giverId}`).set(Object.assign(Statement.record(s), {
            year, path: `finance/statements/${year}/${s.giverId}.pdf`, fileName: Statement.fileName(s, year),
            generatedAt: made, generatedBy: 'seed-finance-treasurer'}));
    }
    await db.collection('finance_ledger').doc('seed-st-dov-late').set(Object.assign({}, base, {
        date: `${year}-12-06`, giverId: 'g-dov', who: 'Dov Marsh', lineId: 'l6290', lineReason: 'Seed',
        fundId: 'general', grossCents: 25000, netCents: 25000, receivedDate: `${year}-12-06`}));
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
    await seedGiving(db, admin);
    await seedBooks(db);
    await seedLedger(db);
    await seedReportQuarter(db);
    await seedScheduled(db);
    await seedStatements(db, admin);

    console.log('Seeded Finance emulator accounts (password ' + PASSWORD + '):');
    ACCOUNTS.forEach((a) => console.log(`  ${a.who}@mosaic.emulator.test`));
    console.log('  open http://localhost:5005/finance.html?emulator=1&emulatorUser=treasurer');
    console.log('  Givers: http://localhost:5005/finance.html?emulator=1&emulatorUser=treasurer#givers');
    console.log('  Ledger: http://localhost:5005/finance.html?emulator=1&emulatorUser=treasurer#ledger');
    console.log('  Reports: http://localhost:5005/finance.html?emulator=1&emulatorUser=treasurer#reports');
}

/**
 * A small invented set of books (MOS-24, MOS-25): a few budget lines with a
 * draft FY2027 budget, and funds with transfers, a repeating transfer and a bank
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
    ];
    // The revenue lines come from seedGiving (MOS-26).
    for (const [id, number, name, parentId, kind] of lines) {
        await db.collection('finance_lines').doc(id).set({number, name, parentId, kind, retired: false});
    }
    await db.collection('finance_budget_drafts').doc('seed-2027').set({
        year: 2027, name: 'Draft 1', edits: false, from: 2026, startedAt: '2026-12-01T15:00:00.000Z',
        membersSee: {l2000: true, l3000: true},
        added: [{id: 'l3300', number: 3300, name: 'Youth', parentId: 'l3000', kind: 'spending', retired: false}],
        changes: {l3100: {name: 'Meals and Hospitality'}},
        amounts: {l1100: 5400000, l2110: 1440000, l2120: 120000, l3100: 300000, l3300: 150000, l5000: 600000, l6100: 7800000, l6210: 400000, l6290: 200000},
        quarters: {},
    });
    await db.collection('finance_budget_drafts').doc('seed-2027-lean').set({
        year: 2027, name: 'Leaner year', edits: false, from: 2026, startedAt: '2026-12-02T15:00:00.000Z',
        amounts: {l1100: 5200000, l2110: 1440000, l2120: 60000, l3100: 200000, l6100: 7800000},
        quarters: {}, membersSee: {l2000: true}, added: [], changes: {},
    });
    const funds = {
        'fund-benevolence': {name: 'Member Benevolence', startingBalanceCents: 325000, startDate: '2026-09-01', closed: false},
        'fund-building': {name: 'Building Savings', startingBalanceCents: 1200000, startDate: '2026-09-01', closed: false},
        'fund-youth': {name: 'Youth Trip', startingBalanceCents: 0, startDate: '2026-10-01', closed: false},
        'fund-roof': {name: 'Roof Repair', startingBalanceCents: 0, startDate: '2026-09-01', closed: true},
    };
    for (const [id, f] of Object.entries(funds)) await db.collection('finance_funds').doc(id).set(f);
    await db.collection('finance_repeating_transfers').doc('sched-building').set({
        from: 'general', to: 'fund-building', cents: 50000, note: 'Monthly building savings',
        rule: {day: 1, months: null}, start: '2026-10-01', end: null, active: true,
        writtenThrough: '2026-12-11', enteredBy: 'seed-finance-treasurer', enteredAt: 1,
    });
    const transfers = {
        'sched-building_2026-10-01': {from: 'general', to: 'fund-building', cents: 50000, date: '2026-10-01', note: 'Monthly building savings', repeatingId: 'sched-building'},
        'sched-building_2026-11-01': {from: 'general', to: 'fund-building', cents: 50000, date: '2026-11-01', note: 'Monthly building savings', repeatingId: 'sched-building'},
        'sched-building_2026-12-01': {from: 'general', to: 'fund-building', cents: 50000, date: '2026-12-01', note: 'Monthly building savings', repeatingId: 'sched-building'},
        'seed-t1': {from: 'general', to: 'fund-benevolence', cents: 100000, date: '2026-11-15', note: 'Year-end top-up', repeatingId: null},
        'seed-t2': {from: 'fund-youth', to: 'general', cents: 18000, date: '2026-12-04', note: 'Bus deposit', repeatingId: null},
    };
    for (const [id, t] of Object.entries(transfers)) {
        await db.collection('finance_transfers').doc(id).set(Object.assign({enteredBy: 'seed-finance-treasurer', enteredAt: 1}, t));
    }
    const bank = {cents: 4862517, asOf: '2026-12-08', enteredBy: 'seed-finance-treasurer', enteredAt: 2};
    await db.collection('finance_bank_balances').doc('seed-b1').set({cents: 4710000, asOf: '2026-11-30', enteredBy: 'seed-finance-treasurer', enteredAt: 1});
    await db.collection('finance_bank_balances').doc('seed-b2').set(bank);
    await db.collection('finance_settings').doc('main').set({fyStartMonth: 1, churchName: 'Harbor Hill Church'}, {merge: true});
    await seedHistory(db);
}

/**
 * Spending and gift history for the budget projection (MOS-37): FY2025 and
 * the first part of FY2026 as imported history (MOS-38's shape), the last
 * weeks as QuickBooks Ledger rows. Invented amounts, as everywhere here.
 * @param {any} db
 */
async function seedHistory(db) {
    // Relative to today, so the projection has a "so far" whenever this runs:
    // nothing dated after today, and the last two months come from the
    // QuickBooks connection rather than the import.
    const now = new Date();
    const iso = (/** @type {Date} */ d) => d.toISOString().slice(0, 10);
    const today = iso(now);
    const importedBefore = iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)));
    const thisYear = now.getUTCFullYear();
    /** @param {string} date @param {string} lineId @param {number} cents */
    const charge = (date, lineId, cents) => ({date, lineId, direction: 'out', kind: 'spending',
        source: 'quickbooks', who: 'Seed vendor', grossCents: cents, feeCents: 0, netCents: cents});
    /** @type {Record<string, [number, number][]>} */
    const monthly = {l1100: [[thisYear - 1, 420000], [thisYear, 435000]], l2110: [[thisYear - 1, 110000], [thisYear, 115000]]};
    let n = 0;
    for (const [lineId, years] of Object.entries(monthly)) {
        for (const [year, cents] of years) {
            for (let m = 1; m <= 12; m++) {
                const date = `${year}-${String(m).padStart(2, '0')}-05`;
                if (date > today) continue;
                const imported = date < importedBefore;
                const id = `qb_Purchase_seed${++n}_1`;
                await db.collection(imported ? 'finance_import_spending' : 'finance_ledger').doc(id)
                    .set(Object.assign(charge(date, lineId, cents), imported ? {imported: true} : {needsLook: false, lineByHand: false}));
            }
        }
    }
    // Uneven lines: hospitality spends at Christmas and Easter; supplies in August.
    const odd = [
        [thisYear - 1, '04-10', 'l3100', 60000], [thisYear - 1, '12-12', 'l3100', 140000],
        [thisYear, '04-02', 'l3100', 75000],
        [thisYear - 1, '08-20', 'l2120', 52000], [thisYear, '08-18', 'l2120', 61000], [thisYear, '11-03', 'l2120', 9000],
    ];
    for (const [year, day, lineId, cents] of /** @type {Array<[number, string, string, number]>} */ (odd)) {
        const date = `${year}-${day}`;
        if (date > today) continue;
        const imported = date < importedBefore;
        await db.collection(imported ? 'finance_import_spending' : 'finance_ledger').doc(`qb_Purchase_seed${++n}_1`)
            .set(Object.assign(charge(date, lineId, cents), imported ? {imported: true} : {needsLook: false, lineByHand: false}));
    }
    // Planning Center gift history, imported (read-only, never in reports):
    // last year and this year so far, with December the big month.
    for (const year of [thisYear - 1, thisYear]) {
        for (let m = 1; m <= 12; m++) {
            const date = `${year}-${String(m).padStart(2, '0')}-14`;
            if (date > today) continue;
            const cents = (m === 12 ? 1100000 : 560000) + (year === thisYear ? 40000 : 0);
            await db.collection('finance_ledger').doc(`pc_seed_${year}_${m}`).set({
                date, direction: 'in', source: 'planning_center', kind: 'gift', imported: true,
                giverId: null, who: 'Imported giving', lineId: 'l6100', fundId: 'general',
                grossCents: cents, feeCents: 0, netCents: cents,
            });
        }
    }
}

/**
 * A finished quarter for the Reports tab (MOS-33): the published FY2026 budget and
 * July to September 2026 gifts, spending and a registration, with transfers
 * into Building Savings. Invented amounts, as everywhere here.
 * @param {any} db
 */
async function seedReportQuarter(db) {
    await db.collection('finance_budgets').doc('2026').set({
        year: 2026, publishedAt: '2025-12-07T18:00:00.000Z', publishedBy: 'seed-finance-treasurer',
        membersSee: {l2000: true, l3000: true},
        amounts: {l1100: 5200000, l2110: 1440000, l2120: 120000, l3100: 280000, l5000: 600000, l6100: 14800000, l6210: 400000, l6230: 160000},
        quarters: {l3100: [40000, 100000, 40000, 100000], l6210: [100000, 100000, 50000, 150000]},
    });
    /** @type {Array<[string, string, string, number, string]>} */
    const rows = [
        ['2026-07-05', 'in', 'l6100', 612000, 'gift'], ['2026-07-19', 'in', 'l6100', 588500, 'gift'],
        ['2026-08-02', 'in', 'l6100', 640000, 'gift'], ['2026-08-23', 'in', 'l6100', 571250, 'gift'],
        ['2026-09-06', 'in', 'l6100', 603900, 'gift'], ['2026-09-20', 'in', 'l6100', 655000, 'gift'],
        ['2026-08-09', 'in', 'l6210', 60000, 'gift'], ['2026-09-13', 'in', 'l6230', 45000, 'gift'],
        ['2026-07-12', 'in', 'l6500', 36000, 'registration'],
        ['2026-07-31', 'out', 'l1100', 433333, 'spending'], ['2026-08-31', 'out', 'l1100', 433333, 'spending'], ['2026-09-30', 'out', 'l1100', 433334, 'spending'],
        ['2026-07-01', 'out', 'l2110', 120000, 'spending'], ['2026-08-01', 'out', 'l2110', 120000, 'spending'], ['2026-09-01', 'out', 'l2110', 120000, 'spending'],
        ['2026-07-14', 'out', 'l2120', 18240, 'spending'], ['2026-09-02', 'out', 'l2120', 21790, 'spending'],
        ['2026-08-16', 'out', 'l3100', 52300, 'spending'],
    ];
    let n = 0;
    for (const [date, direction, lineId, cents, kind] of rows) {
        await db.collection('finance_ledger').doc(`seed-q3-${++n}`).set({
            date, direction, kind, lineId, fundId: 'general', grossCents: cents, feeCents: 0, netCents: cents,
            source: direction === 'out' ? 'quickbooks' : (kind === 'registration' ? 'stripe' : 'check'),
            who: direction === 'out' ? 'Seed vendor' : 'Seed giver', giverId: null, depositId: null, needsLook: false,
        });
    }
    for (const date of ['2026-07-01', '2026-08-01', '2026-09-01']) {
        await db.collection('finance_transfers').doc('seed-q3-' + date).set({
            from: 'general', to: 'fund-building', cents: 50000, date, note: 'Building savings', repeatingId: null,
            enteredBy: 'seed-finance-treasurer', enteredAt: 1,
        });
    }
    await db.collection('finance_bank_balances').doc('seed-b0').set({cents: 4480000, asOf: '2026-09-30', enteredBy: 'seed-finance-treasurer', enteredAt: 1});
    await db.collection('finance_settings').doc('quickbooks').set({state: 'connected', companyName: 'Seed Church', postedThrough: '2026-12-09'}, {merge: true});
}

/**
 * Scheduled payments (MOS-36): a missionary sent to monthly (one month paid,
 * one missed), a quarterly church plant, an autopay, hall rent, one ended;
 * QuickBooks charges that paid some of them; and three monthly charges from a
 * vendor nobody tracks yet, so "Track it?" shows. Every name, link and amount
 * is invented. Dates are near December 2026.
 * @param {any} db
 */
async function seedScheduled(db) {
    for (const [id, number, name, parentId] of [
        ['l3200', 3200, 'Missions', 'l3000'],
        ['l2130', 2130, 'Software', 'l2000'],
    ]) {
        await db.collection('finance_lines').doc(id).set({number, name, parentId, kind: 'spending', retired: false});
    }
    const payments = {
        's-faraway': {payee: 'Faraway Mission', vendorKey: 'faraway mission', cents: 25000, lineId: 'l3200',
            rule: {day: 1}, method: 'link', payLink: 'https://give.example.org/faraway', note: 'The Ortega family',
            start: '2026-09-01', end: null},
        's-riverbend': {payee: 'Riverbend Church Plant', vendorKey: 'riverbend church plant', cents: 50000, lineId: 'l3200',
            rule: {day: 15, months: [3, 6, 9, 12]}, method: 'check', payLink: '', note: '',
            start: '2026-01-01', end: null},
        's-hub': {payee: 'Chorus Hub', vendorKey: 'chorus hub', cents: 12900, lineId: 'l2130',
            rule: {day: 20}, method: 'autopay', payLink: '', note: 'Church database',
            start: '2026-01-01', end: null},
        's-hall': {payee: 'Cedar Hall Rentals', vendorKey: 'cedar hall rentals', cents: 120000, lineId: 'l2110',
            rule: {day: 5}, method: 'link', payLink: 'https://pay.example.com/cedar-hall', note: '',
            start: '2026-01-01', end: null},
        's-copier': {payee: 'Brightline Copier Lease', vendorKey: 'brightline copier lease', cents: 8900, lineId: 'l2120',
            rule: {day: 10}, method: 'autopay', payLink: '', note: '',
            start: '2025-09-01', end: '2026-08-31'},
    };
    for (const [id, p] of Object.entries(payments)) await db.collection('finance_scheduled').doc(id).set(p);

    /** @type {Array<[string, string, string, number, string]>} [id, who, date, cents, lineId] */
    const charges = [
        ['qb_Purchase_s1_1', 'Faraway Mission', '2026-10-02', 25000, 'l3200'],
        ['qb_Purchase_s2_1', 'Faraway Mission', '2026-12-03', 25000, 'l3200'],
        ['qb_Purchase_s3_1', 'Chorus Hub', '2026-11-20', 12900, 'l2130'],
        ['qb_Purchase_s9_1', 'Chorus Hub', '2026-10-20', 12900, 'l2130'],
        ['qb_Purchase_s4_1', 'Cedar Hall Rentals', '2026-11-05', 120000, 'l2110'],
        ['qb_Purchase_s5_1', 'PixelForge Inc.', '2026-09-14', 1999, 'l2130'],
        ['qb_Purchase_s6_1', 'PixelForge Inc.', '2026-10-14', 1999, 'l2130'],
        ['qb_Purchase_s7_1', 'PixelForge Inc.', '2026-11-14', 1999, 'l2130'],
        ['qb_Purchase_s8_1', 'Corner Bakery', '2026-11-29', 4317, 'l3100'],
    ];
    for (const [id, who, date, cents, lineId] of charges) {
        await db.collection('finance_ledger').doc(id).set({
            date, direction: 'out', source: 'quickbooks', kind: 'spending', giverId: null, who, memo: '',
            lineId, fundId: 'general', grossCents: cents, feeCents: 0, netCents: cents,
            needsLook: false, lineReason: '', lineByHand: false,
        });
    }
    const marks = {
        's-faraway_2026-10-01': {scheduledId: 's-faraway', date: '2026-10-01', state: 'paid', by: 'quickbooks', rowId: 'qb_Purchase_s1_1'},
        's-faraway_2026-12-01': {scheduledId: 's-faraway', date: '2026-12-01', state: 'paid', by: 'quickbooks', rowId: 'qb_Purchase_s2_1'},
        's-hub_2026-10-20': {scheduledId: 's-hub', date: '2026-10-20', state: 'paid', by: 'quickbooks', rowId: 'qb_Purchase_s9_1'},
        's-hub_2026-11-20': {scheduledId: 's-hub', date: '2026-11-20', state: 'paid', by: 'quickbooks', rowId: 'qb_Purchase_s3_1'},
        's-hall_2026-11-05': {scheduledId: 's-hall', date: '2026-11-05', state: 'paid', by: 'quickbooks', rowId: 'qb_Purchase_s4_1'},
    };
    for (const [id, m] of Object.entries(marks)) await db.collection('finance_scheduled_marks').doc(id).set(m);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
