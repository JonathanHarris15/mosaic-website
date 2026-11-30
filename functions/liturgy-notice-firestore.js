/**
 * @fileoverview The Firestore half of the liturgical Role texts (MS-829).
 * Thin: on a Service write it asks the rules who was put on or taken off a
 * liturgical Role and holds each change on the Person's notice record; the
 * sweep sends what has done its hold and is still true on a fresh read, as
 * one message per Person, through the one send path. Outside the church's
 * hours the changes stay held for a later sweep.
 *
 * `liturgy_notices/{personId}` is not a log — "did we tell them?" stays in
 * `notifications`, which the send path writes. It only holds changes until
 * they are told or undone. Server-only, like `assignment_notices`.
 */

const {
  touchesRoles,
  liturgyChanges,
  withChange,
  dueEntries,
  settle,
  notifyRequest,
} = require("./liturgy-notice");
const {nudgingOn} = require("./assignment-nudge");
const {loadLiturgyCatalog} = require("./liturgy-catalog");
const Occ = require("./shared/events-occurrence-core.js");

/** @typedef {import("firebase-admin/firestore").Firestore} Firestore */
/** @typedef {import("./liturgy-notice").Held} Held */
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
 * The church's Liturgy catalog, or null (the Standard order) when it cannot
 * be read: the two canonical prayers still count.
 * @param {Firestore} db
 * @param {LiturgyNoticeDeps} deps
 * @return {Promise<*>}
 */
async function catalogOrStandard(db, deps) {
  try {
    return await loadLiturgyCatalog(db);
  } catch (err) {
    if (deps.log) deps.log(`Liturgy catalog read failed: ${err}`);
    return null;
  }
}

/**
 * One Service write. Holds each liturgical put-on and taken-off on the
 * Person's notice record; nothing is sent here.
 * @param {Firestore} db
 * @param {LiturgyNoticeDeps} deps
 * @param {{date: string, before: *, after: *}} change
 * @return {Promise<string>} what happened, for the log
 */
async function noticeLiturgyWrite(db, deps, change) {
  const date = change.date;
  if (!Occ.occurrenceId(Occ.SUNDAY_SERVICE_ID, date)) return "not-a-date";
  if (!touchesRoles(change.before, change.after)) return "no-roles";
  if (date < deps.today()) return "past";
  const config = (await db.doc(deps.configDoc).get()).data() || {};
  if (!nudgingOn(config)) return "off";
  const catalog = await catalogOrStandard(db, deps);
  const changes = liturgyChanges(change.before, change.after, catalog);
  if (!changes.length) return "none";

  const atMs = deps.nowMs();
  /** @type {Map<string, Array<import("./liturgy-notice").Change>>} */
  const byPerson = new Map();
  changes.forEach((c) => {
    byPerson.set(c.personId, (byPerson.get(c.personId) || []).concat([c]));
  });
  for (const [personId, mine] of byPerson) {
    const ref = db.collection(NOTICES).doc(personId);
    // In a transaction: a pick and its undo, saved seconds apart, fire two
    // triggers, and the second must see the first's change to cancel it.
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      /** @type {Array<Held>} */
      const was = (snap.exists && (snap.data() || {}).pending) || [];
      const pending = mine.reduce((p, c) => withChange(p, c, date, atMs), was);
      tx.set(ref, {
        personId: personId,
        pending: pending,
        hasPending: pending.length > 0,
      }, {merge: true});
    });
  }
  return "held";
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
 * Whether two held changes are the same one.
 * @param {Held} a
 * @param {Held} b
 * @return {boolean}
 */
function sameHeld(a, b) {
  return a.date === b.date && a.roleSlug === b.roleSlug &&
    a.kind === b.kind && Number(a.at) === Number(b.at);
}

/**
 * Take these changes off the Person's record, keeping any that arrived
 * since it was read.
 * @param {Firestore} db
 * @param {string} personId
 * @param {Array<Held>} done
 * @return {Promise<void>}
 */
async function release(db, personId, done) {
  const ref = db.collection(NOTICES).doc(personId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    /** @type {Array<Held>} */
    const was = (snap.exists && (snap.data() || {}).pending) || [];
    const pending = was.filter((h) => !done.some((d) => sameHeld(h, d)));
    tx.set(ref, {pending: pending, hasPending: pending.length > 0},
        {merge: true});
  });
}

/**
 * The sweep: for each Person with held changes, send the ones that have
 * done their hold and are still true, as one message. Outside the church's
 * hours they stay held. Switched off, the held changes are let go, so
 * turning the switch on later does not send a backlog.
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
      await doc.ref.set({pending: [], hasPending: false}, {merge: true});
    }
    return 0;
  }
  const nowMs = deps.nowMs();
  const today = deps.today();
  let catalog;
  let told = 0;
  for (const doc of snap.docs) {
    const personId = doc.id;
    const due = dueEntries((doc.data() || {}).pending || [], nowMs);
    if (!due.length) continue;
    if (catalog === undefined) catalog = await catalogOrStandard(db, deps);
    const dates = Array.from(new Set(due.map((h) => h.date)))
        .filter((d) => d >= today);
    const settled = settle(
        personId, due, await readDates(db, dates), today, catalog);
    const request = notifyRequest(personId, settled.send, deps.origin);
    if (request) {
      let result = null;
      try {
        result = await deps.tellPerson(deps.notifierDeps, request);
      } catch (err) {
        if (deps.log) deps.log(`Liturgy text to ${personId} failed: ${err}`);
      }
      // Outside the church's hours: keep it all for a later sweep, which
      // checks it again.
      if (result && result.skipped === "window") continue;
      if (result && result.accepted) told += 1;
    }
    await release(db, personId, due);
  }
  return told;
}

module.exports = {
  noticeLiturgyWrite,
  sweepLiturgyNotices,
};
