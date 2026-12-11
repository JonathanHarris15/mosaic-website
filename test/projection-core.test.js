const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

// MOS-37 — the budget projection: beside each Budget line, last year's actual
// and this year's projected full year. Advice only; nothing here writes a
// budget. A year is the financial year from BudgetCore, so it follows the
// start month setting.
//
// Names and amounts are invented. No Firestore, no browser.

const Core = require('../public/projection-core.js');

/** @param {string} date @param {number} cents @param {Partial<{imported: boolean}>} [extra] */
const amt = (date, cents, extra) => Object.assign({ date, cents, imported: false }, extra || {});

const JAN = 1;
const JULY = 7;

describe('one line', () => {
    test('with no history, projects straight-line from what has come so far', () => {
        // AC: $6,000 by June 30 and no history projects about $12,000.
        const p = Core.projectLine([amt('2027-02-10', 250000), amt('2027-06-01', 350000)],
            { today: '2027-06-30', startMonth: JAN, historyStart: '2027-01-01' });
        assert.equal(p.method, 'straight');
        assert.equal(p.projectedFullYear, Math.round(600000 * 365 / 181));
        assert.ok(Math.abs(p.projectedFullYear - 1200000) < 15000, 'about $12,000');
        assert.equal(p.lastYearActual, null, 'no full year behind it, so no actual');
        assert.equal(p.basis.soFar, 600000);
        assert.equal(p.basis.daysSoFar, 181);
        assert.equal(p.basis.daysInYear, 365);
    });

    test('with a full prior year, scales this year by last year\'s share to date', () => {
        // AC: 40% of last year spent by June 30, $4,000 this year, projects $10,000.
        const rows = [
            amt('2026-03-01', 200000), amt('2026-06-30', 200000), // 40% by June 30
            amt('2026-07-01', 300000), amt('2026-12-31', 300000),
            amt('2027-05-01', 400000),
        ];
        const p = Core.projectLine(rows, { today: '2027-06-30', startMonth: JAN, historyStart: '2025-11-02' });
        assert.equal(p.method, 'seasonal');
        assert.equal(p.projectedFullYear, 1000000);
        assert.equal(p.lastYearActual, 1000000);
        assert.equal(p.basis.lastYearByDate, 400000);
        assert.equal(p.basis.share, 0.4);
    });

    test('last year\'s actual is the sum of last year\'s rows, nothing outside it', () => {
        const rows = [amt('2025-12-31', 999), amt('2026-01-01', 100), amt('2026-12-31', 200), amt('2027-01-01', 5)];
        const p = Core.projectLine(rows, { today: '2027-01-01', startMonth: JAN, historyStart: '2025-01-01' });
        assert.equal(p.lastYearActual, 300);
    });

    test('a year starting in July uses July to June', () => {
        // FY2027 runs Jul 1 2026 – Jun 30 2027. Sept 30 is day 92 of 365.
        const p = Core.projectLine([amt('2026-06-30', 77777), amt('2026-08-15', 92000)],
            { today: '2026-09-30', startMonth: JULY, historyStart: '2026-06-01' });
        assert.equal(p.thisYear, 2027);
        assert.equal(p.method, 'straight');
        assert.equal(p.basis.soFar, 92000, 'June 30 belongs to FY2026');
        assert.equal(p.basis.daysSoFar, 92);
        assert.equal(p.projectedFullYear, 365000);
    });

    test('a July-start seasonal projection compares the same date a year back', () => {
        const rows = [
            amt('2025-08-01', 25000), amt('2026-03-01', 75000), // FY2026: a quarter by Sept 30
            amt('2026-09-01', 30000), // FY2027 so far
        ];
        const p = Core.projectLine(rows, { today: '2026-09-30', startMonth: JULY, historyStart: '2025-07-01' });
        assert.equal(p.method, 'seasonal');
        assert.equal(p.lastYearActual, 100000);
        assert.equal(p.projectedFullYear, 120000);
    });

    test('a leap year has 366 days, and Feb 29 looks back to Feb 28', () => {
        const straight = Core.projectLine([amt('2028-01-15', 60000)],
            { today: '2028-02-29', startMonth: JAN, historyStart: '2028-01-01' });
        assert.equal(straight.basis.daysSoFar, 60);
        assert.equal(straight.basis.daysInYear, 366);
        assert.equal(straight.projectedFullYear, 366000);

        const rows = [amt('2027-02-28', 50000), amt('2027-03-01', 50000), amt('2028-02-01', 10000)];
        const seasonal = Core.projectLine(rows, { today: '2028-02-29', startMonth: JAN, historyStart: '2027-01-01' });
        assert.equal(seasonal.basis.lastYearByDate, 50000, 'Feb 28 2027 counts, Mar 1 does not');
        assert.equal(seasonal.projectedFullYear, 20000);
    });

    test('a line with gaps still projects from what it has', () => {
        // Two payments last year, none yet this year by the same date.
        const rows = [amt('2026-02-01', 50000), amt('2026-11-01', 50000)];
        const p = Core.projectLine(rows, { today: '2027-03-01', startMonth: JAN, historyStart: '2026-01-01' });
        assert.equal(p.method, 'seasonal');
        assert.equal(p.basis.soFar, 0);
        assert.equal(p.projectedFullYear, 0, 'half came by now last year; nothing has this year');
    });

    test('when nothing had come by this date last year, adds last year\'s whole to this year\'s so far', () => {
        // An annual bill paid in November. Scaling by a 0% share is meaningless.
        const rows = [amt('2026-11-15', 240000), amt('2027-02-01', 1000)];
        const p = Core.projectLine(rows, { today: '2027-03-01', startMonth: JAN, historyStart: '2026-01-01' });
        assert.equal(p.method, 'seasonal');
        assert.equal(p.basis.share, 0);
        assert.equal(p.projectedFullYear, 241000);
    });

    test('a small share adds what came after this date last year instead of scaling', () => {
        // 2% by now last year: scaling $50 by 2% would say $2,500.
        const rows = [amt('2026-01-20', 2000), amt('2026-10-01', 98000), amt('2027-01-20', 5000)];
        const p = Core.projectLine(rows, { today: '2027-01-31', startMonth: JAN, historyStart: '2026-01-01' });
        assert.equal(p.method, 'seasonal');
        assert.equal(p.projectedFullYear, 5000 + 98000);
        assert.equal(p.basis.added, true);
        assert.match(Core.basisWords(p), /reached only 2% .* adds the \$980 that came later/);
    });

    test('a full prior year with nothing on the line projects straight-line', () => {
        const p = Core.projectLine([amt('2027-03-01', 10000)],
            { today: '2027-06-30', startMonth: JAN, historyStart: '2025-06-01' });
        assert.equal(p.lastYearActual, 0, 'history covers last year, and the line had nothing');
        assert.equal(p.method, 'straight');
    });

    test('history that starts in last year\'s first month counts as a full year', () => {
        const rows = [amt('2026-01-05', 100), amt('2026-07-01', 100), amt('2027-03-01', 100)];
        const inJan = Core.projectLine(rows, { today: '2027-06-30', startMonth: JAN, historyStart: '2026-01-31' });
        assert.equal(inJan.lastYearActual, 200);
        assert.equal(inJan.method, 'seasonal');
        const inFeb = Core.projectLine(rows, { today: '2027-06-30', startMonth: JAN, historyStart: '2026-02-01' });
        assert.equal(inFeb.lastYearActual, null);
        assert.equal(inFeb.method, 'straight');
    });

    test('no data, no projection', () => {
        const p = Core.projectLine([], { today: '2027-06-30', startMonth: JAN, historyStart: null });
        assert.equal(p.method, null);
        assert.equal(p.projectedFullYear, null);
        assert.equal(p.lastYearActual, null);
    });

    test('a revenue line projects the same way: giving that comes heavy in December', () => {
        const by = Core.lineAmounts(
            [{ id: 'rv', number: 6100, name: 'Membership Giving', parentId: null, kind: 'revenue', retired: false }],
            [
                { id: 'a', lineId: 'rv', date: '2026-06-14', direction: 'in', grossCents: 300000, kind: 'gift' },
                { id: 'b', lineId: 'rv', date: '2026-12-14', direction: 'in', grossCents: 700000, kind: 'gift' },
                { id: 'c', lineId: 'rv', date: '2027-06-14', direction: 'in', grossCents: 360000, kind: 'gift' },
            ]);
        const p = Core.projectLine(by.rv, { today: '2027-06-30', startMonth: JAN, historyStart: '2026-01-01' });
        assert.equal(p.method, 'seasonal');
        assert.equal(p.lastYearActual, 1000000);
        assert.equal(p.projectedFullYear, 1200000, '30% by June last year, $3,600 so far');
    });

    test('says when imported history fed it', () => {
        const rows = [amt('2026-05-01', 1000, { imported: true }), amt('2027-05-01', 1000)];
        const p = Core.projectLine(rows, { today: '2027-06-30', startMonth: JAN, historyStart: '2026-01-01' });
        assert.equal(p.basis.imported, true);
        const own = Core.projectLine([amt('2027-05-01', 1000)], { today: '2027-06-30', startMonth: JAN, historyStart: '2027-01-01' });
        assert.equal(own.basis.imported, false);
    });
});

