const { test } = require('node:test');
const assert = require('node:assert');

// MOS-26 — the pure model for Givers.
//
// Who a gift is from, which line it lands on (a Member gift or an outside
// one, decided from the gift's date), finding the Giver for a gift that
// arrives with only an email, and what moving or merging does to gifts.
//
// Every name here is made up. No Firestore, no browser.

const Core = require('../public/giver-core.js');

const SETTINGS = { memberLineId: 'l6100', outsideLineId: 'l6290' };

/**
 * A Person's membership history as the server hands it to the core.
 * @param {string} name
 * @param {{stage: ?string, inactive: boolean}} current
 * @param {Array<*>} [changes]
 */
function history(name, current, changes) {
    return { name, current, changes: changes || [] };
}
const MEMBER = { stage: 'member', inactive: false };
const PROSPECT = { stage: 'prospective_member', inactive: false };
const VISITOR = { stage: 'visitor', inactive: false };
const MOVING = { stage: 'moving_membership', inactive: false };
const PREVIOUS = { stage: 'previous_member', inactive: false };
const INACTIVE = { stage: null, inactive: true };

/** @param {string} day @param {object} previous @param {object} next @param {number} [at] */
function change(day, previous, next, at) {
    return { day, at: at != null ? at : Date.parse(day + 'T15:00:00Z'), previous, next };
}

// Ada joined on Mar 1, 2027.
const ADA = history('Ada Lindqvist', MEMBER, [change('2027-03-01', PROSPECT, MEMBER)]);
// Ben has always been a visitor; no change on file.
const BEN = history('Ben Okafor', VISITOR);

const ADA_GIVER = { id: 'g1', kind: 'person', name: 'Ada Lindqvist', email: 'ada@example.org', personIds: ['pAda'], outsideLineId: 'l6230', needsLook: false, mergedInto: null };
const COUPLE = { id: 'g2', kind: 'couple', name: 'Ben & Ada Okafor', email: '', personIds: ['pBen', 'pAda'], outsideLineId: null, needsLook: false, mergedInto: null };
const HARBOR = { id: 'g3', kind: 'organization', name: 'Harbor Fellowship', email: 'office@harbor.example', personIds: [], outsideLineId: 'l6210', needsLook: false, mergedInto: null };

const HISTORIES = { pAda: ADA, pBen: BEN };

// ── Member on a date ──────────────────────────────────────────────────────

test('memberOn: the day before joining is not a member, the day of joining is', () => {
    assert.equal(Core.memberOn(ADA, '2027-02-28'), false);
    assert.equal(Core.memberOn(ADA, '2027-03-01'), true);
    assert.equal(Core.memberOn(ADA, '2027-12-31'), true);
});

test('memberOn: with no change on file, the current stage answers every date', () => {
    assert.equal(Core.memberOn(BEN, '2020-01-01'), false);
    assert.equal(Core.memberOn(history('Cy', MEMBER), '2020-01-01'), true);
});

test('memberOn: Moving Membership counts as a Member', () => {
    const h = history('Cy', MOVING, [change('2027-01-10', PROSPECT, MEMBER), change('2027-06-01', MEMBER, MOVING)]);
    assert.equal(Core.memberOn(h, '2027-07-01'), true);
});

test('memberOn: Inactive and Previous Member are not Members', () => {
    const left = history('Di', PREVIOUS, [change('2026-01-05', PROSPECT, MEMBER), change('2027-04-01', MEMBER, PREVIOUS)]);
    assert.equal(Core.memberOn(left, '2027-03-31'), true);
    assert.equal(Core.memberOn(left, '2027-04-01'), false);
    const off = history('Ed', INACTIVE, [change('2027-05-01', MEMBER, INACTIVE)]);
    assert.equal(Core.memberOn(off, '2027-04-30'), true);
    assert.equal(Core.memberOn(off, '2027-05-01'), false);
});

test('memberOn: two changes on one day, the later one wins whatever order they come in', () => {
    const h = history('Fay', MEMBER, [
        change('2027-02-02', VISITOR, MEMBER, 2000),
        change('2027-02-02', PROSPECT, VISITOR, 1000),
    ]);
    assert.equal(Core.memberOn(h, '2027-02-02'), true);
    assert.equal(Core.memberOn(h, '2027-02-01'), false);
});

