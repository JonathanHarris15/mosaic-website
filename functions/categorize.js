/**
 * The spending categorizer's server half (MOS-32).
 *
 * After each QuickBooks sync:
 *   1. every charge whose line a person placed (in QuickBooks, by account
 *      number) joins its vendor's history;
 *   2. every charge that Needs a look goes through CategorizeCore: a habit
 *      in its vendor's history, else Jev, under the dollar limit. A filed
 *      row changes line here, and the Ledger trigger writes the line back to
 *      QuickBooks like any other. A row not filed gets its pick.
 * Jev is asked about a charge once per version of it (CategorizeCore.decided);
 * a habit is checked every sync, so one that forms later still files it.
 * When Jev has no answer (no key, refusal, timeout) nothing is written: the
 * row waits in Needs a look and is asked about again next sync.
 *
 * And whenever a person picks a line on the Ledger, that pick joins the
 * vendor's history at once (recordPick, from the Ledger trigger).
 *
 * Every write is a transaction that re-reads what it changes, so a person's
 * pick made while a sync runs is never overwritten.
 *
 * Where things live:
 *   finance_settings/main               autoFileLimitCents, jevConfidence,
 *                                        historyMin (CategorizeCore.settingsOf)
 *   finance_vendor_history/{vendorKey}  {who, filings: [{rowId, lineId,
 *                                        date, source}]} newest first
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const C = require("./shared/categorize-core.js");
const {vendorKey} = require("./shared/vendor-core.js");
const {askJev} = require("./jev-client.js");

// Charges put to Jev in one call.
const JEV_BATCH = 25;

/**
 * @typedef {{db: *, fetch: *, now: () => Date, jevKey?: string}} CatDeps
 */

/**
 * @param {CatDeps} deps
 * @param {string} key
 * @return {*}
 */
function historyRef(deps, key) {
  return deps.db.collection("finance_vendor_history").doc(key);
}

/**
 * Add filings to one vendor's history, inside a transaction.
 * @param {CatDeps} deps
 * @param {string} key vendorKey
 * @param {string} who the vendor's name as last seen
 * @param {Array<*>} filings
 * @return {Promise<void>}
 */
async function addToHistory(deps, key, who, filings) {
  const ref = historyRef(deps, key);
  await deps.db.runTransaction(async (/** @type {*} */ tx) => {
    const snap = await tx.get(ref);
    const was = snap.exists ? snap.data() : {who, filings: []};
    let list = was.filings || [];
    for (const f of filings) list = C.addFiling(list, f);
    tx.set(ref, {who: was.who || who, filings: list});
  });
}

/**
 * Every vendor's filings, by key.
 * @param {CatDeps} deps
 * @return {Promise<Map<string, Array<*>>>}
 */
async function readHistory(deps) {
  const snap = await deps.db.collection("finance_vendor_history").get();
  /** @type {Map<string, Array<*>>} */
  const out = new Map();
  for (const d of snap.docs) out.set(d.id, d.data().filings || []);
  return out;
}

/**
 * Set a row's categorizer fields if it is still the charge that was
 * decided and still nobody's but the categorizer's.
 * @param {CatDeps} deps
 * @param {string} id
 * @param {*} row as decided
 * @param {*} patch
 * @return {Promise<boolean>} whether it was written
 */
async function writeDecision(deps, id, row, patch) {
  const ref = deps.db.collection("finance_ledger").doc(id);
  return deps.db.runTransaction(async (/** @type {*} */ tx) => {
    const snap = await tx.get(ref);
    const now = snap.exists ? snap.data() : null;
    if (!C.wants(now) || C.signature(now) !== C.signature(row)) return false;
    tx.update(ref, Object.assign({}, patch, {updatedAt: deps.now()}));
    return true;
  });
}

/**
 * Run the categorizer over the Ledger's QuickBooks rows after a sync.
 * @param {CatDeps} deps
 * @param {Map<string, *>} rows every QuickBooks row, by id, as now stored
 * @param {Array<*>} lines finance_lines with ids
 * @return {Promise<{filed: number}>}
 */
