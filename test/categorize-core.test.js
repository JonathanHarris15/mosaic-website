const {test} = require('node:test');
const assert = require('node:assert/strict');

// MOS-32 — the spending categorizer's decisions, from a pure core: history
// first, then Jev, both under the dollar limit; everything else Needs a look
// with a pick ready. Every vendor, line and amount here is made up.

const C = require('../public/categorize-core.js');

const LINES = [
    {id: 'l3000', number: 3000, name: 'Ministry', parentId: null, kind: 'spending', retired: false},
    {id: 'l3200', number: 3200, name: 'Pastoral Discretionary', parentId: 'l3000', kind: 'spending', retired: false},
    {id: 'l3120', number: 3120, name: 'Office Supplies', parentId: 'l3000', kind: 'spending', retired: false},
    {id: 'l3300', number: 3300, name: 'Old Retreat', parentId: 'l3000', kind: 'spending', retired: true},
    {id: 'l5100', number: 5100, name: 'Building Savings', parentId: null, kind: 'savings', retired: false},
    {id: 'l6100', number: 6100, name: 'Membership Giving', parentId: null, kind: 'revenue', retired: false},
];
const SETTINGS = C.settingsOf({});

/** A charge from QuickBooks that matched no line. */
function charge(/** @type {*} */ extra = {}) {
    return Object.assign({
        kind: 'spending', source: 'quickbooks', direction: 'out', who: 'Cluck House',
        memo: 'Lunch with visitors', date: '2027-01-08', grossCents: 4218,
        lineId: null, needsLook: true, lineReason: 'QuickBooks account Miscellaneous has no number',
        lineByHand: false, quickbooks: {entity: 'Purchase', id: '9', lineId: '1', accountId: '14'},
    }, extra || {});
}

/** `n` filings on one line, newest first, dated back from Jan 1. */
function filings(/** @type {number} */ n, /** @type {string} */ lineId) {
    return Array.from({length: n}, (_, i) => ({
        rowId: `r${i}`, lineId, date: `2026-12-${String(28 - i).padStart(2, '0')}`, source: 'account',
    }));
}

test('settings default to a $150 limit, 90% for Jev and 3 past charges', () => {
    assert.deepEqual(C.settingsOf({}), {autoFileLimitCents: 15000, jevConfidence: 0.9, historyMin: 3});
    assert.deepEqual(C.settingsOf({autoFileLimitCents: 20000, jevConfidence: 0.8, historyMin: 5}),
        {autoFileLimitCents: 20000, jevConfidence: 0.8, historyMin: 5});
    // Nonsense in the document falls back rather than filing everything.
    assert.deepEqual(C.settingsOf({autoFileLimitCents: -1, jevConfidence: 7, historyMin: 0}), C.DEFAULTS);
});

test('only active bottom spending lines can be picked', () => {
    assert.deepEqual(C.pickableLines(LINES).map((l) => l.id), ['l3200', 'l3120']);
});

test('a $42 charge from a vendor filed to 3200 the last 17 times is filed there, "auto · 17 past"', () => {
    const v = C.decide(charge(), {filings: filings(17, 'l3200'), lines: LINES, settings: SETTINGS});
    assert.equal(v.lineId, 'l3200');
    assert.equal(v.needsLook, false);
    assert.equal(v.lineSource, 'habit');
    assert.equal(v.linePast, 17);
    assert.equal(v.lineReason, 'The last 17 charges from Cluck House went to 3200 Pastoral Discretionary');
    assert.equal(C.rowLabel(Object.assign(charge(), v)), 'auto · 17 past');
});

test('the same vendor at $312 needs a look, with the history pick ready', () => {
    const jev = {lineId: 'l3200', confidence: 0.99};
    const v = C.decide(charge({grossCents: 31240}),
        {filings: filings(17, 'l3200'), lines: LINES, settings: SETTINGS, jev});
    // Only the pick changes: the row still Needs a look, for the reason it had.
    assert.deepEqual(Object.keys(v), ['pick']);
    assert.deepEqual(v.pick, {lineId: 'l3200', source: 'habit', confidence: null, past: 17,
        reason: 'The last 17 charges from Cluck House went to 3200 Pastoral Discretionary',
        held: 'Over the $150 limit for filing by itself'});
});

test('the limit counts a refund by its size, and a charge exactly at the limit is filed', () => {
    const at = C.decide(charge({grossCents: 15000}), {filings: filings(3, 'l3200'), lines: LINES, settings: SETTINGS});
    assert.equal('needsLook' in at && at.needsLook, false);
    const refund = C.decide(charge({grossCents: 20000, direction: 'in'}),
        {filings: filings(3, 'l3200'), lines: LINES, settings: SETTINGS});
    assert.ok('pick' in refund && refund.pick && refund.pick.held.startsWith('Over'));
});

