const test = require('node:test');
const assert = require('node:assert');
const Levels = require('../public/account-levels-core.js');
const DashboardNav = require('../public/dashboard-nav.js');

function account(preset, extra) {
    const id = Levels.BUILTIN_LEVEL_IDS[preset];
    if (!id) return Object.assign({ accountLevelId: null, permissions: {} }, extra || {});
    return Object.assign({}, Levels.userWriteFromLevel(id), extra || {});
}

test('visible tiles match the dashboard gates for a member', () => {
    const tiles = DashboardNav.visibleTiles(account('member'));
    const keys = tiles.map((t) => t.key);
    assert.ok(keys.includes('hymn-directory'));
    assert.ok(keys.includes('directory'));
    assert.ok(!keys.includes('service-analytics'));
    assert.ok(!keys.includes('admin-dashboard'));
});

test('visible tiles include editor-only cards for an editor', () => {
    const tiles = DashboardNav.visibleTiles(account('editor'));
    const keys = tiles.map((t) => t.key);
    assert.ok(keys.includes('forms'));
    assert.ok(keys.includes('roles-manager'));
    assert.ok(!keys.includes('service-analytics'));
    assert.ok(!keys.includes('shepherding'));
});

test('retired dashboard keys in saved order are ignored', () => {
    const tiles = DashboardNav.visibleTiles(account('editor'));
    const ordered = DashboardNav.applyOrder(tiles, [
        'service-analytics', 'forms', 'hymn-directory', 'not-a-real-key',
    ]);
    assert.equal(ordered[0].key, 'forms');
    assert.equal(ordered.length, tiles.length);
});

test('saved order is applied and unknown keys append at the end', () => {
    const tiles = DashboardNav.visibleTiles(account('editor'));
    const ordered = DashboardNav.applyOrder(tiles, ['forms', 'hymn-directory', 'calendar']);
    assert.deepStrictEqual(ordered.map((t) => t.key).slice(0, 3),
        ['forms', 'hymn-directory', 'calendar']);
    assert.ok(ordered.length === tiles.length);
});

test('drawer destinations are exactly the registry hrefs plus home', () => {
    assert.ok(DashboardNav.isDrawerDestination('hymns.html'));
    assert.ok(DashboardNav.isDrawerDestination('index.html'));
    assert.ok(DashboardNav.isDrawerDestination('resources.html'));
    assert.ok(!DashboardNav.isDrawerDestination('commitments.html'));
    assert.ok(!DashboardNav.isDrawerDestination('calendar-event.html'));
});

test('classifyPage picks drawer vs back from the registry', () => {
    assert.deepStrictEqual(DashboardNav.classifyPage('calendar.html'), { mode: 'drawer' });
    const back = DashboardNav.classifyPage('commitments.html');
    assert.equal(back.mode, 'back');
    assert.equal(back.back.href, 'calendar.html');
});

// A viewer browses the directory read-only (ADR-0031: the floor is an
// account). Nothing else a member gets comes with it.
test('a viewer gets the directory card and drawer line, and nothing member-only', () => {
    const viewer = account('viewer');
    const keys = DashboardNav.visibleTiles(viewer).map((t) => t.key);
    assert.ok(keys.includes('directory'));
    assert.ok(!keys.includes('resources'));
    assert.ok(DashboardNav.isDrawerDestination('peoples-page.html'));
});

test('a custom map with no directory key still opens the directory', () => {
    const custom = { accountLevelId: 'custom_x', permissions: { 'core.sign_in': true } };
    const keys = DashboardNav.visibleTiles(custom).map((t) => t.key);
    assert.ok(keys.includes('directory'));
});

test('the kiosk does not get the directory', () => {
    const keys = DashboardNav.visibleTiles(account('kiosk')).map((t) => t.key);
    assert.ok(!keys.includes('directory'));
});
