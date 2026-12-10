// Budget Store — the Budget tab's reads and writes (MOS-24).
//
// finance_lines/{id}        number, name, parentId, kind, retired
// finance_budgets/{year}    year, amounts {lineId: cents}, quarters {lineId: [q1..q4]}
// finance_settings/main     fyStartMonth (1–12, January when missing)
//
// All three are behind the closed finance door: only `finance.full` reads or
// writes them (ADR 0087). Readers holding only `finance.reports` never come
// here; they call the financeTotals function.
//
// Every write is checked by BudgetCore against the WHOLE tree as it will be
// after the write, so the screen can't save what the model refuses. A refusal
// throws an Error whose message is written for the treasurer to read.
//
// Loaded as a classic <script> (window.BudgetStore) and exported for Node.

(function (global) {
    'use strict';

    const Core = (typeof require === 'function' && typeof module !== 'undefined' && module.exports)
        ? require('./budget-core.js')
        : /** @type {*} */ (global).BudgetCore;

    const LINES = 'finance_lines';
    const BUDGETS = 'finance_budgets';
    const SETTINGS = 'finance_settings';

    // The shapes BudgetCore works on (restated: its typedefs live in its own scope).
    /** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} BudgetLine */
    /** @typedef {{year?: ?number, amounts: Record<string, number>, quarters: Record<string, number[]>}} YearBudget */
    /** @typedef {{code: string, lineId: string}} BudgetError */

    /**
     * @param {BudgetError[]} errors
     * @param {?BudgetLine[]} lines
     * @return {never}
     */
    function refuse(errors, lines) {
        const first = errors[0];
        const line = lines && lines.find((l) => l.id === first.lineId);
        const err = /** @type {Error & {code?: string}} */ (new Error((line ? `${line.number} ${line.name}: ` : '') + Core.errorWords(first.code)));
        err.code = first.code;
        throw err;
    }

    // ── Reading ──────────────────────────────────────────────────────────────

    /**
     * @param {*} db Firestore handle
     * @return {Promise<{startMonth: number, lines: BudgetLine[], budgets: Record<number, YearBudget>}>}
     */
    async function loadAll(db) {
        const [settingsSnap, linesSnap, budgetsSnap] = await Promise.all([
            db.collection(SETTINGS).doc('main').get(),
            db.collection(LINES).get(),
            db.collection(BUDGETS).get(),
        ]);
        const settings = settingsSnap.exists ? settingsSnap.data() : {};
        const lines = linesSnap.docs.map((/** @type {*} */ d) => Object.assign({ id: d.id }, d.data(), {
            parentId: d.data().parentId || null,
            retired: d.data().retired === true,
        }));
        /** @type {Record<number, YearBudget>} */
        const budgets = {};
        for (const d of budgetsSnap.docs) {
            const data = d.data();
            budgets[Number(d.id)] = {
                year: Number(d.id),
                amounts: data.amounts || {},
                quarters: data.quarters || {},
            };
        }
        return {
            startMonth: Number.isInteger(settings.fyStartMonth) ? settings.fyStartMonth : 1,
            lines,
            budgets,
        };
    }

    // ── Lines ────────────────────────────────────────────────────────────────

    /**
     * Add a line, or rename, renumber or move one. Its kind comes from its
     * parent, or from its number at the top. A line that holds a budget in any
     * year can't take lines under it: its money would vanish from the totals.
     * Empty (zero) entries on that parent are cleared in the same write.
     * @param {*} db Firestore handle
     * @param {BudgetLine[]} lines
     * @param {Record<number, YearBudget>} budgets
     * @param {{id?: string, number: number, name: *, parentId?: ?string}} edit
     * @return {Promise<BudgetLine>}
     */
    async function saveLine(db, lines, budgets, edit) {
        const ref = edit.id ? db.collection(LINES).doc(edit.id) : db.collection(LINES).doc();
        const before = /** @type {Partial<BudgetLine>} */ (lines.find((l) => l.id === edit.id) || {});
        const parent = lines.find((l) => l.id === (edit.parentId || null));
        const line = {
            id: ref.id,
            number: edit.number,
            name: String(edit.name || '').trim(),
            parentId: edit.parentId || null,
            kind: parent ? parent.kind : Core.kindForNumber(edit.number),
            retired: before.retired === true,
        };
        const after = lines.filter((l) => l.id !== line.id).concat([line]);
        const errors = Core.validateLines(after);
        if (errors.length) refuse(errors, after);
        const newParent = parent && parent.id !== before.parentId && Core.isBottom(lines, parent.id) ? parent : null;
        if (newParent && Core.holdsBudget(Object.values(budgets), newParent.id)) {
            throw new Error(`${newParent.number} ${newParent.name} has a budget. Move its amount to a line of its own first.`);
        }
        const { id, ...data } = line;
        await db.runTransaction(async (/** @type {*} */ tx) => {
            const cleared = newParent ? await withoutLine(tx, db, budgets, newParent.id) : [];
            for (const [budgetRef, next] of cleared) tx.set(budgetRef, next);
            tx.set(ref, data);
        });
        return line;
    }

    /**
     * Read, inside a transaction, every budget year that mentions a line and
     * work out each without it. Reads the stored copy, not the screen's, so a
     * write from another tab isn't undone.
     * @param {*} tx @param {*} db
     * @param {Record<number, YearBudget>} budgets @param {string} lineId
     * @return {Promise<Array<[*, YearBudget]>>}
     */
    async function withoutLine(tx, db, budgets, lineId) {
        /** @type {Array<[*, YearBudget]>} */
        const out = [];
        for (const year of Object.keys(budgets)) {
            const budgetRef = db.collection(BUDGETS).doc(String(year));
            const stored = readBudget(await tx.get(budgetRef), Number(year));
            if (!(lineId in stored.amounts) && !(lineId in stored.quarters)) continue;
            delete stored.amounts[lineId];
            delete stored.quarters[lineId];
            out.push([budgetRef, stored]);
        }
        return out;
    }

    /**
     * @param {*} snap a finance_budgets document @param {number} year
     * @return {YearBudget}
     */
    function readBudget(snap, year) {
        const d = snap.exists ? snap.data() : {};
        return { year, amounts: Object.assign({}, d.amounts), quarters: Object.assign({}, d.quarters) };
    }

    /**
     * Take a line away: delete it when nothing has touched it, otherwise retire it.
     * @param {*} db Firestore handle
     * @param {BudgetLine[]} lines
     * @param {Record<number, YearBudget>} budgets
     * @param {string} lineId
     * @return {Promise<'deleted'|'retired'>}
     */
    async function removeLine(db, lines, budgets, lineId) {
        const verdict = Core.removal(lines, lineId, { budgets: Object.values(budgets) });
        if (verdict === 'has-children') {
            throw new Error('Move or remove the lines under this one first.');
        }
        if (verdict === 'retire') {
            await db.collection(LINES).doc(lineId).update({ retired: true });
            return 'retired';
        }
        await db.runTransaction(async (/** @type {*} */ tx) => {
            const cleared = await withoutLine(tx, db, budgets, lineId);
            for (const [budgetRef, next] of cleared) tx.set(budgetRef, next);
            tx.delete(db.collection(LINES).doc(lineId));
        });
        return 'deleted';
    }

    /**
     * @param {*} db Firestore handle
     * @param {BudgetLine[]} lines
     * @param {string} lineId
     */
    async function restoreLine(db, lines, lineId) {
        const line = /** @type {BudgetLine} */ (lines.find((l) => l.id === lineId));
        const after = lines.map((l) => (l.id === lineId ? Object.assign({}, l, { retired: false }) : l));
        const errors = Core.validateLines(after);
        if (errors.length) refuse(errors, after);
        await db.collection(LINES).doc(line.id).update({ retired: false });
    }

    // ── Amounts ──────────────────────────────────────────────────────────────

    /**
     * Set a bottom line's amount for one year, and its quarter split with it
     * (null for an even split). The two are written together so a split can
     * never be left behind adding up to an old amount.
     * @param {*} db Firestore handle
     * @param {BudgetLine[]} lines
     * @param {YearBudget} budget
     * @param {string} lineId
     * @param {number} cents
     * @param {?number[]} quarters
     * @return {Promise<YearBudget>}
     */
    async function setAmount(db, lines, budget, lineId, cents, quarters) {
        const ref = db.collection(BUDGETS).doc(String(budget.year));
        return db.runTransaction(async (/** @type {*} */ tx) => {
            // Start from the stored year, not the screen's copy, so another
            // tab's amounts on other lines survive this write.
            const next = readBudget(await tx.get(ref), /** @type {number} */ (budget.year));
            next.amounts[lineId] = cents;
            if (quarters) next.quarters[lineId] = quarters.slice();
            else delete next.quarters[lineId];
            const errors = Core.validateBudget(lines, next).filter((/** @type {BudgetError} */ e) => e.lineId === lineId);
            if (errors.length) refuse(errors, lines);
            tx.set(ref, next);
            return next;
        });
    }

    /**
     * Start a new year as a copy of another. Refused when that year already
     * exists, so starting it twice can't wipe edits.
     * @param {*} db Firestore handle
     * @param {BudgetLine[]} lines
     * @param {?YearBudget} fromBudget
     * @param {number} year
     * @return {Promise<YearBudget>}
     */
    async function startYear(db, lines, fromBudget, year) {
        const ref = db.collection(BUDGETS).doc(String(year));
        const next = fromBudget
            ? Core.copyYear(fromBudget, lines, year)
            : { year, amounts: {}, quarters: {} };
        await db.runTransaction(async (/** @type {*} */ tx) => {
            const snap = await tx.get(ref);
            if (snap.exists) throw new Error(`FY${year} has already been started.`);
            tx.set(ref, next);
        });
        return next;
    }

    // ── Settings ─────────────────────────────────────────────────────────────

    /**
     * @param {*} db Firestore handle
     * @param {Record<number, YearBudget>} budgets
     * @param {number} month
     */
    async function setStartMonth(db, budgets, month) {
        if (!Core.canChangeStartMonth(Object.keys(budgets))) {
            throw new Error('The year\'s start month is settled once a budget year exists.');
        }
        if (!Number.isInteger(month) || month < 1 || month > 12) throw new Error('Pick a month.');
        await db.collection(SETTINGS).doc('main').set({ fyStartMonth: month }, { merge: true });
    }

    const BudgetStore = {
        loadAll,
        saveLine,
        removeLine,
        restoreLine,
        setAmount,
        startYear,
        setStartMonth,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = BudgetStore;
    } else {
        /** @type {*} */ (global).BudgetStore = BudgetStore;
    }
}(typeof window !== 'undefined' ? window : globalThis));
