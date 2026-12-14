/**
 * Year-end statements on the server (MOS-34, ADR 0087).
 *
 * `financeStatements` is one callable for `finance.full`, with four actions:
 *
 *   preview   one giver's statement as a PDF, not kept. It may be drawn from
 *             a template that isn't saved yet, so the treasurer sees an edit
 *             before keeping it.
 *   generate  every statement for a calendar year (or only the givers
 *             named), kept in Storage at
 *             finance/statements/{year}/{giverId}.pdf
 *             with a record in finance_statements/{year}_{giverId} of what it
 *             listed, so a later change to those gifts shows as "needs a
 *             corrected statement". A whole-year run also takes away the
 *             statement of a giver who no longer has a gift that year.
 *   zip       every kept statement for the year in one .zip, kept beside
 *             them, for "Download all".
 *   logo      the church's logo for the top of the letter, or none.
 *
 * Who gets one, what is on it and the letter's words are StatementCore's;
 * the PDF is statement-pdf.js's. Files are read back by the treasurer through
 * Storage (finance/ is finance.full only) as a signed-in download, never a
 * shareable link.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const Access = require("./shared/access-core.js");
const Statement = require("./shared/statement-core.js");
const Funds = require("./shared/funds-core.js");
const {drawStatement} = require("./statement-pdf.js");
const {zipFiles} = require("./zip-store.js");

const RECORDS = "finance_statements";
const TEMPLATE_DOC = "statementTemplate";
const LOGO_PATH = "finance/statements/letterhead";
const LOGO_TYPES = ["image/png", "image/jpeg"];
const LOGO_MAX_BYTES = 1024 * 1024;

/**
 * @typedef {{
 *   save: (path: string, bytes: Uint8Array, type: string) => Promise<*>,
 *   read: (path: string) => Promise<?Uint8Array>,
 *   remove: (path: string) => Promise<*>,
 * }} Files
 * @typedef {{db: *, files: Files, now?: () => Date}} Deps
 */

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

/**
 * @param {*} y the request's year
 * @return {number} a calendar year
 */
function yearOf(y) {
  const n = Number(y);
  if (!Number.isInteger(n) || n < 2000 || n > 2100) {
    throw refuse("invalid-argument", "Pick a year.");
  }
  return n;
}

/**
 * @param {number} year
 * @param {string} giverId
 * @return {string} where its PDF is kept
 */
const pdfPath = (year, giverId) => `finance/statements/${year}/${giverId}.pdf`;
/**
 * @param {number} year
 * @return {string} where the year's .zip is kept
 */
const zipPath = (year) =>
  `finance/statements/${year}/${year} Giving Statements.zip`;

/**
 * @param {*} db
 * @return {Promise<*>} the saved template, or the seeded one
 */
async function templateOf(db) {
  const [snap, mainSnap] = await Promise.all([
    db.collection("finance_settings").doc(TEMPLATE_DOC).get(),
    db.collection("finance_settings").doc("main").get(),
  ]);
  const t = snap.exists ? snap.data() : {};
  const main = mainSnap.exists ? mainSnap.data() : {};
  return {
    body: typeof t.body === "string" && t.body.trim() ?
      t.body : Statement.DEFAULT_TEMPLATE.body,
    ...Statement.churchDetails(main, t),
    logo: t.logo || null,
  };
}

/**
 * Everything a year's statements are made from.
 * @param {*} db
 * @param {number} year
 * @return {Promise<*>}
 */
async function yearData(db, year) {
  const {from, to} = Statement.yearRange(year);
  const [rowsSnap, giversSnap, fundsSnap, recSnap, template] =
    await Promise.all([
      db.collection("finance_ledger").where("date", ">=", from)
          .where("date", "<=", to).get(),
      db.collection("finance_givers").get(),
      db.collection("finance_funds").get(),
      db.collection(RECORDS).where("year", "==", year).get(),
      templateOf(db),
    ]);
  const docs = (/** @type {*} */ snap) => snap.docs.map((/** @type {*} */ d) =>
    Object.assign({id: d.id}, d.data()));
  /** @type {Record<string, string>} */
  const fundNames = {[Funds.GENERAL]: "General"};
  for (const f of docs(fundsSnap)) fundNames[f.id] = f.name;
  return {
    models: Statement.statements(year, docs(giversSnap), docs(rowsSnap)),
    records: docs(recSnap),
    fundNames,
    template,
  };
}