test('memberOn: no history at all is not a member', () => {
    assert.equal(Core.memberOn(null, '2027-01-01'), false);
});

// ── The line a gift lands on ──────────────────────────────────────────────

test('lineForGift: a gift dated before joining lands on the outside line, on the day of joining it is a Member gift', () => {
    const before = Core.lineForGift(ADA_GIVER, '2027-02-28', HISTORIES, SETTINGS);
    assert.deepEqual([before.lineId, before.member], ['l6230', false]);
    assert.match(before.reason, /No one linked was a Member on Feb 28, 2027/);
    const on = Core.lineForGift(ADA_GIVER, '2027-03-01', HISTORIES, SETTINGS);
    assert.deepEqual([on.lineId, on.member], ['l6100', true]);
    assert.equal(on.reason, 'Ada Lindqvist was a Member on Mar 1, 2027');
});

test('lineForGift: a couple where one Person is a Member gives Member gifts', () => {
    const r = Core.lineForGift(COUPLE, '2027-03-15', HISTORIES, SETTINGS);
    assert.equal(r.lineId, 'l6100');
    assert.equal(r.reason, 'Ada Lindqvist was a Member on Mar 15, 2027');
});

test('lineForGift: a giver with no line of its own takes the church default outside line', () => {
    const r = Core.lineForGift(COUPLE, '2027-01-15', HISTORIES, SETTINGS);
    assert.equal(r.lineId, 'l6290');
});

test('lineForGift: a giver linked to no one is outside giving on its own line', () => {
    const r = Core.lineForGift(HARBOR, '2027-03-15', HISTORIES, SETTINGS);
    assert.deepEqual([r.lineId, r.member], ['l6210', false]);
    assert.equal(r.reason, 'Not linked to anyone in People');
});

test('lineForGift: a giver that needs a look counts as outside giving even when linked to a Member', () => {
    const r = Core.lineForGift(Object.assign({}, ADA_GIVER, { needsLook: true }), '2027-06-01', HISTORIES, SETTINGS);
    assert.deepEqual([r.lineId, r.member], ['l6230', false]);
    assert.match(r.reason, /Needs a look/);
});

test('lineForGift: with no line chosen for it, the answer is no line and says where to choose one', () => {
    const r = Core.lineForGift(COUPLE, '2027-01-15', HISTORIES, { memberLineId: 'l6100' });
    assert.equal(r.lineId, null);
    assert.match(r.reason, /Givers tab/);
    const m = Core.lineForGift(ADA_GIVER, '2027-06-01', HISTORIES, { outsideLineId: 'l6290' });
    assert.equal(m.lineId, null);
});

test('lineForGift: a linked Person whose history is missing is treated as not a member', () => {
    const r = Core.lineForGift(COUPLE, '2027-06-01', { pBen: BEN }, SETTINGS);
    assert.equal(r.member, false);
});

// ── Finding the giver for an email ────────────────────────────────────────

const PEOPLE = [
    { id: 'pAda', name: 'Ada Lindqvist', email: 'ada@example.org' },
    { id: 'pBen', name: 'Ben Okafor', email: 'ben@example.org' },
    { id: 'pGus', name: 'Gus Mendel', email: 'GUS@example.org ' },
    { id: 'pHal', name: 'Hal Price', email: 'prices@example.org' },
    { id: 'pIva', name: 'Iva Price', email: 'prices@example.org' },
];
const GIVERS = [ADA_GIVER, COUPLE, HARBOR];

test('matchGiver: a signed-in Person with a giver is that giver', () => {
    const r = /** @type {*} */ (Core.matchGiver)({ signedInPersonId: 'pBen', email: 'other@x.org' }, GIVERS, PEOPLE);
    assert.equal(r.giverId, 'g2');
});

test('matchGiver: a signed-in Person with no giver gets a new one linked to them, not flagged', () => {
    const r = /** @type {*} */ (Core.matchGiver)({ signedInPersonId: 'pGus', email: 'gus@example.org', name: 'G. Mendel' }, GIVERS, PEOPLE);
    assert.equal(r.giverId, undefined);
    assert.deepEqual(r.create, { kind: 'person', name: 'Gus Mendel', email: 'gus@example.org', address: '', personIds: ['pGus'], outsideLineId: null, needsLook: false, mergedInto: null });
});

