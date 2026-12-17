/**
 * The report door and publishing (MOS-33, ADR 0087).
 *
 * `financeReport` builds the Budget report (ReportCore) for any
 * range from the Ledger and the Budget, for `finance.reports` and up. It
 * carries totals by line and fund, never a giver's name. With action
 * `publish`, the treasurer (`finance.full`) freezes a copy in
 * finance_published_reports; publishing the same range again marks the older
 * copy superseded, which members stop seeing and staff still can.
 *
 * `publishedReports` is how a member (`finance.member_report`) reads: the
 * published copies that are not superseded, newest range first, and one of
 * them in Member view. Staff read Full detail, and superseded copies by id.
 *
 * Every finance_* collection is closed to all but `finance.full`, and
 * finance_published_reports is written only here, so a copy cannot be
 * altered after it is published.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const Access = require("./shared/access-core.js");
const Report = require("./shared/report-core.js");
const Funds = require("./shared/funds-core.js");

const PUBLISHED = "finance_published_reports";

/**
 * @param {string} code unauthenticated | permission-denied |
 *   invalid-argument | not-found
 * @param {string} message what to say
 * @return {Error} the refusal
 */
function refuse(code, message) {
  const err = /** @type {Error & {code?: string}} */ (new Error(message));
  err.code = code;
  return err;
}

/**
 * The signed-in account, or a refusal.
 * @param {*} db Firestore
 * @param {*} authCtx request.auth
 * @return {Promise<*>} users/{uid}
 */
async function accountOf(db, authCtx) {
  if (!authCtx || !authCtx.uid) {
    throw refuse("unauthenticated", "Sign in first.");
  }
  const snap = await db.collection("users").doc(authCtx.uid).get();
  return snap.exists ? snap.data() : {};
}

/**
 * @param {*} account users/{uid}
 * @return {boolean} sees Live totals: finance.reports or finance.full
 */
function isStaff(account) {
  return Access.financeReports(account) || Access.financeFull(account);
}

/**
 * @param {*} snap a query snapshot
 * @return {Array<*>} each doc's data with its id
 */
function docs(snap) {
  return snap.docs.map((/** @type {*} */ d) =>
    Object.assign({id: d.id}, d.data()));
}

/**
 * Everything the report reads. Rows keep dates, lines, funds and cents only.
 * @param {*} db Firestore
 * @return {Promise<*>} books for ReportCore.build, less range and today
 */
async function loadBooks(db) {
  const [settings, lines, budgets, funds, transfers, bank, ledger, qb] =
    await Promise.all([
      db.collection("finance_settings").doc("main").get(),
      db.collection("finance_lines").get(),
      db.collection("finance_budgets").get(),
      db.collection("finance_funds").get(),
      db.collection("finance_transfers").get(),
      db.collection("finance_bank_balances").get(),
      db.collection("finance_ledger").get(),
      db.collection("finance_settings").doc("quickbooks").get(),
    ]);
  const s = settings.exists ? settings.data() : {};
  /** @type {Record<number, *>} */
  const byYear = {};
  for (const d of budgets.docs) byYear[Number(d.id)] = d.data();
  return {
    startMonth: Number.isInteger(s.fyStartMonth) ? s.fyStartMonth : 1,
    churchName: typeof s.churchName === "string" ? s.churchName.trim() : "",
    years: Object.keys(byYear).map(Number).sort((a, b) => a - b),
    postedThrough: (qb.exists && qb.data().postedThrough) || null,
    lines: docs(lines).map((l) => ({
      id: l.id, number: l.number, name: l.name, parentId: l.parentId || null,
      kind: l.kind, retired: l.retired === true,
    })),
    budgets: byYear,
    funds: docs(funds),
    transfers: docs(transfers),
    bankBalances: docs(bank),
    rows: docs(ledger).map((r) => ({
      date: r.date, direction: r.direction, kind: r.kind,
      imported: r.imported === true, lineId: r.lineId || null,
      fundId: r.fundId || null, grossCents: r.grossCents || 0,
      netCents: r.netCents || 0,
    })),
  };
}

/**
 * The range asked for, or a refusal. None asked for: the last quarter that
 * has ended.
 * @param {*} data the request
 * @param {number} startMonth
 * @param {string} day YYYY-MM-DD, today
 * @return {{start: string, end: string}}
 */
function rangeOf(data, startMonth, day) {
  const r = data && data.range;
  if (r == null) return Report.lastQuarter(day, startMonth);
  if (!Report.isRange(r)) {
    throw refuse("invalid-argument",
        "Pick a first and last day, the first not after the last.");
  }
  return {start: r.start, end: r.end};
}

/**
 * Published copies, not superseded, newest range first.
 * @param {Array<*>} all finance_published_reports
 * @return {Array<*>}
 */
