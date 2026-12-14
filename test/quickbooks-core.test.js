const {test} = require('node:test');
const assert = require('node:assert/strict');

// MOS-28 — what a QuickBooks transaction becomes in the Ledger, decided by a
// pure core. The fixtures are QuickBooks' own answer shapes for a made-up
// church (test/fixtures/quickbooks-company.js).

const Q = require('../public/quickbooks-core.js');
const F = require('./fixtures/quickbooks-company.js');

const ctx = () => ({accounts: Q.accountIndex(F.ACCOUNTS), lines: F.LINES});
const byId = (/** @type {Array<{id: string, row: *}>} */ rows) =>
    Object.fromEntries(rows.map((r) => [r.id, r.row]));

test('an account number comes from AcctNum, else from the start of the name', () => {
    assert.equal(Q.accountNumber({Name: 'Venue Lease', AcctNum: '2110'}), 2110);
    assert.equal(Q.accountNumber({Name: '3210 Missions Support'}), 3210);
    assert.equal(Q.accountNumber({Name: '3210-Missions'}), 3210);
    assert.equal(Q.accountNumber({Name: 'Miscellaneous'}), null);
    assert.equal(Q.accountNumber({Name: 'Staff:Salaries', AcctNum: ''}), null);
});

test('a charge on one line becomes one spending row on the line with the same number', () => {
    const rows = Q.rowsFor('Purchase', F.PURCHASE_ONE, ctx());
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, 'qb_Purchase_101_1');
    assert.deepEqual(rows[0].row, {
        date: '2027-02-03',
        direction: 'out',
        source: 'quickbooks',
        kind: 'spending',
        giverId: null,
        who: 'Paper Planet',
        memo: 'Paper, toner',
        lineId: 'l3120',
        fundId: 'general',
        grossCents: 4817,
        feeCents: 0,
        netCents: 4817,
        needsLook: false,
        lineReason: 'QuickBooks account 3120 Office Supplies',
        lineByHand: false,
        lineSource: 'account',
        lineConfidence: null,
        linePast: null,
        qbTxn: 'Purchase:101',
        quickbooks: {
            entity: 'Purchase', id: '101', lineId: '1',
            accountId: '11', accountNumber: 3120, accountName: 'Office Supplies',
        },
    });
});

test('a split bill becomes one row per line, and an unmatched line needs a look', () => {
    const rows = byId(Q.rowsFor('Bill', F.BILL_SPLIT, ctx()));
    assert.deepEqual(Object.keys(rows), ['qb_Bill_202_1', 'qb_Bill_202_2', 'qb_Bill_202_3']);
    assert.equal(rows.qb_Bill_202_1.lineId, 'l2110');
    assert.equal(rows.qb_Bill_202_1.grossCents, 140000);
    assert.equal(rows.qb_Bill_202_1.who, 'Northside Hall LLC');
    assert.equal(rows.qb_Bill_202_2.lineId, 'l3210');
    assert.equal(rows.qb_Bill_202_2.grossCents, 10050);
    assert.equal(rows.qb_Bill_202_2.memo, '');
    assert.equal(rows.qb_Bill_202_3.lineId, null);
    assert.equal(rows.qb_Bill_202_3.needsLook, true);
    assert.equal(rows.qb_Bill_202_3.lineReason, 'No budget line is numbered 3999 (QuickBooks account Bank Charges)');
    const total = Object.values(rows).reduce((s, r) => s + r.grossCents, 0);
    assert.equal(total, 152550);
});

test('an account with no number, a parent line or a retired line needs a look', () => {
    const accounts = Q.accountIndex([...F.ACCOUNTS,
        {Id: '16', Name: 'Old Retreat', AcctNum: '3300', Classification: 'Expense'}]);
    const line = (/** @type {string} */ id, /** @type {string} */ name) => ({
        Id: '1', Amount: 1, DetailType: 'AccountBasedExpenseLineDetail',
        AccountBasedExpenseLineDetail: {AccountRef: {value: id, name}},
    });
    const charge = (/** @type {*} */ l) => Q.rowsFor('Purchase',
        {Id: '9', TxnDate: '2027-03-01', Line: [l]}, {accounts, lines: F.LINES})[0].row;
    assert.equal(charge(line('14', 'Miscellaneous')).lineReason, 'QuickBooks account Miscellaneous has no number');
    assert.equal(charge(line('15', 'Facilities')).lineReason, 'Budget line 2000 Facilities has lines under it');
    assert.equal(charge(line('16', 'Old Retreat')).lineReason, 'Budget line 3300 Old Retreat is retired');
    for (const id of ['14', '15', '16']) {
        assert.equal(charge(line(id, '')).needsLook, true);
        assert.equal(charge(line(id, '')).lineId, null);
    }
});

