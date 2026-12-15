const {test} = require('node:test');
const assert = require('node:assert/strict');

// MOS-34 — Statement Core: who gets a Year-end statement, what is on it, and
// when one needs correcting. Every name and amount here is made up.

const Statement = require('../public/statement-core.js');

/** The letter's blocks, loosely typed for reading back. @return {Array<*>} */
const letterOf = (/** @type {*} */ t, /** @type {*} */ s, /** @type {*} */ ctx) => Statement.letter(t, s, ctx);

/** @type {Array<*>} */
const GIVERS = [
    {id: 'gReyes', kind: 'couple', name: 'Tom & Mary Reyes', address: '14 Elm Court\nBryan, TX 77801', mergedInto: null},
    {id: 'gAda', kind: 'person', name: 'Ada Lindqvist', address: '', mergedInto: null},
    {id: 'gHarbor', kind: 'organization', name: 'Harbor Fellowship', address: 'PO Box 9', mergedInto: null},
    {id: 'gQuiet', kind: 'person', name: 'Quiet Giver', address: '', mergedInto: null},
];

/** @param {Partial<*>} r */
const gift = (r) => Object.assign({direction: 'in', kind: 'gift', source: 'check', fundId: 'general', imported: false, feeCents: 0}, r);

/** @type {Array<*>} */
const ROWS = [
    gift({id: 'r1', giverId: 'gReyes', date: '2027-03-07', grossCents: 25000}),
    gift({id: 'r2', giverId: 'gReyes', date: '2027-01-10', grossCents: 25000}),
    gift({id: 'r3', giverId: 'gReyes', date: '2027-12-31', grossCents: 5000, fundId: 'fund-benev', source: 'stripe', feeCents: 175}),
    // Not 2027.
    gift({id: 'r4', giverId: 'gReyes', date: '2026-12-31', grossCents: 99900}),
    gift({id: 'r5', giverId: 'gReyes', date: '2028-01-01', grossCents: 99900}),
    gift({id: 'r6', giverId: 'gAda', date: '2027-06-01', grossCents: 10000}),
    // Anonymous cash: no giver.
    gift({id: 'r7', giverId: null, source: 'cash', date: '2027-06-01', grossCents: 4000}),
    // A registration is never a gift.
    gift({id: 'r8', giverId: 'gHarbor', kind: 'registration', date: '2027-04-01', grossCents: 15000}),
    // Imported history counts toward nothing.
    gift({id: 'r9', giverId: 'gQuiet', date: '2027-02-01', grossCents: 30000, imported: true}),
    // Spending and deposits are not gifts.
    {id: 'r10', direction: 'out', kind: 'spending', giverId: null, date: '2027-02-01', grossCents: 800, fundId: 'general'},
    {id: 'r11', direction: 'in', kind: 'deposit', giverId: null, date: '2027-03-08', grossCents: 25000, fundId: 'general'},
];

test('a statement goes to each giver with a gift that calendar year, and nobody else', () => {
    const out = Statement.statements(2027, GIVERS, ROWS);
    assert.deepEqual(out.map((s) => s.giverId), ['gAda', 'gReyes'], 'sorted by name; Harbor had only a registration, Quiet only imported history');
});

test('gifts are listed by date with the gross amount, and the total is their sum', () => {
    const [, reyes] = Statement.statements(2027, GIVERS, ROWS);
    assert.deepEqual(reyes.gifts.map((g) => g.id), ['r2', 'r1', 'r3']);
    assert.equal(reyes.gifts[2].cents, 5000, 'what the giver gave, before the card fee');
    assert.equal(reyes.totalCents, 55000);
    assert.equal(reyes.name, 'Tom & Mary Reyes', 'a couple is one statement, under its own name');
    assert.equal(reyes.address, '14 Elm Court\nBryan, TX 77801');
});

test('the year is the calendar year, whatever month the financial year starts', () => {
    assert.deepEqual(Statement.yearRange(2027), {from: '2027-01-01', to: '2027-12-31'});
});

test('a merged giver gets no statement of its own', () => {
    const givers = GIVERS.concat({id: 'gOld', kind: 'person', name: 'A. Lindqvist', mergedInto: 'gAda'});
    const rows = ROWS.concat(gift({id: 'r12', giverId: 'gOld', date: '2027-05-01', grossCents: 100}));
    assert.ok(!Statement.statements(2027, givers, rows).some((s) => s.giverId === 'gOld'));
});

