const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// MS-197 — who the phone offers the directory to.
//
// The phone has a "Continue as guest" mode: a deliberate, remembered choice to
// use the app signed out. Every destination is filtered through
// `Destinations.canSee`, and an entry with no `permissionLevels` means
// EVERYONE — including a guest.
//
// The Membership Directory entry had no gate. So the phone offered a signed-out
// stranger a tile straight into the whole church directory, and it worked,
// because `people` was `allow read: if true`. ADR-0031 closed the collection;
// this closes the door in front of it, at the same height the web uses: any
// account but the kiosk (AccessCore.readsDirectory). A guest has no account.
//
// Rules and interface are different failures and both are real: the rule stops
// the DATA, this stops somebody being offered a screen they will be refused on
// arrival — which is the reasoning `canSee` already states for the gated
// entries.

const Destinations = require('../public/mobile/destinations.js');
const Levels = require('../public/account-levels-core.js');

function account(preset, extra) {
    const id = Levels.BUILTIN_LEVEL_IDS[preset];
    if (!id) return Object.assign({ accountLevelId: null, permissions: {} }, extra || {});
    return Object.assign({}, Levels.userWriteFromLevel(id), extra || {});
}

const directory = () => {
    const d = Destinations.DESTINATIONS.find(x => x.key === 'directory');
    assert.ok(d, 'the Membership Directory destination has gone missing');
    return d;
};

test('a signed-out guest is not offered the Membership Directory', () => {
    assert.equal(Destinations.canSee(directory(), null), false,
        'the phone offers the church directory to anybody who taps "Continue as guest"');
});

test('a viewer is offered it, read-only — the same gate the web uses', () => {
    // ADR-0031 puts the floor at an account, and the page itself filters out
    // Inactive and hidden People and keeps Edit Mode for editors, so a viewer
    // browses exactly what a plain member does.
    assert.equal(Destinations.canSee(directory(), account('viewer')), true);
    assert.equal(Destinations.canSee(directory(), 'viewer'), true);
    assert.equal(Destinations.canSee(directory(), { permissionLevel: 'viewer' }), true);
});

test('the kiosk is not offered it', () => {
    assert.equal(Destinations.canSee(directory(), account('kiosk')), false);
});

test('a member and above still get it', () => {
    for (const permissionLevel of ['member', 'editor', 'elder', 'admin', 'super_admin']) {
        assert.equal(Destinations.canSee(directory(), account(permissionLevel)), true, permissionLevel);
        assert.equal(Destinations.canSee(directory(), permissionLevel), true, permissionLevel);
    }
});

test('a Pastoral Assistant is offered Shepherd, Directory, Forms and Roles Manager, not Admin', () => {
    const pa = account('pastoral_assistant');
    const dest = (key) => {
        const d = Destinations.DESTINATIONS.find(x => x.key === key);
        assert.ok(d, key + ' destination is gone');
        return d;
    };
    assert.equal(Destinations.canSee(dest('shepherding'), pa), true);
    assert.equal(Destinations.canSee(dest('directory'), pa), true);
    assert.equal(Destinations.canSee(dest('forms'), pa), true);
    assert.equal(Destinations.canSee(dest('roles-manager'), pa), true);
    assert.equal(Destinations.canSee(dest('admin-dashboard'), pa), false);
    assert.equal(Destinations.canSee(dest('shepherding'), 'pastoral_assistant'), true);
    const flag = { permissionLevel: 'member', pastoralAssistant: true };
    assert.equal(Destinations.canSee(dest('shepherding'), flag), false);
    assert.equal(Destinations.canSee(dest('forms'), flag), false);
    assert.equal(Destinations.canSee(dest('roles-manager'), flag), false);
    assert.equal(Destinations.canSee(dest('admin-dashboard'), flag), false);
});

test('the Home tile carries the same gate as the drawer entry', () => {
    // Home's tiles ARE the drawer's destinations (Destinations.homeTiles), so
    // the gate is written once and cannot drift between the two.
    const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'mobile', 'app.js'), 'utf8');
    assert.match(app, /homeTiles\(/, 'Home keeps a tile list of its own again');
    const onHome = user => Destinations.homeTiles(user).some(t => t.key === 'directory');
    for (const permissionLevel of ['viewer', 'member', 'editor', 'elder', 'admin', 'super_admin']) {
        assert.ok(onHome(account(permissionLevel)), `the Home tile does not admit ${permissionLevel}`);
    }
    assert.ok(!onHome(account('kiosk')), 'the Home tile is looser than the drawer');
    assert.ok(!onHome(null), 'a guest is offered the directory from Home');
});
