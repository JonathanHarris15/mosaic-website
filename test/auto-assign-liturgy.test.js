// The liturgy in the draft room (MS-831).
//
// On a Sunday draft every liturgical Role is a row of places that take a
// dragged card like a Servant place — but what fills them is the Sunday's own
// service fields, never a seat, and nothing ever drafts them.

const test = require('node:test');
const assert = require('node:assert');

const Edit = require('../public/auto-assign-edit-core.js');
const Grid = require('../public/auto-assign-grid-core.js');
const Saved = require('../public/auto-assign-saved-core.js');
const AutoAssign = require('../public/auto-assign-core.js');
const Fairness = require('../public/fairness-core.js');
const Roles = require('../public/roles-core.js');
const Core = require('../public/events-occurrence-core.js');

const D1 = '2026-12-06';
const D2 = '2026-12-13';

const STORED = {
    [D1]: {
        theme: 'Grace', preacher: 'Dan', preacherId: 'p2',
        musicHelpers: [{ name: 'Ann', id: 'p3' }, { name: 'Ben', id: 'p4' }],
    },
    [D2]: {},
};

const NAMES = { p1: 'Pat', p2: 'Dan', p3: 'Ann', p4: 'Ben', p5: 'Cal' };
const nameOf = (/** @type {any} */ id) => NAMES[id] || '';

function draftWith(/** @type {any} */ seatsByDate) {
    const draft = {
        dates: [D1, D2].map(date => ({
            date: date, skipped: false, seats: (seatsByDate || {})[date] || [], gaps: [],
        })),
    };
    return Edit.rebaseLiturgy(draft, STORED, [D1, D2]);
}

const lit = (/** @type {any} */ roleSlug, /** @type {any} */ extra) => Object.assign({ date: D1, roleSlug: roleSlug, liturgy: true,
    slotId: 'liturgy:' + roleSlug + (extra && extra.index !== undefined ? ':' + extra.index : '') }, extra || {});

// ── Moving people into and out of liturgy ────────────────────────────────────

test('a card dropped on Preacher lands in the Sunday\'s preacher field, name beside id, and the old preacher is displaced', () => {
    const out = Edit.place(draftWith(), { personId: 'p1', to: lit('preacher'), nameOf });
    const now = Edit.liturgyAt(out.draft, D1);
    assert.strictEqual(now.preacherId, 'p1');
    assert.strictEqual(now.preacher, 'Pat');
    assert.deepStrictEqual(out.displaced, { personId: 'p2', date: D1 });
    // Not a seat.
    assert.deepStrictEqual(out.draft.dates[0].seats, []);
});