/**
 * @param {Deps} deps
 * @param {*} template
 * @return {Promise<?{bytes: Uint8Array, type: string}>}
 */
async function logoOf(deps, template) {
  if (!template.logo || !template.logo.type) return null;
  const bytes = await deps.files.read(LOGO_PATH);
  return bytes ? {bytes, type: template.logo.type} : null;
}

/**
 * @param {*} s a statement
 * @param {*} template
 * @param {*} fundNames
 * @param {?{bytes: Uint8Array, type: string}} logo
 * @param {string} today YYYY-MM-DD
 * @return {Promise<Uint8Array>}
 */
function pdfOf(s, template, fundNames, logo, today) {
  const blocks = Statement.letter(template, s, {fundNames, today});
  return drawStatement(blocks, {logo,
    title: Statement.fileName(s, s.year).replace(/\.pdf$/, "")});
}

/**
 * @param {Deps} deps
 * @return {string} today where the church is
 */
const todayOf = (deps) => Funds.churchToday(deps.now ? deps.now() : new Date());

/**
 * A template sent with a preview: only its letter. The church's name and
 * address are Church details in Settings, never the draft's.
 * @param {*} t
 * @param {*} saved
 * @return {*}
 */
function draftTemplate(t, saved) {
  if (!t || typeof t !== "object") return saved;
  const draft = {
    body: String(t.body || "").slice(0, 20000),
    church: saved.church,
    churchAddress: saved.churchAddress,
    logo: saved.logo,
  };
  const errors = Statement.templateErrors(draft);
  if (errors.length) {
    throw refuse("invalid-argument", Statement.TEMPLATE_WORDS[errors[0]]);
  }
  return draft;
}

