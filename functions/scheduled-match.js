/**
 * Scheduled payments (MOS-36): marking dates paid from QuickBooks charges.
 *
 * Runs after each QuickBooks sync. Every Scheduled payment's dates are
 * computed (ScheduledCore, the same code the Scheduled tab shows them with);
 * a charge from the same vendor, about the same amount, near an unmarked
 * date writes a paid mark linking the Ledger row:
 *
 *   finance_scheduled_marks/{scheduledId}_{date}
 *     {scheduledId, date, state: 'paid', by: 'quickbooks', rowId}
 *
 * The id is the payment and the date, so writing it twice writes it once. A
 * date already marked (paid or skipped by hand) is never touched, and a row
 * already linked pays nothing else.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const Scheduled = require("./shared/scheduled-core.js");

/** Firestore allows 500 writes a batch. */
const BATCH = 400;

/**
 * @param {*} snap
 * @return {Array<*>} each document's data with its id
 */
function docs(snap) {
  return snap.docs.map((/** @type {*} */ d) =>
    Object.assign({id: d.id}, d.data()));
}

/**
 * Mark paid every scheduled date a QuickBooks charge pays.
 * @param {*} db Firestore
 * @param {string} today YYYY-MM-DD in the church's time zone
 * @return {Promise<number>} how many marks were written
 */
async function matchScheduled(db, today) {
  const scheduled = docs(await db.collection("finance_scheduled").get());
  if (!scheduled.length) return 0;
  const [marks, rows] = await Promise.all([
    db.collection("finance_scheduled_marks").get().then(docs),
    db.collection("finance_ledger").where("source", "==", "quickbooks")
        .get().then(docs),
  ]);
  const found = Scheduled.matchMarks(scheduled, marks, rows, today);
  for (let i = 0; i < found.length; i += BATCH) {
    const batch = db.batch();
    for (const mark of found.slice(i, i + BATCH)) {
      const {id, ...data} = mark;
      batch.set(db.collection("finance_scheduled_marks").doc(id), data);
    }
    await batch.commit();
  }
  return found.length;
}

module.exports = {matchScheduled};
