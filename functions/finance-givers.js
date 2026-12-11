/**
 * Givers on the server (MOS-26, ADR 0087).
 *
 * Whether a gift is a Member gift depends on whether anyone linked to its
 * Giver was a Member on the gift's date, and that history lives in each
 * Person's Membership Changes in the Pastoral Record, which only elders read.
 * A treasurer is often not an elder. So every write that decides a gift's
 * line comes through here: the server reads the history, GiverCore decides,
 * and the Pastoral Record itself never reaches a finance page.
 *
 * `financeGiver` is one callable with three actions, each for `finance.full`:
 *
 *   save      create or edit a giver. Confirming one that needed a look, or
 *             changing its People, re-files its gifts
 *             (GiverCore.refilesOnSave).
 *   moveGift  move one gift to another giver; its line is decided again.
 *   merge     move every gift of one giver to another and leave the first
 *             pointing at the survivor.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const Access = require("./shared/access-core.js");
const Giver = require("./shared/giver-core.js");
const {churchToday} = require("./assignment-conversion");

const GIVERS = "finance_givers";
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

// ── Member on a date ──────────────────────────────────────────────────────

/**
 * One Person's membership history, in the shape GiverCore reads: their name,
 * where they stand now, and each Membership Change on the church's calendar.
 * @param {*} db Firestore
 * @param {string} personId the Person
 * @return {Promise<?{name: string, current: *, changes: Array<*>}>} or null
 *   when there is no such Person
 */
async function membershipHistory(db, personId) {
  const personRef = db.collection("people").doc(personId);
  const [person, changes] = await Promise.all([
    personRef.get(),
    personRef.collection("shepherding_activity")
        .where("kind", "==", "membership_change").get(),
  ]);
  if (!person.exists) return null;
  const data = person.data() || {};
  const m = data.membership || {};
  /** @type {Array<*>} */
  const steps = [];
  changes.forEach((/** @type {*} */ doc) => {
    const e = doc.data();
    const at = e.createdAt;
    if (!at || typeof at.toMillis !== "function") return;
    steps.push({
      day: churchToday(at.toDate()),
      at: at.toMillis(),
      previous: {
        stage: e.previousStage || null, inactive: !!e.previousInactive,
      },
      next: {stage: e.newStage || null, inactive: !!e.newInactive},
    });
  });
  return {
    name: data.name || "",
    current: {stage: m.stage || null, inactive: !!m.inactive},
    changes: steps,
  };
}

/**
 * Whether this Person carried the Member tag on `day` (YYYY-MM-DD, church
 * time). Moving Membership counts; Inactive and Previous Member do not.
 * @param {*} db Firestore
 * @param {string} personId the Person
 * @param {string} day the date asked about
 * @return {Promise<boolean>} a Member that day
 */
async function wasMemberOn(db, personId, day) {
  return Giver.memberOn(await membershipHistory(db, personId), day);
}

/**
 * Histories for every Person in the list, by id. A missing Person is left
 * out, and GiverCore reads them as not a member.
 * @param {*} db Firestore
 * @param {string[]} personIds the People
 * @return {Promise<Record<string, *>>} by Person id
 */
async function historiesFor(db, personIds) {
  const ids = [...new Set(personIds)];
  const found = await Promise.all(ids.map((id) => membershipHistory(db, id)));
  /** @type {Record<string, *>} */
  const out = {};
  ids.forEach((id, i) => {
    if (found[i]) out[id] = found[i];
  });
  return out;
}

// ── Reading ───────────────────────────────────────────────────────────────

/**
 * @param {*} db Firestore
 * @return {Promise<{memberLineId: ?string, externalLineId: ?string}>} the
 *   two church lines from finance settings
 */
async function settingsOf(db) {
  const snap = await db.collection("finance_settings").doc("main").get();
  const s = snap.exists ? snap.data() : {};
  return {
    memberLineId: s.memberLineId || null,
    externalLineId: s.externalLineId || null,
  };
}

/**
 * @param {*} db Firestore
 * @param {string} id a giver id
 * @return {Promise<*>} the giver with its id
 */
async function giverOf(db, id) {
  const snap = await db.collection(GIVERS).doc(String(id || "")).get();
  if (!snap.exists) throw refuse("not-found", "That giver is gone.");
  return Object.assign({id: snap.id}, snap.data());
}

/**
 * The giver standing at the end of a chain of merges.
 * @param {*} db Firestore
 * @param {string} id a giver id
 * @return {Promise<*>} the survivor
 */
async function standingGiver(db, id) {
  let giver = await giverOf(db, id);
  const seen = new Set();
  while (giver.mergedInto && !seen.has(giver.id)) {
    seen.add(giver.id);
    giver = await giverOf(db, giver.mergedInto);
  }
  return giver;
}

/**
 * Every ledger row of these givers.
 * @param {*} db Firestore
 * @param {string[]} giverIds the givers
 * @return {Promise<Array<*>>} rows with ids
 */
async function rowsOf(db, giverIds) {
  const snaps = await Promise.all(giverIds.map((id) =>
    db.collection(LEDGER).where("giverId", "==", id).get()));
  return snaps.flatMap((s) => s.docs.map((/** @type {*} */ d) =>
    Object.assign({id: d.id}, d.data())));
}

/**
 * @param {*} db Firestore
 * @return {Promise<Array<*>>} every budget line
 */
async function linesOf(db) {
  const snap = await db.collection("finance_lines").get();
  return snap.docs.map((/** @type {*} */ d) => {
    const l = d.data();
    return {
      id: d.id, number: l.number, name: l.name, parentId: l.parentId || null,
      kind: l.kind, retired: l.retired === true,
    };
  });
}

