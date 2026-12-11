/**
 * Checks & cash on the server (MOS-27, ADR 0087).
 *
 * A check's budget line depends on whether anyone linked to its Giver was a
 * Member on the day it came in, and that history is in the Pastoral Record,
 * which only elders read. So every write to the Ledger comes through this
 * callable, and firestore.rules keep clients from writing finance_ledger at
 * all: the line is decided here with the same GiverCore the Givers tab uses.
 *
 * `financeEntry` is one callable with five actions, each for `finance.full`:
 *
 *   preview  where a gift would land, and why, before it is saved.
 *   add      save a check or cash gift; it waits on the Undeposited list.
 *   edit     fix a check or cash gift not yet linked to a deposit; its line
 *            is decided again unless one is picked.
 *   remove   delete one, on the same terms.
 *   label    change any row's line or fund (a deposit has neither). A new
 *            line is `lineByHand`, so it is never re-filed and QuickBooks
 *            is told (MOS-28's write-back trigger). A gift in a deposit
 *            re-settles the deposit, whose split by line moves with it.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const Access = require("./shared/access-core.js");
const Giver = require("./shared/giver-core.js");
const Ledger = require("./shared/ledger-core.js");
const Funds = require("./shared/funds-core.js");
const {historiesFor, settingsOf, standingGiver, linesOf} =
  require("./finance-givers.js");
const {readLinked, settlePatch} = require("./finance-deposits.js");

const LEDGER = "finance_ledger";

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
 * Only what an entry is made of, cleaned; nothing else from the request is
 * stored.
 * @param {*} input the request's entry
 * @return {*} the entry
 */
function cleanEntry(input) {
  const e = input || {};
  const text = (/** @type {*} */ v) => (v == null ? "" : String(v).trim());
  return {
    source: text(e.source),
    giverId: e.giverId ? text(e.giverId) : null,
    grossCents: typeof e.grossCents === "number" ? e.grossCents : null,
    checkNumber: text(e.checkNumber).slice(0, 40),
    checkDate: text(e.checkDate),
    receivedDate: text(e.receivedDate),
    fundId: e.fundId ? text(e.fundId) : Funds.GENERAL,
    lineId: e.lineId ? text(e.lineId) : null,
  };
}

/**
 * @param {*} db Firestore
 * @return {Promise<Array<*>>} every stored fund
 */
async function fundsOf(db) {
  const snap = await db.collection("finance_funds").get();
  return snap.docs.map((/** @type {*} */ d) =>
    Object.assign({id: d.id}, d.data()));
}

/**
 * Refuse an entry that can't be saved, then decide where it lands.
 * @param {*} db Firestore
 * @param {*} entry cleaned
 * @param {string} today YYYY-MM-DD
 * @return {Promise<*>} the row to store, without stamps
 */
async function decide(db, entry, today) {
  const errors = Ledger.entryErrors(entry, today);
  if (errors.length) {
    throw refuse("invalid-argument", Ledger.errorWords(errors[0]));
  }
  const label = {fundId: entry.fundId};
  if (entry.lineId) Object.assign(label, {lineId: entry.lineId});
  const [lines, funds] = await Promise.all([linesOf(db), fundsOf(db)]);
  const bad = Ledger.labelErrors(label, lines, funds);
  if (bad.length) throw refuse("invalid-argument", Ledger.errorWords(bad[0]));
  return Ledger.entryRow(entry, await whereItLands(db, entry));
}

/**
 * The giver (after any merge) and the giver rule's answer for the day it
 * came in; or, for anonymous cash, the Member gifts line.
 * @param {*} db Firestore
 * @param {*} entry cleaned
 * @return {Promise<*>} context for LedgerCore.entryRow
 */
async function whereItLands(db, entry) {
  const settings = await settingsOf(db);
  if (!entry.giverId) return {memberLineId: settings.memberLineId};
  const giver = await standingGiver(db, null, entry.giverId);
  const histories = await historiesFor(db, giver.personIds || []);
  return {
    giver: {id: giver.id, name: giver.name},
    answer: Giver.lineForGift(giver, entry.receivedDate, histories, settings),
  };
}

/**
 * @param {*} db Firestore
 * @param {*} tx a transaction
 * @param {string} id a ledger row id
 * @return {Promise<*>} the row with its id
 */
async function rowOf(db, tx, id) {
  const snap = await tx.get(db.collection(LEDGER).doc(String(id || "")));
  if (!snap.exists) throw refuse("not-found", "That entry is gone.");
  return Object.assign({id: snap.id}, snap.data());
}

/**
 * Refuse a change to a row that may not change here (see mayChange).
 * @param {*} row the stored row
 */
function assertMayChange(row) {
  if (Ledger.mayChange(row)) return;
  throw refuse("failed-precondition", row.depositId ?
    Ledger.errorWords("deposited") :
    "Only checks and cash entered here can be fixed or deleted.");
}

// ── Actions ───────────────────────────────────────────────────────────────

/**
 * @param {*} db Firestore
 * @param {*} data {entry: {source, giverId, receivedDate}}
 * @return {Promise<{lineId: ?string, lineReason: string}>} where it lands
 */
async function preview(db, data) {
  const entry = cleanEntry(data.entry);
  if (!entry.receivedDate) entry.receivedDate = data.today;
  if (entry.source === "check" && !entry.giverId) {
    throw refuse("invalid-argument", Ledger.errorWords("giver-missing"));
  }
  const row = Ledger.entryRow(entry, await whereItLands(db, entry));
  const lineReason = /** @type {string} */ (row.lineReason);
  return {lineId: row.lineId, lineReason};
}

