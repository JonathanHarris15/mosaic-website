const { test, describe } = require('node:test');
const assert = require('node:assert');

// MOS-29 — the pure model for Deposit matching.
//
// A Bank deposit is one amount landing in the bank. It is linked to the
// checks and cash it contained, and is Explained only when they add up to it
// to the cent; otherwise it reads "Not explained · $X short" (or over) until
// it is fixed or an Adjustment with a note covers the difference. The system
// suggests sets of Undeposited items that add up to a deposit exactly.
//
// Names and amounts are invented. No Firestore, no browser.

const Core = require('../public/deposit-core.js');

let n = 0;
/** @param {object} r */
const gift = (r) => Object.assign({
    id: 'g' + (++n), date: '2027-01-10', receivedDate: '2027-01-10', direction: 'in', source: 'check',
    kind: 'gift', who: 'Ada Lindqvist', lineId: 'l6100', fundId: 'general',
    grossCents: 10000, feeCents: 0, netCents: 10000, depositId: null, imported: false,
}, r, 'grossCents' in r && !('netCents' in r) ? { netCents: /** @type {*} */ (r).grossCents } : {});

/** @param {object} r */
const deposit = (r) => Object.assign({
    id: 'qb_Deposit_1', date: '2027-01-12', kind: 'deposit', source: 'quickbooks', direction: 'in',
    grossCents: 0, netCents: 0, who: 'Checking',
}, r);

describe('the difference and Explained', () => {
    test('a deposit whose gifts add up to it is Explained', () => {
        const d = deposit({ grossCents: 400000 });
        const items = [gift({ grossCents: 20000 }), gift({ grossCents: 50000 }), gift({ grossCents: 324000 }), gift({ source: 'cash', grossCents: 6000 })];
        assert.strictEqual(Core.differenceCents(d, items), 0);
        assert.strictEqual(Core.isExplained(d, items), true);
        assert.deepStrictEqual(Core.settle(d, items).status, 'explained');
    });

    test('one cent off is never Explained, short or over', () => {
        const d = deposit({ grossCents: 25000 });
        const short = [gift({ grossCents: 24999 })];
        const over = [gift({ grossCents: 25001 })];
        assert.strictEqual(Core.differenceCents(d, short), 1);
        assert.strictEqual(Core.isExplained(d, short), false);
        assert.strictEqual(Core.words(Core.settle(d, short)), 'Not explained · $0.01 short');
        assert.strictEqual(Core.differenceCents(d, over), -1);
        assert.strictEqual(Core.words(Core.settle(d, over)), 'Not explained · $0.01 over');
    });

    test('a deposit with nothing linked asks for checks or cash, even a zero one', () => {
        assert.strictEqual(Core.isExplained(deposit({ grossCents: 0 }), []), false);
        const s = Core.settle(deposit({ grossCents: 25000 }), []);
        assert.deepStrictEqual(s, { status: 'unexplained', differenceCents: 25000, giftCount: 0, adjustmentCount: 0, split: null });
        assert.strictEqual(Core.words(s), 'Not explained · link checks or cash');
    });

    test('a gift brings what reached the bank: its net, after any fee', () => {
        const d = deposit({ grossCents: 9680 });
        assert.strictEqual(Core.differenceCents(d, [gift({ source: 'stripe', grossCents: 10000, feeCents: 320, netCents: 9680 })]), 0);
    });

    test('an Adjustment in or out closes the difference', () => {
        const d = deposit({ grossCents: 25000 });
        const items = [gift({ grossCents: 25500 }), Core.adjustmentRow(d, { cents: -500, lineId: 'l6100', note: 'Counted a $5 bill twice' })];
        assert.strictEqual(Core.differenceCents(d, items), 0);
        const s = Core.settle(d, items);
        assert.strictEqual(s.status, 'explained');
        assert.strictEqual(s.giftCount, 1);
        assert.strictEqual(s.adjustmentCount, 1);
        assert.strictEqual(Core.words(s), 'Explained · 1 gift, 1 adjustment');
    });

    test('Explained words count the gifts', () => {
        const d = deposit({ grossCents: 30000 });
        const s = Core.settle(d, [gift({ grossCents: 10000 }), gift({ grossCents: 20000 })]);
        assert.strictEqual(Core.words(s), 'Explained · 2 gifts');
    });
});

describe('the split by budget line', () => {
    test('an explained deposit splits into one amount per budget line, net of any adjustment', () => {
        const d = deposit({ grossCents: 70000 });
        const items = [
            gift({ grossCents: 20000, lineId: 'l6100' }), gift({ grossCents: 30000, lineId: 'l6100' }),
            gift({ grossCents: 20500, lineId: 'l6290' }),
            Core.adjustmentRow(d, { cents: -500, lineId: 'l6290', note: 'Bank kept $5' }),
        ];
        assert.deepStrictEqual(Core.settle(d, items).split, [
            { lineId: 'l6100', cents: 50000 }, { lineId: 'l6290', cents: 20000 },
        ]);
    });

    test('there is no split until it is explained, or while a gift has no line', () => {
        const d = deposit({ grossCents: 30000 });
        assert.strictEqual(Core.settle(d, [gift({ grossCents: 10000 })]).split, null);
        assert.strictEqual(Core.settle(d, [gift({ grossCents: 10000 }), gift({ grossCents: 20000, lineId: null })]).split, null);
    });
});