describe('ledger rows become a line\'s amounts', () => {
    const LINES = [
        { id: 'sp', number: 2110, name: 'Venue Lease', parentId: null, kind: 'spending', retired: false },
        { id: 'rv', number: 6100, name: 'Membership Giving', parentId: null, kind: 'revenue', retired: false },
    ];

    test('money out counts up on spending, money in counts up on revenue; the other way is a refund', () => {
        const rows = [
            { id: 'a', lineId: 'sp', date: '2027-01-02', direction: 'out', grossCents: 5000, kind: 'spending' },
            { id: 'b', lineId: 'sp', date: '2027-01-03', direction: 'in', grossCents: 1000, kind: 'spending' },
            { id: 'c', lineId: 'rv', date: '2027-01-04', direction: 'in', grossCents: 7000, kind: 'gift' },
            { id: 'd', lineId: 'rv', date: '2027-01-05', direction: 'out', grossCents: 2000, kind: 'gift' },
        ];
        const by = Core.lineAmounts(LINES, rows);
        assert.deepEqual(by.sp.map((a) => a.cents), [5000, -1000]);
        assert.deepEqual(by.rv.map((a) => a.cents), [7000, -2000]);
    });

    test('skips deposits, rows with no line, and rows on a line that no longer exists', () => {
        const rows = [
            { id: 'a', lineId: null, date: '2027-01-02', direction: 'out', grossCents: 5000, kind: 'spending' },
            { id: 'b', lineId: null, date: '2027-01-02', direction: 'in', grossCents: 5000, kind: 'deposit' },
            { id: 'c', lineId: 'gone', date: '2027-01-02', direction: 'out', grossCents: 5000, kind: 'spending' },
        ];
        assert.deepEqual(Core.lineAmounts(LINES, rows), {});
    });

    test('an imported row with the same id as a ledger row counts once, as the ledger\'s', () => {
        const ledger = [{ id: 'qb_Purchase_1_1', lineId: 'sp', date: '2027-01-02', direction: 'out', grossCents: 5000, kind: 'spending' }];
        const imported = [
            { id: 'qb_Purchase_1_1', lineId: 'sp', date: '2027-01-02', direction: 'out', grossCents: 5000 },
            { id: 'qb_Purchase_0_1', lineId: 'sp', date: '2026-01-02', direction: 'out', grossCents: 3000 },
        ];
        const by = Core.lineAmounts(LINES, ledger, imported);
        assert.deepEqual(by.sp.map((a) => [a.cents, a.imported]), [[5000, false], [3000, true]]);
    });

    test('a ledger row marked imported (Planning Center gifts) is labelled imported', () => {
        const rows = [{ id: 'pc_1', lineId: 'rv', date: '2026-01-02', direction: 'in', grossCents: 5000, kind: 'gift', imported: true }];
        assert.equal(Core.lineAmounts(LINES, rows).rv[0].imported, true);
    });
});

