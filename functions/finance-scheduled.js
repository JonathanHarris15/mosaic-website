/**
 * The Scheduled payments door (MOS-36, ADR 0087).
 *
 * Every finance_* collection is closed to anyone without `finance.full`. An
 * elder or pastoral assistant holding `finance.reports` reads the church's
 * Scheduled payments (who, how much, which line, when) and each date's paid or
 * skipped mark through this callable instead, and the Scheduled tab works out
 * the Upcoming list and yearly totals from them with ScheduledCore, as it
 * does for the treasurer. A pay link and a note can hold account details, and
 * a mark's Ledger row names a charge, so none of them leave.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const Access = require("./shared/access-core.js");

/**
 * @param {string} code unauthenticated | permission-denied
 * @param {string} message what to say
 * @return {Error} the refusal
 */
function refuse(code, message) {
  const err = /** @type {Error & {code?: string}} */ (new Error(message));
  err.code = code;
  return err;
}

/**
 * @param {*} db Firestore
 * @param {*} authCtx request.auth
 * @return {Promise<{scheduled: Array<*>, marks: Array<*>}>}
 */
async function financeScheduled(db, authCtx) {
  if (!authCtx || !authCtx.uid) {
    throw refuse("unauthenticated", "Sign in first.");
  }
  const userSnap = await db.collection("users").doc(authCtx.uid).get();
  const account = userSnap.exists ? userSnap.data() : {};
  if (!Access.financeReports(account) && !Access.financeFull(account)) {
    throw refuse("permission-denied", "Finance reports only.");
  }
  const [scheduledSnap, marksSnap] = await Promise.all([
    db.collection("finance_scheduled").get(),
    db.collection("finance_scheduled_marks").get(),
  ]);
  return {
    scheduled: scheduledSnap.docs.map((/** @type {*} */ d) => {
      const s = d.data();
      return {
        id: d.id, payee: s.payee, vendorKey: s.vendorKey, cents: s.cents,
        lineId: s.lineId, rule: s.rule, method: s.method, payLink: "",
        note: "", start: s.start, end: s.end || null,
      };
    }).sort((/** @type {*} */ a, /** @type {*} */ b) =>
      a.payee.localeCompare(b.payee)),
    marks: marksSnap.docs.map((/** @type {*} */ d) => {
      const m = d.data();
      return {
        id: d.id, scheduledId: m.scheduledId, date: m.date, state: m.state,
        by: m.by,
      };
    }),
  };
}

module.exports = {financeScheduled};