test('matchGiver: an email that matches a Giver is that giver, whatever its case and spaces', () => {
    assert.equal(Core.matchGiver({ email: ' Office@Harbor.example' }, GIVERS, PEOPLE).giverId, 'g3');
});

test('matchGiver: an email that matches only a Person makes a new giver linked to them', () => {
    const r = /** @type {*} */ (Core.matchGiver)({ email: 'gus@example.org', name: 'Gus M' }, GIVERS, PEOPLE);
    assert.deepEqual(r.create.personIds, ['pGus']);
    assert.equal(r.create.needsLook, false);
    assert.equal(r.create.name, 'Gus Mendel');
});

test('matchGiver: an email that matches a Person already on a giver is that giver', () => {
    const r = /** @type {*} */ (Core.matchGiver)({ email: 'ben@example.org' }, GIVERS, PEOPLE);
    assert.equal(r.giverId, 'g2');
});

test('matchGiver: an email two People share, neither on a giver, makes a giver that needs a look', () => {
    const r = /** @type {*} */ (Core.matchGiver)({ email: 'prices@example.org', name: 'The Prices' }, GIVERS, PEOPLE);
    assert.equal(r.create.needsLook, true);
    assert.deepEqual(r.create.personIds, []);
});

test('matchGiver: an unknown email makes a giver that needs a look, with the name it came with', () => {
    const r = /** @type {*} */ (Core.matchGiver)({ email: 'new@example.org', name: 'Nell Ware' }, GIVERS, PEOPLE);
    assert.deepEqual(r.create, { kind: 'person', name: 'Nell Ware', email: 'new@example.org', address: '', personIds: [], outsideLineId: null, needsLook: true, mergedInto: null });
    assert.match(r.reason, /No giver or person/);
});

test('matchGiver: when more than one giver fits, the first is taken and the answer says so', () => {
    const twin = Object.assign({}, HARBOR, { id: 'g7', name: 'Harbor Fellowship (old)' });
    const r = /** @type {*} */ (Core.matchGiver)({ email: 'office@harbor.example' }, GIVERS.concat([twin]), PEOPLE);
    assert.deepEqual([r.giverId, r.ambiguous], ['g3', true]);
    const solo = Object.assign({}, ADA_GIVER, { id: 'g6', personIds: ['pBen'] });
    const s = /** @type {*} */ (Core.matchGiver)({ signedInPersonId: 'pBen' }, GIVERS.concat([solo]), PEOPLE);
    assert.equal(s.ambiguous, true);
    assert.equal(/** @type {*} */ (Core.matchGiver({ email: 'office@harbor.example' }, GIVERS, PEOPLE)).ambiguous, undefined);
});

test('matchGiver: a merged giver is never matched; its survivor is', () => {
    const merged = { id: 'g9', kind: 'person', name: 'Old', email: 'old@example.org', personIds: [], outsideLineId: null, needsLook: false, mergedInto: 'g3' };
    assert.equal(Core.matchGiver({ email: 'old@example.org' }, /** @type {Array<*>} */ (GIVERS).concat([merged]), PEOPLE).giverId, 'g3');
});

// ── Moving, merging and re-filing ─────────────────────────────────────────

const GIFTS = [
    { id: 'x1', giverId: 'g3', kind: 'gift', date: '2027-02-28', lineId: 'l6210', lineReason: '' },
    { id: 'x2', giverId: 'g3', kind: 'gift', date: '2027-03-02', lineId: 'l6210', lineReason: '' },
    { id: 'x3', giverId: 'g3', kind: 'registration', date: '2027-03-02', lineId: 'l6500', lineReason: '' },
    { id: 'x4', giverId: 'g1', kind: 'gift', date: '2027-04-02', lineId: 'l6100', lineReason: '' },
];

test('planMove: moving a gift to another giver re-files it by the rule, even one changed by hand', () => {
    const gift = Object.assign({}, GIFTS[1], { lineByHand: true });
    const patch = Core.planMove(gift, ADA_GIVER, HISTORIES, SETTINGS);
    assert.deepEqual(patch, { giverId: 'g1', who: 'Ada Lindqvist', lineId: 'l6100', lineReason: 'Ada Lindqvist was a Member on Mar 2, 2027', lineByHand: false });
});