describe('every line', () => {
    const LINES = [
        { id: 'fac', number: 2000, name: 'Facilities', parentId: null, kind: 'spending', retired: false },
        { id: 'venue', number: 2110, name: 'Venue Lease', parentId: 'fac', kind: 'spending', retired: false },
        { id: 'office', number: 2120, name: 'Office Lease', parentId: 'fac', kind: 'spending', retired: false },
        { id: 'quiet', number: 2130, name: 'Storage', parentId: 'fac', kind: 'spending', retired: false },
        { id: 'give', number: 6100, name: 'Membership Giving', parentId: null, kind: 'revenue', retired: false },
    ];
    const ROWS = [
        { id: '1', lineId: 'venue', date: '2026-04-01', direction: 'out', grossCents: 100000, kind: 'spending' },
        { id: '2', lineId: 'venue', date: '2026-10-01', direction: 'out', grossCents: 100000, kind: 'spending' },
        { id: '3', lineId: 'venue', date: '2027-04-01', direction: 'out', grossCents: 110000, kind: 'spending' },
        { id: '4', lineId: 'office', date: '2027-03-01', direction: 'out', grossCents: 50000, kind: 'spending' },
        { id: '5', lineId: 'give', date: '2026-02-01', direction: 'in', grossCents: 300000, kind: 'gift' },
        { id: '6', lineId: 'give', date: '2027-02-01', direction: 'in', grossCents: 400000, kind: 'gift' },
    ];

    test('parents show the sum of their children\'s projections and actuals', () => {
        const all = Core.projectAll(LINES, ROWS, [], { today: '2027-06-30', startMonth: JAN });
        assert.equal(all.thisYear, 2027);
        assert.equal(all.lastYear, 2026);
        assert.equal(all.historyStart, '2026-02-01');
        const p = all.lines;
        // History starts Feb 1 2026, after FY2026's first month: no full
        // year, so straight-line and no actual for anyone.
        assert.equal(p.venue.method, 'straight');
        assert.equal(p.venue.lastYearActual, null);
        assert.equal(p.fac.lastYearActual, null, 'a parent of lines with no actual has none');
    });

    test('with a full year behind it, parents add up their children', () => {
        const all = Core.projectAll(LINES, ROWS, [
            { id: 'old', lineId: 'give', date: '2025-12-01', direction: 'in', grossCents: 1 },
        ], { today: '2027-06-30', startMonth: JAN });
        const p = all.lines;
        assert.equal(p.venue.projectedFullYear, 220000);
        assert.equal(p.office.method, 'straight');
        assert.equal(p.quiet.projectedFullYear, null, 'nothing ever: no projection');
        assert.equal(p.quiet.lastYearActual, 0);
        assert.equal(p.fac.method, 'sum');
        assert.equal(p.fac.projectedFullYear, Number(p.venue.projectedFullYear) + Number(p.office.projectedFullYear));
        assert.equal(p.fac.lastYearActual, 200000);
        assert.equal(p.fac.basis.lines, 2, 'two of its lines have a projection');
        // Revenue is projected too: $3,000 all by Feb 1 last year, $4,000 by now.
        assert.equal(p.give.method, 'seasonal');
        assert.equal(p.give.projectedFullYear, 400000);
        assert.equal(p.give.lastYearActual, 300000);
    });

    test('the earliest date the books hold can be given, when only recent rows are passed', () => {
        const all = Core.projectAll(LINES, ROWS, [], { today: '2027-06-30', startMonth: JAN, historyStart: '2024-03-01' });
        assert.equal(all.historyStart, '2024-03-01');
        assert.equal(all.lines.venue.method, 'seasonal');
    });

    test('never answers with a budget: the projection has no amounts or quarters', () => {
        const all = Core.projectAll(LINES, ROWS, [], { today: '2027-06-30', startMonth: JAN });
        for (const p of Object.values(all.lines)) {
            assert.deepEqual(Object.keys(p).sort(), ['basis', 'lastYearActual', 'method', 'projectedFullYear', 'thisYear']);
        }
    });
});

