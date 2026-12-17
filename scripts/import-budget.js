/**
 * @fileoverview MOS-24 — load a church's Budget lines and one year's Budget
 * from a CSV of the treasurer's spreadsheet.
 *
 * One-time, per church: it refuses to run when any Budget line already exists,
 * or when the year's Budget does. It writes a DRAFT (ADR 0089): the lines and
 * amounts come into use when the treasurer publishes it on the Budget tab.
 *
 * The CSV is the treasurer's own sheet, exported. Two layouts are read:
 *
 *   1. Columns `number, name, parent, amount` (any order, any case). `parent`
 *      is the parent line's number, blank for a top line.
 *   2. Mosaic's FY2027 sheet as it is: a header row with `Code`, `Description`
 *      and `Amount`, and no parent column. The parent is read from the layout:
 *      an indented name sits under the nearest line above it that isn't
 *      indented; an unindented 2100 sits under 2000; a round thousand is a top
 *      line. (So 2591, indented under 2500, is not put under 2590.)
 *
 * Rows without a numeric code (totals, the balance sheet) are not lines. A row
 * with lines under it is a parent: its amount is not stored, it is CHECKED. The
 * dry run adds up the children and reports every parent, and every
 * "… Total" / "Revenue" row, that doesn't match the sheet to the cent. A
 * spreadsheet export that rounded to whole dollars shows up here rather than in
 * the Budget tab.
 *
 * Usage:
 *   node scripts/import-budget.js --csv budget.csv --year 2027 \
 *       --project mosaic-hymn-database --i-mean-prod            # dry run
 *   ...same... --commit                                          # writes
 *
 * Dry run is the default and needs no credentials beyond reading. `--commit`
 * against the church project also needs `--i-mean-prod`.
 */

const fs = require('fs');

const Budget = require('../public/budget-core.js');

// ── CSV ────────────────────────────────────────────────────────────────────

/**
 * Rows of cells; quoted cells may hold commas, doubled quotes and newlines.
 * @param {*} text
 * @return {string[][]}
 */
function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    const s = String(text).replace(/^\uFEFF/, '');
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quoted) {
            if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
            else if (c === '"') quoted = false;
            else cell += c;
        } else if (c === '"') quoted = true;
        else if (c === ',') { row.push(cell); cell = ''; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && s[i + 1] === '\n') i++;
            row.push(cell); rows.push(row); row = []; cell = '';
        } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
}

/**
 * "$1,020.00 " → 102000, "(14,222)" → -1422200, "" → null.
 * @param {*} text
 * @return {?number}
 */
function sheetCents(text) {
    const raw = String(text == null ? '' : text).trim();
    if (!raw || raw === '-' || raw === '$-') return null;
    const negative = /^\(.*\)$/.test(raw) || /^[-−]/.test(raw);
    const cents = Budget.parseMoney(raw.replace(/[()\-−]/g, ''));
    if (cents == null) return null;
    return negative ? -cents : cents;
}

// ── Reading the sheet ──────────────────────────────────────────────────────

/**
 * @param {string[][]} rows
 * @return {{header: number, number: number, name: number, amount: number, parent: number}}
 */
function findColumns(rows) {
    for (let r = 0; r < rows.length; r++) {
        const cells = rows[r].map((c) => String(c).trim().toLowerCase());
        const at = (/** @type {string[]} */ ...names) => cells.findIndex((c) => names.includes(c));
        const number = at('number', 'code');
        const name = at('name', 'description');
        const amount = at('amount');
        if (number >= 0 && name >= 0 && amount >= 0) {
            return { header: r, number, name, amount, parent: at('parent') };
        }
    }
    throw new Error('No header row with number/code, name/description and amount.');
}

/**
 * The sheet as rows the importer understands.
 * @return {{lines: {number: number, name: string, parentNumber: ?number, amount: ?number}[],
 *   checks: {label: string, amount: number}[]}}
 * @param {*} text
 */
function readSheet(text) {
    const rows = parseCsv(text);
    const col = findColumns(rows);
    const lines = [];
    const checks = [];
    let lastUnindented = null;
    for (const cells of rows.slice(col.header + 1)) {
        const rawName = String(cells[col.name] || '');
        const name = rawName.trim();
        const codeText = String(cells[col.number] || '').trim();
        const amount = sheetCents(cells[col.amount]);
        const number = /^\d+(\.0+)?$/.test(codeText) ? Number(codeText) : null;
        if (number == null) {
            if (name && amount != null && /total/i.test(name)) checks.push({ label: name, amount });
            continue;
        }
        let parentNumber;
        if (col.parent >= 0) {
            const p = String(cells[col.parent] || '').trim();
            parentNumber = p ? Number(p) : null;
        } else if (/^\s/.test(rawName)) {
            if (!lastUnindented) throw new Error(`Line ${number} is indented with nothing above it.`);
            parentNumber = lastUnindented;
        } else {
            parentNumber = number % 1000 === 0 ? null : Math.floor(number / 1000) * 1000;
        }
        if (!/^\s/.test(rawName)) lastUnindented = number;
        lines.push({ number, name, parentNumber, amount });
    }
    return { lines, checks };
}

/**
 * Lines and a Budget ready to write, plus everything that doesn't add up.
 * @param {ReturnType<typeof readSheet>} sheet
 * @param {number} year
 * @param {() => string} newId
 */
