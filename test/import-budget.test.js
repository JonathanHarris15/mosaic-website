const { test } = require('node:test');
const assert = require('node:assert');

// MOS-24 — the one-time import of a church's Budget lines and one year's Budget
// from a CSV of the treasurer's sheet. The parsing, the parents read off the
// sheet's layout, and the check that every parent and total matches to the cent.
// Fictional lines; the real sheet never comes into the repo.

const Import = require('../scripts/import-budget.js');

function ids() {
    let n = 0;
    return () => 'id' + (++n);
}

// The layout of the treasurer's sheet: a title, a header, indented sub-lines,
// a total row with no code, and the savings line after the revenue section.
const SHEET = [
    'Church Budget FY 2027,,,',
    'Line#,Code,Description,Amount',
    '1,1000,Staff Expenses,"$61,000 "',
    '2,1100,Pastor Salary,"60,000"',
    '3,1700,Professional Dev.,1000',
    '4,1710,    Tuition,0',
    '5,1740,    Conferences,1000',
    '6,2000,Facilities,1829.82',
    '7,2500,Software,1829.82',
    '8,2510,    Church App,"$1,000.00"',
    '9,2520,    PDF Editor,312.47',
    '10,2590,    Audio Editor,517.35',
    '11,2591,    Misc Software,0',
    ',,Expense Total,"$62,829.82"',
    '12,6000,Revenue,"$70,000"',
    '13,6100,Membership Giving,"60,000"',
    '14,6200,External Giving,"10,000"',
    '15,6210,     Partner Church,"4,000"',
    '16,6320,     External Givers,"6,000"',
    ',,Balance Sheet,',
    ',,Budget Balance,"$7,170.18"',
    '17,5000,Savings,$0 ',
].join('\n');

test('a quoted cell keeps its commas and doubled quotes', () => {
    assert.deepStrictEqual(Import.parseCsv('a,"b, c","say ""hi"""\r\n1,2,3'), [['a', 'b, c', 'say "hi"'], ['1', '2', '3']]);
});

test('sheet amounts read as cents, brackets as negative', () => {
    assert.strictEqual(Import.sheetCents('"$1,020.00 "'.replace(/"/g, '')), 102000);
    assert.strictEqual(Import.sheetCents('($9,051)'), -905100);
    assert.strictEqual(Import.sheetCents(''), null);
});

test('parents are read off the layout: indented lines sit under the line above, others under their thousand', () => {
    const sheet = Import.readSheet(SHEET);
    const parentOf = Object.fromEntries(sheet.lines.map((l) => [l.number, l.parentNumber]));
    assert.strictEqual(parentOf[1000], null);
    assert.strictEqual(parentOf[1700], 1000);
    assert.strictEqual(parentOf[1740], 1700);
    // 2591 is indented under 2500, not under 2590 the line before it.
    assert.strictEqual(parentOf[2591], 2500);
    assert.strictEqual(parentOf[6320], 6200);
    assert.strictEqual(parentOf[5000], null);
});

test('a parent column, when the sheet has one, wins', () => {
    const sheet = Import.readSheet('number,name,parent,amount\n2000,Facilities,,\n2590,Audio,2000,10\n2591,Misc,2590,5');
    assert.strictEqual(/** @type {{parentNumber: ?number}} */ (sheet.lines.find((l) => l.number === 2591)).parentNumber, 2590);
});

test('only bottom lines get an amount, and everything adds up to the cent', () => {
    const result = Import.plan(Import.readSheet(SHEET), 2027, ids());
    assert.deepStrictEqual(result.problems, []);
    const byNumber = Object.fromEntries(result.lines.map((l) => [l.number, l]));
    assert.strictEqual(result.budget.amounts[byNumber[2520].id], 31247);
    assert.ok(!(byNumber[2500].id in result.budget.amounts));
    assert.strictEqual(byNumber[6210].kind, 'revenue');
    assert.strictEqual(byNumber[5000].kind, 'savings');
    assert.strictEqual(result.totals.spending, 6282982);
    assert.strictEqual(result.totals.balance, 717018);
});

test('a sheet exported with rounded dollars is caught, not imported', () => {
    const rounded = SHEET.replace('312.47', '312').replace('517.35', '517');
    const result = Import.plan(Import.readSheet(rounded), 2027, ids());
    assert.ok(result.problems.some((p) => p.startsWith('2500 Software')));
    assert.ok(result.problems.some((p) => p.startsWith('Expense Total')));
});

test('a parent the sheet does not have is a problem', () => {
    const result = Import.plan(Import.readSheet('number,name,parent,amount\n2110,Lease,2100,10'), 2027, ids());
    assert.ok(result.problems.some((p) => /parent 2100/.test(p)));
});

test('the dry run prints the tree with parents summed', () => {
    const text = Import.describe(Import.plan(Import.readSheet(SHEET), 2027, ids()));
    assert.match(text, /^ {2}2500 Software\s+\$1,829\.82$/m);
    assert.match(text, /Balance \$7,170\.18/);
});
