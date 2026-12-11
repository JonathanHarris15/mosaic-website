const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

// MOS-36 — the pure model for Scheduled payments.
//
// A Scheduled payment is money the church sends or is charged on a schedule,
// kept on a Budget line. Its dates are computed, never stored (the Task series
// pattern, ADR 0060); a mark is stored only once there is something to say
// about a date: paid (by a QuickBooks charge, or by hand) or skipped. A date
// with no mark is upcoming, due, or missed by the calendar alone.
//
// Payees, amounts and lines are invented. No Firestore, no browser.

const Core = require('../public/scheduled-core.js');

/** @param {Partial<*>} s @return {*} */
const scheduled = (s) => Object.assign({
    id: 's-mission', payee: 'Faraway Mission', vendorKey: 'faraway mission', cents: 25000, lineId: 'l-missions',
    rule: { day: 1 }, method: 'link', payLink: 'https://give.example.org/mission', note: '',
    start: '2026-01-01', end: null,
}, s);

let seq = 0;
/** @param {Partial<*>} r @return {*} */
const charge = (r) => Object.assign({
    id: 'qb_Purchase_' + (++seq) + '_1', kind: 'spending', direction: 'out', source: 'quickbooks',
    who: 'Faraway Mission', netCents: 25000, date: '2026-12-03', lineId: 'l-missions',
}, r);