test('history needs the last N filings all on one line', () => {
    const two = C.historyPick(filings(2, 'l3200'), LINES, SETTINGS);
    assert.equal(two, null);
    const broken = [...filings(2, 'l3200'), ...filings(5, 'l3120').map((f) => Object.assign({}, f, {date: '2026-11-01'}))];
    assert.equal(C.historyPick(broken, LINES, SETTINGS), null);
    // Newest first whatever order they're stored in: the run counts from the latest.
    const mixed = [
        {rowId: 'a', lineId: 'l3120', date: '2026-10-01', source: 'person'},
        {rowId: 'b', lineId: 'l3200', date: '2026-12-01', source: 'person'},
        {rowId: 'c', lineId: 'l3200', date: '2026-12-03', source: 'account'},
        {rowId: 'd', lineId: 'l3200', date: '2026-11-20', source: 'person'},
    ];
    assert.deepEqual(C.historyPick(mixed, LINES, SETTINGS), {lineId: 'l3200', past: 3});
    assert.equal(C.historyPick(mixed, LINES, C.settingsOf({historyMin: 4})), null);
    // Fewer than 3 is never a habit, whatever the settings say.
    assert.equal(C.settingsOf({historyMin: 2}).historyMin, 3);
});

test('history never files to a line that is retired or has lines under it now', () => {
    assert.equal(C.historyPick(filings(5, 'l3300'), LINES, SETTINGS), null);
    assert.equal(C.historyPick(filings(5, 'l3000'), LINES, SETTINGS), null);
});

test('a new vendor under the limit with Jev at 95% is filed, "auto · Jev 95%"', () => {
    const v = C.decide(charge({who: 'Kiln & Co'}),
        {filings: [], lines: LINES, settings: SETTINGS, jev: {lineId: 'l3120', confidence: 0.95}});
    assert.equal(v.lineId, 'l3120');
    assert.equal(v.needsLook, false);
    assert.equal(v.lineSource, 'jev');
    assert.equal(v.lineConfidence, 0.95);
    assert.equal(C.rowLabel(Object.assign(charge(), v)), 'auto · Jev 95%');
});

test('at 70% it needs a look, with the pick and a reason', () => {
    const v = C.decide(charge({who: 'Kiln & Co'}),
        {filings: [], lines: LINES, settings: SETTINGS, jev: {lineId: 'l3120', confidence: 0.7}});
    assert.deepEqual(v, {pick: {lineId: 'l3120', source: 'jev', confidence: 0.7, past: null,
        reason: 'Jev thinks 3120 Office Supplies (70% sure)',
        held: 'Jev is 70% sure; it files by itself at 90%'}});
});

test('the limit beats Jev however sure it is', () => {
    const v = C.decide(charge({grossCents: 15001}),
        {filings: [], lines: LINES, settings: SETTINGS, jev: {lineId: 'l3120', confidence: 1}});
    assert.equal('pick' in v && v.pick && v.pick.lineId, 'l3120');
});

test('a raised limit changes the next decision', () => {
    const row = charge({grossCents: 18000});
    const ctx = {filings: filings(4, 'l3200'), lines: LINES};
    assert.ok('pick' in C.decide(row, Object.assign({settings: SETTINGS}, ctx)));
    assert.equal(C.decide(row, Object.assign({settings: C.settingsOf({autoFileLimitCents: 20000})}, ctx)).lineId, 'l3200');
});

test('with no habit and no line from Jev, the pick is empty and says so', () => {
    for (const f of [[], filings(2, 'l3200')]) {
        const v = C.decide(charge(), {filings: f, lines: LINES, settings: SETTINGS, jev: null});
        assert.deepEqual(v, {pick: {lineId: null, source: null, confidence: null, past: null, reason: '',
            held: 'Neither its history nor Jev settled on a line'}});
    }
});

test('who needs categorizing: QuickBooks spending that needs a look and nobody has touched', () => {
    assert.equal(C.wants(charge()), true);
    assert.equal(C.wants(charge({needsLook: false, lineId: 'l3120'})), false);
    assert.equal(C.wants(charge({lineByHand: true})), false);
    assert.equal(C.wants(charge({kind: 'deposit'})), false);
    assert.equal(C.wants(charge({source: 'check'})), false);
    assert.equal(C.wants(charge({quickbooks: {entity: 'Purchase', deleted: true}})), false);
});

test('a pick is made for one version of a charge: changed, it is decided again', () => {
    const picked = charge({pick: {for: C.signature(charge()), lineId: null}});
    assert.equal(C.decided(picked), true);
    assert.equal(C.decided(Object.assign({}, picked, {grossCents: 5000})), false);
    assert.equal(C.decided(charge()), false);
});

test("Jev's answer is read only when it names a line it could pick", () => {
    const lines = C.pickableLines(LINES);
    assert.deepEqual(C.readJev({type: 'choice', choice: 'l3120', confidence: 0.6,
        probabilities: {l3120: 0.93, l3200: 0.05, none: 0.02}}, lines), {lineId: 'l3120', confidence: 0.93});
    // No probabilities: its confidence stands in.
    assert.deepEqual(C.readJev({type: 'choice', choice: 'l3120', confidence: 0.8}, lines),
        {lineId: 'l3120', confidence: 0.8});
    assert.equal(C.readJev({type: 'choice', choice: 'none', probabilities: {none: 1}}, lines), null);
    assert.equal(C.readJev({type: 'choice', choice: 'l3300', probabilities: {l3300: 0.99}}, lines), null);
    assert.equal(C.readJev({type: 'choice', choice: 'l9999', probabilities: {l9999: 0.99}}, lines), null);
    assert.equal(C.readJev({type: 'choice', choice: 'l3120', probabilities: {l3120: 'high'}}, lines), null);
    assert.equal(C.readJev({choice: 'l3120', confidence: 1.4}, lines), null);
    assert.equal(C.readJev(null, lines), null);
    assert.equal(C.readJev('l3120', lines), null);
});