test('a card refund is money in on the same line', () => {
    const [{row}] = Q.rowsFor('Purchase', F.PURCHASE_REFUND, ctx());
    assert.equal(row.direction, 'in');
    assert.equal(row.kind, 'spending');
    assert.equal(row.lineId, 'l3120');
    assert.equal(row.grossCents, 1200);
});

test('a line priced from a product needs a look', () => {
    const [{row}] = Q.rowsFor('Purchase', F.PURCHASE_ITEM, ctx());
    assert.equal(row.needsLook, true);
    assert.equal(row.lineId, null);
    assert.equal(row.lineReason, 'This QuickBooks line is a product (Hymnals), not an account');
    assert.equal(row.memo, 'Hymnals');
});

test('a bank deposit is one deposit row with its lines kept for matching', () => {
    const rows = Q.rowsFor('Deposit', F.DEPOSIT, ctx());
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, 'qb_Deposit_301');
    const row = rows[0].row;
    assert.equal(row.kind, 'deposit');
    assert.equal(row.direction, 'in');
    assert.equal(row.grossCents, 84525);
    assert.equal(row.lineId, null);
    assert.equal(row.needsLook, false);
    assert.equal(row.who, 'Checking');
    assert.equal(row.memo, 'Sunday deposit');
    assert.deepEqual(row.quickbooks, {
        entity: 'Deposit', id: '301', bankAccountId: '20', bankAccountName: 'Checking',
        lines: [
            {cents: 80000, accountNumber: 6100, accountName: 'Membership Giving', who: 'A. Giver', linked: []},
            {cents: 4525, accountNumber: null, accountName: '', who: '', linked: [{type: 'Payment', id: '88'}]},
        ],
    });
});

test('a journal entry brings in only its expense lines, debit out and credit in', () => {
    const rows = Q.rowsFor('JournalEntry', F.JOURNAL, ctx());
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, 'qb_JournalEntry_401_0');
    assert.equal(rows[0].row.direction, 'out');
    assert.equal(rows[0].row.lineId, 'l3120');
    assert.equal(rows[0].row.memo, 'Reclass supplies');
});

test('cents are whole and never drift from floating point', () => {
    assert.equal(Q.cents(0.1 + 0.2), 30);
    assert.equal(Q.cents(1525.5), 152550);
    assert.equal(Q.cents(108.09), 10809);
});

// ── Merging a sync into what is already there ───────────────────────────────

const incoming = () => Q.rowsFor('Purchase', F.PURCHASE_ONE, ctx())[0].row;

test('a new row is written; the same row again changes nothing', () => {
    const first = Q.mergeRow(null, incoming());
    assert.equal(first.changed, true);
    const again = Q.mergeRow(first.row, incoming());
    assert.equal(again.changed, false);
});

test('an edit in QuickBooks updates the row and keeps what Mosaic Manager owns', () => {
    const existing = Object.assign(incoming(), {fundId: 'missions', depositId: null, createdAt: 'then'});
    const edited = Object.assign(incoming(), {grossCents: 5000, netCents: 5000, memo: 'Paper only'});
    const {row, changed} = Q.mergeRow(existing, edited);
    assert.equal(changed, true);
    assert.equal(row.grossCents, 5000);
    assert.equal(row.memo, 'Paper only');
    assert.equal(row.fundId, 'missions');
    assert.equal(row.createdAt, 'then');
});

test('a person\'s line waiting to be saved to QuickBooks is not undone by a sync', () => {
    const existing = Object.assign(incoming(), {
        lineId: 'l3210', lineByHand: true, lineReason: 'Changed by hand', needsLook: false,
        writeBack: {state: 'failed', message: 'QuickBooks did not answer'},
    });
    const {row} = Q.mergeRow(existing, incoming());
    assert.equal(row.lineId, 'l3210');
    assert.equal(row.lineByHand, true);
    assert.equal(row.writeBack.state, 'failed');
});