test('a gift given back (money out) is not on a statement', () => {
    const rows = [gift({id: 'x', giverId: 'gAda', date: '2027-05-01', grossCents: 100, direction: 'out'})];
    assert.deepEqual(Statement.statements(2027, GIVERS, rows), []);
});

// ── Needs a corrected statement ─────────────────────────────────────────────

test('a statement made from the same gifts is current; any change to a gift flags it', () => {
    const [ada] = Statement.statements(2027, GIVERS, ROWS);
    const record = Statement.record(ada);
    assert.equal(Statement.stateOf(record, ada), 'made');
    const changed = Statement.statements(2027, GIVERS, ROWS.map((r) => (r.id === 'r6' ? Object.assign({}, r, {grossCents: 12000}) : r)))[0];
    assert.equal(Statement.stateOf(record, changed), 'correct');
    const moved = Statement.statements(2027, GIVERS, ROWS.map((r) => (r.id === 'r6' ? Object.assign({}, r, {date: '2027-06-02'}) : r)))[0];
    assert.equal(Statement.stateOf(record, moved), 'correct');
    const added = Statement.statements(2027, GIVERS, ROWS.concat(gift({id: 'r13', giverId: 'gAda', date: '2027-07-01', grossCents: 1})))[0];
    assert.equal(Statement.stateOf(record, added), 'correct');
});

test('a fund change alone flags it too, since the fund is printed', () => {
    const [ada] = Statement.statements(2027, GIVERS, ROWS);
    const record = Statement.record(ada);
    const refunded = Statement.statements(2027, GIVERS, ROWS.map((r) => (r.id === 'r6' ? Object.assign({}, r, {fundId: 'fund-roof'}) : r)))[0];
    assert.equal(Statement.stateOf(record, refunded), 'correct');
});

test('never made, and made for someone whose gifts are all gone', () => {
    const [ada] = Statement.statements(2027, GIVERS, ROWS);
    assert.equal(Statement.stateOf(null, ada), 'new');
    assert.equal(Statement.stateOf(Statement.record(ada), null), 'gone');
});

test('the list for a year: every giver with gifts, and every statement made, each with its state', () => {
    const models = Statement.statements(2027, GIVERS, ROWS);
    const records = [
        Object.assign(Statement.record(models[0]), {giverId: 'gAda'}),
        {giverId: 'gHarbor', name: 'Harbor Fellowship', fingerprint: 'x', totalCents: 15000, giftIds: ['r8']},
    ];
    const list = Statement.yearList(models, records);
    assert.deepEqual(list.map((x) => [x.giverId, x.state]), [['gAda', 'made'], ['gHarbor', 'gone'], ['gReyes', 'new']]);
    assert.deepEqual(Statement.counts(list), {total: 3, made: 1, new: 1, correct: 0, gone: 1});
});

// ── The letter ──────────────────────────────────────────────────────────────

const CTX = {
    church: 'Grace Hill Church',
    churchAddress: '200 Main Street\nSpringfield, TX 77000',
    fundNames: {general: 'General', 'fund-benev': 'Member Benevolence'},
    today: '2028-01-12',
};

test('the seeded template keeps the treasurer\'s letter: the thanks, the total, the IRS line', () => {
    const t = Statement.DEFAULT_TEMPLATE;
    assert.match(t.body, /We thank God for you\./);
    assert.match(t.body, /Our records show that you gave \{total\}\./);
    assert.match(t.body, /did not receive any goods or services in return for any of these contributions other than intangible religious benefits/);
    assert.match(t.body, /^\{gifts\}$/m);
    assert.deepEqual(Statement.templateErrors(t), []);
});

test('a template needs the gift list and the giver\'s name; anything else is a warning at most', () => {
    assert.deepEqual(Statement.templateErrors({body: 'Thanks {name}.'}), ['gifts']);
    assert.deepEqual(Statement.templateErrors({body: '{gifts}'}), ['name']);
    assert.deepEqual(Statement.templateErrors({body: '{name}\n{gifts}\n{nope}'}), ['unknown']);
    assert.deepEqual(Statement.templateWarnings({body: '{name}\n{gifts}'}), ['irs']);
    assert.deepEqual(Statement.templateWarnings(Statement.DEFAULT_TEMPLATE), []);
});