test('planMove: a registration moves but keeps its line', () => {
    const patch = Core.planMove(GIFTS[2], ADA_GIVER, HISTORIES, SETTINGS);
    assert.deepEqual(patch, { giverId: 'g1', who: 'Ada Lindqvist' });
});

test('planMerge: every gift moves to the survivor, each re-filed by its own date, and the merged giver points at the survivor', () => {
    const plan = Core.planMerge(HARBOR, ADA_GIVER, GIFTS, HISTORIES, SETTINGS);
    assert.deepEqual(plan.from, { mergedInto: 'g1' });
    /** @type {Record<string, *>} */
    const byId = Object.fromEntries(plan.gifts.map((g) => [g.id, g.patch]));
    assert.deepEqual(Object.keys(byId).sort(), ['x1', 'x2', 'x3']);
    assert.equal(byId.x1.lineId, 'l6230');
    assert.equal(byId.x2.lineId, 'l6100');
    assert.deepEqual(byId.x3, { giverId: 'g1', who: 'Ada Lindqvist' });
});

test('planMerge: the survivor keeps its own details and gains the merged giver\'s People and missing contact details', () => {
    const from = Object.assign({}, HARBOR, { personIds: ['pBen'], address: '1 Pier Rd' });
    const into = Object.assign({}, ADA_GIVER, { email: '', address: '' });
    const plan = Core.planMerge(from, into, [], HISTORIES, SETTINGS);
    assert.deepEqual(plan.into, { personIds: ['pAda', 'pBen'], email: 'office@harbor.example', address: '1 Pier Rd' });
});

test('planMerge: when the survivor gains People its own gifts are re-filed, except ones changed by hand', () => {
    const from = Object.assign({}, HARBOR, { personIds: ['pAda'] });
    const into = Object.assign({}, COUPLE, { personIds: ['pBen'] });
    const own = [
        { id: 'y1', giverId: 'g2', kind: 'gift', date: '2027-05-01', lineId: 'l6290', lineReason: '' },
        { id: 'y2', giverId: 'g2', kind: 'gift', date: '2027-05-02', lineId: 'l6290', lineReason: '', lineByHand: true },
    ];
    const plan = Core.planMerge(from, into, own, HISTORIES, SETTINGS);
    assert.deepEqual(plan.gifts.map((g) => [g.id, /** @type {*} */ (g.patch).lineId]), [['y1', 'l6100']]);
});

test('planMerge: a giver cannot be merged into itself or into one already merged', () => {
    assert.throws(() => Core.planMerge(HARBOR, HARBOR, [], HISTORIES, SETTINGS), /itself/);
    assert.throws(() => Core.planMerge(HARBOR, Object.assign({}, ADA_GIVER, { mergedInto: 'g2' }), [], HISTORIES, SETTINGS), /already merged/);
    assert.throws(() => Core.planMerge(Object.assign({}, HARBOR, { mergedInto: 'g1' }), ADA_GIVER, [], HISTORIES, SETTINGS), /already merged/);
});

test('planRefile: confirming a giver or changing its People re-files its gifts; a by-hand line and an unchanged line are left alone', () => {
    const before = Object.assign({}, ADA_GIVER, { needsLook: true });
    const gifts = [
        { id: 'z1', giverId: 'g1', kind: 'gift', date: '2027-03-05', lineId: 'l6230', lineReason: '' },
        { id: 'z2', giverId: 'g1', kind: 'gift', date: '2027-01-05', lineId: 'l6230', lineReason: 'x' },
        { id: 'z3', giverId: 'g1', kind: 'gift', date: '2027-03-06', lineId: 'l6230', lineReason: '', lineByHand: true },
    ];
    assert.equal(Core.refilesOnSave(before, ADA_GIVER), true);
    const out = Core.planRefile(ADA_GIVER, gifts, HISTORIES, SETTINGS);
    assert.deepEqual(out.map((g) => g.id), ['z1', 'z2']);
    assert.equal(out[0].patch.lineId, 'l6100');
    assert.equal(out[1].patch.lineId, 'l6230');
});

test('refilesOnSave: changing only the name, email, address or outside line never re-files', () => {
    const after = Object.assign({}, ADA_GIVER, { name: 'A. Lindqvist', email: 'a@x.org', address: 'Here', outsideLineId: 'l6290' });
    assert.equal(Core.refilesOnSave(ADA_GIVER, after), false);
    assert.equal(Core.refilesOnSave(ADA_GIVER, Object.assign({}, ADA_GIVER, { personIds: ['pAda', 'pBen'] })), true);
    assert.equal(Core.refilesOnSave(ADA_GIVER, Object.assign({}, ADA_GIVER, { personIds: ['pAda'] })), false);
});

