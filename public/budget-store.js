// Budget Store — the Budget tab's reads and writes (MOS-24).
//
// finance_lines/{id}        number, name, parentId, kind, retired
// finance_budgets/{year}    a published budget: year, amounts {lineId: cents},
//                           quarters {lineId: [q1..q4]}, membersSee {lineId: bool},
//                           publishedAt, publishedBy
// finance_budget_drafts/{id}  a draft: year, name, the same amounts, quarters
//                           and membersSee, plus what it would do to the lines:
//                           added [line], changes {lineId: {number?, name?,
//                           parentId?, retired?}}; and startedAt, from
// finance_settings/main     fyStartMonth (1–12, January when missing)
//
// All four are behind the closed finance door: only `finance.full` reads or
// writes them (ADR 0087). Other readers never come here: `finance.reports`
// calls the financeTotals function, members publishedBudgets.
//
// EVERYTHING is changed in a draft (ADR 0089), and `publishDraft` puts it into
// use in one write. A draft is its own collection, so nothing that reads
// budgets or lines (reports, pickers, projections) can count one by forgetting
// to ask. A year can have several drafts until one is published; the rest are
// then obsolete, and the only way on is to change the published budget. That is
// a draft too, marked `edits`: one a year, under the year itself as its id.
//
// A line with money in it for the draft's year can't be taken out, only
// renamed, given another amount, or moved under another line. And a line with
// money on it, in any year, can't take lines under it: a parent shows only the
// sum of its children, so its own money would vanish.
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
    const DRAFTS = 'finance_budget_drafts';
    // Where money that names a line is written: the Ledger, and imported
    // spending from before it.
    const MONEY = ['finance_ledger', 'finance_import_spending'];
    const SETTINGS = 'finance_settings';

    // The shapes BudgetCore works on (restated: its typedefs live in its own scope).
    /** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} BudgetLine */
    /** @typedef {{year?: ?number, amounts: Record<string, number>, quarters: Record<string, number[]>, membersSee?: Record<string, boolean>, publishedAt?: string, publishedBy?: ?string}} YearBudget */
    /** @typedef {{number?: number, name?: string, parentId?: ?string, retired?: boolean}} LineChange */
    /** @typedef {YearBudget & {id: string, year: number, name: string, edits: boolean, added: BudgetLine[], changes: Record<string, LineChange>, startedAt?: string, from?: ?number}} Draft */
    /** @typedef {{startMonth: number, lines: BudgetLine[], budgets: Record<number, YearBudget>, drafts: Record<string, Draft>}} Books */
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
     * @return {Promise<Books>}
     */
    async function loadAll(db) {
        const [settingsSnap, linesSnap, budgetsSnap, draftsSnap] = await Promise.all([
            db.collection(SETTINGS).doc('main').get(),
            db.collection(LINES).get(),
            db.collection(BUDGETS).get(),
            db.collection(DRAFTS).get(),
        ]);
        const settings = settingsSnap.exists ? settingsSnap.data() : {};
        const lines = linesSnap.docs.map((/** @type {*} */ d) => Object.assign({ id: d.id }, d.data(), {
            parentId: d.data().parentId || null,
            retired: d.data().retired === true,
        }));
        /** @type {Record<number, YearBudget>} */
        const budgets = {};
        for (const d of budgetsSnap.docs) budgets[Number(d.id)] = readBudget(d, Number(d.id));
        /** @type {Record<string, Draft>} */
        const drafts = {};
        for (const d of draftsSnap.docs) drafts[d.id] = readDraft(d);
        return {
            startMonth: Number.isInteger(settings.fyStartMonth) ? settings.fyStartMonth : 1,
            lines,
            budgets,
            drafts,
        };
    }

    /**
     * @param {*} snap a finance_budgets document @param {number} year
     * @return {YearBudget}
     */
    function readBudget(snap, year) {
        const d = snap.exists ? snap.data() : {};
        return Object.assign({}, d, {
            year,
            amounts: Object.assign({}, d.amounts),
            quarters: Object.assign({}, d.quarters),
            membersSee: Object.assign({}, d.membersSee),
        });
    }

    /**
     * @param {*} snap a finance_budget_drafts document that exists
     * @return {Draft}
     */
    function readDraft(snap) {
        const d = snap.data();
        return /** @type {Draft} */ (Object.assign(readBudget(snap, d.year), {
            id: snap.id,
            name: d.name || '',
            edits: d.edits === true,
            added: (d.added || []).slice(),
            changes: Object.assign({}, d.changes),
        }));
    }

    /**
     * The financial years a line has money in, spent or received.
     * @param {*} db @param {number} startMonth @param {string} lineId
     * @return {Promise<number[]>}
     */
    async function moneyYears(db, startMonth, lineId) {
        const snaps = await Promise.all(MONEY.map((name) => db.collection(name).where('lineId', '==', lineId).get()));
        const years = new Set();
        for (const snap of snaps) {
            for (const d of snap.docs) if (d.data().date) years.add(Core.periodOf(d.data().date, startMonth).year);
        }
        return [...years].sort();
    }

    /** @param {BudgetLine} l */
    const called = (l) => `${l.number} ${l.name}`;

    /**
     * Refuse a line that can't take lines under it: one with money on it in
     * any year, or with a budget in one.
     * @param {*} db @param {Books} books @param {BudgetLine} parent
     * @param {YearBudget[]} others the published budgets of other years
     */
    async function refuseParent(db, books, parent, others) {
        if (Core.holdsBudget(others, parent.id)) {
            throw new Error(`${called(parent)} has a budget in another year, so it can't take lines under it.`);
        }
        if ((await moneyYears(db, books.startMonth, parent.id)).length) {
            throw new Error(`${called(parent)} has money in it, so it can't take lines under it. Make a new line and move ${parent.name} into that.`);
        }
    }

    /** @param {Books} books @param {number} year @return {YearBudget[]} */
    const otherYears = (books, year) => Object.values(books.budgets).filter((b) => b.year !== year);

    /**
     * Read, inside a transaction, every budget and draft that mentions any of
     * these lines and work out each without them. Reads the stored copy, not
     * the screen's, so a write from another tab isn't undone.
     * @param {*} tx @param {*} db
     * @param {Books} books @param {string[]} lineIds
     * @param {Draft} except the draft being published: it and its year's budget are being written anyway
     * @return {Promise<Array<[*, YearBudget]>>}
     */
    async function withoutLines(tx, db, books, lineIds, except) {
        /** @type {Array<[*, YearBudget]>} */
        const out = [];
        if (!lineIds.length) return out;
        /** @type {Array<[string, string]>} */
        const places = [];
        for (const y of Object.keys(books.budgets)) if (Number(y) !== except.year) places.push([BUDGETS, y]);
        for (const id of Object.keys(books.drafts)) if (id !== except.id) places.push([DRAFTS, id]);
        for (const [name, id] of places) {
            const budgetRef = db.collection(name).doc(id);
            const snap = await tx.get(budgetRef);
            if (!snap.exists) continue;
            const copy = readBudget(snap, snap.data().year);
            const hit = lineIds.filter((id) => id in copy.amounts || id in copy.quarters);
            if (!hit.length) continue;
            for (const id of hit) {
                delete copy.amounts[id];
                delete copy.quarters[id];
            }
            out.push([budgetRef, copy]);
        }
        return out;
    }

    // ── Drafts ───────────────────────────────────────────────────────────────

    const GONE = 'This draft is no longer here: someone published or deleted it.';

    /** A draft as it is stored: its id is the document's own. @param {Draft} draft */
    const stored = ({ id, ...data }) => data;

    /**
     * Whether a draft can no longer be published: its year was published from
     * another one. Changing that year is now an edit of the published budget.
     * @param {Draft} draft @param {Record<number, YearBudget>} budgets
     */
    const obsolete = (draft, budgets) => !draft.edits && !!(budgets[draft.year] || {}).publishedAt;

    /**
     * Change the stored draft in one transaction. Starts from the stored copy,
     * not the screen's, so another tab's changes to other lines survive, and
     * refuses when the draft is gone rather than bringing it back.
     * @param {*} db @param {string} draftId
     * @param {(draft: Draft) => void} change
     * @return {Promise<Draft>}
     */
    async function changeDraft(db, draftId, change) {
        const ref = db.collection(DRAFTS).doc(draftId);
        return db.runTransaction(async (/** @type {*} */ tx) => {
            const snap = await tx.get(ref);
            if (!snap.exists) throw new Error(GONE);
            const next = readDraft(snap);
            change(next);
            tx.set(ref, stored(next));
            return next;
        });
    }

    /**
     * Start a draft for a year, as a copy of a budget or empty. A year can have
     * several. Not for a published year: that one is edited instead.
     * @param {*} db Firestore handle
     * @param {BudgetLine[]} lines
     * @param {number} year
     * @param {?YearBudget} from
     * @param {string} name which of the year's drafts this is
     * @param {Date} [now] injected in tests
     * @return {Promise<Draft>}
     */
    async function createDraft(db, lines, year, from, name, now) {
        const inUse = await db.collection(BUDGETS).doc(String(year)).get();
        if (inUse.exists && inUse.data().publishedAt) throw new Error(`FY${year} is already published. Edit that budget instead.`);
        const ref = db.collection(DRAFTS).doc();
        const draft = newDraft(ref.id, lines, year, from, { name: String(name || '').trim() || 'Draft', edits: false }, now);
        await ref.set(stored(draft));
        return draft;
    }

    /**
     * @param {string} id @param {BudgetLine[]} lines @param {number} year @param {?YearBudget} from
     * @param {{name: string, edits: boolean}} what @param {Date} [now]
     * @return {Draft}
     */
    function newDraft(id, lines, year, from, what, now) {
        return Object.assign({ id }, from ? Core.copyYear(from, lines, year) : { year, amounts: {}, quarters: {}, membersSee: {} }, what, {
            added: [],
            changes: {},
            from: from ? from.year : null,
            startedAt: (now || new Date()).toISOString(),
        });
    }

    /**
     * Start changing the budget in use for a year. One at a time, so two sets
     * of changes can't undo each other.
     * @param {*} db @param {BudgetLine[]} lines @param {YearBudget & {year: number}} budget @param {Date} [now]
     * @return {Promise<Draft>}
     */
    async function startEdits(db, lines, budget, now) {
        const ref = db.collection(DRAFTS).doc(String(budget.year));
        const draft = newDraft(ref.id, lines, budget.year, budget, { name: '', edits: true }, now);
        // Not a transaction: the browser's Firebase (9.6.1) refuses to write,
        // in one, a document that was deleted before, and publishing or
        // discarding deletes the last edits. Two people starting in the
        // same second share one draft, as neither has typed yet.
        const snap = await ref.get();
        if (snap.exists) throw new Error(`FY${budget.year} is already being changed. Open those changes instead.`);
        await ref.set(stored(draft));
        return draft;
    }

    /** @param {*} db @param {string} draftId */
    async function deleteDraft(db, draftId) {
        await db.collection(DRAFTS).doc(draftId).delete();
    }

    /**
     * Set a bottom line's amount in a draft, and its quarter split with it
     * (null for an even split). The two are written together so a split can
     * never be left behind adding up to an old amount.
     * @param {*} db Firestore handle
     * @param {BudgetLine[]} lines
     * @param {string} draftId
     * @param {string} lineId
     * @param {number} cents
     * @param {?number[]} quarters
     * @return {Promise<Draft>}
     */
    async function setAmount(db, lines, draftId, lineId, cents, quarters) {
        return changeDraft(db, draftId, (next) => {
            next.amounts[lineId] = cents;
            if (quarters) next.quarters[lineId] = quarters.slice();
            else delete next.quarters[lineId];
            const all = Core.draftLines(lines, next);
            const errors = Core.validateBudget(all, next).filter((/** @type {BudgetError} */ e) => e.lineId === lineId);
            if (errors.length) refuse(errors, all);
        });
    }

    /**
     * Whether members see the lines under this one once the draft is published.
     * @param {*} db @param {string} draftId @param {string} lineId @param {boolean} open
     */
    async function setMembersSee(db, draftId, lineId, open) {
        return changeDraft(db, draftId, (next) => {
            next.membersSee = Object.assign({}, next.membersSee, { [lineId]: open });
        });
    }

    /**
     * Add a line in a draft, or rename, renumber or move one. Its kind comes
     * from its parent, or from its number at the top; a line the church already
     * has keeps its kind. The church's own lines change when the draft is
     * published, and not before: a line for a new hire must not show up in a
     * picker while the idea is being weighed.
     * @param {*} db @param {Books} books @param {string} draftId
     * @param {{id?: string, number: number, name: *, parentId?: ?string}} edit
     * @return {Promise<{draft: Draft, line: BudgetLine}>}
     */
    async function saveLine(db, books, draftId, edit) {
        const id = edit.id || db.collection(LINES).doc().id;
        const parentId = edit.parentId || null;
        const own = books.lines.find((l) => l.id === id);
        const shown = Core.draftLines(books.lines, books.drafts[draftId]);
        const parent = shown.find((/** @type {BudgetLine} */ l) => l.id === parentId) || null;
        const was = shown.find((/** @type {BudgetLine} */ l) => l.id === id);
        const newParent = parent && (!was || was.parentId !== parentId) && Core.isBottom(shown, parent.id) ? parent : null;
        if (newParent) await refuseParent(db, books, newParent, otherYears(books, books.drafts[draftId].year));
        /** @type {BudgetLine} */
        const line = {
            id,
            number: edit.number,
            name: String(edit.name || '').trim(),
            parentId,
            kind: own ? own.kind : parent ? parent.kind : Core.kindForNumber(edit.number),
            retired: was ? was.retired : false,
        };
        const draft = await changeDraft(db, draftId, (next) => {
            if (own) {
                /** @type {LineChange} */
                const change = {};
                if (line.number !== own.number) change.number = line.number;
                if (line.name !== own.name) change.name = line.name;
                if (line.parentId !== own.parentId) change.parentId = line.parentId;
                if (line.retired !== own.retired) change.retired = line.retired;
                if (Object.keys(change).length) next.changes[id] = change;
                else delete next.changes[id];
            } else {
                next.added = next.added.filter((l) => l.id !== id).concat([line]);
            }
            const all = Core.draftLines(books.lines, next);
            const errors = Core.validateLines(all);
            if (errors.length) refuse(errors.filter((/** @type {BudgetError} */ e) => e.lineId === id).concat(errors), all);
            if (newParent) {
                if (Core.holdsBudget([next], newParent.id)) {
                    throw new Error(`${called(newParent)} has an amount of its own. Set it to 0 first, then give the amount to the lines under it.`);
                }
                delete next.amounts[newParent.id];
                delete next.quarters[newParent.id];
            }
        });
        return { draft, line };
    }

    /**
     * Take a line out. One only this draft has is gone; one the church has is
     * marked to retire when the draft is published (or to be deleted, when
     * nothing ever touched it). Refused while money sits in it for this year.
     * @param {*} db @param {Books} books @param {string} draftId @param {string} lineId
     * @return {Promise<Draft>}
     */
    async function removeLine(db, books, draftId, lineId) {
        const shown = Core.draftLines(books.lines, books.drafts[draftId]);
        const line = /** @type {BudgetLine} */ (shown.find((/** @type {BudgetLine} */ l) => l.id === lineId));
        await refuseRemoval(db, books, books.drafts[draftId].year, line);
        return changeDraft(db, draftId, (next) => {
            const all = Core.draftLines(books.lines, next);
            if (all.some((/** @type {BudgetLine} */ l) => l.parentId === lineId && !l.retired)) {
                throw new Error('Move or take out the lines under this one first.');
            }
            if (next.added.some((l) => l.id === lineId)) next.added = next.added.filter((l) => l.id !== lineId);
            else next.changes[lineId] = Object.assign({}, next.changes[lineId], { retired: true });
            delete next.amounts[lineId];
            delete next.quarters[lineId];
            if (next.membersSee) delete next.membersSee[lineId];
        });
    }

    /** @param {*} db @param {Books} books @param {number} year @param {BudgetLine} line */
    async function refuseRemoval(db, books, year, line) {
        if ((await moneyYears(db, books.startMonth, line.id)).includes(year)) {
            throw new Error(`${called(line)} has money in it for FY${year}, so it can't be taken out. Rename it, change its amount, or move it under another line.`);
        }
    }

    /**
     * Put back a line that was taken out, or bring back one retired long ago.
     * @param {*} db @param {Books} books @param {string} draftId @param {string} lineId
     */
    async function restoreLine(db, books, draftId, lineId) {
        const own = /** @type {BudgetLine} */ (books.lines.find((l) => l.id === lineId));
        return changeDraft(db, draftId, (next) => {
            const change = Object.assign({}, next.changes[lineId], { retired: false });
            if (!own.retired) delete (/** @type {LineChange} */ (change)).retired;
            if (Object.keys(change).length) next.changes[lineId] = change;
            else delete next.changes[lineId];
            const all = Core.draftLines(books.lines, next);
            const errors = Core.validateLines(all);
            if (errors.length) refuse(errors, all);
        });
    }

    /**
     * Whether a draft differs from a budget: one opened and left alone is
     * thrown away rather than left lying about.
     * @param {Draft} draft @param {YearBudget} budget @param {BudgetLine[]} lines
     */
    function draftChanged(draft, budget, lines) {
        const plain = (/** @type {*} */ o) => JSON.stringify(Object.keys(o || {}).sort().map((k) => [k, o[k]]));
        const copy = Core.copyYear(budget, lines, draft.year);
        return draft.added.length > 0 || Object.keys(draft.changes).length > 0
            || ['amounts', 'quarters', 'membersSee'].some((k) => plain(/** @type {*} */ (draft)[k]) !== plain(copy[k]));
    }

    /**
     * What a draft does to the lines, as text to compare two copies of it by.
     * @param {Draft} d
     */
    function lineWork(d) {
        const fields = (/** @type {string} */ id, /** @type {LineChange} */ c) => JSON.stringify([id, c.number, c.name, c.parentId, c.retired]);
        return d.added.map((l) => fields(l.id, l)).concat(Object.keys(d.changes).map((id) => fields(id, d.changes[id]))).sort().join();
    }

    /**
     * Put a draft into use: it becomes the year's budget, what it does to the
     * lines is done, and the draft is gone, all in one write. Everything is
     * checked again: money may have landed on a line since.
     * @param {*} db @param {Books} books freshly loaded
     * @param {string} draftId @param {?string} uid who published it
     * @param {Date} [now] injected in tests
     * @return {Promise<YearBudget>}
     */
    async function publishDraft(db, books, draftId, uid, now) {
        const before = books.drafts[draftId];
        if (!before) throw new Error(GONE);
        const year = before.year;
        if (obsolete(before, books.budgets)) {
            throw new Error(`FY${year} was already published from another draft. To change it, edit the published budget.`);
        }
        const after = Core.draftLines(books.lines, before);
        const others = otherYears(books, year);
        const retiring = books.lines.filter((l) => !l.retired && (before.changes[l.id] || {}).retired === true);
        const newParents = books.lines.filter((l) => Core.isBottom(books.lines, l.id) && !Core.isBottom(after, l.id));
        /** @type {string[]} */
        const untouched = [];
        for (const l of retiring) {
            await refuseRemoval(db, books, year, l);
            const money = await moneyYears(db, books.startMonth, l.id);
            const verdict = Core.removal(after, l.id, { budgets: others, usedLineIds: money.length ? [l.id] : [] });
            if (verdict === 'delete') untouched.push(l.id);
        }
        for (const l of newParents) await refuseParent(db, books, l, others);

        const draftRef = db.collection(DRAFTS).doc(draftId);
        return db.runTransaction(async (/** @type {*} */ tx) => {
            const snap = await tx.get(draftRef);
            if (!snap.exists) throw new Error(GONE);
            const draft = readDraft(snap);
            if (lineWork(draft) !== lineWork(before)) throw new Error('Someone else just changed this draft. Look it over again before publishing.');
            const all = Core.draftLines(books.lines, draft);
            const errors = Core.validateLines(all).concat(Core.validateBudget(all, draft));
            if (errors.length) refuse(errors, all);
            const cleared = await withoutLines(tx, db, books, newParents.map((l) => l.id).concat(untouched), before);
            for (const [ref, next] of cleared) tx.set(ref, next);
            for (const { id, ...data } of draft.added) tx.set(db.collection(LINES).doc(id), data);
            for (const l of books.lines) {
                if (untouched.includes(l.id)) tx.delete(db.collection(LINES).doc(l.id));
                else if (draft.changes[l.id]) tx.update(db.collection(LINES).doc(l.id), draft.changes[l.id]);
            }
            const budget = {
                year,
                amounts: draft.amounts,
                quarters: draft.quarters,
                membersSee: draft.membersSee || {},
                publishedAt: (now || new Date()).toISOString(),
                publishedBy: uid || null,
            };
            tx.set(db.collection(BUDGETS).doc(String(year)), budget);
            tx.delete(draftRef);
            return budget;
        });
    }

    // ── Settings ─────────────────────────────────────────────────────────────

    /**
     * @param {*} db Firestore handle
     * @param {Record<number, YearBudget>} budgets
     * @param {number} month
     */
    async function setStartMonth(db, budgets, month) {
        if (!Core.canChangeStartMonth(Object.keys(budgets))) {
            throw new Error('The year\'s start month is settled once a budget is published.');
        }
        if (!Number.isInteger(month) || month < 1 || month > 12) throw new Error('Pick a month.');
        await db.collection(SETTINGS).doc('main').set({ fyStartMonth: month }, { merge: true });
    }

    const BudgetStore = {
        loadAll,
        createDraft,
        startEdits,
        obsolete,
        deleteDraft,
        draftChanged,
        setAmount,
        setMembersSee,
        saveLine,
        removeLine,
        restoreLine,
        publishDraft,
        setStartMonth,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = BudgetStore;
    } else {
        /** @type {*} */ (global).BudgetStore = BudgetStore;
    }
}(typeof window !== 'undefined' ? window : globalThis));
