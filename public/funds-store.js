// Funds Store — the Funds tab's reads and writes (MOS-25).
//
// finance_funds/{id}               name, startingBalanceCents, startDate, closed
// finance_transfers/{id}           from, to, cents, date, note, repeatingId, enteredBy, enteredAt
// finance_repeating_transfers/{id} from, to, cents, note, rule {day, months}, start, end,
//                                  active, writtenThrough (the last date the daily job wrote)
// finance_bank_balances/{id}       cents, asOf, enteredBy, enteredAt — every one ever typed;
//                                  the one with the latest date is what General uses
//
// General's balance is never stored: `general` is a reserved id that names it
// in a transfer's from or to (FundsCore.GENERAL). Transfers a repeating
// transfer makes are written by the daily job (functions/fund-transfers.js),
// never here.
//
// A closed fund stays at zero: it can't be closed while anything dated later
// would refill it, its starting balance can't change, and a transfer touching
// it can't be taken back. Open it again first.
//
// All of it is behind the closed finance door (ADR 0087): only `finance.full`
// comes here. An elder reads balances through the financeTotals function.
//
// Every write is checked by FundsCore first, and a refusal throws an Error
// whose message is written for the treasurer to read.
//
// Loaded as a classic <script> (window.FundsStore) and exported for Node.

