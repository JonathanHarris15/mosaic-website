/**
 * The finance totals door (MOS-24, ADR 0087).
 *
 * Every finance_* collection is closed to anyone without `finance.full`. An
 * elder or pastoral assistant holding `finance.reports` sees budget lines and
 * their sums through this callable instead: the tree and the numbers, never a
 * giver's name. The reply carries the Budget (`budgetTotals`, the planned
 * amounts) and each Fund's balance today (`fundBalances`, MOS-25); Live
 * totals from the Ledger join it in MOS-27 under their own key, so none of
 * them share a name.
 *
 * Every grouping into years and quarters comes from BudgetCore, the same code
 * the Budget tab runs, so the elder's numbers and the treasurer's can't differ.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const Access = require("./shared/access-core.js");
const Budget = require("./shared/budget-core.js");
const Funds = require("./shared/funds-core.js");

/**
 * @typedef {{id: string, number: number, name: string, parentId: ?string,
 *   kind: string, retired: boolean, budget: number, quarters: number[]}}
 *   TotalsLine
 */

/**
 * @typedef {{asOf: string, bank: ?{cents: number, asOf: string},
 *   funds: Array<{id: string, name: string, closed: boolean,
 *   balance: ?number}>}} FundBalances
 */

/**
 * @typedef {{startMonth: number, years: number[], year: ?number,
 *   range: ?{start: string, end: string}, lines: TotalsLine[],
 *   budgetTotals: {spending: number, savings: number, revenue: number,
 *   balance: number}, fundBalances: FundBalances}} FinanceTotalsReply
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

  const [settingsSnap, linesSnap, budgetsSnap, fundsSnap, transfersSnap,
    bankSnap] = await Promise.all([
    db.collection("finance_settings").doc("main").get(),
    db.collection("finance_lines").get(),
    db.collection("finance_budgets").get(),
    db.collection("finance_funds").get(),
    db.collection("finance_transfers").get(),
    db.collection("finance_bank_balances").get(),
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
    fundBalances: fundBalances(fundsSnap, transfersSnap, bankSnap, day),
  };
}

/**
 * Every fund's balance at the end of today, General first, then by name.
 * The Ledger's rows join the sum in MOS-27; until then a fund is its
 * starting balance and its transfers.
 * @param {*} fundsSnap finance_funds
 * @param {*} transfersSnap finance_transfers
 * @param {*} bankSnap finance_bank_balances
 * @param {string} day YYYY-MM-DD
 * @return {FundBalances} balances, never who entered them
 */
function fundBalances(fundsSnap, transfersSnap, bankSnap, day) {
  const all = (/** @type {*} */ snap) =>
    snap.docs.map((/** @type {*} */ d) => Object.assign({id: d.id}, d.data()));
  const funds = all(fundsSnap)
      .sort((/** @type {*} */ a, /** @type {*} */ b) =>
        a.name.localeCompare(b.name));
  const b = Funds.balances({
    funds,
    transfers: all(transfersSnap),
    rows: [],
    bankBalances: all(bankSnap),
  }, day);
  return {
    asOf: day,
    bank: b.bank ? {cents: b.bank.cents, asOf: b.bank.asOf} : null,
    funds: [{id: Funds.GENERAL, name: Funds.GENERAL_NAME, closed: false,
      balance: b.general}].concat(funds.map((/** @type {*} */ f) => ({
      id: f.id, name: f.name, closed: f.closed === true,
      balance: b.funds[f.id],
    }))),
  };
}

module.exports = {financeTotals};
