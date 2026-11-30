/**
 * Order of Service usage stats — hymns & scripture, recounted.
 *
 * What a picker's "Used 15× · last Nov 22" reads: hymns/{id}.times_played /
 * .last_played_date and scripture_usage/{reference}.count / .lastUsed.
 *
 * RECOUNTED, NOT INCREMENTED. This used to add one when a hymn went onto a
 * Sunday and take one away when it came off. The count survived that, but
 * "last used" could not: a max can be pushed forward, never pulled back, so
 * a hymn put on a Sunday and taken off again kept that Sunday as its last
 * use for good. Now every hymn or reading a save changes is counted afresh
 * from the Sundays that hold it today — the same choice updateRoleUsageStats
 * made for people, and for the same reason: a recount cannot drift from
 * what is actually there.
 *
 * A Sunday counts only the slots its own order shows (UsageStatsCore.usageOf
 * explains the leftover keys that made this matter). The same usageOf +
 * tallyUsage run in scripts/backfill-usage-stats.js, so the live numbers and
 * a repair run can never disagree.
 *
 * ⚠ Readings are found by exact match on the stored text. One saved with
 * stray spaces around it is counted by the repair script (which trims) but
 * not here. Saves trim, so that only matters for very old data.
 *
 * `db`-injected so the emulator tests can point it somewhere harmless.
 */

const usc = require("./shared/usage-stats-core.js");
const Liturgy = require("./shared/liturgy-order-core.js");
const {loadLiturgyCatalog} = require("./liturgy-catalog");

/**
 * Element ids of one kind across every order the congregation has — any
 * slot a Sunday might keep that kind of value under.
 * @param {object} catalog
 * @param {string} kind "hymn" or "scripture"
 * @return {Array<string>}
 */
function slotIdsOfKind(catalog, kind) {
  return catalog.elements.filter((el) => el.kind === kind).map((el) => el.id);
}

/**
 * Every Sunday that holds `value` in any of `slotIds`, keyed by date. One
 * equality query per slot — single-field indexes only, nothing to deploy.
 * @param {FirebaseFirestore.Firestore} db
 * @param {Array<string>} slotIds
 * @param {function(string): string} pathOf slot id → field path to match
 * @param {string} value
 * @return {Promise<Map<string, Object>>}
 */
async function sundaysHolding(db, slotIds, pathOf, value) {
  const snaps = await Promise.all(slotIds.map((id) =>
    db.collection("services").where(pathOf(id), "==", value).get()));
  const byDate = new Map();
  snaps.forEach((snap) => snap.docs.forEach((doc) => {
    byDate.set(doc.id, doc.data());
  }));
  return byDate;
}

/**
 * What one Sunday uses, read through the order it follows.
 * @param {Object} service
 * @param {object} catalog
 * @return {{hymnIds: Array<string>, references: Array<string>}}
 */
function usageFor(service, catalog) {
  return usc.usageOf(service, Liturgy.elementsFor(service, catalog));
}

/**
 * @param {Map<string, Object>} sundays
 * @param {object} catalog
 * @return {{hymns: Object, references: Object}}
 */
function tallySundays(sundays, catalog) {
  return usc.tallyUsage([...sundays].map(([date, service]) =>
    ({date, usage: usageFor(service, catalog)})));
}

const NEVER = {count: 0, lastUsed: null};

/**
 * @param {FirebaseFirestore.Firestore} db
 * @param {object} catalog
 * @param {string} hymnId
 */
async function recountHymn(db, catalog, hymnId) {
  const sundays = await sundaysHolding(db, slotIdsOfKind(catalog, "hymn"),
      (id) => `liturgy.${id}.id`, hymnId);
  const {count, lastUsed} =
    tallySundays(sundays, catalog).hymns[hymnId] || NEVER;
  // update(), not set(): a Sunday can still name a hymn that has since been
  // deleted from the registry, and that must not bring back an empty doc.
  await db.collection("hymns").doc(hymnId)
      .update({times_played: count, last_played_date: lastUsed})
      .catch((err) => {
        if (err.code !== 5) throw err; // 5 = NOT_FOUND
      });
}

/**
 * @param {FirebaseFirestore.Firestore} db
 * @param {object} catalog
 * @param {string} reference
 */
async function recountReference(db, catalog, reference) {
  const sundays = await sundaysHolding(db,
      slotIdsOfKind(catalog, "scripture"),
      (id) => `liturgy.${id}`, reference);
  const {count, lastUsed} =
    tallySundays(sundays, catalog).references[reference] || NEVER;
  await db.collection("scripture_usage").doc(reference)
      .set({reference, count, lastUsed}, {merge: true});
}

/**
 * Recount whatever one services/{date} write changed.
 * @param {FirebaseFirestore.Firestore} db
 * @param {?Object} before the Sunday before the write, or null
 * @param {?Object} after the Sunday after the write, or null
 */
async function recountLiturgyUsage(db, before, after) {
  // Most saves (a note, a person, a theme) leave the liturgy alone; they
  // should not cost a catalog read.
  const shape = (s) => s && JSON.stringify(
      [Liturgy.orderIdOf(s), s.liturgy || null]);
  if (shape(before) === shape(after)) return;

  const catalog = await loadLiturgyCatalog(db);
  const {hymnIds, references} = usc.changedUsage(
      before && usageFor(before, catalog),
      after && usageFor(after, catalog));
  await Promise.all([
    ...hymnIds.map((id) => recountHymn(db, catalog, id)),
    ...references.map((ref) => recountReference(db, catalog, ref)),
  ]);
}

module.exports = {recountLiturgyUsage};
