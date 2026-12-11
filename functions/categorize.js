/**
 * The spending categorizer's server half (MOS-32).
 *
 * After each QuickBooks sync:
 *   1. every charge whose line a person placed (in QuickBooks, by account
 *      number) joins its vendor's history;
 *   2. every charge that Needs a look and hasn't been asked about goes
 *      through CategorizeCore: history, then Jev, under the dollar limit.
 *      Filed rows change line here, and the Ledger trigger writes the line
 *      back to QuickBooks like any other line change.
 * And whenever a person picks a line on the Ledger, that pick joins the
 * vendor's history at once (recordPick, from the Ledger trigger).
 *
 * Jev is TypeSafe's `jev-latest`, called as liturgy-translate.js does. No
 * key, a refusal, a timeout or nonsense all mean "Jev has nothing": rows
 * wait in Needs a look and the sync carries on.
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

const JEV_MODEL = "jev-latest";
const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
// Charges put to Jev in one call.
const JEV_BATCH = 25;
const JEV_TIMEOUT_MS = 30 * 1000;
const BATCH = 400;

/**
 * @typedef {{db: *, fetch: *, now: () => Date, jevKey?: string}} CatDeps
 */

/**
 * @param {CatDeps} deps
 * @return {*}
 */
function historyCol(deps) {
  return deps.db.collection("finance_vendor_history");
}

/**
 * Put a batch of charges to Jev. Never throws: null when Jev has nothing.
 * @param {CatDeps} deps
 * @param {{state: *, questions: *}} built
 * @return {Promise<?Record<string, *>>} answers by question id
 */
async function askJev(deps, built) {
  if (!deps.jevKey) return null;
  try {
    const res = await deps.fetch(JEV_ENDPOINT, {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + deps.jevKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: JEV_MODEL, state: built.state, questions: built.questions,
      }),
      signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ?
        AbortSignal.timeout(JEV_TIMEOUT_MS) : undefined,
    });
    if (!res.ok) {
      console.warn("categorize: TypeSafe responded " + res.status);
      return null;
    }
    const data = await res.json();
    const answers = data && data.answers;
    return answers && typeof answers === "object" ? answers : null;
  } catch (err) {
    const e = /** @type {*} */ (err);
    console.warn("categorize: " + ((e && e.message) || e));
    return null;
  }
}

/**
 * Every vendor's history, by key.
 * @param {CatDeps} deps
 * @return {Promise<Map<string, *>>}
 */
async function readHistory(deps) {
  const snap = await historyCol(deps).get();
  /** @type {Map<string, *>} */
  const out = new Map();
  for (const d of snap.docs) out.set(d.id, d.data());
  return out;
}

/**
 * Run the categorizer over the Ledger's QuickBooks rows after a sync.
 * @param {CatDeps} deps
 * @param {Map<string, *>} rows every QuickBooks row, by id, as now stored
 * @param {Array<*>} lines finance_lines with ids
 * @return {Promise<{filed: number, asked: number}>}
 */
async function afterSync(deps, rows, lines) {
  const mainSnap = await deps.db.collection("finance_settings").doc("main")
      .get();
  const settings = C.settingsOf(mainSnap.exists ? mainSnap.data() : {});
  const history = await readHistory(deps);
  /** @type {Set<string>} */
  const touched = new Set();

  // 1. What QuickBooks says a person filed joins history.
  for (const [id, row] of rows) {
    const filing = C.filingOf(id, row);
    if (!filing) continue;
    const key = vendorKey(row.who);
    if (!key) continue;
    const was = history.get(key) || {who: row.who, filings: []};
    const before = JSON.stringify(was.filings);
    const filings = C.addFiling(was.filings, filing);
    if (JSON.stringify(filings) === before) continue;
    history.set(key, {who: was.who || row.who, filings});
    touched.add(key);
  }

  // 2. Charges that need a look: history first, then Jev for the rest.
  const wanted = [...rows].filter(([, r]) => C.wants(r));
  /** @type {Map<string, *>} */
  const jevPicks = new Map();
  const forJev = wanted.filter(([, r]) => {
    const h = history.get(vendorKey(r.who));
    return !C.historyPick(h ? h.filings : [], lines, settings);
  });
  let asked = 0;
  const pickable = C.pickableLines(lines);
  for (let i = 0; i < forJev.length && pickable.length; i += JEV_BATCH) {
    const items = forJev.slice(i, i + JEV_BATCH).map(([id, row]) => {
      const h = history.get(vendorKey(row.who));
      return {id, row, filings: h ? h.filings : []};
    });
    const answers = await askJev(deps, C.jevQuestions(items, lines));
    if (!answers) continue;
    asked += items.length;
    for (const it of items) {
      const pick = C.readJev(answers[C.questionId(it.id)], pickable);
      if (pick) jevPicks.set(it.id, pick);
    }
  }

  const stamp = deps.now();
  /** @type {Array<{ref: *, data: *, merge?: boolean}>} */
  const ops = [];
  let filed = 0;
  for (const [id, row] of wanted) {
    const h = history.get(vendorKey(row.who));
    const verdict = C.decide(row, {
      filings: h ? h.filings : [], lines, settings,
      jev: jevPicks.get(id) || null,
    });
    const suggestion = verdict.suggestion ?
      Object.assign({}, verdict.suggestion, {for: C.signature(row)}) :
      {for: C.signature(row), lineId: null};
    const patch = Object.assign({}, verdict, {suggestion, updatedAt: stamp});
    if (!verdict.needsLook) filed++;
    rows.set(id, Object.assign({}, row, patch));
    ops.push({ref: deps.db.collection("finance_ledger").doc(id), data: patch});
  }
  for (const key of touched) {
    ops.push({ref: historyCol(deps).doc(key), data: history.get(key),
      merge: false});
  }
  for (let i = 0; i < ops.length; i += BATCH) {
    const batch = deps.db.batch();
    for (const o of ops.slice(i, i + BATCH)) {
      if (o.merge === false) batch.set(o.ref, o.data);
      else batch.update(o.ref, o.data);
    }
    await batch.commit();
  }
  return {filed, asked};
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
  const ref = historyCol(deps).doc(key);
  await deps.db.runTransaction(async (/** @type {*} */ tx) => {
    const snap = await tx.get(ref);
    const was = snap.exists ? snap.data() : {who: after.who, filings: []};
    tx.set(ref, {who: was.who || after.who,
      filings: C.addFiling(was.filings, filing)});
  });
  return true;
}

module.exports = {afterSync, recordPick};