/**
 * @param {*} db Firestore
 * @param {*} data {entry}
 * @param {string} uid who saves
 * @return {Promise<{id: string, lineId: ?string, lineReason: string}>}
 */
async function add(db, data, uid) {
  const row = await decide(db, cleanEntry(data.entry), data.today);
  const ref = db.collection(LEDGER).doc();
  const now = new Date();
  await ref.set(Object.assign(row,
      {createdBy: uid, createdAt: now, updatedBy: uid, updatedAt: now}));
  return {id: ref.id, lineId: row.lineId, lineReason: row.lineReason};
}

/**
 * @param {*} db Firestore
 * @param {*} data {id, entry}
 * @param {string} uid who saves
 * @return {Promise<{id: string, lineId: ?string, lineReason: string}>}
 */
async function edit(db, data, uid) {
  const entry = cleanEntry(data.entry);
  const ref = db.collection(LEDGER).doc(String(data.id || ""));
  const stored = await ref.get();
  // A line changed by hand is never re-filed: a fix that names no line
  // keeps it.
  if (!entry.lineId && stored.exists && stored.data().lineByHand) {
    entry.lineId = stored.data().lineId || null;
  }
  const row = await decide(db, entry, data.today);
  return db.runTransaction(async (/** @type {*} */ tx) => {
    const before = await rowOf(db, tx, data.id);
    assertMayChange(before);
    // A set, not an update: an entry is its fields, and one that a fix
    // empties (a check turned to cash) must not linger.
    tx.set(ref, Object.assign(row, {
      createdBy: before.createdBy || uid, createdAt: before.createdAt || null,
      updatedBy: uid, updatedAt: new Date(),
    }));
    return {id: ref.id, lineId: row.lineId, lineReason: row.lineReason};
  });
}

/**
 * @param {*} db Firestore
 * @param {*} data {id}
 * @return {Promise<{id: string}>}
 */
async function remove(db, data) {
  const ref = db.collection(LEDGER).doc(String(data.id || ""));
  return db.runTransaction(async (/** @type {*} */ tx) => {
    assertMayChange(await rowOf(db, tx, data.id));
    tx.delete(ref);
    return {id: ref.id};
  });
}

/**
 * @param {*} db Firestore
 * @param {*} data {id, lineId?, fundId?}
 * @param {string} uid who saves
 * @return {Promise<*>} the patch made
 */
async function label(db, data, uid) {
  /** @type {{lineId?: string, fundId?: string}} */
  const asked = {};
  if (data.lineId) asked.lineId = String(data.lineId);
  if (data.fundId) asked.fundId = String(data.fundId);
  const [lines, funds] = await Promise.all([linesOf(db), fundsOf(db)]);
  const bad = Ledger.labelErrors(asked, lines, funds);
  if (bad.length) throw refuse("invalid-argument", Ledger.errorWords(bad[0]));
  const ref = db.collection(LEDGER).doc(String(data.id || ""));
  return db.runTransaction(async (/** @type {*} */ tx) => {
    const row = await rowOf(db, tx, data.id);
    if (!Ledger.mayRelabel(row)) {
      throw refuse("failed-precondition",
          "A bank deposit has no line or fund. Change its gifts instead.");
    }
    const patch = Ledger.relabel(row, asked);
    // A gift in a deposit moved to another line moves the deposit's split
    // by line too (MOS-29), which is what QuickBooks is sent. Read first:
    // a transaction reads everything before it writes.
    const deposit = row.depositId && patch.lineId ?
      await tx.get(db.collection(LEDGER).doc(row.depositId)) : null;
    const linked = deposit && deposit.exists ?
      await readLinked(db, tx, row.depositId) : [];
    if (Object.keys(patch).length) {
      tx.update(ref, Object.assign({}, patch,
          {updatedBy: uid, updatedAt: new Date()}));
    }
    if (deposit && deposit.exists) {
      const items = linked.map((/** @type {*} */ i) =>
        i.id === row.id ? Object.assign({}, i, patch) : i);
      tx.update(deposit.ref, settlePatch(
          Object.assign({id: deposit.id}, deposit.data()), items, uid));
    }
    return patch;
  });
}

const ACTIONS = {preview, add, edit, remove, label};

/**
 * The Checks & cash callable, for `finance.full` only.
 * @param {*} db Firestore
 * @param {*} authCtx request.auth
 * @param {*} data {action, ...}
 * @param {string} [today] YYYY-MM-DD, injected in tests
 * @return {Promise<*>} what the action answers
 */
async function financeEntry(db, authCtx, data, today) {
  if (!authCtx || !authCtx.uid) {
    throw refuse("unauthenticated", "Sign in first.");
  }
  const userSnap = await db.collection("users").doc(authCtx.uid).get();
  if (!Access.financeFull(userSnap.exists ? userSnap.data() : {})) {
    throw refuse("permission-denied", "The Ledger is for the finance team.");
  }
  const name = String((data || {}).action);
  if (!Object.prototype.hasOwnProperty.call(ACTIONS, name)) {
    throw refuse("invalid-argument", "Unknown ledger action.");
  }
  const action = /** @type {Record<string, Function>} */ (ACTIONS)[name];
  return action(db,
      Object.assign({}, data, {today: today || Funds.churchToday()}),
      authCtx.uid);
}

module.exports = {financeEntry};
