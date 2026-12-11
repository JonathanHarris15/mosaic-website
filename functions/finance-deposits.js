/**
 * Deposit matching on the server (MOS-29, ADR 0087).
 *
 * A Bank deposit from QuickBooks is linked to the checks and cash it
 * contained. `financeLinkDeposit` is one callable with three actions, each
 * for `finance.full`, each one transaction that also settles the deposit
 * (DepositCore.settle: Explained or not, the difference, the split by budget
 * line that the QuickBooks write-back sends):
 *
 *   link    tie checks and cash on the Undeposited list to a deposit. An
 *           item already in another deposit is refused, even when two people
 *           click at once: the transaction reads each item, and a second
 *           writer's read is stale, so it runs again and is refused.
 *   unlink  send items back to Undeposited (all of them when none are
 *           named); an Adjustment unlinked is deleted.
 *   adjust  add an Adjustment: an amount, a line and a required note that
 *           explain a difference honestly.
 *
 * firestore.rules keep clients from writing finance_ledger at all.
 * `readLinked` and `settlePatch` are shared with the Ledger callable, which
 * re-settles a deposit when one of its gifts moves to another line.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const Access = require("./shared/access-core.js");
const Deposit = require("./shared/deposit-core.js");
const Ledger = require("./shared/ledger-core.js");
const {linesOf} = require("./finance-givers.js");

const LEDGER = "finance_ledger";
/** The most items one call links or unlinks. */
const MAX_ITEMS = 100;

/**
 * @param {string} code a callable error code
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
 * @param {*} tx a transaction
 * @param {string} id a ledger row id
 * @return {Promise<*>} the deposit with its id
 */
async function depositIn(db, tx, id) {
  const snap = await tx.get(db.collection(LEDGER).doc(String(id || "")));
  if (!snap.exists) throw refuse("not-found", "That deposit is gone.");
  const row = Object.assign({id: snap.id}, snap.data());
  if (row.kind !== "deposit") {
    throw refuse("failed-precondition", Deposit.errorWords("not-deposit"));
  }
  return row;
}

/**
 * Every row linked to a deposit: its gifts and Adjustments.
 * @param {*} db Firestore
 * @param {*} tx a transaction
 * @param {string} depositId
 * @return {Promise<Array<*>>}
 */
async function readLinked(db, tx, depositId) {
  const snap = await tx.get(
      db.collection(LEDGER).where("depositId", "==", depositId));
  return snap.docs.map((/** @type {*} */ d) =>
    Object.assign({id: d.id}, d.data()));
}

/**
 * What the deposit row carries once its items are known.
 * @param {*} deposit
 * @param {Array<*>} items linked to it
 * @param {string} uid who changed it
 * @return {*} the patch
 */
function settlePatch(deposit, items, uid) {
  return Object.assign(Deposit.settle(deposit, items),
      {updatedBy: uid, updatedAt: new Date()});
}

/**
 * Refuse a deposit deleted in QuickBooks: it takes nothing more.
 * @param {*} deposit
 */
function assertStanding(deposit) {
  if (deposit.quickbooks && deposit.quickbooks.deleted) {
    throw refuse("failed-precondition",
        Deposit.errorWords("deposit-deleted"));
  }
}

/**
 * What every action answers: the deposit as settled.
 * @param {string} id the deposit
 * @param {*} patch settlePatch's
 * @return {{id: string, status: string, differenceCents: number}}
 */
function answer(id, patch) {
  return {id, status: patch.status, differenceCents: patch.differenceCents};
}

/**
 * The ids a request names, cleaned and without repeats.
 * @param {*} ids
 * @return {string[]}
 */
function idsOf(ids) {
  const list = Array.isArray(ids) ? ids : [];
  return [...new Set(list.map((x) => String(x || "").trim()).filter(Boolean))]
      .slice(0, MAX_ITEMS);
}

// ── Actions ───────────────────────────────────────────────────────────────

/**
 * @param {*} db Firestore
 * @param {*} data {depositId, itemIds}
 * @param {string} uid
 * @return {Promise<*>} the deposit as settled
 */
