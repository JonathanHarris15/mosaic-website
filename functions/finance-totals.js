/**
 * The finance totals door (MOS-24, ADR 0087).
 *
 * Every finance_* collection is closed to anyone without `finance.full`. An
 * elder or pastoral assistant holding `finance.reports` sees budget lines and
 * their sums through this callable instead: the tree and the numbers, never a
 * giver's name. The reply carries the Budget (`budgetTotals`, the planned
 * amounts), each Fund's balance today (`fundBalances`, MOS-25), the
 * budget projection (`projections`, MOS-37: last year's actual and this
 * year's projected full year per line, advice only), and what the Ledger
 * shows so far (MOS-27): each line's `actual` for the year and each fund's
 * money in less money out under `actuals`, so none of them share a name.
 *
 * The whole Ledger is read per call for actuals and balances. A church's
 * Ledger is a few thousand rows a year and this door is opened by hand, so
 * that is cheap for now; a kept running total would be a second truth beside
 * the Ledger (CONTEXT.md, Ledger).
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
const Ledger = require("./shared/ledger-core.js");
const Projection = require("./shared/projection-core.js");

// Imported QuickBooks spending (MOS-38): past charges, Ledger-row shaped, kept
// out of the Ledger so no report counts them. Projections read them.
const IMPORTED_SPENDING = "finance_import_spending";

/**
 * @typedef {{id: string, number: number, name: string, parentId: ?string,
 *   kind: string, retired: boolean, budget: number, quarters: number[],
 *   actual: number}} TotalsLine
 */

/**
 * @typedef {{asOf: string, bank: ?{cents: number, asOf: string},
 *   funds: Array<{id: string, name: string, closed: boolean,
 *   balance: ?number}>}} FundBalances
 */

/**
 * @typedef {{startMonth: number, years: number[],
 *   publishedAt: Record<string, ?string>, year: ?number,
 *   range: ?{start: string, end: string}, lines: TotalsLine[],
 *   budgetTotals: {spending: number, savings: number, revenue: number,
 *   balance: number}, fundBalances: FundBalances,
 *   actuals: ?{range: {start: string, end: string},
 *   funds: Record<string, number>},
 *   projections: Projections}} FinanceTotalsReply
 */

/**
 * @typedef {{thisYear: number, lastYear: number, historyStart: ?string,
 *   lines: Record<string, *>}} Projections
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
    bankSnap, ledgerSnap] = await Promise.all([
    db.collection("finance_settings").doc("main").get(),
    db.collection("finance_lines").get(),
    db.collection("finance_budgets").get(),
    db.collection("finance_funds").get(),
    db.collection("finance_transfers").get(),
    db.collection("finance_bank_balances").get(),
    db.collection("finance_ledger").get(),
  ]);
  const rows = ledgerSnap.docs.map((/** @type {*} */ d) =>
    Object.assign({id: d.id}, d.data()));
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
  const day = today || Funds.churchToday();
  const year = Budget.openingYear(years, day, startMonth, asked);
  const budget = (year != null && budgets[year]) ||
    {year, amounts: {}, quarters: {}};

  const yearSums = Budget.rollupFor(lines, budget);
  const budgetTotals = Budget.budgetTotals(lines, budget.amounts || {});
  const quarterSums = [1, 2, 3, 4].map((quarter) =>
    Budget.rollupFor(lines, budget, {quarter}));
  const range = year == null ? null : Budget.fyRange(year, startMonth);
  const actual = range ? Ledger.actuals(rows, lines, range) :
    {lines: {}, funds: {}};
  const actualSums = Budget.rollup(lines, actual.lines);

  const projections = await projectionsFor(db, lines, startMonth, day);

  return {
    startMonth,
    years,
    publishedAt: Object.fromEntries(years
        .map((y) => [y, budgets[y].publishedAt || null])),
    year,
    range,
    lines: lines
        .sort((/** @type {*} */ a, /** @type {*} */ b) => a.number - b.number)
        .map((/** @type {*} */ l) => Object.assign({}, l, {
          budget: yearSums[l.id] || 0,
          quarters: quarterSums.map((q) => q[l.id] || 0),
          actual: actualSums[l.id] || 0,
        })),
    budgetTotals,
    fundBalances: fundBalances(fundsSnap, transfersSnap, bankSnap, rows, day),
    actuals: range ? {range, funds: actual.funds} : null,
    projections,
  };
}

/**
 * Last year's actual and this year's projected full year for every line,
 * from the Ledger and imported spending. Only rows from last year's first day
 * on are read; the earliest row of each tells whether a full year lies
 * behind them. Names never leave: the core keeps dates and cents only.
 * @param {*} db Firestore
 * @param {Array<*>} lines the Budget lines
 * @param {number} startMonth
 * @param {string} day YYYY-MM-DD, today
 * @return {Promise<Projections>}
 */
async function projectionsFor(db, lines, startMonth, day) {
  const thisYear = Budget.periodOf(day, startMonth).year;
  const from = Budget.fyRange(thisYear - 1, startMonth).start;
  const recent = (/** @type {string} */ name) =>
    db.collection(name).where("date", ">=", from).get();
  const first = (/** @type {string} */ name) =>
    db.collection(name).orderBy("date").limit(1).get();
  const [ledgerSnap, importSnap, firstLedger, firstImport] = await Promise.all([
    recent("finance_ledger"), recent(IMPORTED_SPENDING),
    first("finance_ledger"), first(IMPORTED_SPENDING),
  ]);
  const rows = (/** @type {*} */ snap) =>
    snap.docs.map((/** @type {*} */ d) => Object.assign({id: d.id}, d.data()));
  const earliest = rows(firstLedger).concat(rows(firstImport))
      .map((/** @type {*} */ r) => String(r.date || ""))
      .filter(Boolean)
      .sort()[0] || null;
  return Projection.projectAll(lines, rows(ledgerSnap), rows(importSnap),
      {today: day, startMonth, historyStart: earliest});
}

/**
 * Every fund's balance at the end of today, in FundsCore's order (General
 * first): starting balance, transfers, and the Ledger rows labelled with it.
 * @param {*} fundsSnap finance_funds
 * @param {*} transfersSnap finance_transfers
 * @param {*} bankSnap finance_bank_balances
 * @param {Array<*>} rows finance_ledger
 * @param {string} day YYYY-MM-DD
 * @return {FundBalances} balances, never who entered them
 */
function fundBalances(fundsSnap, transfersSnap, bankSnap, rows, day) {
  const docs = (/** @type {*} */ snap) =>
    snap.docs.map((/** @type {*} */ d) => Object.assign({id: d.id}, d.data()));
  const data = {
    funds: docs(fundsSnap),
    transfers: docs(transfersSnap),
    rows: Ledger.fundRows(rows),
    bankBalances: docs(bankSnap),
  };
  const bank = Funds.latestBankBalance(data.bankBalances, day);
  return {
    asOf: day,
    bank: bank ? {cents: bank.cents, asOf: bank.asOf} : null,
    funds: Funds.fundList(data, day),
  };
}

module.exports = {financeTotals};
