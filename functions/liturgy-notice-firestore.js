/**
 * @fileoverview The Firestore half of the liturgical Role texts (MS-829).
 * Thin: on a Service write it asks the rules who was put on or taken off a
 * liturgical Role and keeps each change waiting on the Person's notice
 * record. The sweep claims what has done its wait, sends what is still
 * true on a fresh read as one message per Person through the one send
 * path, then lets the claim go. Outside the church's hours the changes go
 * back to wait for a later sweep.
 *
 * `liturgy_notices/{personId}` is not a log — "did we tell them?" stays in
 * `notifications`, which the send path writes. It only keeps changes until
 * they are told or undone. Server-only, like `assignment_notices`.
 */

const {
  touchesRoles,
  liturgyChanges,
  withChange,
  claimFor,
  finishFor,
  recordEvent,
  stillTrue,
  notifyRequest,
} = require("./liturgy-notice");
const {nudgingOn} = require("./assignment-nudge");
const {loadCatalogOrStandard} = require("./liturgy-catalog");
const Occ = require("./shared/events-occurrence-core.js");

/** @typedef {import("firebase-admin/firestore").Firestore} Firestore */
/** @typedef {import("./liturgy-notice").Waiting} Waiting */
/** @typedef {import("./liturgy-notice").Notice} Notice */
/** @typedef {import("./liturgy-notice").DateRead} DateRead */

const NOTICES = "liturgy_notices";
const OCCURRENCES = "event_occurrences";
const SERVICES = "services";

/**
 * Everything a run needs, passed in.
 * @typedef {{
 *   origin: string,
 *   configDoc: string,
 *   today: () => string,
 *   nowMs: () => number,
 *   log?: (message: string) => void,
 *   tellPerson: (deps: *, request: Object<string, *>) => Promise<*>,
 *   notifierDeps: *,
 * }} LiturgyNoticeDeps
 */

/**
 * One Service write. Keeps each liturgical put-on and taken-off waiting on
 * the Person's notice record; nothing is sent here. `eventId` is the
 * trigger's, so an event delivered twice is counted once.
 * @param {Firestore} db
 * @param {LiturgyNoticeDeps} deps
 * @param {{date: string, before: *, after: *,
 *   eventId: (?string|undefined)}} change
 * @return {Promise<string>} what happened, for the log
 */
async function noticeLiturgyWrite(db, deps, change) {
  const date = change.date;
  if (!Occ.occurrenceId(Occ.SUNDAY_SERVICE_ID, date)) return "not-a-date";
  if (!touchesRoles(change.before, change.after)) return "no-roles";
  if (date < deps.today()) return "past";
  const config = (await db.doc(deps.configDoc).get()).data() || {};
  if (!nudgingOn(config)) return "off";
  const catalog = await loadCatalogOrStandard(db, deps.log);
  const changes = liturgyChanges(change.before, change.after, catalog);
  if (!changes.length) return "none";

  const atMs = deps.nowMs();
  /** @type {Map<string, Array<import("./liturgy-notice").Change>>} */
  const byPerson = new Map();
  changes.forEach((c) => {
    byPerson.set(c.personId, (byPerson.get(c.personId) || []).concat([c]));
  });
  let kept = false;
  for (const [personId, mine] of byPerson) {
    const ref = db.collection(NOTICES).doc(personId);
    // In a transaction: a pick and its undo, saved seconds apart, fire two
    // triggers, and the second must see the first's change to cancel it.
    kept = (await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      /** @type {Notice} */
      const notice = (snap.exists && snap.data()) || {};
      const event = recordEvent(notice.seenEvents || null,
          change.eventId || null);
      if (!event.fresh) return false;
      const pending = mine.reduce((p, c) => withChange(p, c, date, atMs),
          notice.pending || []);
      tx.set(ref, {
        personId: personId,
        pending: pending,
        hasPending: pending.length > 0 || !!(notice.sending || []).length,
        seenEvents: event.seen,
      }, {merge: true});
      return true;
    })) || kept;
  }
  return kept ? "kept" : "seen";
}

/**
 * The fresh read of each date: the Service as it is now, and whether its
 * Sunday is happening. A date with no Service is left out — never true.
 * @param {Firestore} db
 * @param {Array<string>} dates
 * @return {Promise<Object<string, DateRead>>}
 */