async function afterSync(deps, rows, lines) {
  const mainSnap = await deps.db.collection("finance_settings").doc("main")
      .get();
  const settings = C.settingsOf(mainSnap.exists ? mainSnap.data() : {});
  const history = await readHistory(deps);
  const filingsOf = (/** @type {*} */ row) =>
    history.get(vendorKey(row.who)) || [];

  // 1. What QuickBooks says a person filed joins history.
  /** @type {Map<string, {who: string, filings: Array<*>}>} */
  const learned = new Map();
  for (const [id, row] of rows) {
    const filing = C.filingOf(id, row);
    const key = filing ? vendorKey(row.who) : "";
    if (!filing || !key) continue;
    const known = history.get(key) || [];
    const same = known.find((f) => f.rowId === id);
    if (same && same.lineId === filing.lineId && same.date === filing.date) {
      continue;
    }
    history.set(key, C.addFiling(known, filing));
    /** @type {{who: string, filings: Array<*>}} */
    const batch = learned.get(key) || {who: row.who, filings: []};
    batch.filings.push(filing);
    learned.set(key, batch);
  }
  for (const [key, l] of learned) {
    await addToHistory(deps, key, l.who, l.filings);
  }

  // 2. Charges that need a look: a habit decides now; the rest go to Jev,
  // once per version of the charge.
  /** @type {Array<{id: string, row: *, jev: ?*}>} */
  const decisions = [];
  /** @type {Array<[string, *]>} */
  const forJev = [];
  for (const [id, row] of rows) {
    if (!C.wants(row)) continue;
    const habit = C.historyPick(filingsOf(row), lines, settings);
    const stale = !C.decided(row) ||
      (habit && (row.pick.source !== "habit" ||
        row.pick.lineId !== habit.lineId));
    if (habit && stale) decisions.push({id, row, jev: null});
    else if (!habit && !C.decided(row)) forJev.push([id, row]);
  }
  const pickable = C.pickableLines(lines);
  for (let i = 0; i < forJev.length && pickable.length; i += JEV_BATCH) {
    const items = forJev.slice(i, i + JEV_BATCH)
        .map(([id, row]) => ({id, row, filings: filingsOf(row)}));
    const reply = await askJev(deps.jevKey || "",
        C.jevQuestions(items, lines),
        {fetch: deps.fetch, label: "categorize"});
    if (!reply) continue;
    for (const it of items) {
      decisions.push({id: it.id, row: it.row,
        jev: C.readJev(reply.answers[C.questionId(it.id)], pickable)});
    }
  }

  let filed = 0;
  for (const d of decisions) {
    const verdict = C.decide(d.row,
        {filings: filingsOf(d.row), lines, settings, jev: d.jev});
    const patch = verdict.pick ?
      {pick: Object.assign({}, verdict.pick, {for: C.signature(d.row)})} :
      verdict;
    if (!await writeDecision(deps, d.id, d.row, patch)) continue;
    rows.set(d.id, Object.assign({}, d.row, patch));
    if (!verdict.pick) filed++;
  }
  return {filed};
}

/**
 * A person picked a row's line on the Ledger: the pick joins its vendor's
 * history now, so the next charge from them learns from it.
 * @param {CatDeps} deps
 * @param {string} rowId
 * @param {?*} before
 * @param {?*} after
 * @return {Promise<boolean>} whether history changed
 */
async function recordPick(deps, rowId, before, after) {
  if (!after || after.lineByHand !== true) return false;
  if (before && before.lineId === after.lineId &&
      before.lineByHand === true) return false;
  const filing = C.filingOf(rowId, after);
  const key = filing ? vendorKey(after.who) : "";
  if (!filing || !key) return false;
  await addToHistory(deps, key, after.who, [filing]);
  return true;
}

module.exports = {afterSync, recordPick};
