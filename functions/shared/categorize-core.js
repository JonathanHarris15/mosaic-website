// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/categorize-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Categorize Core — the spending categorizer's decisions (MOS-32).
//
// A charge from QuickBooks whose account matched no Budget line Needs a look
// (QuickBooksCore). Most of those are routine, so before a person sees one it
// goes through two steps, both under the church's dollar limit:
//
//   1. History: the vendor's last N filings (N = historyMin, 3 to start) all
//      went to one line that can still take charges. Filed, "auto · 17 past".
//   2. Jev (the app's AI assistant) picks a line. At or above the confidence
//      setting (90% to start), filed, "auto · Jev 92%".
//
// Anything over the limit, and anything neither step is sure of, stays in
// Needs a look with the best pick and a one-line reason, ready to accept in
// one click. The limit beats every confidence: a big charge always gets a
// person's eyes.
//
// Vendor history is the filings a person made: a line picked here, or an
// account chosen in QuickBooks. A line this categorizer chose is never
// history, so it can't teach itself.
//
// Settings live in finance_settings/main: autoFileLimitCents, jevConfidence,
// historyMin. History lives in finance_vendor_history/{vendorKey}. Vendor
// keys are VendorCore's.
//
// Loaded as a classic <script> (window.CategorizeCore) and exported for Node;
// copied into functions/shared/ by scripts/sync-shared-to-functions.js.