(function (global) {
    'use strict';

    const Core = (typeof require === 'function' && typeof module !== 'undefined' && module.exports)
        ? require('./funds-core.js')
        : /** @type {*} */ (global).FundsCore;

    // Looked up when first needed: ledger-core.js loads after this file.
    const ledgerCore = () => ((typeof require === 'function' && typeof module !== 'undefined' && module.exports)
        ? require('./ledger-core.js')
        : /** @type {*} */ (global).LedgerCore);

    const FUNDS = 'finance_funds';
    const TRANSFERS = 'finance_transfers';
    const REPEATING = 'finance_repeating_transfers';
    const BANK = 'finance_bank_balances';

    // FundsCore's shapes, restated (its typedefs live in its own scope).
    /** @typedef {{id: string, name: string, startingBalanceCents: number, startDate: string, closed: boolean}} Fund */
    /** @typedef {{id: string, from: string, to: string, cents: number, date: string, note: string, repeatingId: ?string, enteredBy?: string}} Transfer */
    /** @typedef {{id: string, from: string, to: string, cents: number, note: string, rule: {day: number, months?: ?number[]}, start: string, end: ?string, active: boolean, writtenThrough: ?string}} Repeating */
    /** @typedef {{cents: number, asOf: string, enteredBy?: string, enteredAt?: number}} BankBalance */
    /** @typedef {{funds: Fund[], transfers: Transfer[], repeating: Repeating[], bankBalances: BankBalance[], rows: Array<{fundId: string, date: string, cents: number}>}} FundsData */

    /** @param {string[]} errors @return {never} */
    function refuse(errors) {
        const err = /** @type {Error & {code?: string}} */ (new Error(Core.errorWords(errors[0])));
        err.code = errors[0];
        throw err;
    }

    /** @param {*} snap @return {Array<*>} */
    const rows = (snap) => snap.docs.map((/** @type {*} */ d) => Object.assign({ id: d.id }, d.data()));

    /**
     * @param {*} db Firestore handle
     * @return {Promise<FundsData>}
     */
    async function loadAll(db) {
        // Ledger rows labelled with a fund move its balance too (gifts in,
        // spending out), the same rows financeTotals and the Ledger's cards
        // count. Without them this tab disagreed with both.
        const [funds, transfers, repeating, bank, ledger] = await Promise.all([
            db.collection(FUNDS).get(),
            db.collection(TRANSFERS).get(),
            db.collection(REPEATING).get(),
            db.collection(BANK).get(),
            db.collection('finance_ledger').where('fundId', '!=', Core.GENERAL).get(),
        ]);
        return {
            funds: rows(funds).map((f) => Object.assign(f, { closed: f.closed === true }))
                .sort((a, b) => a.name.localeCompare(b.name)),
            transfers: rows(transfers).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
            repeating: rows(repeating),
            bankBalances: rows(bank).map(({ id, ...b }) => b),
            // What each labelled Ledger row moves its fund by, by the Ledger's
            // own rule (net in, gross out, imported rows count for nothing).
            rows: ledgerCore().fundRows(rows(ledger)),
        };
    }

    // ── Funds ────────────────────────────────────────────────────────────────

    /**
     * Make a fund, or rename one or change its starting balance.
     * @param {*} db
     * @param {Fund[]} funds every stored fund
     * @param {{id?: string, name: *, startingBalanceCents?: number, startDate?: string}} edit
     * @return {Promise<Fund>}
     */
    async function saveFund(db, funds, edit) {
        const errors = Core.fundErrors(edit, funds);
        if (errors.length) refuse(errors);
        const before = funds.find((f) => f.id === edit.id);
        if (before && before.closed) refuse(['fund-closed']);
        const startDate = edit.startDate || (before && before.startDate);
        if (!before && !startDate) refuse(['bad-date']);
        const ref = before ? db.collection(FUNDS).doc(before.id) : db.collection(FUNDS).doc();
        const fund = {
            name: String(edit.name).trim(),
            startingBalanceCents: edit.startingBalanceCents != null ? edit.startingBalanceCents : (before ? before.startingBalanceCents : 0),
            startDate: /** @type {string} */ (startDate),
            closed: before ? before.closed : false,
        };
        await ref.set(fund);
        return Object.assign({ id: ref.id }, fund);
    }

    /**
     * Close a fund that is at zero today, stays at zero after everything
     * dated later, and no repeating transfer uses.
     * @param {*} db
     * @param {FundsData} data
     * @param {string} fundId
     * @param {string} today
     */
    async function closeFund(db, data, fundId, today) {
        const fund = data.funds.find((f) => f.id === fundId);
        const balance = fund ? Core.fundBalance(fund, data, today) : 0;
        const after = fund ? Core.fundBalance(fund, data, Core.END_OF_TIME) : 0;
        const err = Core.closeError(fundId, balance, data.repeating, after);
        if (err) refuse([err]);
        await db.collection(FUNDS).doc(fundId).update({ closed: true });
    }

    /** @param {*} db @param {string} fundId */
    async function reopenFund(db, fundId) {
        if (fundId === Core.GENERAL) refuse(['general-fixed']);
        await db.collection(FUNDS).doc(fundId).update({ closed: false });
    }

    // ── Transfers ────────────────────────────────────────────────────────────

    /**
     * Move money between two funds on a date.
     * @param {*} db
     * @param {Fund[]} funds
     * @param {{from: string, to: string, cents: number, date: string, note?: string}} t
     * @param {string} uid who moved it
     * @return {Promise<Transfer>}
     */
    async function addTransfer(db, funds, t, uid) {
        const errors = Core.transferErrors(t, funds);
        if (errors.length) refuse(errors);
        const ref = db.collection(TRANSFERS).doc();
        const doc = {
            from: t.from, to: t.to, cents: t.cents, date: t.date,
            note: String(t.note || '').trim(), repeatingId: null,
            enteredBy: uid, enteredAt: Date.now(),
        };
        await ref.set(doc);
        return Object.assign({ id: ref.id }, doc);
    }

    /**
     * Take a transfer back. One the daily job wrote stays gone: it
     * writes only dates after the repeating transfer's writtenThrough.
     * Refused when either end is a closed fund, which would leave it non-zero.
     * @param {*} db
     * @param {FundsData} data
     * @param {string} transferId
     */
    async function removeTransfer(db, data, transferId) {
        const t = data.transfers.find((x) => x.id === transferId);
        if (t && data.funds.some((f) => f.closed && (f.id === t.from || f.id === t.to))) refuse(['fund-closed']);
        await db.collection(TRANSFERS).doc(transferId).delete();
    }

    // ── Repeating transfers ──────────────────────────────────────────────────

    /**
     * Start a repeating transfer. The daily job writes each one as it falls due.
     * @param {*} db
     * @param {Fund[]} funds
     * @param {{from: string, to: string, cents: number, rule: {day: number, months?: ?number[]}, start: string, end?: ?string, note?: string}} s
     * @param {string} uid
     * @return {Promise<Repeating>}
     */
    async function startRepeating(db, funds, s, uid) {
        const errors = Core.repeatingErrors(s, funds);
        if (errors.length) refuse(errors);
        const ref = db.collection(REPEATING).doc();
        const doc = {
            from: s.from, to: s.to, cents: s.cents, note: String(s.note || '').trim(),
            rule: { day: s.rule.day, months: s.rule.months && s.rule.months.length < 12 ? s.rule.months.slice().sort((a, b) => a - b) : null },
            start: s.start, end: s.end || null, active: true, writtenThrough: null,
            enteredBy: uid, enteredAt: Date.now(),
        };
        await ref.set(doc);
        return Object.assign({ id: ref.id }, doc);
    }

    /** @param {*} db @param {string} repeatingId */
    async function stopRepeating(db, repeatingId) {
        await db.collection(REPEATING).doc(repeatingId).update({ active: false });
    }

    // ── The bank balance ─────────────────────────────────────────────────────

    /**
     * Record the bank balance on a date. Every entry is kept; General uses
     * the one with the latest date on or before the day asked.
     * @param {*} db
     * @param {{cents: number, asOf: string}} entry
     * @param {string} uid
     * @param {string} today the church's date (FundsCore.churchToday)
     */
    async function setBankBalance(db, entry, uid, today) {
        const errors = Core.bankErrors(entry, today);
        if (errors.length) refuse(errors);
        await db.collection(BANK).add({ cents: entry.cents, asOf: entry.asOf, enteredBy: uid, enteredAt: Date.now() });
    }

    const FundsStore = {
        loadAll,
        saveFund,
        closeFund,
        reopenFund,
        addTransfer,
        removeTransfer,
        startRepeating,
        stopRepeating,
        setBankBalance,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = FundsStore;
    } else {
        /** @type {*} */ (global).FundsStore = FundsStore;
    }
}(typeof window !== 'undefined' ? window : globalThis));