async function readDates(db, dates) {
  /** @type {Object<string, DateRead>} */
  const out = {};
  for (const date of dates) {
    const id = Occ.occurrenceId(Occ.SUNDAY_SERVICE_ID, date);
    if (!id) continue;
    const service = await db.collection(SERVICES).doc(date).get();
    if (!service.exists) continue;
    const occ = await db.collection(OCCURRENCES).doc(id).get();
    out[date] = {
      happening: !(occ.exists && Occ.notHappening(occ.data())),
      service: service.data() || {},
    };
  }
  return out;
}

/**
 * Claim a Person's due changes, in a transaction, before anything is sent.
 * @param {Firestore} db
 * @param {string} personId
 * @param {number} nowMs
 * @return {Promise<Array<Waiting>>} what this sweep now holds the claim on
 */
async function claim(db, personId, nowMs) {
  const ref = db.collection(NOTICES).doc(personId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const out = claimFor(snap.exists ? snap.data() || {} : null, nowMs);
    if (out.fields) tx.set(ref, out.fields, {merge: true});
    return out.due;
  });
}

/**
 * Let this sweep's claim go: done, back to wait, or back with one more
 * attempt. Leaves the record alone if another sweep took the claim over.
 * @param {Firestore} db
 * @param {LiturgyNoticeDeps} deps
 * @param {string} personId
 * @param {number} claimedAt
 * @param {string} outcome "sent", "window" or "failed"
 * @param {Array<Waiting>} due
 * @return {Promise<void>}
 */
async function letGo(db, deps, personId, claimedAt, outcome, due) {
  const ref = db.collection(NOTICES).doc(personId);
  const gaveUp = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const out = finishFor(snap.exists ? snap.data() || {} : null,
        claimedAt, outcome, due);
    if (!out) return [];
    tx.set(ref, out.fields, {merge: true});
    return out.gaveUp;
  });
  if (gaveUp.length && deps.log) {
    deps.log(`Liturgy text to ${personId} gave up after repeated ` +
      `failures: ${gaveUp.map((w) => `${w.kind} ${w.roleSlug} ${w.date}`)
          .join(", ")}`);
  }
}

/**
 * The sweep: for each Person with changes waiting, claim the ones that
 * have done their wait, send those still true as one message, and let the
 * claim go. Outside the church's hours they go back to wait. Switched off,
 * the waiting changes are let go, so turning the switch on later does not
 * send a backlog.
 * @param {Firestore} db
 * @param {LiturgyNoticeDeps} deps
 * @return {Promise<number>} how many People were told
 */
async function sweepLiturgyNotices(db, deps) {
  const config = (await db.doc(deps.configDoc).get()).data() || {};
  const snap = await db.collection(NOTICES)
      .where("hasPending", "==", true).get();
  if (!nudgingOn(config)) {
    for (const doc of snap.docs) {
      await doc.ref.set({
        pending: [], sending: [], sendingSince: null, hasPending: false,
      }, {merge: true});
    }
    return 0;
  }
  const today = deps.today();
  let catalog;
  let told = 0;
  for (const doc of snap.docs) {
    const personId = doc.id;
    const claimedAt = deps.nowMs();
    const due = await claim(db, personId, claimedAt);
    if (!due.length) continue;
    if (catalog === undefined) {
      catalog = await loadCatalogOrStandard(db, deps.log);
    }
    const dates = Array.from(new Set(due.map((w) => w.date)))
        .filter((d) => d >= today);
    const checked = stillTrue(
        personId, due, await readDates(db, dates), today, catalog);
    const request = notifyRequest(personId, checked.send, deps.origin);
    let outcome = "sent";
    if (request) {
      try {
        const result = await deps.tellPerson(deps.notifierDeps, request);
        // Outside the church's hours: back to wait, and checked again.
        if (result && result.skipped === "window") outcome = "window";
        else if (result && result.accepted) told += 1;
      } catch (err) {
        if (deps.log) deps.log(`Liturgy text to ${personId} failed: ${err}`);
        outcome = "failed";
      }
    }
    await letGo(db, deps, personId, claimedAt, outcome, due);
  }
  return told;
}

module.exports = {
  noticeLiturgyWrite,
  sweepLiturgyNotices,
};