describe('what may be linked', () => {
    test('a check or cash gift not yet in a deposit', () => {
        assert.strictEqual(Core.canLink(gift({})), true);
        assert.strictEqual(Core.canLink(gift({ source: 'cash' })), true);
    });
    test('not one already in a deposit, imported, money out, or from QuickBooks', () => {
        assert.strictEqual(Core.canLink(gift({ depositId: 'qb_Deposit_9' })), false);
        assert.strictEqual(Core.canLink(gift({ imported: true })), false);
        assert.strictEqual(Core.canLink(gift({ direction: 'out' })), false);
        assert.strictEqual(Core.canLink(gift({ source: 'quickbooks', kind: 'spending' })), false);
        assert.strictEqual(Core.canLink(deposit({})), false);
    });
});

describe('suggestions', () => {
    test('three undeposited items that add up to the deposit are suggested', () => {
        const a = gift({ grossCents: 20000, receivedDate: '2027-01-10' });
        const b = gift({ grossCents: 50000, receivedDate: '2027-01-10' });
        const c = gift({ source: 'cash', grossCents: 6000, receivedDate: '2027-01-10' });
        const noise = [gift({ grossCents: 4500, receivedDate: '2027-01-03' }), gift({ grossCents: 12000, receivedDate: '2027-01-03' })];
        const got = Core.suggest({ date: '2027-01-12', cents: 76000 }, [a, noise[0], b, noise[1], c]);
        assert.ok(got.length >= 1);
        assert.deepStrictEqual(got[0].ids.slice().sort(), [a.id, b.id, c.id].sort());
        assert.strictEqual(got[0].cents, 76000);
    });

    test('every suggestion adds up exactly', () => {
        const items = [3000, 5000, 7000, 2000, 8000, 10000].map((c) => gift({ grossCents: c }));
        const byId = new Map(items.map((g) => [g.id, g]));
        for (const s of Core.suggest({ date: '2027-01-12', cents: 15000 }, items)) {
            assert.strictEqual(s.ids.reduce((t, id) => t + /** @type {*} */ (byId.get(id)).netCents, 0), 15000);
        }
    });

    test('items received in the ten days before the deposit come first', () => {
        const old = gift({ grossCents: 25000, receivedDate: '2026-12-01' });
        const recent = gift({ grossCents: 25000, receivedDate: '2027-01-05' });
        const got = Core.suggest({ date: '2027-01-12', cents: 25000 }, [old, recent]);
        assert.deepStrictEqual(got[0].ids, [recent.id]);
        assert.strictEqual(got[0].inWindow, true);
    });

    test('then fewer items', () => {
        const one = gift({ grossCents: 30000, receivedDate: '2027-01-10' });
        const two = [gift({ grossCents: 10000, receivedDate: '2027-01-10' }), gift({ grossCents: 20000, receivedDate: '2027-01-10' })];
        const got = Core.suggest({ date: '2027-01-12', cents: 30000 }, two.concat([one]));
        assert.deepStrictEqual(got[0].ids, [one.id]);
        assert.strictEqual(got[1].ids.length, 2);
    });

    test('then older items, which have waited longest', () => {
        const newer = gift({ grossCents: 25000, receivedDate: '2027-01-10' });
        const older = gift({ grossCents: 25000, receivedDate: '2027-01-04' });
        const got = Core.suggest({ date: '2027-01-12', cents: 25000 }, [newer, older]);
        assert.deepStrictEqual(got[0].ids, [older.id]);
    });

    test('nothing received after the deposit, and nothing already linked, is suggested', () => {
        const later = gift({ grossCents: 25000, receivedDate: '2027-01-13' });
        const linked = gift({ grossCents: 25000, depositId: 'qb_Deposit_7' });
        assert.deepStrictEqual(Core.suggest({ date: '2027-01-12', cents: 25000 }, [later, linked]), []);
    });

    test('no set adds up: no suggestion, and one cent off is no match', () => {
        const items = [gift({ grossCents: 10000 }), gift({ grossCents: 14999 })];
        assert.deepStrictEqual(Core.suggest({ date: '2027-01-12', cents: 25000 }, items), []);
        assert.deepStrictEqual(Core.suggest({ date: '2027-01-12', cents: 0 }, items), []);
        assert.deepStrictEqual(Core.suggest({ date: '2027-01-12', cents: -100 }, items), []);
    });

    test('at most three suggestions', () => {
        const items = Array.from({ length: 12 }, (_, i) => gift({ grossCents: 1000 * (i + 1) }));
        assert.ok(Core.suggest({ date: '2027-01-12', cents: 15000 }, items).length <= 3);
    });

    test('many candidates and no answer: the search stays bounded', () => {
        // Odd amounts that never reach an even target: a full search would
        // look at 2^300 sets.
        const items = Array.from({ length: 300 }, (_, i) => gift({ grossCents: 2 * (i % 97) + 101, receivedDate: '2027-01-0' + (1 + (i % 9)) }));
        const started = Date.now();
        const got = Core.suggest({ date: '2027-01-12', cents: 999999 }, items);
        assert.ok(Date.now() - started < 1000, 'took ' + (Date.now() - started) + 'ms');
        assert.ok(Array.isArray(got));
    });

    test('many look-alike cash gifts still find a match quickly', () => {
        const items = Array.from({ length: 200 }, () => gift({ source: 'cash', grossCents: 2000 }));
        const started = Date.now();
        const got = Core.suggest({ date: '2027-01-12', cents: 10000 }, items);
        assert.ok(Date.now() - started < 1000);
        assert.strictEqual(got[0].ids.length, 5);
    });
});