// ── Actions ───────────────────────────────────────────────────────────────

/**
 * Only what a giver is made of, cleaned; nothing else from the request is
 * stored.
 * @param {*} input the request's giver
 * @return {*} the giver to save, without id
 */
function cleanGiver(input) {
  const g = input || {};
  return {
    kind: String(g.kind || ""),
    name: String(g.name || "").trim(),
    email: Giver.normalEmail(g.email),
    address: String(g.address || "").trim(),
    personIds: Array.isArray(g.personIds) ? g.personIds.map(String) : [],
    externalLineId: g.externalLineId ? String(g.externalLineId) : null,
    needsLook: g.needsLook === true,
  };
}

/**
 * @param {*} db Firestore
 * @param {*} data {giver}
 * @param {string} uid who saves
 * @return {Promise<{id: string, refiled: number}>} the giver and how many
 *   gifts moved line
 */
async function save(db, data, uid) {
  const id = data.giver && data.giver.id ? String(data.giver.id) : null;
  const giver = cleanGiver(data.giver);
  const errors = Giver.validateGiver(
      Object.assign({mergedInto: null}, giver), await linesOf(db));
  if (errors.length) {
    throw refuse("invalid-argument", Giver.errorWords(errors[0]));
  }

  const before = id ? await giverOf(db, id) : null;
  if (before && before.mergedInto) {
    throw refuse("failed-precondition",
        "This giver was merged into another. Edit that one instead.");
  }
  const ref = id ? db.collection(GIVERS).doc(id) : db.collection(GIVERS).doc();
  const after = Object.assign({id: ref.id, mergedInto: null}, giver);
  const batch = db.batch();
  const stamp = {updatedAt: new Date(), updatedBy: uid};
  if (before) batch.update(ref, Object.assign({}, giver, stamp));
  else batch.set(ref, Object.assign({mergedInto: null}, giver, stamp));

  let refiled = 0;
  if (before && Giver.refilesOnSave(before, after)) {
    const [rows, histories, settings] = await Promise.all([
      rowsOf(db, [ref.id]), historiesFor(db, after.personIds), settingsOf(db),
    ]);
    for (const {id: rowId, patch} of
      Giver.planRefile(after, rows, histories, settings)) {
      batch.update(db.collection(LEDGER).doc(rowId), patch);
      refiled += 1;
    }
  }
  await batch.commit();
  return {id: ref.id, refiled};
}

/**
 * @param {*} db Firestore
 * @param {*} data {giftId, toGiverId}
 * @return {Promise<{giverId: string, lineId: ?string, lineReason: ?string}>}
 *   where it landed
 */
async function moveGift(db, data) {
  const rowRef = db.collection(LEDGER).doc(String(data.giftId || ""));
  const rowSnap = await rowRef.get();
  if (!rowSnap.exists) throw refuse("not-found", "That gift is gone.");
  const row = Object.assign({id: rowSnap.id}, rowSnap.data());
  const to = await standingGiver(db, data.toGiverId);
  const [histories, settings] = await Promise.all([
    historiesFor(db, to.personIds || []), settingsOf(db),
  ]);
  const patch = Giver.planMove(row, to, histories, settings);
  const batch = db.batch();
  batch.update(rowRef, patch);
  await batch.commit();
  return {
    giverId: to.id,
    lineId: "lineId" in patch ? patch.lineId : row.lineId,
    lineReason: "lineReason" in patch ? patch.lineReason : row.lineReason,
  };
}

/**
 * @param {*} db Firestore
 * @param {*} data {fromId, intoId}
 * @return {Promise<{moved: number, refiled: number}>} gifts moved, and how
 *   many rows changed in all
 */
async function merge(db, data) {
  const [from, into] = await Promise.all([
    giverOf(db, data.fromId), giverOf(db, data.intoId),
  ]);
  const people = (into.personIds || []).concat(from.personIds || []);
  const [rows, histories, settings] = await Promise.all([
    rowsOf(db, [from.id, into.id]), historiesFor(db, people), settingsOf(db),
  ]);
  let plan;
  try {
    plan = Giver.planMerge(from, into, rows, histories, settings);
  } catch (e) {
    throw refuse("failed-precondition", /** @type {Error} */ (e).message);
  }
  const batch = db.batch();
  batch.update(db.collection(GIVERS).doc(from.id), plan.from);
  batch.update(db.collection(GIVERS).doc(into.id), plan.into);
  for (const {id, patch} of plan.gifts) {
    batch.update(db.collection(LEDGER).doc(id), patch);
  }
  await batch.commit();
  return {
    moved: rows.filter((r) => r.giverId === from.id).length,
    refiled: plan.gifts.length,
  };
}

const ACTIONS = {save, moveGift, merge};

/**
 * The giver callable, for `finance.full` only.
 * @param {*} db Firestore
 * @param {*} authCtx request.auth
 * @param {*} data {action, ...}
 * @return {Promise<*>} what the action answers
 */
async function financeGiver(db, authCtx, data) {
  if (!authCtx || !authCtx.uid) {
    throw refuse("unauthenticated", "Sign in first.");
  }
  const userSnap = await db.collection("users").doc(authCtx.uid).get();
  if (!Access.financeFull(userSnap.exists ? userSnap.data() : {})) {
    throw refuse("permission-denied", "Givers are for the finance team.");
  }
  const action = /** @type {Record<string, Function>} */ (ACTIONS)[
      String((data || {}).action)];
  if (!action || !Object.prototype.hasOwnProperty.call(ACTIONS, data.action)) {
    throw refuse("invalid-argument", "Unknown giver action.");
  }
  return action(db, data, authCtx.uid);
}

module.exports = {financeGiver, wasMemberOn};
