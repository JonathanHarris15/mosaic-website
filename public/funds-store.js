// Funds Store — the Funds section's reads and writes (MOS-25).
//
// finance_funds/{id}               name, startingBalanceCents, startDate, closed
// finance_transfers/{id}           from, to, cents, date, note, scheduleId, enteredBy, enteredAt
// finance_transfer_schedules/{id}  from, to, cents, note, rule {day, months}, start, end,
//                                  active, writtenThrough (the last date the daily job wrote)
// finance_bank_balances/{id}       cents, asOf, enteredBy, enteredAt — every one ever typed
// finance_settings/main            bankBalance: the one that holds now
//
// General is never stored: `general` is a reserved id that names it in a
// transfer's from or to (FundsCore.GENERAL). Transfers made by a repeating
// schedule are written by the daily job (functions/fund-transfers.js), never here.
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

    const FUNDS = 'finance_funds';
    const TRANSFERS = 'finance_transfers';
    const SCHEDULES = 'finance_transfer_schedules';
    const BANK = 'finance_bank_balances';
    const SETTINGS = 'finance_settings';

    // FundsCore's shapes, restated (its typedefs live in its own scope).
    /** @typedef {{id: string, name: string, startingBalanceCents: number, startDate: string, closed: boolean}} Fund */
    /** @typedef {{id: string, from: string, to: string, cents: number, date: string, note: string, scheduleId: ?string, enteredBy?: string}} Transfer */
    /** @typedef {{id: string, from: string, to: string, cents: number, note: string, rule: {day: number, months?: ?number[]}, start: string, end: ?string, active: boolean, writtenThrough: ?string}} Schedule */
    /** @typedef {{cents: number, asOf: string, enteredBy?: string, enteredAt?: number}} BankBalance */
    /** @typedef {{funds: Fund[], transfers: Transfer[], schedules: Schedule[], bankBalances: BankBalance[]}} FundsData */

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
        const [funds, transfers, schedules, bank] = await Promise.all([
            db.collection(FUNDS).get(),
            db.collection(TRANSFERS).get(),
            db.collection(SCHEDULES).get(),
            db.collection(BANK).get(),
        ]);
        return {
            funds: rows(funds).map((f) => Object.assign(f, { closed: f.closed === true }))
                .sort((a, b) => a.name.localeCompare(b.name)),
            transfers: rows(transfers).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
            schedules: rows(schedules),
            bankBalances: rows(bank).map(({ id, ...b }) => b),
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
     * Close a fund that is at zero today and no repeating transfer uses.
     * @param {*} db
     * @param {FundsData} data
     * @param {string} fundId
     * @param {string} today
     */
    async function closeFund(db, data, fundId, today) {
        const fund = data.funds.find((f) => f.id === fundId);
        const balance = fund ? Core.fundBalance(fund, data, today) : 0;
        const err = Core.closeError(fundId, balance, data.schedules);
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
            note: String(t.note || '').trim(), scheduleId: null,
            enteredBy: uid, enteredAt: Date.now(),
        };
        await ref.set(doc);
        return Object.assign({ id: ref.id }, doc);
    }

    /**
     * Take a transfer back. One a schedule wrote stays gone: the daily job
     * writes only dates after the schedule's writtenThrough.
     * @param {*} db @param {string} transferId
     */
    async function removeTransfer(db, transferId) {
        await db.collection(TRANSFERS).doc(transferId).delete();
    }

    // ── Repeating transfers ──────────────────────────────────────────────────

    /**
     * Start a repeating transfer. The daily job writes each one as it falls due.
     * @param {*} db
     * @param {Fund[]} funds
     * @param {{from: string, to: string, cents: number, rule: {day: number, months?: ?number[]}, start: string, end?: ?string, note?: string}} s
     * @param {string} uid
     * @return {Promise<Schedule>}
     */
    async function saveSchedule(db, funds, s, uid) {
        const errors = Core.scheduleErrors(s, funds);
        if (errors.length) refuse(errors);
        const ref = db.collection(SCHEDULES).doc();
        const doc = {
            from: s.from, to: s.to, cents: s.cents, note: String(s.note || '').trim(),
            rule: { day: s.rule.day, months: s.rule.months && s.rule.months.length < 12 ? s.rule.months.slice().sort((a, b) => a - b) : null },
            start: s.start, end: s.end || null, active: true, writtenThrough: null,
            enteredBy: uid, enteredAt: Date.now(),
        };
        await ref.set(doc);
        return Object.assign({ id: ref.id }, doc);
    }

    /** @param {*} db @param {string} scheduleId */
    async function stopSchedule(db, scheduleId) {
        await db.collection(SCHEDULES).doc(scheduleId).update({ active: false });
    }

    // ── The bank balance ─────────────────────────────────────────────────────

    /**
     * Record the bank balance on a date. Every entry is kept; settings carry
     * the one that holds now (the latest date), which is what General uses.
     * @param {*} db
     * @param {{cents: number, asOf: string}} entry
     * @param {string} uid
     */
    async function setBankBalance(db, entry, uid) {
        if (!Number.isInteger(entry.cents)) refuse(['bad-amount']);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(entry.asOf || ''))) refuse(['bad-date']);
        const doc = { cents: entry.cents, asOf: entry.asOf, enteredBy: uid, enteredAt: Date.now() };
        const settings = db.collection(SETTINGS).doc('main');
        await db.runTransaction(async (/** @type {*} */ tx) => {
            const snap = await tx.get(settings);
            const now = snap.exists ? snap.data().bankBalance : null;
            const latest = Core.latestBankBalance(now ? [now, doc] : [doc], '9999-12-31');
            tx.set(db.collection(BANK).doc(), doc);
            if (latest === doc) tx.set(settings, { bankBalance: doc }, { merge: true });
        });
    }

    const FundsStore = {
        loadAll,
        saveFund,
        closeFund,
        reopenFund,
        addTransfer,
        removeTransfer,
        saveSchedule,
        stopSchedule,
        setBankBalance,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = FundsStore;
    } else {
        /** @type {*} */ (global).FundsStore = FundsStore;
    }
}(typeof window !== 'undefined' ? window : globalThis));