/** @type {Record<string, (deps: Deps, data: *, uid: string) => Promise<*>>} */
const ACTIONS = {
  async preview(deps, data) {
    const year = yearOf(data.year);
    const d = await yearData(deps.db, year);
    const s = data.giverId ?
      d.models.find((/** @type {*} */ m) => m.giverId === data.giverId) :
      d.models[0];
    if (!s) {
      throw refuse("not-found", data.giverId ?
        `That giver has no gifts in ${year}.` :
        `No one has a gift in ${year} yet.`);
    }
    const template = draftTemplate(data.template, d.template);
    const pdf = await pdfOf(s, template, d.fundNames,
        await logoOf(deps, template), todayOf(deps));
    return {fileName: Statement.fileName(s, year),
      pdf: Buffer.from(pdf).toString("base64")};
  },

  async generate(deps, data, uid) {
    const year = yearOf(data.year);
    const only = Array.isArray(data.giverIds) ?
      new Set(data.giverIds.map(String)) : null;
    const d = await yearData(deps.db, year);
    const errors = Statement.templateErrors(d.template);
    if (errors.length) {
      throw refuse("failed-precondition", Statement.TEMPLATE_WORDS[errors[0]]);
    }
    const logo = await logoOf(deps, d.template);
    const today = todayOf(deps);
    const stamp = deps.now ? deps.now() : new Date();
    let made = 0;
    for (const s of d.models) {
      if (only && !only.has(s.giverId)) continue;
      const pdf = await pdfOf(s, d.template, d.fundNames, logo, today);
      await deps.files.save(pdfPath(year, s.giverId), pdf, "application/pdf");
      await deps.db.collection(RECORDS).doc(`${year}_${s.giverId}`).set(
          Object.assign(Statement.record(s), {
            year,
            path: pdfPath(year, s.giverId),
            fileName: Statement.fileName(s, year),
            generatedAt: stamp,
            generatedBy: uid,
          }));
      made += 1;
    }
    let removed = 0;
    const has = new Set(d.models.map((/** @type {*} */ m) => m.giverId));
    for (const r of d.records) {
      if (has.has(r.giverId) || (only && !only.has(r.giverId))) continue;
      await deps.files.remove(pdfPath(year, r.giverId));
      await deps.db.collection(RECORDS).doc(r.id).delete();
      removed += 1;
    }
    return {made, removed};
  },

  async zip(deps, data) {
    const year = yearOf(data.year);
    const snap = await deps.db.collection(RECORDS)
        .where("year", "==", year).get();
    const records = snap.docs.map((/** @type {*} */ x) => x.data())
        .sort((/** @type {*} */ a, /** @type {*} */ b) =>
          String(a.name).localeCompare(String(b.name)));
    if (!records.length) {
      throw refuse("failed-precondition",
          `Make the ${year} statements first.`);
    }
    /** @type {Array<{name: string, bytes: Uint8Array}>} */
    const files = [];
    /** @type {Record<string, number>} */
    const seen = {};
    for (const r of records) {
      const bytes = await deps.files.read(pdfPath(year, r.giverId));
      if (!bytes) continue;
      let name = Statement.fileName(r, year);
      seen[name] = (seen[name] || 0) + 1;
      if (seen[name] > 1) name = name.replace(/\.pdf$/, ` (${seen[name]}).pdf`);
      files.push({name, bytes});
    }
    const path = zipPath(year);
    await deps.files.save(path,
        zipFiles(files, deps.now ? deps.now() : new Date()),
        "application/zip");
    return {path, fileName: `${year} Giving Statements.zip`,
      count: files.length};
  },

  async logo(deps, data, uid) {
    const ref = deps.db.collection("finance_settings").doc(TEMPLATE_DOC);
    if (!data.data) {
      await deps.files.remove(LOGO_PATH);
      await ref.set({logo: null, updatedBy: uid}, {merge: true});
      return {logo: null};
    }
    const type = String(data.type || "");
    if (LOGO_TYPES.indexOf(type) === -1) {
      throw refuse("invalid-argument", "Use a PNG or JPEG picture.");
    }
    const bytes = Buffer.from(String(data.data), "base64");
    if (!bytes.length || bytes.length > LOGO_MAX_BYTES) {
      throw refuse("invalid-argument", "Use a picture under 1 MB.");
    }
    // Drawn once now, so a picture pdf-lib can't read is refused here, not
    // in the middle of a year's run.
    try {
      await drawStatement([], {logo: {bytes, type}});
    } catch (e) {
      throw refuse("invalid-argument",
          "That picture didn't open. Try another.");
    }
    await deps.files.save(LOGO_PATH, bytes, type);
    const logo = {type, name: String(data.name || "").slice(0, 120)};
    await ref.set({logo, updatedBy: uid}, {merge: true});
    return {logo};
  },
};

/**
 * @param {Deps} deps
 * @param {*} authCtx request.auth
 * @param {*} data request.data
 * @return {Promise<*>}
 */
async function financeStatements(deps, authCtx, data) {
  if (!authCtx || !authCtx.uid) {
    throw refuse("unauthenticated", "Sign in first.");
  }
  const userSnap = await deps.db.collection("users").doc(authCtx.uid).get();
  if (!Access.financeFull(userSnap.exists ? userSnap.data() : {})) {
    throw refuse("permission-denied", "Statements are for the finance team.");
  }
  const name = String((data || {}).action);
  if (!Object.prototype.hasOwnProperty.call(ACTIONS, name)) {
    throw refuse("invalid-argument", "Unknown statements action.");
  }
  return ACTIONS[name](deps, data || {}, authCtx.uid);
}

module.exports = {financeStatements, pdfPath};
