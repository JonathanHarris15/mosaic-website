/**
 * The finance totals door (MOS-24, ADR 0087).
 *
 * Every finance_* collection is closed to anyone without `finance.full`. An
 * elder or pastoral assistant holding `finance.reports` sees budget lines and
 * their sums through this callable instead: the tree and the numbers, never a
 * giver's name. Today the reply carries the Budget only (`budgetTotals`, the
 * planned amounts); Live totals from the Ledger join it in MOS-27 under their
 * own key, so the two never share a name.
 *
 * Every grouping into years and quarters comes from BudgetCore, the same code
 * the Budget tab runs, so the elder's numbers and the treasurer's can't differ.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const Access = require("./shared/access-core.js");
const Budget = require("./shared/budget-core.js");

/**
 * @typedef {{id: string, number: number, name: string, parentId: ?string,
 *   kind: string, retired: boolean, budget: number, quarters: number[]}}
 *   TotalsLine
 */

/**
 * @typedef {{startMonth: number, years: number[], year: ?number,
 *   range: ?{start: string, end: string}, lines: TotalsLine[],
 *   budgetTotals: {spending: number, savings: number, revenue: number,
 *   balance: number}}} FinanceTotalsReply
 */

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
 * Whether an account may read finance totals: `finance.reports`, or
 * `finance.full`, which sees everything anyway.
 * @param {*} account users/{uid}
 * @return {boolean} may read
 */
function mayReadTotals(account) {
  return Access.financeReports(account) || Access.financeFull(account);
}

/**
 * The budget tree with totals, for a caller holding `finance.reports`.
 * @param {*} db Firestore
 * @param {*} authCtx request.auth
 * @param {*} data the request: optional `year`
 * @param {string} [today] YYYY-MM-DD, injected in tests
 * @return {Promise<FinanceTotalsReply>} startMonth, years, year, lines with
 *   budgets, totals
 */
async function financeTotals(db, authCtx, data, today) {
  if (!authCtx || !authCtx.uid) {
    throw refuse("unauthenticated", "Sign in first.");
  }
  const userSnap = await db.collection("users").doc(authCtx.uid).get();
  if (!mayReadTotals(userSnap.exists ? userSnap.data() : {})) {
    throw refuse("permission-denied", "Finance reports only.");
  }

  const [settingsSnap, linesSnap, budgetsSnap] = await Promise.all([
    db.collection("finance_settings").doc("main").get(),
    db.collection("finance_lines").get(),
    db.collection("finance_budgets").get(),
  ]);
  const settings = settingsSnap.exists ? settingsSnap.data() : {};
  const startMonth = Number.isInteger(settings.fyStartMonth) ?
    settings.fyStartMonth : 1;
  const lines = linesSnap.docs.map((/** @type {*} */ d) => {
    const l = d.data();
    return {
      id: d.id,
      number: l.number,
      name: l.name,
      parentId: l.parentId || null,
      kind: l.kind,
      retired: l.retired === true,
    };
  });
  /** @type {Record<number, *>} */
  const budgets = {};
  for (const d of budgetsSnap.docs) budgets[Number(d.id)] = d.data();
  const years = Object.keys(budgets).map(Number).sort((a, b) => a - b);

  const asked = (data || {}).year;
  if (asked != null && !Number.isInteger(asked)) {
    throw refuse("invalid-argument", "A year is a number like 2027.");
  }
  const day = today || new Date().toISOString().slice(0, 10);
  const year = Budget.openingYear(years, day, startMonth, asked);
  const budget = (year != null && budgets[year]) ||
    {year, amounts: {}, quarters: {}};

  const yearSums = Budget.rollupFor(lines, budget);
  const budgetTotals = Budget.budgetTotals(lines, budget.amounts || {});
  const quarterSums = [1, 2, 3, 4].map((quarter) =>
    Budget.rollupFor(lines, budget, {quarter}));

  return {
    startMonth,
    years,
    year,
    range: year == null ? null : Budget.fyRange(year, startMonth),
    lines: lines
        .sort((/** @type {*} */ a, /** @type {*} */ b) => a.number - b.number)
        .map((/** @type {*} */ l) => Object.assign({}, l, {
          budget: yearSums[l.id] || 0,
          quarters: quarterSums.map((q) => q[l.id] || 0),
        })),
    budgetTotals,
  };
}

module.exports = {financeTotals};
