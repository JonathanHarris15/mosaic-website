/**
 * The published budget door (ADR 0087, ADR 0089).
 *
 * `publishedBudgets` is how a member (`finance.member_report`) reads the
 * church's budget: only a budget someone published, and of it only the lines
 * opened to members. A line closed to them shows its sum; the lines under it
 * never leave this function, not even by name. Drafts live in a collection
 * this function doesn't read.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const Access = require("./shared/access-core.js");
const Budget = require("./shared/budget-core.js");
const Funds = require("./shared/funds-core.js");

/**
 * @param {string} code unauthenticated | permission-denied | invalid-argument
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
 * @param {*} authCtx request.auth
 * @param {*} data the request: optional `year`
 * @param {string} [today] YYYY-MM-DD, injected in tests
 * @return {Promise<{years: number[], year: ?number,
 *   range: ?{start: string, end: string}, publishedAt: ?string,
 *   budget: ?{rows: Array<*>, totals: *}}>} the published years, and one of
 *   them as members see it
 */
async function publishedBudgets(db, authCtx, data, today) {
  if (!authCtx || !authCtx.uid) {
    throw refuse("unauthenticated", "Sign in first.");
  }
  const user = await db.collection("users").doc(authCtx.uid).get();
  if (!Access.canSeeFinance(user.exists ? user.data() : {})) {
    throw refuse("permission-denied", "Finance reports only.");
  }
  const asked = (data || {}).year;
  if (asked != null && !Number.isInteger(asked)) {
    throw refuse("invalid-argument", "A year is a number like 2027.");
  }
  const [settingsSnap, linesSnap, budgetsSnap] = await Promise.all([
    db.collection("finance_settings").doc("main").get(),
    db.collection("finance_lines").get(),
    db.collection("finance_budgets").get(),
  ]);
  const month = settingsSnap.exists ? settingsSnap.data().fyStartMonth : null;
  const startMonth = Number.isInteger(month) ? month : 1;
  /** @type {Record<number, *>} */
  const budgets = {};
  // A budget from before publishing existed has no publishedAt: nobody has
  // decided yet what members may see of it.
  for (const d of budgetsSnap.docs) {
    if (d.data().publishedAt) budgets[Number(d.id)] = d.data();
  }
  const years = Object.keys(budgets).map(Number).sort((a, b) => a - b);
  const year = Budget.openingYear(
      years, today || Funds.churchToday(), startMonth, asked);
  if (year == null) {
    return {years, year: null, range: null, publishedAt: null, budget: null};
  }
  const lines = linesSnap.docs.map((/** @type {*} */ d) =>
    Object.assign({id: d.id}, d.data(), {
      parentId: d.data().parentId || null,
      retired: d.data().retired === true,
    }));
  return {
    years,
    year,
    range: Budget.fyRange(year, startMonth),
    publishedAt: budgets[year].publishedAt,
    budget: Budget.memberBudget(lines, budgets[year]),
  };
}

module.exports = {publishedBudgets};