test('once saved, QuickBooks agrees and the person\'s line stays', () => {
    const existing = Object.assign(incoming(), {
        lineId: 'l3120', lineByHand: true, lineReason: 'Changed by hand',
        writeBack: {state: 'saved', lineId: 'l3120'},
    });
    const {row, changed} = Q.mergeRow(existing, incoming());
    assert.equal(changed, false);
    assert.equal(row.lineByHand, true);
});

test('a later change made in QuickBooks wins over an earlier saved one', () => {
    const existing = Object.assign(incoming(), {
        lineId: 'l3210', lineByHand: true, writeBack: {state: 'saved', lineId: 'l3210'},
    });
    const {row} = Q.mergeRow(existing, incoming());
    assert.equal(row.lineId, 'l3120');
    assert.equal(row.lineByHand, false);
    assert.equal(row.writeBack, null);
});

test('a second pick, made after an earlier one was saved, still waits for QuickBooks', () => {
    // l2110 was saved to QuickBooks; the person has since picked l3210.
    const existing = Object.assign(incoming(), {
        lineId: 'l3210', lineByHand: true, writeBack: {state: 'saved', lineId: 'l2110'},
    });
    const {row} = Q.mergeRow(existing, incoming());
    assert.equal(row.lineId, 'l3210');
    assert.equal(row.lineByHand, true);
});

test('a charge re-coded in QuickBooks while its write-back failed takes QuickBooks\' account', () => {
    const existing = Object.assign(incoming(), {
        lineId: 'l3210', lineByHand: true, writeBack: {state: 'failed', message: 'x'},
    });
    const recoded = Object.assign(incoming(), {
        quickbooks: Object.assign({}, incoming().quickbooks, {accountId: '12'}),
    });
    const {row} = Q.mergeRow(existing, recoded);
    assert.equal(row.lineByHand, false);
    assert.equal(row.writeBack, null);
});

test('a row that needed a look is placed once its budget line exists', () => {
    const row = Object.assign(incoming(), {lineId: null, needsLook: true, lineReason: 'No budget line is numbered 3120'});
    const lines = F.LINES;
    const placed = Q.placeAgain(row, lines);
    assert.equal(placed && placed.lineId, 'l3120');
    assert.equal(placed && placed.needsLook, false);
    // Already right, a person's pick, or a deposit: nothing to do.
    assert.equal(Q.placeAgain(incoming(), lines), null);
    assert.equal(Q.placeAgain(Object.assign({}, row, {lineByHand: true}), lines), null);
    const deposit = Q.rowsFor('Deposit', F.DEPOSIT, ctx())[0].row;
    assert.equal(Q.placeAgain(deposit, lines), null);
    // A line retired since: the row needs a look again.
    const retired = lines.map((l) => (l.id === 'l3120' ? Object.assign({}, l, {retired: true}) : l));
    const again = Q.placeAgain(incoming(), retired);
    assert.equal(again && again.needsLook, true);
});

test('a transaction that lost a line, or was deleted, takes its rows away', () => {
    const plan = Q.planTxn(
        ['qb_Bill_202_1', 'qb_Bill_202_2', 'qb_Bill_202_3'],
        Q.rowsFor('Bill', Object.assign({}, F.BILL_SPLIT, {Line: F.BILL_SPLIT.Line.slice(0, 2)}), ctx()),
    );
    assert.deepEqual(plan.remove, ['qb_Bill_202_3']);
    assert.deepEqual(plan.upsert.map((r) => r.id), ['qb_Bill_202_1', 'qb_Bill_202_2']);

    const gone = Q.planTxn(['qb_Purchase_101_1'], []);
    assert.deepEqual(gone.remove, ['qb_Purchase_101_1']);
});

test('a deleted deposit that gifts point at is flagged, not removed', () => {
    const existing = Q.rowsFor('Deposit', F.DEPOSIT, ctx())[0].row;
    assert.deepEqual(Q.deletedDeposit(existing, true), {
        needsLook: true,
        lineReason: 'Deleted in QuickBooks. Unlink its gifts, then delete it.',
        quickbooks: Object.assign({}, existing.quickbooks, {deleted: true}),
    });
    assert.equal(Q.deletedDeposit(existing, false), null);
});

// ── Posted through ──────────────────────────────────────────────────────────

