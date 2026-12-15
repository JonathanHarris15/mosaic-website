// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/statement-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Statement Core — the pure model for Year-end statements (MOS-34).
//
// A Year-end statement is the letter for one Giver listing that calendar
// year's gifts and their total, for taxes (CONTEXT.md, Giving and finance).
// What lives here, and nowhere else:
//
//   1. Who gets one, and what is on it (`statements`). A gift is a Ledger row
//      of kind gift, money in, from a Giver, not Imported history. So
//      anonymous cash (no giver), Registration payments (their own kind),
//      spending and deposits never appear. The amount is gross: what the
//      giver gave, before any card fee.
//   2. Whether a statement made earlier still matches the Ledger
//      (`stateOf`): a gift added, removed, or changed in date, amount or fund
//      since it was made means the giver needs a corrected one.
//   3. The letter (`letter`): the church's template with its placeholders
//      filled, as blocks the PDF and the preview both draw. The seeded
//      template is the treasurer's own year-end letter.
//
// The year is the calendar year, January to December, even when the
// financial year starts in another month: statements are for taxes.
//
// Dates are YYYY-MM-DD strings, which compare as text. Money is whole cents.
//
// Loaded as a classic <script> (window.StatementCore) and exported for Node;
// copied into functions/shared/ by scripts/sync-shared-to-functions.js.

