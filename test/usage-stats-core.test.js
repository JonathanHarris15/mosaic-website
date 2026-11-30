const { test } = require('node:test');
const assert = require('node:assert');

const Core = require('../public/usage-stats-core.js');

// usageOf + changedUsage + tallyUsage decide what a Cloud Function trigger
// and the repair script both count as "this Sunday uses this hymn" — the
// same question, answered once, so the live numbers and a repair run can
// never disagree.

const STANDARD = [
    { id: 'hymn1', kind: 'hymn' },
    { id: 'hymnEnd2', kind: 'hymn' },
    { id: 'sermon', kind: 'scripture' },
    { id: 'baptism', kind: 'person' },
];

// The congregation's redone Standard (ADR-0080): new ids, old ones gone.
const REDONE = [
    { id: 'hymn', kind: 'hymn' },
    { id: 'hymn3', kind: 'hymn' },
    { id: 'callToWorship', kind: 'scripture' },
];

test("a Sunday uses the hymns and readings in its order's slots", () => {
    const sunday = { liturgy: {
        hymn1: { id: 'h1', name: 'Amazing Grace' },
        hymnEnd2: { id: null, name: 'Freehand, never matched' },
        sermon: '  John 3:16 ',
        baptism: ['someone'],
    } };
    assert.deepStrictEqual(Core.usageOf(sunday, STANDARD),
        { hymnIds: ['h1'], references: ['John 3:16'] });
});

test("keys left behind by an older order are not counted (the How Deep the Father's Love bug)", () => {
    const sunday = { liturgy: {
        hymnMid2: { id: 'how_deep', name: 'How Deep the Father’s Love for Us' },
        hymn: { id: 'h1', name: 'Only a Holy God' },
        hymn3: { id: 'h3', name: 'Nothing but the Blood' },
        sermon: 'Old leftover',
        callToWorship: 'Psalm 95:1-7',
    } };
    assert.deepStrictEqual(Core.usageOf(sunday, REDONE),
        { hymnIds: ['h1', 'h3'], references: ['Psalm 95:1-7'] });
});

test('a reading with a slash is not counted, because it cannot be stored', () => {
    const sunday = { liturgy: { sermon: 'Isaiah 53: /John 10' } };
    assert.deepStrictEqual(Core.usageOf(sunday, STANDARD).references, []);
});

test('a hymn in two slots is used twice', () => {
    const sunday = { liturgy: { hymn1: { id: 'h1' }, hymnEnd2: { id: 'h1' } } };
    assert.deepStrictEqual(Core.usageOf(sunday, STANDARD).hymnIds, ['h1', 'h1']);
});

test('no Sunday uses nothing', () => {
    assert.deepStrictEqual(Core.usageOf(null, STANDARD), { hymnIds: [], references: [] });
});

test('a swapped hymn changes both the old one and the new one', () => {
    const before = Core.usageOf({ liturgy: { hymn1: { id: 'h1' } } }, STANDARD);
    const after = Core.usageOf({ liturgy: { hymn1: { id: 'h2' } } }, STANDARD);
    assert.deepStrictEqual(Core.changedUsage(before, after),
        { hymnIds: ['h1', 'h2'], references: [] });
});

test('re-saving the same Sunday, or moving a hymn to another slot, changes nothing', () => {
    const before = Core.usageOf({ liturgy: { hymn1: { id: 'h1' }, sermon: 'John 3:16' } }, STANDARD);
    const after = Core.usageOf({ liturgy: { hymnEnd2: { id: 'h1' }, sermon: ' John 3:16 ' } }, STANDARD);
    assert.deepStrictEqual(Core.changedUsage(before, after), { hymnIds: [], references: [] });
});

test('a hymn dropped from one of its two slots has changed', () => {
    const before = Core.usageOf({ liturgy: { hymn1: { id: 'h1' }, hymnEnd2: { id: 'h1' } } }, STANDARD);
    const after = Core.usageOf({ liturgy: { hymn1: { id: 'h1' } } }, STANDARD);
    assert.deepStrictEqual(Core.changedUsage(before, after).hymnIds, ['h1']);
});

test('a new or deleted Sunday changes everything on it', () => {
    const usage = Core.usageOf({ liturgy: { hymn1: { id: 'h1' }, sermon: 'John 3:16' } }, STANDARD);
    const expected = { hymnIds: ['h1'], references: ['John 3:16'] };
    assert.deepStrictEqual(Core.changedUsage(null, usage), expected);
    assert.deepStrictEqual(Core.changedUsage(usage, null), expected);
});

test('tallyUsage counts every slot and keeps the latest date', () => {
    const { hymns, references } = Core.tallyUsage([
        { date: '2026-11-15', usage: { hymnIds: ['h1', 'h1'], references: ['John 3:16'] } },
        { date: '2026-11-01', usage: { hymnIds: ['h1', 'h2'], references: [] } },
    ]);
    assert.deepStrictEqual(hymns, {
        h1: { count: 3, lastUsed: '2026-11-15' },
        h2: { count: 1, lastUsed: '2026-11-01' },
    });
    assert.deepStrictEqual(references, { 'John 3:16': { count: 1, lastUsed: '2026-11-15' } });
});

test('roleStatKey folds prayer_type into the key, and leaves everything else alone', () => {
    assert.strictEqual(Core.roleStatKey('preacher'), 'preacher');
    assert.strictEqual(Core.roleStatKey('prayer', 'praise'), 'prayer_praise');
    assert.strictEqual(Core.roleStatKey('prayer', 'confession'), 'prayer_confession');
    assert.strictEqual(Core.roleStatKey(null), null);
    assert.strictEqual(Core.roleStatKey(''), null);
});
