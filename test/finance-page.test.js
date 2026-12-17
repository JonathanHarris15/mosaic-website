const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Levels = require('../public/account-levels-core.js');
const DashboardNav = require('../public/dashboard-nav.js');
const FinanceTabs = require('../public/finance-tabs.js');

// MOS-23 — where Finance shows up, and which tabs each account gets. The page
// is a stub until later tickets fill its tabs; what is pinned here is the
// door: who sees the tile, who is sent away, and that every tab but Reports
// asks for finance.full.

const saved = (/** @type {string} */ preset) => Levels.userWriteFromLevel(Levels.accountLevelIdForPreset(preset));
const treasurer = () => {
    const a = saved('member');
    a.permissions = Object.assign({}, a.permissions, {'finance.full': true});
    return a;
};
const tileKeys = (/** @type {any} */ account) => DashboardNav.visibleTiles(account).map((t) => t.key);

test('the Finance tile shows for every preset holding a finance key', () => {
    for (const preset of ['super_admin', 'elder', 'pastoral_assistant', 'admin', 'editor', 'member']) {
        assert.ok(tileKeys(saved(preset)).includes('finance'), preset);
    }
    assert.ok(tileKeys(treasurer()).includes('finance'), 'treasurer');
});

test('a viewer, a kiosk and nobody never see Finance', () => {
    for (const preset of ['viewer', 'kiosk']) {
        assert.ok(!tileKeys(saved(preset)).includes('finance'), preset);
    }
    assert.ok(!tileKeys(null).includes('finance'), 'signed out');
    const narrowed = saved('member');
    narrowed.permissions = Object.assign({}, narrowed.permissions,
        {'finance.member_report': false});
    assert.ok(!tileKeys(narrowed).includes('finance'), 'member with the key taken off');
});

test('Finance is a drawer destination, so its page wears the hamburger', () => {
    assert.ok(DashboardNav.isDrawerDestination('finance.html'));
    assert.equal(DashboardNav.classifyPage('finance.html').mode, 'drawer');
});

test('eight tabs in order; Funds and Scheduled open to finance.reports, Budget and Reports to any key, Settings to finance.full', () => {
    assert.deepEqual(FinanceTabs.TABS.map((t) => t.id),
        ['ledger', 'budget', 'funds', 'scheduled', 'givers', 'statements', 'reports', 'settings']);
    assert.deepEqual(FinanceTabs.TABS.map((t) => t.needs),
        ['full', 'any', 'reports', 'reports', 'full', 'full', 'any', 'full']);
});

test('the treasurer and a super admin get every tab', () => {
    for (const account of [treasurer(), saved('super_admin')]) {
        assert.deepEqual(FinanceTabs.tabsFor(account).map((t) => t.id),
            ['ledger', 'budget', 'funds', 'scheduled', 'givers', 'statements', 'reports', 'settings']);
    }
});

test('an elder sees the Budget, Funds and Scheduled payments, read-only, beside Reports (MOS-24, MOS-25, MOS-36)', () => {
    for (const preset of ['elder', 'pastoral_assistant']) {
        assert.deepEqual(FinanceTabs.tabsFor(saved(preset)).map((t) => t.id),
            ['budget', 'funds', 'scheduled', 'reports'], preset);
    }
});

test('an admin, an editor and a member get the published Budget and Reports', () => {
    for (const preset of ['admin', 'editor', 'member']) {
        assert.deepEqual(FinanceTabs.tabsFor(saved(preset)).map((t) => t.id),
            ['budget', 'reports'], preset);
    }
});

test('no finance key, no tabs', () => {
    for (const account of [saved('viewer'), saved('kiosk'), null, {role: 'super_admin'}]) {
        assert.deepEqual(FinanceTabs.tabsFor(account), []);
    }
});

test('the opening tab is the one in the address when allowed, else the first', () => {
    assert.equal(FinanceTabs.openingTab(treasurer(), '#budget'), 'budget');
    assert.equal(FinanceTabs.openingTab(treasurer(), ''), 'ledger');
    assert.equal(FinanceTabs.openingTab(saved('member'), '#ledger'), 'reports');
    assert.equal(FinanceTabs.openingTab(saved('member'), '#nonsense'), 'reports');
    assert.equal(FinanceTabs.openingTab(saved('elder'), '#settings'), 'budget', 'Settings is the treasurer\'s (MOS-28)');
    assert.equal(FinanceTabs.openingTab(saved('viewer'), '#reports'), null);
});

test('the page sends anyone without a finance key home before it shows a thing', () => {
    const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'finance.js'), 'utf8');
    assert.match(page, /Access\.canSeeFinance\(userData\)/);
    assert.match(page, /window\.location\.href = this\.homeHref/);
});
