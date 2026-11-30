/**
 * The congregation's Liturgy Orders, read server-side (ADR-0080).
 *
 * The same collection the pages read through public/liturgy-order-store.js. An
 * empty collection reads as the Standard seed (catalogFrom), so a Sunday reads
 * correctly before anybody has opened the management page.
 *
 * ⚠ A FAILED READ THROWS rather than falling back to Standard. The browser
 * falls back because a page should still draw; an assistant reading a Sunday
 * to plan a write is better told the read failed than handed the Sunday in
 * an order it does not follow.
 */

const Liturgy = require("./shared/liturgy-order-core.js");

/**
 * Every element and order the congregation has saved, normalised.
 *
 * @param {object} db the Firestore handle
 * @return {Promise<object>} {elements, orders}
 */
async function loadLiturgyCatalog(db) {
  const orders = await db.collection(Liturgy.COLLECTIONS.orders).get();
  const rows = (snap) =>
    snap.docs.map((d) => Object.assign({}, d.data(), {id: d.id}));
  return Liturgy.catalogFrom({orders: rows(orders)});
}

/**
 * The catalog, or null — the Standard order — when it cannot be read. For
 * the senders that only need to know whose prayers count: the two
 * canonical prayers are still in Standard, so a failed read is logged and
 * the message still goes, rather than nobody being told.
 *
 * @param {object} db the Firestore handle
 * @param {Function=} log the log, told when the read fails
 * @return {Promise<?object>} {elements, orders}, or null for Standard
 */
async function loadCatalogOrStandard(db, log) {
  try {
    return await loadLiturgyCatalog(db);
  } catch (err) {
    if (log) log(`Liturgy catalog read failed; reading Standard: ${err}`);
    return null;
  }
}

module.exports = {loadLiturgyCatalog, loadCatalogOrStandard};
