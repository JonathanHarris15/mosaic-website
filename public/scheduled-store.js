// Scheduled Store — the Scheduled payments section's reads and writes (MOS-36).
//
// finance_scheduled/{id}            payee, vendorKey, cents, lineId, rule {day, months},
//                                   method (link | autopay | check), payLink, note, start, end
// finance_scheduled_marks/{id}_{date}  scheduledId, date, state (paid | skipped),
//                                   by (quickbooks | hand), rowId (a QuickBooks one),
//                                   markedBy, markedAt (a hand one)
// finance_scheduled_dismissed/{vendorKey}  payee, dismissedBy, dismissedAt: a
//                                   repeating charge the treasurer said not to offer again
//
// A payment's dates are computed (ScheduledCore), never stored; a mark exists
// only once something is said about one date. Paid marks from QuickBooks are
// written by the sync (functions/scheduled-match.js), never here.
//
// A payment is stopped by giving it a last date, so its past dates and their
// marks stay. Only one with no marks at all can be deleted.
//
// All of it is behind the closed finance door (ADR 0087): only `finance.full`
// comes here. An elder reads through the financeScheduled function.
//
// Every write is checked by ScheduledCore first, and a refusal throws an Error
// whose message is written for the treasurer to read.
//
// Loaded as a classic <script> (window.ScheduledStore) and exported for Node.

(function (global) {
    'use strict';

    const inNode = typeof require === 'function' && typeof module !== 'undefined' && !!module.exports;
    /** @type {*} */
    const Core = inNode ? require('./scheduled-core.js') : /** @type {*} */ (global).ScheduledCore;
    /** @type {*} */
    const Vendor = inNode ? require('./vendor-core.js') : /** @type {*} */ (global).VendorCore;

    const SCHEDULED = 'finance_scheduled';
    const MARKS = 'finance_scheduled_marks';
    const DISMISSED = 'finance_scheduled_dismissed';

    /** @param {string} code @return {never} */
    function refuse(code) {
        const err = /** @type {Error & {code?: string}} */ (new Error(Core.errorWords(code)));
        err.code = code;
        throw err;
    }

    /** @param {*} snap @return {Array<*>} */
    const rows = (snap) => snap.docs.map((/** @type {*} */ d) => Object.assign({ id: d.id }, d.data()));

    /**
     * Payments, marks, dismissed vendors, and QuickBooks spending to spot
     * repeating charges in.
     * @param {*} db
     * @return {Promise<{scheduled: Array<*>, marks: Array<*>, dismissed: string[], spending: Array<*>}>}
     */
    async function loadAll(db) {
        const [scheduled, marks, dismissed, spending] = await Promise.all([
            db.collection(SCHEDULED).get(),
            db.collection(MARKS).get(),
            db.collection(DISMISSED).get(),
            db.collection('finance_ledger').where('source', '==', 'quickbooks').get(),
        ]);
        return {
            scheduled: rows(scheduled).map((s) => Object.assign(s, { end: s.end || null }))
                .sort((a, b) => a.payee.localeCompare(b.payee)),
            marks: rows(marks),
            dismissed: dismissed.docs.map((/** @type {*} */ d) => d.id),
            spending: rows(spending).filter((r) => r.kind === 'spending'),
        };
    }

    /**
     * Make a scheduled payment, or change one.
     * @param {*} db
     * @param {*} edit payee, cents, lineId, rule, method, payLink, note, start, end; id to change one
     * @return {Promise<*>} the saved payment, with its id
     */
    async function saveScheduled(db, edit) {
        const s = {
            payee: String(edit.payee || '').trim(),
            cents: edit.cents,
            lineId: edit.lineId || '',
            rule: edit.rule && edit.rule.months ? { day: edit.rule.day, months: edit.rule.months.slice().sort((/** @type {number} */ a, /** @type {number} */ b) => a - b) } : { day: edit.rule && edit.rule.day },
            method: edit.method,
            payLink: String(edit.payLink || '').trim(),
            note: String(edit.note || '').trim(),
            start: edit.start,
            end: edit.end || null,
        };
        const errors = Core.scheduledErrors(s);
        if (errors.length) refuse(errors[0]);
        const ref = edit.id ? db.collection(SCHEDULED).doc(edit.id) : db.collection(SCHEDULED).doc();
        const saved = Object.assign(s, { vendorKey: Vendor.vendorKey(s.payee) });
        await ref.set(saved);
        return Object.assign({ id: ref.id }, saved);
    }

    /**
     * No more dates after today. Past dates and their marks stay.
     * @param {*} db
     * @param {*} s the payment
     * @param {string} today
     */
    async function stopScheduled(db, s, today) {
        if (s.end && s.end <= today) return;
        await db.collection(SCHEDULED).doc(s.id).update({ end: today < s.start ? s.start : today });
    }

    /**
     * Delete a payment entered by mistake: only one no date has a mark on.
     * The marks are read again here, so one a sync wrote since the page
     * loaded still stops it.
     * @param {*} db
     * @param {string} id
     */
    async function removeScheduled(db, id) {
        const marked = await db.collection(MARKS).where('scheduledId', '==', id).limit(1).get();
        if (!marked.empty) refuse('has-marks');
        await db.collection(SCHEDULED).doc(id).delete();
    }

    /**
     * Say a date was paid, or skipped, by hand.
     * @param {*} db
     * @param {string} scheduledId
     * @param {string} date
     * @param {'paid'|'skipped'} state
     * @param {string} uid
     */
    async function markByHand(db, scheduledId, date, state, uid) {
        await db.collection(MARKS).doc(Core.markId(scheduledId, date)).set({
            scheduledId, date, state, by: 'hand', markedBy: uid || '', markedAt: Date.now(),
        });
    }

    /** Take a mark back: the date goes back to upcoming, due or missed. @param {*} db @param {string} markId */
    async function clearMark(db, markId) {
        await db.collection(MARKS).doc(markId).delete();
    }

    /**
     * Never offer this vendor's repeating charge again.
     * @param {*} db
     * @param {{vendorKey: string, payee: string}} suggestion
     * @param {string} uid
     */
    async function dismiss(db, suggestion, uid) {
        await db.collection(DISMISSED).doc(suggestion.vendorKey).set({
            payee: suggestion.payee, dismissedBy: uid || '', dismissedAt: Date.now(),
        });
    }

    const ScheduledStore = { loadAll, saveScheduled, stopScheduled, removeScheduled, markByHand, clearMark, dismiss };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = ScheduledStore;
    } else {
        /** @type {*} */ (global).ScheduledStore = ScheduledStore;
    }
}(typeof window !== 'undefined' ? window : globalThis));
