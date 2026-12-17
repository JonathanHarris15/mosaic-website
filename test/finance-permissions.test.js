const { test } = require('node:test');
const assert = require('node:assert/strict');

const Catalog = require('../public/permission-catalog.js');
const Levels = require('../public/account-levels-core.js');
const Access = require('../public/access-core.js');

// MOS-23 — the three finance keys, which presets hold them, and the
// AccessCore helpers that mirror the rules (ADR 0087: finance data is behind
// a closed door). The table is the PRD's.

const FINANCE_KEYS = ['finance.full', 'finance.reports', 'finance.member_report'];

const EXPECTED = {
    super_admin: {full: true, reports: true, member_report: true},
    elder: {full: false, reports: true, member_report: true},
    pastoral_assistant: {full: false, reports: true, member_report: true},
    admin: {full: false, reports: false, member_report: true},
    editor: {full: false, reports: false, member_report: true},
    member: {full: false, reports: false, member_report: true},
    viewer: {full: false, reports: false, member_report: false},
    kiosk: {full: false, reports: false, member_report: false},
};

test('the three finance keys are in the catalog with plain labels', () => {
    for (const key of FINANCE_KEYS) {
        assert.ok(Catalog.PERMISSION_KEYS.includes(key), key);
        assert.equal(typeof Catalog.LABELS[key], 'string', key + ' label');
        assert.ok(Catalog.LABELS[key].length > 0, key + ' label');
    }
});

test('the finance keys sit together under a Finance heading', () => {
    const finance = Catalog.CATEGORIES.find((c) => c.id === 'finance');
    assert.ok(finance, 'no finance category');
    assert.equal(finance.title, 'Finance');
    assert.deepEqual(finance.keys, FINANCE_KEYS);
});

test('each finance key carries a plain description of what it grants', () => {
    for (const key of FINANCE_KEYS) {
        const text = /** @type {Record<string, string>} */ (Catalog.DESCRIPTIONS)[key];
        assert.equal(typeof text, 'string', key + ' description');
        assert.ok(text.length > 20, key + ' description');
    }
    assert.match(Catalog.DESCRIPTIONS['finance.reports'], /never/i,
        'reports must say it never shows who gave');
});

test('every catalog key appears in exactly one category', () => {
    const seen = Catalog.CATEGORIES.flatMap((c) => c.keys);
    assert.deepEqual([...seen].sort(), [...Catalog.PERMISSION_KEYS].sort());
});

test('each builtin preset holds the finance keys the PRD lists', () => {
    for (const [preset, want] of Object.entries(EXPECTED)) {
        const map = Levels.buildPresetPermissions(preset);
        assert.equal(map['finance.full'], want.full, preset + ' full');
        assert.equal(map['finance.reports'], want.reports, preset + ' reports');
        assert.equal(map['finance.member_report'], want.member_report,
            preset + ' member_report');
    }
});

test('the finance keys do not move an account to another rank', () => {
    // Super admin is left out: its map is every key, system.kiosk included,
    // and levelMatchingPermissions already reads that as kiosk on main.
    for (const preset of Object.keys(EXPECTED).filter((p) => p !== 'super_admin')) {
        const map = Levels.buildPresetPermissions(preset);
        assert.equal(Levels.levelMatchingPermissions(map), preset, preset);
    }
});

test('AccessCore finance helpers answer the table for every preset, saved or by id', () => {
    for (const [preset, want] of Object.entries(EXPECTED)) {
        const shapes = [
            ['saved', Levels.userWriteFromLevel(Levels.accountLevelIdForPreset(preset))],
            ['id only', {accountLevelId: Levels.accountLevelIdForPreset(preset)}],
            ['rank label', preset],
        ];
        for (const [shape, account] of shapes) {
            const label = preset + ' ' + shape;
            assert.equal(Access.financeFull(account), want.full, label + ' full');
            assert.equal(Access.financeReports(account), want.reports, label + ' reports');
            assert.equal(Access.financeMemberReport(account), want.member_report,
                label + ' member_report');
            assert.equal(Access.canSeeFinance(account),
                want.full || want.reports || want.member_report, label + ' canSee');
        }
    }
});

test('finance.full ticked on one Member account opens the books, and nothing else does', () => {
    const preston = Levels.userWriteFromLevel(Levels.accountLevelIdForPreset('member'));
    preston.permissions = Object.assign({}, preston.permissions, {'finance.full': true});
    assert.equal(Access.financeFull(preston), true);
    assert.equal(Access.canSeeFinance(preston), true);
    assert.equal(Access.financeReports(preston), false,
        'keys are separate; the page treats full as able to see reports');
});

test('finance access ignores level names: a stored ladder or role grants nothing', () => {
    for (const doc of [
        {permissionLevel: 'super_admin', role: 'super_admin'},
        {role: 'elder'},
        {permissionLevel: 'admin', pastoralAssistant: true},
        null,
        undefined,
    ]) {
        assert.equal(Access.financeFull(doc), false, JSON.stringify(doc));
        assert.equal(Access.canSeeFinance(doc), false, JSON.stringify(doc));
    }
});

test('a saved map with finance.full revoked is refused even on the super admin level id', () => {
    const doc = {
        accountLevelId: 'level_super_admin',
        permissions: Object.assign(Catalog.emptyPermissions(), {'core.sign_in': true}),
    };
    assert.equal(Access.financeFull(doc), false);
});

// The rules themselves are proved against the emulator in
// test/emulator/finance-closed-door.test.js. Storage has no such suite, so
// its door is pinned by shape, as the Resources rules are.
test('the finance Storage folder opens with finance.full and nothing else', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const storage = fs.readFileSync(path.join(__dirname, '..', 'storage.rules'), 'utf8')
        .replace(/\r\n/g, '\n');
    const m = /match \/finance\/\{financePath=\*\*\}\s*\{([\s\S]*?)\n {4}\}/.exec(storage);
    assert.ok(m, 'the finance Storage rule has moved or been renamed');
    assert.equal(m[1].trim(), 'allow read, write: if financeFullAccount();');
    assert.match(storage,
        /function financeFullAccount\(\) \{\s*return hasPermissionAccount\('finance\.full'\);\s*\}/);
});

test('the finance_* Firestore match asks for finance.full and nothing else, shuts finance_private, and leaves the Ledger, published reports and the Stripe records to functions', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const rules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');
    assert.match(rules, /function financeFull\(\) \{\s*return hasPermission\('finance\.full'\);\s*\}/);
    assert.match(rules,
        /match \/\{financeCollection\}\/\{financePath=\*\*\} \{\s*allow read: if financeCollection\.matches\('finance_\.\*'\)\s*&& financeCollection != 'finance_private'\s*&& financeFull\(\);\s*allow write: if financeCollection\.matches\('finance_\.\*'\)\s*&& financeCollection != 'finance_private'\s*&& financeCollection != 'finance_ledger'\s*&& financeCollection != 'finance_published_reports'\s*&& !financeCollection\.matches\('finance_stripe_\.\*'\)\s*&& financeFull\(\);\s*\}/);
});