describe('matches for the Undeposited list', () => {
    test('each deposit that waits gets its best set, and no item is offered twice', () => {
        const ben = gift({ who: 'Ben Cole', grossCents: 25000, receivedDate: '2027-01-03' });
        const cash = gift({ source: 'cash', grossCents: 25000, receivedDate: '2027-01-10' });
        const d6 = deposit({ id: 'qb_Deposit_6', date: '2027-01-06', grossCents: 25000, status: 'unexplained', differenceCents: 25000 });
        const d12 = deposit({ id: 'qb_Deposit_12', date: '2027-01-12', grossCents: 25000, status: 'unexplained', differenceCents: 25000 });
        const got = Core.matches([d12, d6], [ben, cash]);
        assert.deepStrictEqual(got.map((m) => [m.depositId, m.ids]), [['qb_Deposit_6', [ben.id]], ['qb_Deposit_12', [cash.id]]]);
    });

    test('a part-linked deposit is matched on what it still lacks; explained and over ones are not', () => {
        const g = gift({ grossCents: 5000 });
        const part = deposit({ id: 'd1', grossCents: 30000, status: 'unexplained', differenceCents: 5000 });
        const done = deposit({ id: 'd2', grossCents: 5000, status: 'explained', differenceCents: 0 });
        const over = deposit({ id: 'd3', grossCents: 5000, status: 'unexplained', differenceCents: -5000 });
        assert.deepStrictEqual(Core.matches([part, done, over], [g]).map((m) => m.depositId), ['d1']);
    });

    test('a deposit never settled waits for its whole amount', () => {
        const g = gift({ grossCents: 5000 });
        assert.deepStrictEqual(Core.matches([deposit({ id: 'd9', grossCents: 5000 })], [g]).map((m) => m.ids), [[g.id]]);
    });
});

describe('an Adjustment', () => {
    const d = deposit({ grossCents: 25000 });

    test('needs an amount, a line and a note', () => {
        assert.deepStrictEqual(Core.adjustmentErrors({ cents: 100, lineId: 'l6100', note: 'Bank error' }), []);
        assert.deepStrictEqual(Core.adjustmentErrors({ cents: 0, lineId: 'l6100', note: 'x' }), ['adjust-amount']);
        assert.deepStrictEqual(Core.adjustmentErrors({ cents: 1.5, lineId: 'l6100', note: 'x' }), ['adjust-amount']);
        assert.deepStrictEqual(Core.adjustmentErrors({ cents: 100, lineId: null, note: 'x' }), ['adjust-line']);
        assert.deepStrictEqual(Core.adjustmentErrors({ cents: 100, lineId: 'l6100', note: '  ' }), ['adjust-note']);
    });

    test('is a Ledger row on the deposit, dated with it, money in or out by its sign', () => {
        const up = Core.adjustmentRow(d, { cents: 1, lineId: 'l6100', note: ' Bank rounded ' });
        assert.strictEqual(up.kind, 'adjustment');
        assert.strictEqual(up.source, 'adjustment');
        assert.strictEqual(up.direction, 'in');
        assert.strictEqual(up.grossCents, 1);
        assert.strictEqual(up.netCents, 1);
        assert.strictEqual(up.depositId, d.id);
        assert.strictEqual(up.date, d.date);
        assert.strictEqual(up.note, 'Bank rounded');
        assert.strictEqual(up.lineSource, 'person');
        const down = Core.adjustmentRow(d, { cents: -250, lineId: 'l6100', note: 'Miscount' });
        assert.strictEqual(down.direction, 'out');
        assert.strictEqual(down.grossCents, 250);
        assert.strictEqual(Core.contribution(down), -250);
    });
});
