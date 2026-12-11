// A made-up QuickBooks Online company, shaped like the API's answers (MOS-28).
//
// Every name and amount here is invented. The repo is public: nothing from a
// real church's books may appear in a fixture.

'use strict';

/** The church's chart of accounts, as `select * from Account` answers it. */
const ACCOUNTS = [
    // Account numbers turned on: AcctNum carries the number.
    {Id: '10', Name: 'Venue Lease', AcctNum: '2110', AccountType: 'Expense', Classification: 'Expense', Active: true},
    {Id: '11', Name: 'Office Supplies', AcctNum: '3120', AccountType: 'Expense', Classification: 'Expense', Active: true},
    // Numbers off: the number leads the name.
    {Id: '12', Name: '3210 Missions Support', AccountType: 'Expense', Classification: 'Expense', Active: true},
    // A number no budget line has.
    {Id: '13', Name: 'Bank Charges', AcctNum: '3999', AccountType: 'Expense', Classification: 'Expense', Active: true},
    // No number at all.
    {Id: '14', Name: 'Miscellaneous', AccountType: 'Expense', Classification: 'Expense', Active: true},
    {Id: '15', Name: 'Facilities', AcctNum: '2000', AccountType: 'Expense', Classification: 'Expense', Active: true},
    {Id: '20', Name: 'Checking', AcctNum: '1010', AccountType: 'Bank', Classification: 'Asset', Active: true},
    {Id: '21', Name: 'Church Card', AccountType: 'Credit Card', Classification: 'Liability', Active: true},
    {Id: '30', Name: 'Membership Giving', AcctNum: '6100', AccountType: 'Income', Classification: 'Revenue', Active: true},
    {Id: '31', Name: 'Undeposited Funds', AccountType: 'Other Current Asset', Classification: 'Asset', Active: true},
];

/** The church's budget lines in Mosaic Manager (finance_lines). */
const LINES = [
    {id: 'l2000', number: 2000, name: 'Facilities', parentId: null, kind: 'spending', retired: false},
    {id: 'l2110', number: 2110, name: 'Venue Lease', parentId: 'l2000', kind: 'spending', retired: false},
    {id: 'l3000', number: 3000, name: 'Ministry', parentId: null, kind: 'spending', retired: false},
    {id: 'l3120', number: 3120, name: 'Office Supplies', parentId: 'l3000', kind: 'spending', retired: false},
    {id: 'l3210', number: 3210, name: 'Missions Support', parentId: 'l3000', kind: 'spending', retired: false},
    {id: 'l3300', number: 3300, name: 'Old Retreat', parentId: 'l3000', kind: 'spending', retired: true},
    {id: 'l6100', number: 6100, name: 'Membership Giving', parentId: null, kind: 'revenue', retired: false},
];

/** One charge on one line, paid by card. */
const PURCHASE_ONE = {
    Id: '101', SyncToken: '0', TxnDate: '2027-02-03', PaymentType: 'CreditCard', Credit: false,
    AccountRef: {value: '21', name: 'Church Card'},
    EntityRef: {value: '501', name: 'Paper Planet', type: 'Vendor'},
    PrivateNote: 'Printer paper', TotalAmt: 48.17,
    Line: [{
        Id: '1', Amount: 48.17, DetailType: 'AccountBasedExpenseLineDetail', Description: 'Paper, toner',
        AccountBasedExpenseLineDetail: {AccountRef: {value: '11', name: 'Office Supplies'}},
    }],
    MetaData: {CreateTime: '2027-02-04T10:00:00-06:00', LastUpdatedTime: '2027-02-04T10:00:00-06:00'},
};

/** One bill, three lines: split across budget lines, one unmatched. */
const BILL_SPLIT = {
    Id: '202', SyncToken: '3', TxnDate: '2027-02-10',
    VendorRef: {value: '502', name: 'Northside Hall LLC'},
    TotalAmt: 1525.5,
    Line: [
        {Id: '1', Amount: 1400, DetailType: 'AccountBasedExpenseLineDetail', Description: 'February rent',
            AccountBasedExpenseLineDetail: {AccountRef: {value: '10', name: 'Venue Lease'}}},
        {Id: '2', Amount: 100.5, DetailType: 'AccountBasedExpenseLineDetail',
            AccountBasedExpenseLineDetail: {AccountRef: {value: '12', name: '3210 Missions Support'}}},
        {Id: '3', Amount: 25, DetailType: 'AccountBasedExpenseLineDetail', Description: 'Late fee',
            AccountBasedExpenseLineDetail: {AccountRef: {value: '13', name: 'Bank Charges'}}},
    ],
};

/** A card refund: money back onto the card. */
const PURCHASE_REFUND = {
    Id: '103', SyncToken: '0', TxnDate: '2027-02-12', PaymentType: 'CreditCard', Credit: true,
    AccountRef: {value: '21', name: 'Church Card'},
    EntityRef: {value: '501', name: 'Paper Planet', type: 'Vendor'},
    TotalAmt: 12,
    Line: [{Id: '1', Amount: 12, DetailType: 'AccountBasedExpenseLineDetail',
        AccountBasedExpenseLineDetail: {AccountRef: {value: '11', name: 'Office Supplies'}}}],
};

/** A charge whose line comes from a product, not an account. */
const PURCHASE_ITEM = {
    Id: '104', SyncToken: '0', TxnDate: '2027-02-14', PaymentType: 'Check',
    AccountRef: {value: '20', name: 'Checking'},
    EntityRef: {value: '503', name: 'Hymnal House', type: 'Vendor'},
    TotalAmt: 60,
    Line: [{Id: '1', Amount: 60, DetailType: 'ItemBasedExpenseLineDetail',
        ItemBasedExpenseLineDetail: {ItemRef: {value: '7', name: 'Hymnals'}, Qty: 3, UnitPrice: 20}}],
};

/** One bank deposit of two lines. */
const DEPOSIT = {
    Id: '301', SyncToken: '0', TxnDate: '2027-02-08', TotalAmt: 845.25,
    DepositToAccountRef: {value: '20', name: 'Checking'},
    PrivateNote: 'Sunday deposit',
    Line: [
        {Id: '1', Amount: 800, DetailType: 'DepositLineDetail',
            DepositLineDetail: {AccountRef: {value: '30', name: 'Membership Giving'}, Entity: {value: '9', name: 'A. Giver', type: 'Customer'}}},
        {Id: '2', Amount: 45.25, LinkedTxn: [{TxnId: '88', TxnType: 'Payment'}]},
    ],
};

/** A bookkeeper's journal entry: one expense line, one bank line. */
const JOURNAL = {
    Id: '401', SyncToken: '0', TxnDate: '2027-02-20',
    Line: [
        {Id: '0', Amount: 30, DetailType: 'JournalEntryLineDetail', Description: 'Reclass supplies',
            JournalEntryLineDetail: {PostingType: 'Debit', AccountRef: {value: '11', name: 'Office Supplies'}}},
        {Id: '1', Amount: 30, DetailType: 'JournalEntryLineDetail',
            JournalEntryLineDetail: {PostingType: 'Credit', AccountRef: {value: '20', name: 'Checking'}}},
    ],
};

module.exports = {ACCOUNTS, LINES, PURCHASE_ONE, BILL_SPLIT, PURCHASE_REFUND, PURCHASE_ITEM, DEPOSIT, JOURNAL};