test('the letter fills every placeholder and puts the gift list where {gifts} stands', () => {
    const [, reyes] = Statement.statements(2027, GIVERS, ROWS);
    const blocks = letterOf(Statement.DEFAULT_TEMPLATE, reyes, CTX);
    const text = blocks.filter((b) => b.kind === 'text').map((b) => b.lines.join('\n')).join('\n\n');
    assert.match(text, /^Tom & Mary Reyes\n14 Elm Court\nBryan, TX 77801\nNotice: For Tax Purposes/);
    assert.match(text, /Your gifts to Grace Hill Church throughout 2027 are gratefully acknowledged\./);
    assert.match(text, /Our records show that you gave \$550\.00\./);
    assert.match(text, /Sincerely,\nGrace Hill Church\n200 Main Street\nSpringfield, TX 77000$/);
    assert.doesNotMatch(text, /[{}]/);

    const table = blocks.find((b) => b.kind === 'gifts');
    assert.deepEqual(table.rows, [
        {date: '01/10/2027', amount: '$250.00', fund: 'General'},
        {date: '03/07/2027', amount: '$250.00', fund: 'General'},
        {date: '12/31/2027', amount: '$50.00', fund: 'Member Benevolence'},
    ]);
    assert.equal(table.showFund, true, 'a gift outside General: the fund column shows');
    assert.equal(table.total, '$550.00');
});

test('with every gift in General the list is just date and amount, like the old letters', () => {
    const [ada] = Statement.statements(2027, GIVERS, ROWS);
    const table = letterOf(Statement.DEFAULT_TEMPLATE, ada, CTX).find((b) => b.kind === 'gifts');
    assert.equal(table.showFund, false);
});

test('a giver with no address: the address lines drop out instead of leaving a gap', () => {
    const [ada] = Statement.statements(2027, GIVERS, ROWS);
    const first = letterOf(Statement.DEFAULT_TEMPLATE, ada, CTX)[0];
    assert.deepEqual(first.lines, ['Ada Lindqvist', 'Notice: For Tax Purposes']);
});

test('{date} is the day the letter is made, written out', () => {
    const [ada] = Statement.statements(2027, GIVERS, ROWS);
    const blocks = letterOf({body: '{date}\n\n{name}\n\n{gifts}'}, ada, CTX);
    assert.deepEqual(blocks[0].lines, ['January 12, 2028']);
});

test('the file name a statement downloads as', () => {
    const [, reyes] = Statement.statements(2027, GIVERS, ROWS);
    assert.equal(Statement.fileName(reyes, 2027), '2027 Giving Statement - Tom & Mary Reyes.pdf');
    assert.equal(Statement.fileName({name: 'A/B: "C"'}, 2027), '2027 Giving Statement - A-B- C.pdf');
});

// Finance audit: the letter is edited with words in brackets, saved with {placeholders}.
test('the letter shows each placeholder as words while editing, and saves it back as the placeholder', () => {
    const body = Statement.DEFAULT_TEMPLATE.body;
    const shown = Statement.fieldsToWords(body);
    assert.ok(shown.includes("[Giver's name]"));
    assert.ok(shown.includes('[List of gifts]'));
    assert.ok(!/\{[a-zA-Z]+\}/.test(shown), 'no {code} is left on screen');
    assert.equal(Statement.wordsToFields(shown), body, 'round trip keeps the saved letter as it was');
});

test('words in brackets match whatever their case, and other brackets stay as typed', () => {
    assert.equal(Statement.wordsToFields("Dear [giver's NAME], see [List Of Gifts] [not a field]"),
        'Dear {name}, see {gifts} [not a field]');
    assert.equal(Statement.fieldsToWords('{nope} stays'), '{nope} stays');
});

test("church details in Settings win over the old ones on the letter; the letter's are kept as a fallback", () => {
    assert.deepEqual(Statement.churchDetails({churchName: 'Harbor Hill', churchAddress: '1 Bay Rd'}, {church: 'Grace Hill', churchAddress: '200 Main'}),
        {church: 'Harbor Hill', churchAddress: '1 Bay Rd'});
    assert.deepEqual(Statement.churchDetails({}, {church: ' Grace Hill ', churchAddress: '200 Main'}),
        {church: 'Grace Hill', churchAddress: '200 Main'});
    assert.deepEqual(Statement.churchDetails(undefined, undefined), {church: '', churchAddress: ''});
});