// ── Saving a giver ────────────────────────────────────────────────────────

const LINES = [
    { id: 'l6100', number: 6100, name: 'Membership Giving', parentId: null, kind: 'revenue', retired: false },
    { id: 'l6200', number: 6200, name: 'Outside Giving', parentId: null, kind: 'revenue', retired: false },
    { id: 'l6210', number: 6210, name: 'Partner Church', parentId: 'l6200', kind: 'revenue', retired: false },
    { id: 'l2110', number: 2110, name: 'Venue Lease', parentId: null, kind: 'spending', retired: false },
];

test('validateGiver: a person, couple or organization with a name and zero, one or several People saves', () => {
    for (const g of [ADA_GIVER, COUPLE, HARBOR]) {
        assert.deepEqual(Core.validateGiver(Object.assign({}, g, { outsideLineId: null }), LINES), []);
    }
});

test('validateGiver: each refusal is a code with plain words', () => {
    const codes = (/** @type {object} */ g) => Core.validateGiver(Object.assign({}, ADA_GIVER, { outsideLineId: null }, g), LINES);
    assert.deepEqual(codes({ name: '  ' }), ['name']);
    assert.deepEqual(codes({ kind: 'family' }), ['kind']);
    assert.deepEqual(codes({ email: 'not an email' }), ['email']);
    assert.deepEqual(codes({ personIds: ['pAda', 'pAda'] }), ['people']);
    assert.deepEqual(codes({ outsideLineId: 'l2110' }), ['line']);
    assert.deepEqual(codes({ outsideLineId: 'l6200' }), ['line']);
    assert.deepEqual(codes({ outsideLineId: 'l6210' }), []);
    for (const code of ['name', 'kind', 'email', 'people', 'line']) assert.ok(Core.errorWords(code).length > 10);
});

test('giftLines: only active revenue lines with nothing under them, by number', () => {
    const lines = LINES.concat([{ id: 'l6230', number: 6230, name: 'Old', parentId: 'l6200', kind: 'revenue', retired: true }]);
    assert.deepEqual(Core.giftLines(lines).map((l) => l.number), [6100, 6210]);
});

// ── The list ──────────────────────────────────────────────────────────────

test('listGivers: merged givers are hidden, the rest sorted by name; search matches name, email and linked People', () => {
    const merged = Object.assign({}, HARBOR, { id: 'g9', name: 'Aaron Old', mergedInto: 'g3' });
    const flagged = Object.assign({}, HARBOR, { id: 'g8', name: 'Zed New', email: 'zed@example.org', needsLook: true });
    const all = [HARBOR, ADA_GIVER, COUPLE, merged, flagged];
    const names = (/** @type {object[]} */ list) => list.map((/** @type {*} */ g) => g.name);
    const peopleById = { pAda: { name: 'Ada Lindqvist' }, pBen: { name: 'Ben Okafor' } };
    assert.deepEqual(names(Core.listGivers(all, '', false, peopleById)), ['Ada Lindqvist', 'Ben & Ada Okafor', 'Harbor Fellowship', 'Zed New']);
    assert.deepEqual(names(Core.listGivers(all, 'okafor', false, peopleById)), ['Ben & Ada Okafor']);
    assert.deepEqual(names(Core.listGivers(all, 'HARBOR.example', false, peopleById)), ['Harbor Fellowship']);
    assert.deepEqual(names(Core.listGivers(all, '', true, peopleById)), ['Zed New']);
});

test('survivor: follows a chain of merges to the giver still standing', () => {
    const a = { id: 'a', mergedInto: 'b' };
    const b = { id: 'b', mergedInto: 'c' };
    const c = { id: 'c', mergedInto: null };
    assert.equal((Core.survivor([a, b, c], 'a') || {}).id, 'c');
    assert.equal(Core.survivor([a, b, c], 'nope'), null);
});

test('formatDay: a date reads the way a person writes it', () => {
    assert.equal(Core.formatDay('2027-03-01'), 'Mar 1, 2027');
});