test('spending is posted through the latest charge date, never past today', () => {
    assert.equal(Q.postedThrough(['2027-02-03', '2027-02-10', '2027-01-30'], '2027-03-01'), '2027-02-10');
    assert.equal(Q.postedThrough(['2027-02-03', '2027-04-01'], '2027-03-01'), '2027-02-03');
    assert.equal(Q.postedThrough([], '2027-03-01'), null);
});

// ── How the next sync reads ─────────────────────────────────────────────────

test('a sync reads changes since the last one, or everything when that is too old', () => {
    const now = new Date('2027-03-01T09:00:00Z');
    assert.deepEqual(Q.syncPlan(null, '2027-01-01', now), {mode: 'full', since: '2027-01-01'});
    assert.deepEqual(Q.syncPlan('2027-02-28T09:00:00.000Z', '2027-01-01', now),
        {mode: 'changes', changedSince: '2027-02-28T08:55:00.000Z'});
    assert.deepEqual(Q.syncPlan('2027-01-15T09:00:00.000Z', '2027-01-01', now), {mode: 'full', since: '2027-01-01'});
});

// ── Writing a budget line back ──────────────────────────────────────────────

test('writing back changes one line\'s account and keeps the rest of the transaction', () => {
    const body = Q.writeBackBody(F.BILL_SPLIT, '2', Q.accountIndex(F.ACCOUNTS), 2110);
    assert.equal(body.Line[1].AccountBasedExpenseLineDetail.AccountRef.value, '10');
    assert.equal(body.Line[1].AccountBasedExpenseLineDetail.AccountRef.name, 'Venue Lease');
    assert.equal(body.Line[0].AccountBasedExpenseLineDetail.AccountRef.value, '10');
    assert.equal(body.Line[2].AccountBasedExpenseLineDetail.AccountRef.value, '13');
    assert.equal(body.SyncToken, '3');
    assert.equal(body.Line.length, 3);
    assert.equal(F.BILL_SPLIT.Line[1].AccountBasedExpenseLineDetail.AccountRef.value, '12', 'the read is not changed');
});

test('writing back is refused in plain words when it can\'t be done', () => {
    const accounts = Q.accountIndex(F.ACCOUNTS);
    assert.throws(() => Q.writeBackBody(F.BILL_SPLIT, '2', accounts, 4444),
        {message: 'QuickBooks has no account numbered 4444. Add it there, or pick another line.'});
    assert.throws(() => Q.writeBackBody(F.PURCHASE_ITEM, '1', accounts, 2110),
        {message: 'This QuickBooks line is a product, so its account is set in QuickBooks.'});
    assert.throws(() => Q.writeBackBody(F.BILL_SPLIT, '9', accounts, 2110),
        {message: 'That line is no longer in QuickBooks. Refresh and try again.'});
});

test('only a spending row whose line a person changed is written back', () => {
    const before = incoming();
    const after = Object.assign(incoming(), {lineId: 'l3210', lineByHand: true});
    assert.equal(Q.needsWriteBack(before, after), true);
    assert.equal(Q.needsWriteBack(before, Object.assign(incoming(), {lineId: 'l3210'})), false, 'a sync moved it');
    assert.equal(Q.needsWriteBack(before, Object.assign(incoming(), {fundId: 'x', lineByHand: true})), false);
    assert.equal(Q.needsWriteBack(null, after), false);
    const deposit = Q.rowsFor('Deposit', F.DEPOSIT, ctx())[0].row;
    assert.equal(Q.needsWriteBack(deposit, Object.assign({}, deposit, {lineId: 'l6100', lineByHand: true})), false);
});

// ── Lines the categorizer filed (MOS-32) ─────────────────────────────────────

test('a needs-a-look charge says it has no line source; a matched one says account', () => {
    const rows = byId(Q.rowsFor('Bill', F.BILL_SPLIT, ctx()));
    assert.equal(rows.qb_Bill_202_1.lineSource, 'account');
    assert.equal(rows.qb_Bill_202_3.lineSource, null);
});

