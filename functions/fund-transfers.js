/**
 * Repeating transfers (MOS-25): the daily job that writes each one as it
 * falls due.
 *
 * A repeating (finance_repeating_transfers/{id}) keeps `writtenThrough`, the
 * last day this job covered. Each run writes the transfers due after that day
 * through today, then moves it on, in one transaction. The transfer's id is
 * `{repeatingId}_{date}` (FundsCore.transferId), so a second run, or a run
 * whose progress was lost, writes the same document again rather than a
 * second transfer. A transfer the treasurer took back stays gone: its day is
 * already behind `writtenThrough`.
 *
 * Which days fall due is FundsCore's, the same code the Funds section shows
 * "Next on …" from.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const Funds = require("./shared/funds-core.js");

/** Who a written transfer says entered it. */
const ENTERED_BY = "repeating transfer";

/** Firestore allows 500 writes a transaction; one is the progress mark. */
const MAX_PER_RUN = 400;

/**
 * Write the repeating transfers due through `today`.
 * @param {*} db Firestore
 * @param {string} today YYYY-MM-DD in the church's time zone
 * @return {Promise<number>} how many transfers were written
 */
async function writeDueTransfers(db, today) {
  const repeating = await db.collection("finance_repeating_transfers")
      .where("active", "==", true).get();
  let written = 0;
  for (const doc of repeating.docs) {
    written += await writeOne(db, doc.id, today);
  }
  return written;
}

/**
 * @param {*} db Firestore
 * @param {string} repeatingId
 * @param {string} today
 * @return {Promise<number>} transfers written for this repeating transfer
 */
async function writeOne(db, repeatingId, today) {
  const ref = db.collection("finance_repeating_transfers").doc(repeatingId);
  return db.runTransaction(async (/** @type {*} */ tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return 0;
    const repeating = Object.assign({id: repeatingId}, snap.data());
    const due = Funds.dueTransfers(
        repeating, repeating.writtenThrough || null, today)
        .slice(0, MAX_PER_RUN);
    for (const t of due) {
      const {id, ...data} = t;
      tx.set(db.collection("finance_transfers").doc(id),
          Object.assign(data, {enteredBy: ENTERED_BY, enteredAt: Date.now()}));
    }
    // Caught up: through today. Cut short: through the last day written,
    // so tomorrow's run carries on from there.
    const through = due.length === MAX_PER_RUN ?
      due[due.length - 1].date : today;
    if (through !== repeating.writtenThrough) {
      tx.update(ref, {writtenThrough: through});
    }
    return due.length;
  });
}

module.exports = {writeDueTransfers};