describe('when a scheduled payment falls', () => {
    test('monthly on a day, from its start', () => {
        assert.deepEqual(Core.occurrences(scheduled({ start: '2026-11-15' }), '2026-10-01', '2027-01-31'),
            ['2026-12-01', '2027-01-01']);
    });

    test('a day past a short month\'s end falls on its last day', () => {
        assert.deepEqual(Core.occurrences(scheduled({ rule: { day: 31 } }), '2027-01-01', '2027-04-30'),
            ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
        assert.deepEqual(Core.occurrences(scheduled({ rule: { day: 30 } }), '2028-02-01', '2028-02-29'),
            ['2028-02-29'], 'a leap year');
    });

    test('in chosen months only', () => {
        assert.deepEqual(Core.occurrences(scheduled({ rule: { day: 15, months: [3, 9] } }), '2027-01-01', '2027-12-31'),
            ['2027-03-15', '2027-09-15']);
    });

    test('once a year, when one month is chosen', () => {
        assert.deepEqual(Core.occurrences(scheduled({ rule: { day: 10, months: [6] } }), '2026-01-01', '2028-12-31'),
            ['2026-06-10', '2027-06-10', '2028-06-10']);
    });

    test('never after it ends', () => {
        assert.deepEqual(Core.occurrences(scheduled({ end: '2027-02-01' }), '2027-01-01', '2027-06-30'),
            ['2027-01-01', '2027-02-01']);
    });
});

describe('matching a QuickBooks charge to a date', () => {
    const s = scheduled({});

    test('same vendor, about the same amount, near the date', () => {
        assert.equal(Core.matches(s, '2026-12-01', charge({})), true);
        assert.equal(Core.matches(s, '2026-12-01', charge({ who: 'FARAWAY MISSION INC.' })), true, 'spelt another way');
    });

    test('another vendor never matches', () => {
        assert.equal(Core.matches(s, '2026-12-01', charge({ who: 'Faraway Bakery' })), false);
    });

    test('the amount may be off by 10% or $5, whichever is more', () => {
        assert.equal(Core.matches(s, '2026-12-01', charge({ netCents: 27500 })), true, '$25 on $250 is 10%');
        assert.equal(Core.matches(s, '2026-12-01', charge({ netCents: 27501 })), false);
        const small = scheduled({ cents: 1999 });
        assert.equal(Core.matches(small, '2026-12-01', charge({ netCents: 2499 })), true, '$5 on $19.99');
        assert.equal(Core.matches(small, '2026-12-01', charge({ netCents: 2500 })), false);
    });

    test('the date may be 10 days either side', () => {
        assert.equal(Core.matches(s, '2026-12-01', charge({ date: '2026-12-11' })), true);
        assert.equal(Core.matches(s, '2026-12-01', charge({ date: '2026-11-21' })), true, 'paid early');
        assert.equal(Core.matches(s, '2026-12-01', charge({ date: '2026-12-12' })), false);
        assert.equal(Core.matches(s, '2026-12-01', charge({ date: '2026-11-20' })), false);
    });

    test('money back or a deposit never pays one', () => {
        assert.equal(Core.matches(s, '2026-12-01', charge({ direction: 'in' })), false);
        assert.equal(Core.matches(s, '2026-12-01', charge({ kind: 'deposit' })), false);
    });
});

describe('the marks a sync writes', () => {
    test('a charge on the 3rd marks the 1st paid and links the row', () => {
        const row = charge({ date: '2026-12-03' });
        const marks = Core.matchMarks([scheduled({})], [], [row], '2026-12-11');
        assert.deepEqual(marks, [{ id: 's-mission_2026-12-01', scheduledId: 's-mission', date: '2026-12-01', state: 'paid', by: 'quickbooks', rowId: row.id }]);
    });

    test('a date already marked is left alone', () => {
        const row = charge({ date: '2026-12-03' });
        const existing = [{ id: 's-mission_2026-12-01', scheduledId: 's-mission', date: '2026-12-01', state: 'skipped', by: 'hand' }];
        assert.deepEqual(Core.matchMarks([scheduled({})], existing, [row], '2026-12-11'), []);
    });

    test('a charge already linked pays nothing else', () => {
        const row = charge({ date: '2026-12-03' });
        const existing = [{ id: 's-mission_2026-11-01', scheduledId: 's-mission', date: '2026-11-01', state: 'paid', by: 'quickbooks', rowId: row.id }];
        assert.deepEqual(Core.matchMarks([scheduled({ rule: { day: 1 } })], existing, [row], '2026-12-11'), []);
    });

    test('one charge pays one date, the nearest', () => {
        // Two payments to the same vendor on the 1st and the 5th; one charge on the 4th.
        const a = scheduled({ id: 'a', rule: { day: 1 } });
        const b = scheduled({ id: 'b', rule: { day: 5 } });
        const row = charge({ date: '2026-12-04' });
        const marks = Core.matchMarks([a, b], [], [row], '2026-12-11');
        assert.equal(marks.length, 1);
        assert.equal(marks[0].id, 'b_2026-12-05');
    });

    test('two charges in a month pay two months, each its nearest', () => {
        const rows = [charge({ date: '2026-11-02' }), charge({ date: '2026-12-02' })];
        const marks = Core.matchMarks([scheduled({})], [], rows, '2026-12-11');
        assert.deepEqual(marks.map((m) => [m.date, m.rowId]), [['2026-11-01', rows[0].id], ['2026-12-01', rows[1].id]]);
    });
});

describe('the state of a date', () => {
    const paid = { state: 'paid', by: 'quickbooks', rowId: 'r' };
    test('a mark says paid or skipped', () => {
        assert.equal(Core.status('2026-12-01', paid, '2026-12-20'), 'paid');
        assert.equal(Core.status('2026-12-01', { state: 'paid', by: 'hand' }, '2026-12-20'), 'paid');
        assert.equal(Core.status('2026-12-01', { state: 'skipped', by: 'hand' }, '2026-12-20'), 'skipped');
    });

    test('with no mark: upcoming, then due, then missed once 10 days have passed', () => {
        assert.equal(Core.status('2027-01-01', null, '2026-12-11'), 'upcoming');
        assert.equal(Core.status('2026-12-01', null, '2026-12-01'), 'due');
        assert.equal(Core.status('2026-12-01', null, '2026-12-11'), 'due', 'a charge on the 11th still matches');
        assert.equal(Core.status('2026-12-01', null, '2026-12-12'), 'missed');
    });
});

describe('the Upcoming list', () => {
    test('the next two months show even early in a month', () => {
        const list = Core.upcoming([scheduled({ start: '2026-12-02' })], [], '2026-12-02');
        assert.deepEqual(list.map((o) => o.date), ['2027-01-01', '2027-02-01']);
    });

    test('a monthly $250 payment on the 1st shows the next two months, with its pay link', () => {
        const list = Core.upcoming([scheduled({ start: '2026-12-11' })], [], '2026-12-11');
        assert.deepEqual(list.map((o) => [o.date, o.status]), [['2027-01-01', 'upcoming'], ['2027-02-01', 'upcoming']]);
        assert.equal(list[0].scheduled.payLink, 'https://give.example.org/mission');
    });

    test('a missed one stays on it, first; a paid one leaves once it is two weeks old', () => {
        const marks = [
            { id: 's-mission_2026-10-01', scheduledId: 's-mission', date: '2026-10-01', state: 'paid', by: 'hand' },
            { id: 's-mission_2026-12-01', scheduledId: 's-mission', date: '2026-12-01', state: 'paid', by: 'hand' },
        ];
        const list = Core.upcoming([scheduled({ start: '2026-10-01' })], marks, '2026-12-11');
        assert.deepEqual(list.map((o) => [o.date, o.status]), [
            ['2026-11-01', 'missed'], ['2026-12-01', 'paid'], ['2027-01-01', 'upcoming'], ['2027-02-01', 'upcoming'],
        ]);
    });
});

describe('spotting a repeating charge', () => {
    const adobe = (/** @type {string} */ date, cents = 1999) => charge({ who: 'Adobe Inc.', netCents: cents, date, lineId: 'l-software' });

    test('three monthly $19.99 Adobe charges make a "Track it?" suggestion', () => {
        const rows = [adobe('2026-09-14'), adobe('2026-10-14'), adobe('2026-11-14')];
        const found = Core.repeatingCharges(rows, [], [], '2026-12-11');
        assert.equal(found.length, 1);
        assert.deepEqual(found[0], {
            vendorKey: 'adobe', payee: 'Adobe Inc.', cents: 1999, lineId: 'l-software',
            rule: { day: 14 }, every: 'month', count: 3, lastDate: '2026-11-14',
        });
    });

    test('a yearly one is spotted too', () => {
        const rows = [adobe('2024-03-02', 9900), adobe('2025-03-03', 9900), adobe('2026-03-02', 10400)];
        const found = Core.repeatingCharges(rows, [], [], '2026-12-11');
        assert.equal(found.length, 1);
        assert.deepEqual([found[0].every, found[0].rule, found[0].cents], ['year', { day: 2, months: [3] }, 10400]);
    });

    test('a vendor charged at odd times is not', () => {
        const rows = [adobe('2026-07-03'), adobe('2026-07-20'), adobe('2026-10-14'), adobe('2026-11-30')];
        assert.deepEqual(Core.repeatingCharges(rows, [], [], '2026-12-11'), []);
    });

    test('two charges are not enough', () => {
        assert.deepEqual(Core.repeatingCharges([adobe('2026-10-14'), adobe('2026-11-14')], [], [], '2026-12-11'), []);
    });

    test('the amount must hold steady', () => {
        const rows = [adobe('2026-09-14', 1999), adobe('2026-10-14', 6000), adobe('2026-11-14', 1999)];
        assert.deepEqual(Core.repeatingCharges(rows, [], [], '2026-12-11'), []);
    });

    test('a price rise starts the count again from the newest charges', () => {
        const rows = [adobe('2026-06-14', 999), adobe('2026-07-14', 999),
            adobe('2026-08-14'), adobe('2026-09-14'), adobe('2026-10-14'), adobe('2026-11-14')];
        const found = Core.repeatingCharges(rows, [], [], '2026-12-11');
        assert.deepEqual([found[0].cents, found[0].count], [1999, 4]);
    });

    test('one that stopped long ago is not offered', () => {
        const rows = [adobe('2026-01-14'), adobe('2026-02-14'), adobe('2026-03-14')];
        assert.deepEqual(Core.repeatingCharges(rows, [], [], '2026-12-11'), []);
    });

    test('nor one already tracked, nor one dismissed', () => {
        const rows = [adobe('2026-09-14'), adobe('2026-10-14'), adobe('2026-11-14')];
        assert.deepEqual(Core.repeatingCharges(rows, [scheduled({ vendorKey: 'adobe' })], [], '2026-12-11'), []);
        assert.deepEqual(Core.repeatingCharges(rows, [], ['adobe'], '2026-12-11'), []);
    });

    test('a tracked payment that has ended no longer hides it', () => {
        const rows = [adobe('2026-09-14'), adobe('2026-10-14'), adobe('2026-11-14')];
        assert.equal(Core.repeatingCharges(rows, [scheduled({ vendorKey: 'adobe', end: '2026-06-01' })], [], '2026-12-11').length, 1);
    });

    test('money back and deposits are never counted', () => {
        const rows = [adobe('2026-09-14'), adobe('2026-10-14'), Object.assign(adobe('2026-11-14'), { direction: 'in' })];
        assert.deepEqual(Core.repeatingCharges(rows, [], [], '2026-12-11'), []);
    });

    test('accepting one makes a scheduled payment from it', () => {
        const rows = [adobe('2026-09-14'), adobe('2026-10-14'), adobe('2026-11-14')];
        const [found] = Core.repeatingCharges(rows, [], [], '2026-12-11');
        assert.deepEqual(Core.fromRepeatingCharge(found, '2026-12-11'), {
            payee: 'Adobe Inc.', cents: 1999, lineId: 'l-software', rule: { day: 14 },
            method: 'autopay', payLink: '', note: '', start: '2026-12-11', end: null,
        });
    });
});

describe('yearly totals', () => {
    test('sum each payee\'s dates in the year, and each line\'s', () => {
        const list = [
            scheduled({ id: 'a', payee: 'Faraway Mission', vendorKey: 'faraway mission', cents: 25000, lineId: 'l-missions' }),
            scheduled({ id: 'b', payee: 'Adobe', vendorKey: 'adobe', cents: 1999, lineId: 'l-software', start: '2027-07-01' }),
            scheduled({ id: 'c', payee: 'Faraway Mission', vendorKey: 'faraway mission', cents: 50000, lineId: 'l-missions', rule: { day: 15, months: [12] } }),
        ];
        const totals = Core.yearlyTotals(list, { start: '2027-01-01', end: '2027-12-31' });
        assert.deepEqual(totals.byPayee, [
            { vendorKey: 'faraway mission', payee: 'Faraway Mission', cents: 12 * 25000 + 50000, count: 13 },
            { vendorKey: 'adobe', payee: 'Adobe', cents: 6 * 1999, count: 6 },
        ]);
        assert.deepEqual(totals.byLine, [
            { lineId: 'l-missions', cents: 350000 },
            { lineId: 'l-software', cents: 11994 },
        ]);
        assert.equal(totals.total, 361994);
    });

    test('a skipped date doesn\'t count', () => {
        const s = scheduled({ id: 'a' });
        const marks = [{ id: 'a_2027-03-01', scheduledId: 'a', date: '2027-03-01', state: 'skipped', by: 'hand' }];
        const totals = Core.yearlyTotals([s], { start: '2027-01-01', end: '2027-12-31' }, marks);
        assert.equal(totals.total, 11 * 25000);
        assert.equal(totals.byPayee[0].count, 11);
    });
});

describe('what may be saved', () => {
    const good = { payee: 'Faraway Mission', cents: 25000, lineId: 'l-missions', rule: { day: 1 }, method: 'link', payLink: 'https://give.example.org', note: '', start: '2027-01-01', end: null };

    test('a whole one may', () => {
        assert.deepEqual(Core.scheduledErrors(good), []);
        assert.deepEqual(Core.scheduledErrors(Object.assign({}, good, { method: 'check', payLink: '' })), []);
    });

    test('each missing or wrong part is named', () => {
        const err = (/** @type {*} */ change) => Core.scheduledErrors(Object.assign({}, good, change))[0];
        assert.equal(err({ payee: ' ' }), 'payee-missing');
        assert.equal(err({ cents: 0 }), 'bad-amount');
        assert.equal(err({ cents: 12.5 }), 'bad-amount');
        assert.equal(err({ lineId: '' }), 'line-missing');
        assert.equal(err({ rule: { day: 0 } }), 'bad-rule');
        assert.equal(err({ rule: { day: 1, months: [] } }), 'bad-rule');
        assert.equal(err({ method: 'wire' }), 'bad-method');
        assert.equal(err({ payLink: 'javascript:alert(1)' }), 'bad-link');
        assert.equal(err({ start: '' }), 'bad-date');
        assert.equal(err({ end: '2026-01-01' }), 'end-before-start');
    });

    test('every code has words for the treasurer', () => {
        for (const code of ['payee-missing', 'bad-amount', 'line-missing', 'bad-rule', 'bad-method', 'bad-link', 'bad-date', 'end-before-start', 'has-marks']) {
            assert.notEqual(Core.errorWords(code), 'That can\'t be saved.', code);
        }
    });
});

test('a mark\'s id is the payment and the date, so writing it twice writes it once', () => {
    assert.equal(Core.markId('s-mission', '2026-12-01'), 's-mission_2026-12-01');
});