(function (global) {
    'use strict';

    /** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} BudgetLine */
    /** @typedef {{rowId: string, lineId: string, date: string, source: string}} Filing */
    /** @typedef {{autoFileLimitCents: number, jevConfidence: number, historyMin: number}} Settings */
    /** @typedef {{lineId: string, confidence: number}} JevPick */
    /** @typedef {{lineId: string, source: string, confidence: ?number, past: ?number, reason: string}} Suggestion */

    const DEFAULTS = Object.freeze({autoFileLimitCents: 15000, jevConfidence: 0.9, historyMin: 3});
    // Kept per vendor: plenty for a run of filings, small enough for one document.
    const HISTORY_KEEP = 50;
    // Past filings shown to Jev for one charge.
    const JEV_PAST = 10;
    // The lowest confidence a church may let Jev file at.
    const MIN_CONFIDENCE = 0.5;

    /**
     * The categorizer's settings from finance_settings/main, defaults for
     * anything missing or out of range.
     * @param {*} main
     * @return {Settings}
     */
    function settingsOf(main) {
        const m = main || {};
        const limit = Number.isInteger(m.autoFileLimitCents) && m.autoFileLimitCents >= 0
            ? m.autoFileLimitCents : DEFAULTS.autoFileLimitCents;
        const conf = typeof m.jevConfidence === 'number' && m.jevConfidence >= MIN_CONFIDENCE && m.jevConfidence <= 1
            ? m.jevConfidence : DEFAULTS.jevConfidence;
        const min = Number.isInteger(m.historyMin) && m.historyMin >= 2 && m.historyMin <= HISTORY_KEEP
            ? m.historyMin : DEFAULTS.historyMin;
        return {autoFileLimitCents: limit, jevConfidence: conf, historyMin: min};
    }

    /**
     * What a person typed in Finance settings, checked.
     * @param {{limitDollars: string, confidencePercent: string, historyMin: string}} form
     * @return {{ok: true, patch: Settings} | {ok: false, error: string}}
     */
    function settingsPatch(form) {
        const dollars = String(form.limitDollars || '').replace(/[$,\s]/g, '');
        if (!/^\d+(\.\d{1,2})?$/.test(dollars)) return {ok: false, error: 'Type the limit in dollars, like 150.'};
        const pct = String(form.confidencePercent || '').replace(/[%\s]/g, '');
        const conf = Number(pct);
        if (!/^\d+(\.\d+)?$/.test(pct) || conf < MIN_CONFIDENCE * 100 || conf > 100) {
            return {ok: false, error: `Jev's confidence is a percent from ${MIN_CONFIDENCE * 100} to 100.`};
        }
        const min = Number(String(form.historyMin || '').trim());
        if (!Number.isInteger(min) || min < 2 || min > 20) {
            return {ok: false, error: 'Past charges is a whole number from 2 to 20.'};
        }
        return {ok: true, patch: {
            autoFileLimitCents: Math.round(Number(dollars) * 100),
            jevConfidence: Math.round(conf * 10) / 1000,
            historyMin: min,
        }};
    }

    /**
     * The lines a charge can be filed to: active bottom spending lines.
     * @param {BudgetLine[]} lines
     * @return {BudgetLine[]}
     */
    function pickableLines(lines) {
        const all = lines || [];
        const parents = new Set(all.map((l) => l.parentId).filter(Boolean));
        return all.filter((l) => l.kind === 'spending' && !l.retired && !parents.has(l.id));
    }

    /** @param {BudgetLine} l @return {string} */
    function lineName(l) {
        return `${l.number} ${l.name}`;
    }

    /** @param {number} c @return {string} */
    function dollars(c) {
        const whole = Math.round(Math.abs(c));
        const s = (whole / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        return '$' + s.replace(/\.00$/, '');
    }

    /** @param {number} p 0–1 @return {number} */
    function percent(p) {
        return Math.round(p * 100);
    }

    /**
     * Filings newest first.
     * @param {Filing[]} filings
     * @return {Filing[]}
     */
    function newestFirst(filings) {
        return (filings || []).slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    }

    /**
     * The line the vendor's history settles on: its latest filings, at least
     * historyMin of them, all on one line that can still take charges.
     * @param {Filing[]} filings
     * @param {BudgetLine[]} lines
     * @param {Settings} settings
     * @return {?{lineId: string, past: number}} past = how many in a row
     */
    function historyPick(filings, lines, settings) {
        const sorted = newestFirst(filings);
        if (sorted.length < settings.historyMin) return null;
        const lineId = sorted[0].lineId;
        let past = 0;
        while (past < sorted.length && sorted[past].lineId === lineId) past++;
        if (past < settings.historyMin) return null;
        if (!pickableLines(lines).some((l) => l.id === lineId)) return null;
        return {lineId, past};
    }

    /**
     * Whether a row is the categorizer's to decide: a QuickBooks charge that
     * Needs a look, nobody has touched, and hasn't been asked about as it is.
     * @param {*} row
     * @return {boolean}
     */
    function wants(row) {
        if (!row || row.kind !== 'spending' || row.source !== 'quickbooks') return false;
        if (!row.needsLook || row.lineByHand === true) return false;
        if (row.quickbooks && row.quickbooks.deleted) return false;
        return !(row.suggestion && row.suggestion.for === signature(row));
    }

    /**
     * What makes a charge the same charge for the categorizer: a change to
     * any of these asks again.
     * @param {*} row
     * @return {string}
     */
    function signature(row) {
        const qb = row.quickbooks || {};
        return [row.who || '', row.grossCents, row.direction || '', row.memo || '', qb.accountId || ''].join('|');
    }

    /**
     * Decide one charge.
     * @param {*} row as stored, Needs a look
     * @param {{filings: Filing[], lines: BudgetLine[], settings: Settings, jev?: ?JevPick}} ctx
     * @return {{lineId: ?string, needsLook: boolean, lineSource: ?string, lineConfidence: ?number,
     *   linePast: ?number, lineReason: string, suggestion: ?Suggestion}} the row's fields
     */
    function decide(row, ctx) {
        const {settings} = ctx;
        const byId = new Map(pickableLines(ctx.lines).map((l) => [l.id, l]));
        const over = Math.abs(Number(row.grossCents) || 0) > settings.autoFileLimitCents;
        const history = historyPick(ctx.filings, ctx.lines, settings);
        const jev = ctx.jev && byId.has(ctx.jev.lineId) ? ctx.jev : null;

        /** @type {?Suggestion} */
        let pick = null;
        if (history) {
            const line = /** @type {BudgetLine} */ (byId.get(history.lineId));
            pick = {lineId: history.lineId, source: 'history', confidence: null, past: history.past,
                reason: `The last ${history.past} charges from ${row.who} went to ${lineName(line)}`};
        } else if (jev) {
            const line = /** @type {BudgetLine} */ (byId.get(jev.lineId));
            pick = {lineId: jev.lineId, source: 'jev', confidence: jev.confidence, past: null,
                reason: `Jev thinks ${lineName(line)} (${percent(jev.confidence)}% sure)`};
        }
        const sure = !!pick && (pick.source === 'history' || (pick.confidence || 0) >= settings.jevConfidence);
        if (pick && sure && !over) {
            return {
                lineId: pick.lineId, needsLook: false, lineSource: pick.source,
                lineConfidence: pick.confidence, linePast: pick.past,
                lineReason: pick.reason, suggestion: null,
            };
        }
        let why = String(row.lineReason || '');
        if (over) why = `Over the ${dollars(settings.autoFileLimitCents)} limit for filing by itself`;
        else if (pick) why = `Jev is ${percent(pick.confidence || 0)}% sure; it files by itself at ${percent(settings.jevConfidence)}%`;
        return {
            lineId: null, needsLook: true, lineSource: null, lineConfidence: null, linePast: null,
            lineReason: why, suggestion: pick,
        };
    }

    /**
     * Jev's answer to one charge, when it names a line it could pick.
     * Its confidence is the probability it gave that line.
     * @param {*} answer a TypeSafe choice answer
     * @param {BudgetLine[]} pickable
     * @return {?JevPick}
     */
    function readJev(answer, pickable) {
        if (!answer || typeof answer !== 'object') return null;
        const lineId = String(answer.choice || '');
        if (!pickable.some((l) => l.id === lineId)) return null;
        const p = answer.probabilities && typeof answer.probabilities === 'object'
            ? answer.probabilities[lineId] : undefined;
        const confidence = p !== undefined ? p : answer.confidence;
        if (typeof confidence !== 'number' || !(confidence >= 0 && confidence <= 1)) return null;
        return {lineId, confidence};
    }

    /** @param {string} rowId @return {string} */
    function questionId(rowId) {
        return 'row_' + rowId;
    }

    /** @param {string} qid @return {string} */
    function questionRow(qid) {
        return String(qid).replace(/^row_/, '');
    }

    /**
     * The question to put to Jev for a batch of charges.
     * @param {Array<{id: string, row: *, filings: Filing[]}>} items
     * @param {BudgetLine[]} lines all the church's Budget lines
     * @return {{state: *, questions: Record<string, *>}}
     */
    function jevQuestions(items, lines) {
        const pickable = pickableLines(lines);
        const byId = new Map((lines || []).map((l) => [l.id, l]));
        /** @type {Record<string, string>} */
        const criteria = {};
        for (const l of pickable) {
            const parent = l.parentId ? byId.get(l.parentId) : null;
            criteria[l.id] = lineName(l) + (parent ? ` (under ${lineName(parent)})` : '');
        }
        criteria.none = 'None of these lines fits this charge';
        /** @type {Record<string, *>} */
        const questions = {};
        for (const it of items) {
            const named = newestFirst(it.filings).slice(0, JEV_PAST)
                .filter((f) => byId.has(f.lineId))
                .map((f) => `${f.date}: ${lineName(/** @type {BudgetLine} */ (byId.get(f.lineId)))}`);
            questions[questionId(it.id)] = {
                type: 'choice',
                instructions: {
                    question: 'Which budget line should this church charge be filed to? Use what the vendor sells, '
                        + 'the memo, and where this vendor\'s charges went before. Choose none when no line fits.',
                    charge: {
                        who: String(it.row.who || ''),
                        amount: `${dollars(it.row.grossCents)} ${it.row.direction === 'in' ? 'refunded' : 'spent'}`,
                        memo: String(it.row.memo || ''),
                        date: String(it.row.date || ''),
                    },
                    pastFilings: named,
                },
                criteria,
            };
        }
        return {
            state: {task: 'A church treasurer files each charge from the church\'s bank and card accounts to one budget line.'},
            questions,
        };
    }

    /**
     * The filing a row adds to its vendor's history: only a line a person
     * placed, here or in QuickBooks. null when it adds none.
     * @param {string} rowId
     * @param {*} row
     * @return {?Filing}
     */
    function filingOf(rowId, row) {
        if (!row || row.kind !== 'spending' || !row.lineId || row.needsLook) return null;
        if (!String(row.who || '').trim()) return null;
        const source = row.lineByHand === true ? 'person' : row.lineSource === 'account' ? 'account' : null;
        if (!source) return null;
        return {rowId, lineId: row.lineId, date: String(row.date || ''), source};
    }

    /**
     * A vendor's history with one filing in: replacing that row's last one,
     * newest first, the oldest dropped past HISTORY_KEEP.
     * @param {Filing[]} history
     * @param {Filing} filing
     * @return {Filing[]}
     */
    function addFiling(history, filing) {
        const rest = (history || []).filter((f) => f.rowId !== filing.rowId);
        return newestFirst([filing, ...rest]).slice(0, HISTORY_KEEP);
    }

    /**
     * The Ledger's "came from" note on a line the categorizer filed.
     * @param {*} row
     * @return {string} '' when a person or QuickBooks placed it
     */
    function rowLabel(row) {
        if (!row || row.lineByHand === true || row.needsLook) return '';
        if (row.lineSource === 'history' && row.linePast) return `auto · ${row.linePast} past`;
        if (row.lineSource === 'jev' && typeof row.lineConfidence === 'number') {
            return `auto · Jev ${percent(row.lineConfidence)}%`;
        }
        return '';
    }

    const CategorizeCore = {
        DEFAULTS, HISTORY_KEEP,
        settingsOf, settingsPatch, pickableLines, historyPick, wants, signature, decide,
        readJev, questionId, questionRow, jevQuestions, filingOf, addFiling, rowLabel,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = CategorizeCore;
    } else {
        /** @type {*} */ (global).CategorizeCore = CategorizeCore;
    }
}(typeof window !== 'undefined' ? window : globalThis));