test('a line the categorizer filed waits for QuickBooks like a person\'s pick', () => {
    const unmatched = byId(Q.rowsFor('Bill', F.BILL_SPLIT, ctx())).qb_Bill_202_3;
    const filed = Object.assign({}, unmatched, {
        lineId: 'l3120', needsLook: false, lineSource: 'habit', linePast: 4,
        lineReason: 'The last 4 charges from Northside Hall went to 3120 Office Supplies',
    });
    const {row} = Q.mergeRow(filed, unmatched);
    assert.equal(row.lineId, 'l3120');
    assert.equal(row.lineSource, 'habit');
    assert.equal(Q.placeAgain(filed, F.LINES), null);
    // Saved, QuickBooks now agrees: the label stays.
    const saved = Object.assign({}, filed, {writeBack: {state: 'saved', lineId: 'l3120'}});
    const agrees = Object.assign({}, unmatched, {lineId: 'l3120', needsLook: false, lineSource: 'account'});
    const kept = Q.mergeRow(saved, agrees);
    assert.equal(kept.row.lineSource, 'habit');
    assert.equal(kept.row.linePast, 4);
});

test('a line the categorizer filed is written back; a sync placing by account is not', () => {
    const before = byId(Q.rowsFor('Bill', F.BILL_SPLIT, ctx())).qb_Bill_202_3;
    assert.equal(Q.needsWriteBack(before, Object.assign({}, before, {lineId: 'l3120', lineSource: 'jev'})), true);
    assert.equal(Q.needsWriteBack(before, Object.assign({}, before, {lineId: 'l3120', lineSource: 'habit'})), true);
    assert.equal(Q.needsWriteBack(before, Object.assign({}, before, {lineId: 'l3120', lineSource: 'account'})), false);
});

// ── What Finance settings says ──────────────────────────────────────────────

test('the connection is described in plain words', () => {
    assert.deepEqual(Q.connectionView(null), {state: 'none', title: 'QuickBooks is not connected', action: 'connect'});
    assert.deepEqual(Q.connectionView({state: 'connected', companyName: 'Grace Fellowship'}),
        {state: 'connected', title: 'Connected to Grace Fellowship', action: 'disconnect'});
    assert.deepEqual(Q.connectionView({state: 'expired', companyName: 'Grace Fellowship'}), {
        state: 'expired', title: 'Not connected',
        detail: 'QuickBooks ended the connection to Grace Fellowship. Reconnect to keep spending coming in.',
        action: 'reconnect',
    });
    assert.deepEqual(Q.connectionView({state: 'disconnected', companyName: 'Grace Fellowship'}),
        {state: 'none', title: 'QuickBooks is not connected', action: 'connect'});
});

// ── MOS-29: a deposit's split by budget line ────────────────────────────────

/** A deposit Mosaic Manager explained: its split by line, as DepositCore makes it. */
const PLAIN_DEPOSIT = {
    Id: '302', SyncToken: '3', TxnDate: '2027-02-15', TotalAmt: 250,
    DepositToAccountRef: {value: '20', name: 'Checking'},
    Line: [{Id: '1', LineNum: 1, Amount: 250, DetailType: 'DepositLineDetail',
        DepositLineDetail: {AccountRef: {value: '30', name: 'Membership Giving'}}}],
};
const NUMBERS = {l6100: 6100, l6290: 6290};
const ACCOUNTS_WITH_OUTSIDE = () => Q.accountIndex(F.ACCOUNTS.concat([
    {Id: '32', Name: 'Outside Giving', AcctNum: '6290', AccountType: 'Income', Classification: 'Revenue', Active: true},
    // An expense account with the same number never takes a gift.
    {Id: '33', Name: 'Outside Giving Costs', AcctNum: '6290', AccountType: 'Expense', Classification: 'Expense', Active: true},
]));

test('an explained deposit is sent back as one line per budget line, on the income account with that number', () => {
    const body = Q.depositSplitBody(PLAIN_DEPOSIT, [{lineId: 'l6100', cents: 20000}, {lineId: 'l6290', cents: 5000}], ACCOUNTS_WITH_OUTSIDE(), NUMBERS);
    assert.equal(body.Id, '302');
    assert.equal(body.SyncToken, '3');
    assert.equal(body.sparse, false);
    assert.deepEqual(body.DepositToAccountRef, {value: '20', name: 'Checking'});
    assert.deepEqual(body.Line, [
        {Amount: 200, DetailType: 'DepositLineDetail', Description: 'Gifts on 6100, from Mosaic Manager',
            DepositLineDetail: {AccountRef: {value: '30', name: 'Membership Giving'}}},
        {Amount: 50, DetailType: 'DepositLineDetail', Description: 'Gifts on 6290, from Mosaic Manager',
            DepositLineDetail: {AccountRef: {value: '32', name: 'Outside Giving'}}},
    ]);
});

