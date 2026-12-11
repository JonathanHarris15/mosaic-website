// Ledger Store — the Ledger tab's reads and its one door for writes (MOS-27).
//
// finance_ledger/{id}   every movement of money (LedgerCore says what a row
//                       holds). Read here; written only by Cloud Functions.
//
// Reads go straight to the collections, which only `finance.full` may open
// (ADR 0087). The list is read one date range at a time (a month unless the
// treasurer widens it). Beside it, three small reads feed the cards and the
// Undeposited list: rows still waiting for a deposit, rows labelled with a
// fund other than General, and rows that need a look.
//
// Every write goes through the financeEntry function, because a check's line
// depends on Membership Changes the treasurer can't read; linking checks and
// cash to a Bank deposit goes through financeLinkDeposit (MOS-29).
//
// Loaded as a classic <script> (window.LedgerStore) and exported for Node.

(function (global) {
    'use strict';

    /** @param {*} d a document snapshot */
    const withId = (d) => Object.assign({ id: d.id }, d.data());

    /**
     * The rows dated `from` through `to`, both included.
     * @param {*} db Firestore handle
     * @param {string} from YYYY-MM-DD
     * @param {string} to YYYY-MM-DD
     */
    async function loadRange(db, from, to) {
        const snap = await db.collection('finance_ledger').where('date', '>=', from).where('date', '<=', to).get();
        return snap.docs.map(withId);
    }

    /**
     * Everything around the list: lines, funds and what moves them, givers
     * for the picker, the Member gifts line, and the rows the cards and the
     * Undeposited list need whatever range is open.
     * @param {*} db Firestore handle
     */
    async function loadAround(db) {
        const L = db.collection('finance_ledger');
        const [lines, funds, transfers, bank, givers, settings, waiting, fundRows, look, deposits] = await Promise.all([
            db.collection('finance_lines').get(),
            db.collection('finance_funds').get(),
            db.collection('finance_transfers').get(),
            db.collection('finance_bank_balances').get(),
            db.collection('finance_givers').get(),
            db.collection('finance_settings').doc('main').get(),
            L.where('source', 'in', ['check', 'cash']).where('depositId', '==', null).get(),
            L.where('fundId', '!=', 'general').get(),
            L.where('needsLook', '==', true).get(),
            // Deposits still waiting for their checks and cash (MOS-29).
            L.where('kind', '==', 'deposit').where('status', '==', 'unexplained').get(),
        ]);
        /** @type {Map<string, *>} */
        const rows = new Map();
        for (const s of [fundRows, look]) for (const d of s.docs) rows.set(d.id, withId(d));
        const s = settings.exists ? settings.data() : {};
        return {
            lines: lines.docs.map((/** @type {*} */ d) => Object.assign(withId(d), { parentId: d.data().parentId || null, retired: d.data().retired === true })),
            funds: funds.docs.map(withId),
            transfers: transfers.docs.map(withId),
            bankBalances: bank.docs.map(withId),
            givers: givers.docs.map(withId).filter((/** @type {*} */ g) => !g.mergedInto)
                .sort((/** @type {*} */ a, /** @type {*} */ b) => String(a.name).localeCompare(String(b.name))),
            memberLineId: s.memberLineId || null,
            waiting: waiting.docs.map(withId),
            marked: [...rows.values()],
            deposits: deposits.docs.map(withId).filter((/** @type {*} */ d) => !(d.quickbooks && d.quickbooks.deleted)),
        };
    }

    /**
     * Everything linked to these deposits (gifts and Adjustments), by
     * deposit, whatever day it came in (MOS-29).
     * @param {*} db Firestore handle
     * @param {string[]} depositIds
     * @return {Promise<Map<string, Array<*>>>}
     */
    async function loadLinked(db, depositIds) {
        /** @type {Map<string, Array<*>>} */
        const by = new Map(depositIds.map((id) => [id, []]));
        const chunks = [];
        for (let i = 0; i < depositIds.length; i += 30) chunks.push(depositIds.slice(i, i + 30));
        const snaps = await Promise.all(chunks.map((ids) => db.collection('finance_ledger').where('depositId', 'in', ids).get()));
        for (const snap of snaps) {
            for (const d of snap.docs) {
                const r = withId(d);
                /** @type {Array<*>} */ (by.get(r.depositId)).push(r);
            }
        }
        return by;
    }

    /**
     * Call the financeEntry function. A refusal comes back as an Error whose
     * message is written for the treasurer.
     * @param {*} functions Firebase Functions handle
     * @param {object} data {action, ...}
     */
    async function call(functions, data) {
        return callNamed(functions, 'financeEntry', data);
    }

    /**
     * Call the Deposit matching function: link, unlink, adjust (MOS-29).
     * @param {*} functions Firebase Functions handle
     * @param {object} data {action, depositId, ...}
     */
    async function callDeposit(functions, data) {
        return callNamed(functions, 'financeLinkDeposit', data);
    }

    /**
     * Send a deposit's split to QuickBooks again (MOS-28's Retry).
     * @param {*} functions Firebase Functions handle
     * @param {string} rowId
     */
    async function retryQuickBooks(functions, rowId) {
        return callNamed(functions, 'quickbooksRetry', { rowId });
    }

    /**
     * @param {*} functions
     * @param {string} name
     * @param {object} data
     */
    async function callNamed(functions, name, data) {
        try {
            const res = await functions.httpsCallable(name)(data);
            return res.data;
        } catch (err) {
            const e = /** @type {*} */ (err);
            const code = String(e && e.code || '').replace(/^functions\//, '');
            const told = ['invalid-argument', 'not-found', 'failed-precondition', 'permission-denied'].indexOf(code) !== -1;
            throw new Error(told ? e.message : 'That did not save. Check your connection and try again.', { cause: err });
        }
    }

    const LedgerStore = { loadRange, loadAround, loadLinked, call, callDeposit, retryQuickBooks };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = LedgerStore;
    }
    if (global) {
        /** @type {any} */ (global).LedgerStore = LedgerStore;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : null));