(function (global) {
    'use strict';

    /**
     * @typedef {{id: string, name: string, address?: string, mergedInto?: ?string}} Giver
     * @typedef {{id: string, date: string, direction: string, kind: string, giverId: ?string,
     *   grossCents: number, fundId?: string, imported?: boolean}} Row
     * @typedef {{id: string, date: string, cents: number, fundId: string}} Gift
     * @typedef {{giverId: string, year: number, name: string, address: string, gifts: Gift[], totalCents: number}} Statement
     * @typedef {{giverId?: string, name?: string, totalCents: number, giftIds: string[], fingerprint: string}} StatementRecord
     * @typedef {'new'|'made'|'correct'|'gone'} State
     * @typedef {{body: string, church?: string, churchAddress?: string}} Template
     * @typedef {{church?: string, churchAddress?: string, fundNames?: Record<string, string>, today: string}} LetterContext
     * @typedef {{kind: 'text', lines: string[]} | {kind: 'gifts', rows: Array<{date: string, amount: string, fund: string}>, showFund: boolean, total: string}} Block
     */

    const GENERAL = 'general';
    const MONTHS = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July',
        'August', 'September', 'October', 'November', 'December']);

    /** Every placeholder a template may use. */
    const PLACEHOLDERS = Object.freeze(['name', 'address', 'year', 'total', 'gifts', 'date', 'church', 'churchAddress']);

    // The treasurer's FY2025 letter, word for word, with the giver's details,
    // the church's name and address, the year and the total made placeholders.
    // A blank line starts a new paragraph; {gifts} on a line of its own is
    // where the list of gifts goes.
    const DEFAULT_BODY = [
        '{name}',
        '{address}',
        'Notice: For Tax Purposes',
        '',
        'We thank God for you. Your gifts to {church} throughout {year} are gratefully acknowledged.',
        '',
        'Because of your contributions, our congregation has been able to support the work of Jesus Christ locally, regionally, and around the world.',
        '',
        'Our records show that you gave {total}. There is an itemized statement of your contributions for {year}, according to our records below. If you have any concerns about the accuracy of this information, please let us know.',
        '',
        '{gifts}',
        '',
        'For income tax purposes, it is important for us to state here that you did not receive any goods or services in return for any of these contributions other than intangible religious benefits. You made these gifts out of your own generosity and commitment to Jesus Christ.',
        '',
        'Once again, thank you for your generous commitment to the work of Jesus Christ through this church.',
        '',
        'Sincerely,',
        '{church}',
        '{churchAddress}',
    ].join('\n');

    /** @type {Readonly<Template>} */
    const DEFAULT_TEMPLATE = Object.freeze({ body: DEFAULT_BODY, church: '', churchAddress: '' });

    // ── Who gets one ─────────────────────────────────────────────────────────

    /** @param {number} year @return {{from: string, to: string}} */
    function yearRange(year) {
        return { from: `${year}-01-01`, to: `${year}-12-31` };
    }

    /**
     * Whether a Ledger row belongs on a statement: a gift, money in, from a
     * Giver, and not Imported history.
     * @param {Row} row
     */
    function isStatementGift(row) {
        return row.kind === 'gift' && row.direction === 'in' && !!row.giverId && row.imported !== true;
    }

    /**
     * One statement per Giver with a gift in the calendar year, by name.
     * @param {number} year
     * @param {Array<*>} givers Givers (Giver)
     * @param {Array<*>} rows Ledger rows (Row; any range, this keeps the year's)
     * @return {Statement[]}
     */
    function statements(year, givers, rows) {
        const { from, to } = yearRange(year);
        /** @type {Record<string, Gift[]>} */
        const byGiver = {};
        for (const r of rows) {
            if (!isStatementGift(r) || r.date < from || r.date > to) continue;
            const id = /** @type {string} */ (r.giverId);
            (byGiver[id] = byGiver[id] || []).push({ id: r.id, date: r.date, cents: r.grossCents, fundId: r.fundId || GENERAL });
        }
        /** @type {Statement[]} */
        const out = [];
        for (const g of givers) {
            const gifts = byGiver[g.id];
            if (!gifts || g.mergedInto) continue;
            gifts.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
            out.push({
                giverId: g.id,
                year,
                name: g.name,
                address: String(g.address || '').trim(),
                gifts,
                totalCents: gifts.reduce((sum, x) => sum + x.cents, 0),
            });
        }
        return out.sort(byName);
    }

    /** @param {{name?: string}} a @param {{name?: string}} b */
    function byName(a, b) {
        return String(a.name || '').localeCompare(String(b.name || ''));
    }

    // ── Needs a corrected statement ──────────────────────────────────────────

    /**
     * Everything printed about the gifts, as one string: a change to any of
     * it means the paper the giver holds is wrong.
     * @param {Statement} s
     * @return {string}
     */
    function fingerprint(s) {
        return s.gifts.map((g) => `${g.id}|${g.date}|${g.cents}|${g.fundId}`).join(';');
    }

    /**
     * What is kept about a statement once it is made, so a later change shows.
     * @param {Statement} s
     * @return {StatementRecord}
     */
    function record(s) {
        return { giverId: s.giverId, name: s.name, totalCents: s.totalCents, giftIds: s.gifts.map((g) => g.id), fingerprint: fingerprint(s) };
    }

    /**
     * new: has gifts, never made. made: matches the Ledger. correct: made, but
     * the gifts changed since. gone: made, but the giver has no gifts now.
     * @param {?StatementRecord} rec
     * @param {?Statement} s
     * @return {State}
     */
    function stateOf(rec, s) {
        if (!rec) return 'new';
        if (!s) return 'gone';
        return rec.fingerprint === fingerprint(s) ? 'made' : 'correct';
    }

    /**
     * The Statements list for a year: each giver with gifts, and each giver a
     * statement was made for, with its state, by name.
     * @param {Statement[]} models
     * @param {Array<*>} records StatementRecords
     * @return {Array<{giverId: string, name: string, totalCents: number, gifts: number, state: State, statement: ?Statement, record: ?StatementRecord}>}
     */
    function yearList(models, records) {
        /** @type {Record<string, StatementRecord>} */
        const recs = {};
        for (const r of records) if (r.giverId) recs[r.giverId] = r;
        /** @type {Array<{giverId: string, name: string, totalCents: number, gifts: number, state: State, statement: ?Statement, record: ?StatementRecord}>} */
        const out = models.map((m) => ({
            giverId: m.giverId, name: m.name, totalCents: m.totalCents, gifts: m.gifts.length,
            state: stateOf(recs[m.giverId] || null, m), statement: m, record: recs[m.giverId] || null,
        }));
        const has = new Set(models.map((m) => m.giverId));
        for (const r of records) {
            if (!r.giverId || has.has(r.giverId)) continue;
            out.push({ giverId: r.giverId, name: r.name || '', totalCents: 0, gifts: 0, state: 'gone', statement: null, record: r });
        }
        return out.sort(byName);
    }

    /** @param {Array<{state: State}>} list */
    function counts(list) {
        const c = { total: list.length, made: 0, new: 0, correct: 0, gone: 0 };
        for (const x of list) c[x.state] += 1;
        return c;
    }

    // ── The letter ───────────────────────────────────────────────────────────

    /** @param {number} cents @return {string} "$1,020.00" */
    function money(cents) {
        const v = Math.abs(Math.round(cents || 0));
        const text = `$${Math.floor(v / 100).toLocaleString('en-US')}.${String(v % 100).padStart(2, '0')}`;
        return cents < 0 ? `-${text}` : text;
    }

    /** @param {string} day @return {string} "01/19/2027" */
    function slashDate(day) {
        const [y, m, d] = day.split('-');
        return `${m}/${d}/${y}`;
    }

    /** @param {string} day @return {string} "January 12, 2028" */
    function longDate(day) {
        const [y, m, d] = day.split('-').map(Number);
        return `${MONTHS[m - 1]} ${d}, ${y}`;
    }

    const TOKEN = /\{([A-Za-z]+)\}/g;
    /** @param {string} body */
    const tokensIn = (body) => Array.from(String(body || '').matchAll(TOKEN), (m) => m[1]);

    /**
     * What stops a template being saved.
     * @param {Template} t
     * @return {string[]} codes: gifts, name, unknown
     */
    function templateErrors(t) {
        const used = tokensIn(t.body);
        if (!/^[ \t]*\{gifts\}[ \t]*$/m.test(String(t.body || ''))) return ['gifts'];
        if (used.indexOf('name') === -1) return ['name'];
        if (used.some((x) => PLACEHOLDERS.indexOf(x) === -1)) return ['unknown'];
        return [];
    }

    /**
     * What is worth a second look but may be saved.
     * @param {Template} t
     * @return {string[]} codes: irs
     */
    function templateWarnings(t) {
        return /goods or services/i.test(String(t.body || '')) ? [] : ['irs'];
    }

    // What the treasurer sees in place of each placeholder while editing the
    // letter: words in square brackets, never {code}. The saved letter keeps
    // the {placeholders}; fieldsToWords and wordsToFields turn one into the
    // other, and anything else in brackets is left as the treasurer typed it.
    /** @type {Readonly<Record<string, string>>} */
    const FIELD_WORDS = Object.freeze({
        name: "Giver's name",
        address: "Giver's address",
        year: 'Year',
        total: 'Total given',
        gifts: 'List of gifts',
        date: "Today's date",
        church: 'Church name',
        churchAddress: 'Church address',
    });

    /** @param {string} body a saved letter @return {string} the letter as edited */
    function fieldsToWords(body) {
        return String(body || '').replace(/\{([A-Za-z]+)\}/g, (all, key) =>
            Object.prototype.hasOwnProperty.call(FIELD_WORDS, key) ? `[${FIELD_WORDS[key]}]` : all);
    }

    /** @param {string} text the letter as edited @return {string} the letter as saved */
    function wordsToFields(text) {
        /** @type {Record<string, string>} */
        const byWords = {};
        for (const k of Object.keys(FIELD_WORDS)) byWords[FIELD_WORDS[k].toLowerCase()] = k;
        return String(text || '').replace(/\[([^\]\n]+)\]/g, (all, words) => {
            const key = byWords[String(words).trim().toLowerCase()];
            return key ? `{${key}}` : all;
        });
    }

    /** @type {Readonly<Record<string, string>>} */
    const TEMPLATE_WORDS = Object.freeze({
        gifts: 'Put [List of gifts] on a line of its own, where the list of gifts goes.',
        name: "The letter needs [Giver's name], so it says who it is for.",
        unknown: 'Something in { } isn\'t one of the fields. Use the buttons above the letter.',
        irs: 'The letter no longer says no goods or services were given in return. The IRS asks for that line.',
    });

    /**
     * The church's name and address as a letter prints them: Church details
     * in Finance settings (finance_settings/main), or, for a church that set
     * them on the Statements tab before Settings had them, the template's.
     * @param {?{churchName?: string, churchAddress?: string}} [main]
     * @param {?{church?: string, churchAddress?: string}} [template]
     * @return {{church: string, churchAddress: string}}
     */
    function churchDetails(main, template) {
        const m = main || {};
        const t = template || {};
        return {
            church: String(m.churchName || t.church || '').trim(),
            churchAddress: String(m.churchAddress || t.churchAddress || '').trim(),
        };
    }

    /**
     * The letter as blocks: paragraphs of lines, and the gift list where
     * {gifts} stands. A placeholder line that fills with nothing (a giver
     * with no address) drops out rather than leaving a gap.
     * @param {Template} t
     * @param {Statement} s
     * @param {LetterContext} ctx
     * @return {Block[]}
     */
    function letter(t, s, ctx) {
        /** @type {Record<string, string>} */
        const values = {
            name: s.name,
            address: s.address || '',
            year: String(s.year),
            total: money(s.totalCents),
            date: longDate(ctx.today),
            church: String(t.church || ctx.church || '').trim(),
            churchAddress: String(t.churchAddress || ctx.churchAddress || '').trim(),
        };
        const fundNames = ctx.fundNames || {};
        /** @type {Block[]} */
        const blocks = [];
        const paragraphs = String(t.body || '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/);
        const giftBlock = () => ({
            kind: /** @type {'gifts'} */ ('gifts'),
            rows: s.gifts.map((g) => ({ date: slashDate(g.date), amount: money(g.cents), fund: fundNames[g.fundId] || (g.fundId === GENERAL ? 'General' : 'Fund') })),
            showFund: s.gifts.some((g) => g.fundId !== GENERAL),
            total: money(s.totalCents),
        });
        for (const para of paragraphs) {
            /** @type {string[]} */
            let lines = [];
            const flush = () => {
                if (lines.some((l) => l.trim())) blocks.push({ kind: 'text', lines });
                lines = [];
            };
            for (const line of para.split('\n')) {
                if (/^\s*\{gifts\}\s*$/.test(line)) { flush(); blocks.push(giftBlock()); continue; }
                const onlyPlaceholder = /^\s*\{[A-Za-z]+\}\s*$/.test(line);
                const filled = line.replace(TOKEN, (whole, key) => (key in values ? values[key] : whole));
                if (onlyPlaceholder && !filled.trim()) continue;
                for (const part of filled.split('\n')) lines.push(part.trimEnd());
            }
            flush();
        }
        return blocks;
    }

    /**
     * @param {{name?: string}} s
     * @param {number} year
     * @return {string} "2027 Giving Statement - Tom & Mary Reyes.pdf"
     */
    function fileName(s, year) {
        const name = String(s.name || 'Giver').replace(/"/g, '').replace(/[\\/:*?<>|]/g, '-').trim();
        return `${year} Giving Statement - ${name}.pdf`;
    }

    const StatementCore = {
        GENERAL, PLACEHOLDERS, DEFAULT_TEMPLATE, TEMPLATE_WORDS, FIELD_WORDS,
        fieldsToWords, wordsToFields,
        yearRange, isStatementGift, statements,
        fingerprint, record, stateOf, yearList, counts,
        money, slashDate, longDate,
        templateErrors, templateWarnings, letter, churchDetails, fileName,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = StatementCore;
    }
    if (global) {
        /** @type {any} */ (global).StatementCore = StatementCore;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : null));