function current(all) {
  return all.filter((p) => !p.superseded).sort((a, b) =>
    (b.range.end).localeCompare(a.range.end) ||
    (b.range.start).localeCompare(a.range.start) ||
    String(b.publishedAt).localeCompare(String(a.publishedAt)));
}

/**
 * The Budget report for a range, as Live totals; or (action `publish`)
 * freeze it for members.
 * @param {*} db Firestore
 * @param {*} authCtx request.auth
 * @param {*} data {action?: 'build'|'publish', range?: {start, end}}, no
 *   range: the last quarter that has ended
 * @param {string} [today] YYYY-MM-DD, injected in tests
 * @param {Date} [now] injected in tests
 * @return {Promise<*>} build: {model, startMonth, churchName, years,
 *   postedThrough, today, reports: [{id, label, range, publishedAt, changed}],
 *   published: ?{id, publishedAt, changed}}; publish: {id, label,
 *   publishedAt}
 */
async function financeReport(db, authCtx, data, today, now) {
  const account = await accountOf(db, authCtx);
  if (!isStaff(account)) {
    throw refuse("permission-denied", "Finance reports only.");
  }
  const action = (data && data.action) || "build";
  if (action !== "build" && action !== "publish") {
    throw refuse("invalid-argument", "Unknown report action.");
  }
  if (action === "publish" && !Access.financeFull(account)) {
    throw refuse("permission-denied",
        "Only someone who keeps the books can publish.");
  }
  const day = today || Funds.churchToday();
  const [books, publishedSnap] = await Promise.all([
    loadBooks(db),
    // A few a year: read them all rather than keep an index for this.
    db.collection(PUBLISHED).get(),
  ]);
  const range = rangeOf(data, books.startMonth, day);
  const model = Report.build(Object.assign({}, books, {range, today: day}));
  const sameRange = docs(publishedSnap).filter((p) =>
    p.range && p.range.start === range.start && p.range.end === range.end);

  if (action === "publish") {
    const at = (now || new Date()).toISOString();
    const batch = db.batch();
    const ref = db.collection(PUBLISHED).doc();
    for (const p of sameRange) {
      if (!p.superseded) {
        batch.update(db.collection(PUBLISHED).doc(p.id), {superseded: true});
      }
    }
    batch.set(ref, {
      range, label: model.label, model, churchName: books.churchName,
      publishedBy: authCtx.uid, publishedAt: at, superseded: false,
    });
    await batch.commit();
    return {id: ref.id, label: model.label, publishedAt: at};
  }

  // Every copy members can read now, and whether its figures have moved since:
  // the tab shows where each period stands.
  const reports = current(docs(publishedSnap)).map((p) => ({
    id: p.id, label: p.label, range: p.range, publishedAt: p.publishedAt,
    changed: Report.changed(p.model,
        Report.build(Object.assign({}, books, {range: p.range, today: day}))),
  }));
  const standing = reports.find((p) =>
    p.range.start === range.start && p.range.end === range.end);
  return {
    model,
    today: day,
    reports,
    startMonth: books.startMonth,
    churchName: books.churchName,
    years: books.years,
    postedThrough: books.postedThrough,
    published: standing ? {
      id: standing.id,
      publishedAt: standing.publishedAt,
      changed: standing.changed,
    } : null,
  };
}

/**
 * Published reports: the list, and one of them (the id asked for, else the
 * newest). Members get Member view and never a superseded copy.
 * @param {*} db Firestore
 * @param {*} authCtx request.auth
 * @param {*} data {id?: string}
 * @return {Promise<{reports: Array<*>, report: ?*}>}
 */
async function publishedReports(db, authCtx, data) {
  const account = await accountOf(db, authCtx);
  if (!Access.canSeeFinance(account)) {
    throw refuse("permission-denied", "Finance reports only.");
  }
  const staff = isStaff(account);
  const all = docs(await db.collection(PUBLISHED).get());
  const list = current(all);
  const wanted = data && data.id;
  const pick = wanted ?
    all.find((p) => p.id === wanted && (staff || !p.superseded)) :
    list[0];
  if (wanted && !pick) {
    throw refuse("not-found", "That report is not published.");
  }
  return {
    reports: list.map((p) => ({
      id: p.id, label: p.label, range: p.range, publishedAt: p.publishedAt,
    })),
    report: pick ? {
      id: pick.id,
      label: pick.label,
      range: pick.range,
      publishedAt: pick.publishedAt,
      churchName: pick.churchName || "",
      superseded: pick.superseded === true,
      model: staff ? pick.model : Report.memberView(pick.model),
    } : null,
  };
}

module.exports = {financeReport, publishedReports};