test('a deposit split is refused in plain words when it can\'t be done', () => {
    const accounts = ACCOUNTS_WITH_OUTSIDE();
    assert.throws(() => Q.depositSplitBody(PLAIN_DEPOSIT, [{lineId: 'l6100', cents: 24999}], accounts, NUMBERS),
        {message: 'The deposit changed in QuickBooks. Refresh, then check its links.'});
    assert.throws(() => Q.depositSplitBody(PLAIN_DEPOSIT, [{lineId: 'l7000', cents: 25000}], accounts, {l7000: 7000}),
        {message: 'QuickBooks has no account numbered 7000. Add it there, then press Retry.'});
    assert.throws(() => Q.depositSplitBody(F.DEPOSIT, [{lineId: 'l6100', cents: 84525}], accounts, NUMBERS),
        {message: 'This deposit is tied to payments recorded in QuickBooks, so its lines stay as QuickBooks has them.'});
});

test('unlinking puts back the lines the deposit had, without their old ids', () => {
    const changed = Object.assign({}, PLAIN_DEPOSIT, {SyncToken: '4', Line: [{Id: '9', Amount: 250, DetailType: 'DepositLineDetail', DepositLineDetail: {AccountRef: {value: '32', name: 'Outside Giving'}}}]});
    const body = Q.depositRestoreBody(changed, PLAIN_DEPOSIT.Line);
    assert.equal(body.SyncToken, '4');
    assert.deepEqual(body.Line, [{Amount: 250, DetailType: 'DepositLineDetail',
        DepositLineDetail: {AccountRef: {value: '30', name: 'Membership Giving'}}}]);
});

test('a deposit is written back when its split changes, and only then', () => {
    /** @type {*} */
    const before = Object.assign(Q.rowsFor('Deposit', PLAIN_DEPOSIT, ctx())[0].row, {split: null});
    /** @type {*} */
    const explained = Object.assign({}, before, {status: 'explained', split: [{lineId: 'l6100', cents: 25000}]});
    assert.equal(Q.needsDepositWriteBack(before, explained), true);
    assert.equal(Q.needsDepositWriteBack(explained, before), true, 'unlinked: put it back');
    assert.equal(Q.needsDepositWriteBack(explained, Object.assign({}, explained, {writeBack: {state: 'saved'}})), false);
    assert.equal(Q.needsDepositWriteBack(before, Object.assign({}, before, {differenceCents: 100})), false);
    const gone = Object.assign({}, explained, {quickbooks: Object.assign({}, explained.quickbooks, {deleted: true})});
    assert.equal(Q.needsDepositWriteBack(before, gone), false);
    assert.equal(Q.needsDepositWriteBack(null, explained), false);
});

test('a new deposit row starts Not explained; a sync keeps what matching wrote on it', () => {
    const fresh = Q.rowsFor('Deposit', PLAIN_DEPOSIT, ctx())[0].row;
    assert.equal(fresh.status, 'unexplained');
    assert.equal(fresh.differenceCents, 25000);
    assert.equal(fresh.giftCount, 0);
    const stored = Object.assign({}, fresh, {status: 'explained', differenceCents: 0, giftCount: 1,
        split: [{lineId: 'l6100', cents: 25000}], writeBack: {state: 'saved'}, qbOriginalLines: PLAIN_DEPOSIT.Line});
    const again = Q.rowsFor('Deposit', Object.assign({}, PLAIN_DEPOSIT, {SyncToken: '4'}), ctx())[0].row;
    const merged = Q.mergeRow(stored, again);
    assert.equal(merged.row.status, 'explained');
    assert.deepEqual(merged.row.writeBack, {state: 'saved'});
    assert.deepEqual(merged.row.split, [{lineId: 'l6100', cents: 25000}]);
    // One stored before matching existed starts Not explained.
    /** @type {*} */
    const old = Object.assign({}, fresh);
    for (const f of ['status', 'differenceCents', 'giftCount', 'adjustmentCount', 'split']) delete old[f];
    const filled = Q.mergeRow(old, again);
    assert.equal(filled.changed, true);
    assert.equal(filled.row.status, 'unexplained');
    assert.equal(filled.row.differenceCents, 25000);
});