test('the question for Jev carries the vendor, amount, memo, lines and past filings', () => {
    const row = Object.assign(charge(), {id: 'qb_Purchase_9_1'});
    const q = C.jevQuestions([{id: row.id, row, filings: filings(2, 'l3200')}], LINES);
    assert.deepEqual(Object.keys(q.questions), ['row_qb_Purchase_9_1']);
    const one = q.questions.row_qb_Purchase_9_1;
    assert.equal(one.type, 'choice');
    assert.deepEqual(one.criteria, {
        l3200: '3200 Pastoral Discretionary (under 3000 Ministry)',
        l3120: '3120 Office Supplies (under 3000 Ministry)',
        none: 'None of these lines fits this charge',
    });
    assert.deepEqual(one.instructions.charge, {who: 'Cluck House', amount: '$42.18 spent', memo: 'Lunch with visitors', date: '2027-01-08'});
    assert.deepEqual(one.instructions.pastFilings, ['2026-12-28: 3200 Pastoral Discretionary', '2026-12-27: 3200 Pastoral Discretionary']);
});

test('a filing joins its vendor history once, newest first, and the oldest fall off', () => {
    let h = C.addFiling([], {rowId: 'a', lineId: 'l3200', date: '2027-01-01', source: 'account'});
    h = C.addFiling(h, {rowId: 'b', lineId: 'l3200', date: '2027-01-05', source: 'account'});
    // The same row again replaces itself: a re-run or a fix never double counts.
    h = C.addFiling(h, {rowId: 'a', lineId: 'l3120', date: '2027-01-01', source: 'person'});
    assert.deepEqual(h.map((f) => [f.rowId, f.lineId]), [['b', 'l3200'], ['a', 'l3120']]);
    /** @type {Array<*>} */
    let many = [];
    for (let i = 0; i < 60; i++) many = C.addFiling(many, {rowId: `r${i}`, lineId: 'l3200', date: `2027-01-${String(1 + (i % 28)).padStart(2, '0')}`, source: 'account'});
    assert.equal(many.length, C.HISTORY_KEEP);
});

test('a filing counts only when a person placed the line, here or in QuickBooks', () => {
    assert.deepEqual(C.filingOf('r1', charge({lineId: 'l3200', needsLook: false, lineSource: 'account'})),
        {rowId: 'r1', lineId: 'l3200', date: '2027-01-08', source: 'account'});
    assert.equal(C.filingOf('r1', charge({lineId: 'l3200', needsLook: false, lineByHand: true}))?.source, 'person');
    assert.equal(C.filingOf('r1', charge({lineId: 'l3200', needsLook: false, lineSource: 'habit'})), null);
    assert.equal(C.filingOf('r1', charge({lineId: 'l3200', needsLook: false, lineSource: 'jev'})), null);
    assert.equal(C.filingOf('r1', charge()), null);
    assert.equal(C.filingOf('r1', charge({lineId: 'l3200', needsLook: false, lineSource: 'account', who: ''})), null);
});

test('labels: only lines filed by themselves carry one', () => {
    assert.equal(C.rowLabel(charge({lineSource: 'account', lineId: 'l3200'})), '');
    assert.equal(C.rowLabel(charge({lineSource: 'person', lineByHand: true})), '');
    assert.equal(C.rowLabel(charge({lineSource: 'jev', lineConfidence: 0.916, lineId: 'l3200', needsLook: false})), 'auto · Jev 92%');
});

test('settings typed in Finance settings: dollars and percent, checked', () => {
    assert.deepEqual(C.settingsPatch({limitDollars: '200', confidencePercent: '85', historyMin: '4'}),
        {ok: true, patch: {autoFileLimitCents: 20000, jevConfidence: 0.85, historyMin: 4}});
    assert.deepEqual(C.settingsPatch({limitDollars: '$1,250.50', confidencePercent: '90', historyMin: '3'}),
        {ok: true, patch: {autoFileLimitCents: 125050, jevConfidence: 0.9, historyMin: 3}});
    assert.equal(C.settingsPatch({limitDollars: '-5', confidencePercent: '90', historyMin: '3'}).ok, false);
    assert.equal(C.settingsPatch({limitDollars: '150', confidencePercent: '40', historyMin: '3'}).ok, false);
    assert.equal(C.settingsPatch({limitDollars: '150', confidencePercent: '90', historyMin: '1'}).ok, false);
    assert.equal(C.settingsPatch({limitDollars: 'lots', confidencePercent: '90', historyMin: '3'}).ok, false);
});
