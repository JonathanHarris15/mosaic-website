// MOS-23 — carrying the finance keys onto maps saved before they existed.
// A saved map is the whole answer (ADR-0082), so without this an elder with
// a saved map sees no totals and a member no published report. Both halves
// matter: skip the builtin accounts and finance ships closed to the people it
// was planned for; overwrite a shaped map and somebody gets access a person
// meant them not to have.

const { test } = require('node:test');
const assert = require('node:assert/strict');

const Backfill = require('../scripts/backfill-finance-keys.js');
const Levels = require('../public/account-levels-core.js');

const presetMap = (/** @type {string} */ preset) => Levels.buildPresetPermissions(preset);
const beforeFinance = (/** @type {string} */ preset) => {
    const map = presetMap(preset);
    for (const k of Backfill.FINANCE_KEYS) delete map[k];
    return map;
};
const saved = (/** @type {string} */ preset, /** @type {any} */ permissions = undefined) => ({
    accountLevelId: Levels.accountLevelIdForPreset(preset),
    permissions: permissions || beforeFinance(preset),
});

test('the backfill never writes finance.full', () => {
    assert.deepEqual([...Backfill.KEYS].sort(),
        ['finance.member_report', 'finance.reports']);
    assert.ok(Backfill.FINANCE_KEYS.includes('finance.full'));
});

test('elders and the Pastoral Assistant get totals and the member report', () => {
    for (const preset of ['elder', 'pastoral_assistant']) {
        assert.deepEqual(Backfill.planForUser(saved(preset)),
            {preset, keys: ['finance.reports', 'finance.member_report']}, preset);
    }
});

test('members, editors and admins get the member report only', () => {
    for (const preset of ['member', 'editor', 'admin']) {
        assert.deepEqual(Backfill.planForUser(saved(preset)),
            {preset, keys: ['finance.member_report']}, preset);
    }
});

test('viewer, kiosk and super admin are skipped', () => {
    for (const preset of ['viewer', 'kiosk', 'super_admin']) {
        assert.equal(Backfill.planForUser(saved(preset)), null, preset);
    }
});

test('a map somebody shaped by hand is left alone', () => {
    const narrowed = beforeFinance('elder');
    narrowed['analytics.view'] = false;
    assert.equal(Backfill.planForUser(saved('elder', narrowed)), null);

    const decided = beforeFinance('member');
    decided['finance.full'] = true;
    assert.equal(Backfill.planForUser(saved('member', decided)), null);
});

test('a map that already has the keys, a custom level, and no map are skips', () => {
    assert.equal(Backfill.planForUser(saved('elder', presetMap('elder'))), null);
    assert.equal(Backfill.planForUser({
        accountLevelId: 'level_custom_x', permissions: beforeFinance('member'),
    }), null);
    assert.equal(Backfill.planForUser({accountLevelId: 'level_elder'}), null);
    assert.equal(Backfill.planForUser({
        accountLevelId: 'level_elder', permissions: [],
    }), null);
});

test('each key is written as one field, not nested', () => {
    class FieldPath {
        constructor(/** @type {string[]} */ ...segments) {
            this.segments = segments;
        }
    }
    const fp = Backfill.permissionFieldPath({FieldPath}, 'finance.reports');
    assert.deepEqual(fp.segments, ['permissions', 'finance.reports']);
});

test('commit against the church needs both flags', () => {
    assert.equal(Backfill.willWrite(['--commit']), false);
    assert.equal(Backfill.willWrite(['--commit', '--i-mean-prod']), true);
});