async function link(db, data, uid) {
  const ids = idsOf(data.itemIds);
  if (!ids.length) {
    throw refuse("invalid-argument", Deposit.errorWords("nothing-picked"));
  }
  return db.runTransaction(async (/** @type {*} */ tx) => {
    const deposit = await depositIn(db, tx, data.depositId);
    assertStanding(deposit);
    /** @type {Array<*>} */
    const items = [];
    for (const id of ids) {
      const snap = await tx.get(db.collection(LEDGER).doc(id));
      if (!snap.exists) {
        throw refuse("not-found", "One of these is gone. Refresh the page.");
      }
      items.push(Object.assign({id: snap.id}, snap.data()));
    }
    const linked = await readLinked(db, tx, deposit.id);
    const fresh = items.filter((i) => i.depositId !== deposit.id);
    for (const i of fresh) {
      if (i.depositId) {
        throw refuse("failed-precondition", Deposit.errorWords("in-other"));
      }
      if (!Deposit.canLink(i)) {
        throw refuse("failed-precondition",
            Deposit.errorWords("not-linkable"));
      }
    }
    const now = new Date();
    for (const i of fresh) {
      tx.update(db.collection(LEDGER).doc(i.id),
          {depositId: deposit.id, updatedBy: uid, updatedAt: now});
    }
    const all = linked.concat(fresh.map((i) =>
      Object.assign({}, i, {depositId: deposit.id})));
    const patch = settlePatch(deposit, all, uid);
    tx.update(db.collection(LEDGER).doc(deposit.id), patch);
    return answer(deposit.id, patch);
  });
}

/**
 * @param {*} db Firestore
 * @param {*} data {depositId, itemIds?} none named: all of them
 * @param {string} uid
 * @return {Promise<*>} the deposit as settled
 */
async function unlink(db, data, uid) {
  const named = idsOf(data.itemIds);
  return db.runTransaction(async (/** @type {*} */ tx) => {
    const deposit = await depositIn(db, tx, data.depositId);
    const linked = await readLinked(db, tx, deposit.id);
    const going = named.length ?
      linked.filter((i) => named.indexOf(i.id) !== -1) : linked;
    const now = new Date();
    for (const i of going) {
      const ref = db.collection(LEDGER).doc(i.id);
      if (i.kind === "adjustment") tx.delete(ref);
      else tx.update(ref, {depositId: null, updatedBy: uid, updatedAt: now});
    }
    const left = linked.filter((i) => going.indexOf(i) === -1);
    const patch = settlePatch(deposit, left, uid);
    tx.update(db.collection(LEDGER).doc(deposit.id), patch);
    return answer(deposit.id, patch);
  });
}

/**
 * @param {*} db Firestore
 * @param {*} data {depositId, cents, lineId, note}
 * @param {string} uid
 * @return {Promise<*>} the Adjustment's id and the deposit as settled
 */
async function adjust(db, data, uid) {
  const asked = {
    cents: typeof data.cents === "number" ? data.cents : null,
    lineId: data.lineId ? String(data.lineId) : null,
    note: String(data.note == null ? "" : data.note),
  };
  const errors = Deposit.adjustmentErrors(asked);
  if (errors.length) {
    throw refuse("invalid-argument", Deposit.errorWords(errors[0]));
  }
  const bad = Ledger.labelErrors({lineId: asked.lineId}, await linesOf(db), []);
  if (bad.length) throw refuse("invalid-argument", Ledger.errorWords(bad[0]));
  const ref = db.collection(LEDGER).doc();
  return db.runTransaction(async (/** @type {*} */ tx) => {
    const deposit = await depositIn(db, tx, data.depositId);
    assertStanding(deposit);
    const linked = await readLinked(db, tx, deposit.id);
    const now = new Date();
    const row = Object.assign(Deposit.adjustmentRow(deposit,
        /** @type {*} */ (asked)),
    {createdBy: uid, createdAt: now, updatedBy: uid, updatedAt: now});
    tx.set(ref, row);
    const patch = settlePatch(deposit,
        linked.concat([Object.assign({id: ref.id}, row)]), uid);
    tx.update(db.collection(LEDGER).doc(deposit.id), patch);
    return Object.assign(answer(deposit.id, patch), {id: ref.id});
  });
}

const ACTIONS = {link, unlink, adjust};

/**
 * The Deposit matching callable, for `finance.full` only.
 * @param {*} db Firestore
 * @param {*} authCtx request.auth
 * @param {*} data {action, depositId, ...}
 * @return {Promise<*>} what the action answers
 */
async function financeLinkDeposit(db, authCtx, data) {
  if (!authCtx || !authCtx.uid) {
    throw refuse("unauthenticated", "Sign in first.");
  }
  const userSnap = await db.collection("users").doc(authCtx.uid).get();
  if (!Access.financeFull(userSnap.exists ? userSnap.data() : {})) {
    throw refuse("permission-denied", "The Ledger is for the finance team.");
  }
  const name = String((data || {}).action);
  if (!Object.prototype.hasOwnProperty.call(ACTIONS, name)) {
    throw refuse("invalid-argument", "Unknown deposit action.");
  }
  const action = /** @type {Record<string, Function>} */ (ACTIONS)[name];
  return action(db, data || {}, authCtx.uid);
}

module.exports = {financeLinkDeposit, readLinked, settlePatch};