function plan(sheet, year, newId) {
    /** @type {Record<number, string>} */
    const idByNumber = {};
    /** @type {string[]} */
    const problems = [];
    for (const row of sheet.lines) {
        if (idByNumber[row.number]) problems.push(`Line ${row.number} appears twice.`);
        idByNumber[row.number] = newId();
    }
    const lines = sheet.lines.map((row) => {
        const parentId = row.parentNumber == null ? null : idByNumber[row.parentNumber];
        if (row.parentNumber != null && !parentId) {
            problems.push(`Line ${row.number}'s parent ${row.parentNumber} isn't in the sheet.`);
        }
        return {
            id: idByNumber[row.number],
            number: row.number,
            name: row.name,
            parentId: parentId || null,
            kind: /** @type {string} */ (Budget.kindForNumber(row.number)),
            retired: false,
        };
    });
    /** @type {Record<string, number>} */
    const amounts = {};
    for (const row of sheet.lines) {
        const id = idByNumber[row.number];
        if (Budget.isBottom(lines, id)) amounts[id] = row.amount || 0;
    }
    const budget = { year, amounts, quarters: {} };

    for (const e of Budget.validateLines(lines).concat(Budget.validateBudget(lines, budget))) {
        const line = lines.find((l) => l.id === e.lineId);
        problems.push(`${line ? line.number : e.lineId}: ${Budget.errorWords(e.code)}`);
    }

    const sums = Budget.rollup(lines, amounts);
    for (const row of sheet.lines) {
        const id = idByNumber[row.number];
        if (Budget.isBottom(lines, id) || row.amount == null) continue;
        if (sums[id] !== row.amount) {
            problems.push(`${row.number} ${row.name}: the sheet says ${Budget.formatMoney(row.amount)}, ` +
                `its lines add up to ${Budget.formatMoney(sums[id])}.`);
        }
    }
    const totals = Budget.budgetTotals(lines, amounts);
    for (const check of sheet.checks) {
        const kind = /expense|spending/i.test(check.label) ? 'spending'
            : /revenue|income/i.test(check.label) ? 'revenue' : null;
        if (kind && totals[kind] !== check.amount) {
            problems.push(`${check.label}: the sheet says ${Budget.formatMoney(check.amount)}, ` +
                `the lines add up to ${Budget.formatMoney(totals[kind])}.`);
        }
    }
    return { lines, budget, totals, problems };
}

/**
 * The tree as text, the way the Budget tab will show it.
 * @param {ReturnType<typeof plan>} result
 * @return {string}
 */
function describe(result) {
    const sums = Budget.rollup(result.lines, result.budget.amounts);
    const tree = Budget.buildTree(result.lines);
    const out = [];
    for (const node of Budget.flatten(tree)) {
        const pad = '  '.repeat(node.depth);
        const label = `${pad}${node.line.number} ${node.line.name}`;
        out.push(`${label.padEnd(58)} ${Budget.formatMoney(sums[node.line.id]).padStart(13)}`);
    }
    const t = result.totals;
    out.push('');
    out.push(`Spending ${Budget.formatMoney(t.spending)} · Savings target ${Budget.formatMoney(t.savings)} · ` +
        `Revenue ${Budget.formatMoney(t.revenue)} · Balance ${Budget.formatMoney(t.balance)}`);
    return out.join('\n');
}

/**
 * @param {string[]} argv
 * @param {string} name
 * @return {?string}
 */
function flagValue(argv, name) {
    const at = argv.indexOf(name);
    if (at < 0) return null;
    const value = argv[at + 1];
    if (!value || value.startsWith('--')) return null;
    return value;
}

module.exports = { parseCsv, sheetCents, readSheet, plan, describe };

if (require.main === module) {
    (async () => {
        const argv = process.argv;
        const csvPath = flagValue(argv, '--csv');
        const year = Number(flagValue(argv, '--year'));
        if (!csvPath || !Number.isInteger(year)) {
            throw new Error('Pass --csv <file> and --year <financial year, e.g. 2027>.');
        }
        const projectId = require('./firebase-project').requireProject(argv);
        const commit = argv.includes('--commit');

        const admin = require('firebase-admin');
        admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId });
        const db = admin.firestore();

        const result = plan(readSheet(fs.readFileSync(csvPath, 'utf8')), year,
            () => db.collection('finance_lines').doc().id);

        console.log(`${commit ? 'COMMIT' : 'DRY RUN'} — FY${year} budget into ${projectId}`);
        console.log(`${result.lines.length} lines, ${Object.keys(result.budget.amounts).length} with an amount`);
        console.log('');
        console.log(describe(result));
        console.log('');
        if (result.problems.length) {
            console.log('Does not match the sheet:');
            for (const p of result.problems) console.log('  ✗ ' + p);
        } else {
            console.log('✓ Every parent and total matches the sheet to the cent.');
        }

        const existingLines = await db.collection('finance_lines').limit(1).get();
        const existingYear = await db.collection('finance_budgets').doc(String(year)).get();
        if (!existingLines.empty) console.log('✗ Budget lines already exist; this import is for an empty church.');
        if (existingYear.exists) console.log(`✗ FY${year} already has a budget.`);

        if (!commit) return;
        if (result.problems.length || !existingLines.empty || existingYear.exists) {
            throw new Error('Not writing: fix the problems above first.');
        }
        await db.collection('finance_budget_drafts').doc(`import-${year}`).create(Object.assign({}, result.budget, {
            name: 'Imported', edits: false,
            membersSee: {}, added: result.lines, changes: {}, from: null, startedAt: new Date().toISOString(),
        }));
        console.log(`Wrote a draft of FY${year} with ${result.lines.length} lines. Publish it on the Budget tab.`);
    })().catch((err) => {
        console.error(err.message || err);
        process.exit(1);
    });
}
