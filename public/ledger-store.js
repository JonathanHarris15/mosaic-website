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
// depends on Membership Changes the treasurer can't read.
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
        const [lines, funds, transfers, bank, givers, settings, waiting, fundRows, look] = await Promise.all([
            db.collection('finance_lines').get(),
            db.collection('finance_funds').get(),
            db.collection('finance_transfers').get(),
            db.collection('finance_bank_balances').get(),
            db.collection('finance_givers').get(),
            db.collection('finance_settings').doc('main').get(),
            L.where('depositId', '==', null).get(),
            L.where('fundId', '!=', 'general').get(),
            L.where('needsLook', '==', true).get(),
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
            waiting: waiting.docs.map(withId).filter((/** @type {*} */ r) => r.source === 'check' || r.source === 'cash'),
            marked: [...rows.values()],
        };
    }

    /**
     * Call the financeEntry function. A refusal comes back as an Error whose
     * message is written for the treasurer.
     * @param {*} functions Firebase Functions handle
     * @param {object} data {action, ...}
     */
    async function call(functions, data) {
        try {
            const res = await functions.httpsCallable('financeEntry')(data);
            return res.data;
        } catch (err) {
            const e = /** @type {*} */ (err);
            const code = String(e && e.code || '').replace(/^functions\//, '');
            const told = ['invalid-argument', 'not-found', 'failed-precondition', 'permission-denied'].indexOf(code) !== -1;
            throw new Error(told ? e.message : 'That did not save. Check your connection and try again.', { cause: err });
        }
    }

    const LedgerStore = { loadRange, loadAround, call };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = LedgerStore;
    }
    if (global) {
        /** @type {any} */ (global).LedgerStore = LedgerStore;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : null));