test('moving somebody from a Servant place to liturgy takes them off the Servant place', () => {
    const draft = draftWith({ [D1]: [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1' }] });
    const out = Edit.place(draft, {
        personId: 'p1', from: { date: D1, roleSlug: 'coffee', slotId: 's1' },
        to: lit('worship_leader'), nameOf,
    });
    assert.deepStrictEqual(out.draft.dates[0].seats, []);
    assert.strictEqual(Edit.liturgyAt(out.draft, D1).musicLeaderId, 'p1');
});

test('a helper dropped on another helper\'s place takes it, without the list shuffling under them', () => {
    const out = Edit.place(draftWith(), {
        personId: 'p3', from: lit('worship_helper', { index: 0 }),
        to: lit('worship_helper', { index: 1 }), nameOf,
    });
    assert.deepStrictEqual(Edit.liturgyAt(out.draft, D1).musicHelpers, [{ id: 'p3', name: 'Ann' }]);
    assert.deepStrictEqual(out.displaced, { personId: 'p4', date: D1 });
});

test('the extra helper place adds one more helper', () => {
    const out = Edit.place(draftWith(), { personId: 'p5', to: lit('worship_helper', { index: 2 }), nameOf });
    assert.deepStrictEqual(Edit.liturgyAt(out.draft, D1).musicHelpers.map((/** @type {any} */ h) => h.id), ['p3', 'p4', 'p5']);
});

test('dragging a liturgy card to the rail empties the place', () => {
    const out = Edit.clear(draftWith(), lit('worship_helper', { index: 0 }));
    assert.deepStrictEqual(Edit.liturgyAt(out.draft, D1).musicHelpers, [{ id: 'p4', name: 'Ben' }]);
    assert.deepStrictEqual(out.removed, { personId: 'p3', date: D1 });
});

test('a Servant and a liturgy place can trade', () => {
    const draft = draftWith({ [D1]: [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1' }] });
    const move = { personId: 'p1', from: { date: D1, roleSlug: 'coffee', slotId: 's1' }, to: lit('preacher'), nameOf };
    assert.strictEqual(Edit.canSwap(draft, move), true);
    const out = Edit.swap(draft, move);
    assert.strictEqual(Edit.liturgyAt(out.draft, D1).preacherId, 'p1');
    assert.strictEqual(out.draft.dates[0].seats[0].personId, 'p2');
});

test('nobody is swapped into being a Music Helper twice', () => {
    const draft = draftWith({ [D1]: [{ roleSlug: 'coffee', slotId: 's1', personId: 'p4' }] });
    assert.strictEqual(Edit.canSwap(draft, {
        personId: 'p4', from: { date: D1, roleSlug: 'coffee', slotId: 's1' },
        to: lit('worship_helper', { index: 0 }),
    }), false);
});

// ── Fairness reads the draft's liturgy, and never fills it ───────────────────

const coffee = {
    slug: 'coffee', name: 'coffee', family: Roles.FAMILIES.SERVANT,
    slots: [{ id: 's1' }], restrictions: [], intensity: 1, allowsAnotherRole: false,
};

function options(/** @type {any} */ draft) {
    return {
        dates: [D1, D2], pastDates: ['2026-11-29', '2026-11-22', '2026-11-15'], history: [], existing: {},
        choice: AutoAssign.CHOICES.KEEP, roles: [coffee],
        people: [{ id: 'p1', name: 'p1', tags: [] }, { id: 'p9', name: 'p9', tags: [] }],
        windowSize: 4, seriesId: 'sunday_service',
        solve: Fairness.solve, candidatesFor: Roles.candidatesFor, intensityOf: () => 1,
        liturgicalSlugs: Roles.LITURGICAL_SLUGS,
        liturgicalHoldersFor: (/** @type {any} */ date) => Edit.liturgicalHolders(draft, date).map((/** @type {any} */ h) => h.personId),
        relationships: [], groups: [],
        awayOn: () => [],   // nobody away — said, never assumed
    };
}

test('somebody dragged onto Preacher is busy for that Sunday\'s Servant Roles when it is redrawn', () => {
    const base = draftWith();
    const fill = AutoAssign.fillGaps(base, 0, options(base));
    assert.strictEqual(fill.dates[0].seats[0].personId, 'p1', 'p1 is the first pick when free');

    const preaching = Edit.place(base, { personId: 'p1', to: lit('preacher'), nameOf }).draft;
    const redrawn = AutoAssign.redraftFrom(preaching, -1, options(preaching));
    assert.strictEqual(redrawn.dates[0].seats[0].personId, 'p9');
    // The redraw keeps the liturgy as the editor left it, and fills none.
    assert.deepStrictEqual(redrawn.liturgyRoles, preaching.liturgyRoles);
});

// ── What accepting writes ───────────────────────────────────────────────────

test('accepting sends one change per Sunday the editor changed, and nothing for the rest', () => {
    const draft = Edit.place(draftWith(), { personId: 'p1', to: lit('preacher'), nameOf }).draft;
    assert.deepStrictEqual(Edit.draftLiturgyChanges(draft), [
        { date: D1, change: { fields: { preacher: 'Pat', preacherId: 'p1' }, helpers: { add: [], remove: [] } } },
    ]);
    assert.deepStrictEqual(Edit.draftLiturgyChanges(draftWith()), []);
});

test('a draft picked back up keeps its own changes and takes the order of service\'s since', () => {
    const mine = Edit.place(draftWith(), { personId: 'p1', to: lit('worship_leader'), nameOf }).draft;
    const since = Object.assign({}, STORED, {
        [D1]: Object.assign({}, STORED[D1], { preacher: 'Cal', preacherId: 'p5' }),
    });
    const now = Edit.liturgyAt(Edit.rebaseLiturgy(mine, since, [D1, D2]), D1);
    assert.strictEqual(now.preacherId, 'p5');
    assert.strictEqual(now.musicLeaderId, 'p1');
});

test('a browser-saved draft keeps its liturgy edits', () => {
    const draft = Edit.place(draftWith(), { personId: 'p1', to: lit('preacher'), nameOf }).draft;
    const store = { data: {}, setItem(/** @type {any} */ k, /** @type {any} */ v) { this.data[k] = v; }, getItem(/** @type {any} */ k) { return this.data[k]; } };
    Saved.save(store, 'k', Saved.pack(draft, { dates: [D1, D2], roles: [], people: [] }));
    const back = Saved.read(store, 'k');
    assert.deepStrictEqual(Edit.draftLiturgyChanges(back.draft), Edit.draftLiturgyChanges(draft));
});

// ── The rows on screen ──────────────────────────────────────────────────────

function gridOf(/** @type {any} */ draft, /** @type {any} */ extra) {
    return Grid.gridFrom(Object.assign({
        dates: draft.dates, roles: [coffee], windowSize: 4,
        nameOf: (/** @type {any} */ id) => NAMES[id] || 'Someone',
        roleNameOf: (/** @type {any} */ slug) => (Roles.roleBySlug(slug, []) || {}).name || slug,
        labelOf: (/** @type {any} */ d) => d, loadAt: () => 0, recencyAt: () => null, warningAt: () => null,
        liturgicalAt: () => [], oneOffsAt: () => [], oneOffPeopleAt: () => [],
        reasonText: () => null,
        liturgyPlacesAt: (/** @type {any} */ date) => (Edit.liturgyAt(draft, date) ? Core.liturgyPlaceList(Edit.liturgyAt(draft, date)) : null),
        liturgyEditable: true,
        liturgyWarningAt: (/** @type {any} */ date, /** @type {any} */ place, /** @type {any} */ personId) => (personId === 'p2' ? 'Already on Coffee' : null),
    }, extra || {}));
}

test('one row per liturgical Role, each place a drop target, the Warning on the card', () => {
    const grid = gridOf(draftWith());
    const liturgy = grid.rows.filter(r => r.kind === 'liturgy');
    // No prayer item in the Standard order: no Prayer row.
    assert.deepStrictEqual(liturgy.map(r => r.name), ['Service Leader', 'Preacher', 'Music Leader', 'Music Helper']);
    const preacher = liturgy[1].cells[0].places[0];
    assert.strictEqual(preacher.liturgy, true);
    assert.strictEqual(preacher.card.personId, 'p2');
    assert.strictEqual(preacher.card.warning, 'Already on Coffee');
    // Two helpers and one more place to add a third.
    assert.deepStrictEqual(liturgy[3].cells[0].places.map((/** @type {any} */ p) => p.filled), [true, true, false]);
    assert.strictEqual(liturgy[3].cells[0].places[2].index, 2);
});

test('the places tally counts Servant places only', () => {
    const grid = gridOf(draftWith());
    assert.deepStrictEqual(grid.columns.map((/** @type {any} */ c) => c.empty), [1, 1]);
});

// ⚠ A WARNING ON A LITURGY CARD IS A PROBLEM LIKE ANY OTHER (Dec 2026). The
// tally of EMPTY places counts Servant places only, but somebody in the pulpit
// on a Sunday they said they are away has to be looked at before the draft can
// be accepted — so a liturgy card's Warning counts toward the column's problems.
test('a Warning on a liturgy card counts as a problem on its date', () => {
    const quiet = gridOf(draftWith(undefined), { liturgyWarningAt: () => null });
    const warned = gridOf(draftWith(undefined), undefined);
    const diff = warned.columns.map((/** @type {any} */ c, /** @type {number} */ i) => c.problems - quiet.columns[i].problems);
    assert.ok(diff[0] >= 1, 'the warned Preacher raised no problem; got ' + JSON.stringify(diff));
});

test('read-only for an editor who cannot change the order of service, with no extra helper place', () => {
    const grid = gridOf(draftWith(), { liturgyEditable: false });
    const helpers = grid.rows.filter(r => r.slug === 'worship_helper')[0];
    assert.strictEqual(helpers.readOnly, true);
    assert.strictEqual(helpers.cells[0].places.length, 2);
});

// ── Review fixes ─────────────────────────────────────────────────────────────

test('helpers go out as who came off and who went on, never the whole list', () => {
    const moved = Edit.place(draftWith(), { personId: 'p5', to: lit('worship_helper', { index: 0 }), nameOf });
    assert.deepStrictEqual(Edit.draftLiturgyChanges(moved.draft), [{
        date: D1,
        change: { fields: {}, helpers: { add: [{ id: 'p5', name: 'Cal' }], remove: [{ id: 'p3', name: 'Ann' }] } },
    }]);
});

test('a picked-back-up draft does not bring back a helper the order of service took off since', () => {
    const mine = Edit.place(draftWith(), { personId: 'p5', to: lit('worship_helper', { index: 2 }), nameOf }).draft;
    const since = Object.assign({}, STORED, { [D1]: Object.assign({}, STORED[D1], { musicHelpers: [{ id: 'p4', name: 'Ben' }] }) });
    assert.deepStrictEqual(Edit.liturgyAt(Edit.rebaseLiturgy(mine, since, [D1, D2]), D1).musicHelpers.map((/** @type {any} */ h) => h.id), ['p4', 'p5']);
});

test('Sundays whose services could not be read offer no liturgy and send nothing, and keep earlier edits', () => {
    const mine = Edit.place(draftWith(), { personId: 'p1', to: lit('preacher'), nameOf }).draft;
    const unread = Edit.rebaseLiturgy(mine, null, [D1, D2]);
    assert.strictEqual(Edit.liturgyAt(unread, D1), null);
    assert.deepStrictEqual(Edit.draftLiturgyChanges(unread), []);
    assert.deepStrictEqual(Edit.liturgicalHolders(unread, D1), []);
    // Dropping on an unread Sunday's liturgy does nothing.
    assert.strictEqual(Edit.place(unread, { personId: 'p5', to: lit('preacher'), nameOf }).draft, unread);
    // A later read that works brings the edit back.
    const back = Edit.rebaseLiturgy(unread, STORED, [D1, D2]);
    assert.strictEqual(Edit.liturgyAt(back, D1).preacherId, 'p1');
    // A fresh draft that could not read the services has no liturgy places on the grid.
    const grid = gridOf(Edit.rebaseLiturgy({ dates: draftWith().dates }, null, [D1, D2]));
    assert.ok(grid.rows.filter(r => r.kind === 'liturgy').every(r => r.cells.every((/** @type {any} */ c) => !c.applicable)));
});

test('a Sunday written on Accept is settled, so a retry sends only what failed', () => {
    let draft = Edit.place(draftWith(), { personId: 'p1', to: lit('preacher'), nameOf }).draft;
    draft = Edit.place(draft, { personId: 'p5', to: Object.assign(lit('preacher'), { date: D2 }), nameOf }).draft;
    assert.deepStrictEqual(Edit.draftLiturgyChanges(draft).map(c => c.date), [D1, D2]);
    assert.deepStrictEqual(Edit.draftLiturgyChanges(Edit.settleLiturgy(draft, [D1])).map(c => c.date), [D2]);
});