describe('words for the hover', () => {
    test('straight-line names the days it had', () => {
        const p = Core.projectLine([amt('2027-02-10', 600000)], { today: '2027-06-30', startMonth: JAN, historyStart: '2027-01-01' });
        assert.equal(Core.basisWords(p),
            'Straight-line: $6,000 in the first 181 of 365 days of FY2027, at the same pace for the rest of the year. No full year of history yet.');
    });

    test('seasonal names last year\'s share by this date', () => {
        const rows = [amt('2026-03-01', 400000), amt('2026-09-01', 600000), amt('2027-05-01', 400000)];
        const p = Core.projectLine(rows, { today: '2027-06-30', startMonth: JAN, historyStart: '2026-01-01' });
        assert.equal(Core.basisWords(p),
            'Seasonal: by this date in FY2026, that year had reached 40% of its $10,000. FY2027 has $4,000 so far.');
    });

    test('says when imported history was used, and when there is nothing to go on', () => {
        const rows = [amt('2026-03-01', 400000, { imported: true }), amt('2027-05-01', 400000)];
        const p = Core.projectLine(rows, { today: '2027-06-30', startMonth: JAN, historyStart: '2026-01-01' });
        assert.match(Core.basisWords(p), / Includes imported history\.$/);
        const none = Core.projectLine([], { today: '2027-06-30', startMonth: JAN, historyStart: null });
        assert.equal(Core.basisWords(none), 'No money on this line yet, so nothing to project from.');
    });
});
