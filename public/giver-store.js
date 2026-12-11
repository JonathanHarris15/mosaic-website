// Giver Store — the Givers tab's reads and writes (MOS-26).
//
// finance_givers/{id}     kind, name, email, address, personIds, outsideLineId,
//                         needsLook, mergedInto
// finance_settings/main   memberLineId, outsideLineId (the two church lines a
//                         gift lands on; fyStartMonth belongs to the Budget)
// finance_ledger/{id}     read only here: a giver's gifts and this year's sums
//
// Reads go straight to the collections, which only `finance.full` may open
// (ADR 0087). Writes to a giver go through the financeGiver function, because
// deciding a gift's line needs Membership Changes the treasurer can't read.
// The two church lines are plain settings and are written here.
//
// Loaded as a classic <script> (window.GiverStore) and exported for Node.

(function (global) {
    'use strict';

    const Core = (typeof require === 'function' && typeof module !== 'undefined' && module.exports)
        ? require('./giver-core.js')
        : /** @type {*} */ (global).GiverCore;

    /** @typedef {{id: string, kind: string, name: string, email: string, address: string, personIds: string[], outsideLineId: ?string, needsLook: boolean, mergedInto: ?string}} Giver */
    /** @typedef {{id: string, name: string, email: string}} PersonPick */

    /** @param {*} d a document snapshot @return {Giver} */
    function giverFrom(d) {
        const g = d.data() || {};
        return {
            id: d.id,
            kind: g.kind || 'person',
            name: g.name || '',
            email: g.email || '',
            address: g.address || '',
            personIds: Array.isArray(g.personIds) ? g.personIds : [],
            outsideLineId: g.outsideLineId || null,
            needsLook: g.needsLook === true,
            mergedInto: g.mergedInto || null,
        };
    }

    /**
     * Everything the Givers tab draws from: givers, People to link, the lines a
     * gift may land on, the two church lines, and each giver's total for the
     * calendar year (statements are by calendar year).
     * @param {*} db Firestore handle
     * @param {number} year calendar year for the totals
     */
    async function loadAll(db, year) {
        const [giversSnap, peopleSnap, linesSnap, settingsSnap, rowsSnap] = await Promise.all([
            db.collection('finance_givers').get(),
            db.collection('people').get(),
            db.collection('finance_lines').get(),
            db.collection('finance_settings').doc('main').get(),
            db.collection('finance_ledger').where('date', '>=', `${year}-01-01`).get(),
        ]);
        const settings = settingsSnap.exists ? settingsSnap.data() : {};
        /** @type {Record<string, number>} */
        const totals = {};
        for (const d of rowsSnap.docs) {
            const r = d.data();
            if (r.kind !== 'gift' || !r.giverId || String(r.date) > `${year}-12-31`) continue;
            totals[r.giverId] = (totals[r.giverId] || 0) + (r.grossCents || 0);
        }
        return {
            givers: giversSnap.docs.map(giverFrom),
            /** @type {PersonPick[]} */
            people: peopleSnap.docs.map((/** @type {*} */ d) => {
                const p = d.data() || {};
                return { id: d.id, name: p.name || '', email: (p.contact && p.contact.email) || '' };
            }).filter((/** @type {PersonPick} */ p) => p.name).sort((/** @type {PersonPick} */ a, /** @type {PersonPick} */ b) => a.name.localeCompare(b.name)),
            lines: linesSnap.docs.map((/** @type {*} */ d) => Object.assign({ id: d.id }, d.data(), {
                parentId: d.data().parentId || null,
                retired: d.data().retired === true,
            })),
            memberLineId: settings.memberLineId || null,
            outsideLineId: settings.outsideLineId || null,
            totals,
        };
    }

    /**
     * One giver's gifts, newest first.
     * @param {*} db
     * @param {string} giverId
     */
    async function giftsOf(db, giverId) {
        const snap = await db.collection('finance_ledger').where('giverId', '==', giverId).get();
        return snap.docs.map((/** @type {*} */ d) => Object.assign({ id: d.id }, d.data()))
            .sort((/** @type {*} */ a, /** @type {*} */ b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    }

    /**
     * Save the church's line for Member gifts and its default outside line. Each must be a line a gift may land on.
     * @param {*} db
     * @param {Array<*>} lines
     * @param {{memberLineId?: ?string, outsideLineId?: ?string}} patch
     */
    async function saveChurchLines(db, lines, patch) {
        for (const id of [patch.memberLineId, patch.outsideLineId]) {
            if (id && !Core.isGiftLine(lines, id)) throw new Error(Core.errorWords('line'));
        }
        await db.collection('finance_settings').doc('main').set(patch, { merge: true });
    }

    /**
     * Call the financeGiver function. A refusal comes back as an Error whose
     * message is written for the treasurer.
     * @param {*} functions Firebase Functions handle
     * @param {object} data {action, ...}
     */
    async function call(functions, data) {
        try {
            const res = await functions.httpsCallable('financeGiver')(data);
            return res.data;
        } catch (err) {
            const e = /** @type {*} */ (err);
            const code = String(e && e.code || '').replace(/^functions\//, '');
            const told = ['invalid-argument', 'not-found', 'failed-precondition', 'permission-denied'].indexOf(code) !== -1;
            throw new Error(told ? e.message : 'That did not save. Check your connection and try again.', { cause: err });
        }
    }

    const GiverStore = { loadAll, giftsOf, saveChurchLines, call };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = GiverStore;
    }
    if (global) {
        /** @type {any} */ (global).GiverStore = GiverStore;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : null));
