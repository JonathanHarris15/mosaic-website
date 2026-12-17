// Pieces the Budget tab's screens share (ADR 0089): the view page
// (finance-budget.js), the editing mode (finance-budget-editor.js), and what a
// member sees, which is drawn the same on a member's own Budget tab and in the
// preview a treasurer reads before publishing.

(function (global) {
    'use strict';

    const Core = /** @type {*} */ (global).BudgetCore;

    /** @typedef {{id: string, number: number, name: string, kind: string, depth: number, budget: number}} MemberRow */

    /** @param {*} s @return {string} */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c]);
    }
    const icon = (/** @type {string} */ name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
    const money = (/** @type {number} */ cents) => `<span class="budget-money${cents < 0 ? ' budget-neg' : ''}">${Core.formatMoney(cents)}</span>`;

    /**
     * Plain words for a failed load. Firebase errors carry a code such as
     * "permission-denied" or "internal" that means nothing to a treasurer.
     * @param {{code?: string}} err
     * @return {string}
     */
    function loadErrorWords(err) {
        const code = String(err && err.code || '').replace(/^functions\//, '');
        if (code === 'permission-denied') return 'Your account may not see the budget.';
        if (code === 'unavailable' || code === 'internal' || code === 'deadline-exceeded') return 'Check your connection.';
        return '';
    }
    /** @param {{code?: string}} err */
    const loadError = (err) => `<div class="m-notice m-notice--error"><span>The budget couldn't be loaded. ${esc(loadErrorWords(err))}</span>
        <button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="retry">Try again</button></div>`;
    const spinner = '<div class="m-loading"><span class="m-spinner"></span></div>';

    /** @param {string} iso YYYY-MM-DD */
    function shortDate(iso) {
        const [y, m, d] = iso.split('-').map(Number);
        return `${Core.MONTH_NAMES[m - 1].slice(0, 3)} ${d}, ${y}`;
    }
    /** The day a moment fell on, here. @param {string} stamp ISO time */
    function stampDate(stamp) {
        const d = new Date(stamp);
        return shortDate(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`);
    }

    /** @typedef {'published'|'draft'|'unpublished'|'obsolete'} Status */
    /** @type {Record<Status, {label: string, symbol: string}>} */
    const STATUS = {
        published: { label: 'Published', symbol: 'verified' },
        draft: { label: 'Draft', symbol: 'edit_note' },
        // In use from before budgets were published: members can't see it.
        unpublished: { label: 'Not published', symbol: 'visibility_off' },
        // A draft whose year was published from another one.
        obsolete: { label: 'Obsolete', symbol: 'block' },
    };
    /** @param {Status} status */
    const chip = (status) => `<span class="budget-chip budget-chip--${status}">${icon(STATUS[status].symbol)}${STATUS[status].label}</span>`;

    /**
     * The three totals at the top of every budget.
     * @param {{spending: number, savings: number, revenue: number, balance: number}} t
     */
    function totals(t) {
        return `<div class="budget-totals">
            <div class="budget-total"><span>Revenue</span><b>${money(t.revenue)}</b></div>
            <div class="budget-total"><span>Spending</span><b>${money(t.spending)}</b>${t.savings ? `<small>plus ${Core.formatMoney(t.savings)} savings target</small>` : ''}</div>
            <div class="budget-total budget-total--bal"><span>Budget balance</span><b>${money(t.balance)}</b><small>Revenue less spending${t.savings ? ' and savings' : ''}</small></div></div>`;
    }

    /**
     * A budget as members read it.
     * @param {{rows: MemberRow[], totals: *}} budget BudgetCore.memberBudget's answer
     */
    function memberTable(budget) {
        const sums = /** @type {Record<string, number>} */ (budget.totals);
        return Core.KINDS.filter((/** @type {string} */ k) => budget.rows.some((r) => r.kind === k)).map((/** @type {string} */ kind) => `<section class="m-section">
            <div class="budget-sechead"><h2 class="m-section__title">${Core.KIND_LABELS[kind]}</h2><span class="budget-sectotal">${money(sums[kind])}</span></div>
            <div class="m-card-list">${budget.rows.filter((r) => r.kind === kind).map((r) => `<div class="m-row budget-row${r.depth ? '' : ' budget-row--parent'}" style="--d:${r.depth}">
                <span class="budget-num">${r.number}</span><span class="m-row__main"><span class="m-row__title">${esc(r.name)}</span></span>
                <span class="budget-amt">${money(r.budget)}</span></div>`).join('')}</div></section>`).join('');
    }

    /** The faint eye on a line members can't see, because one above it shows only its sum. */
    const hiddenMark = `<span class="budget-hidden" role="img" aria-label="Hidden from members" title="Hidden from members by the line above it">${icon('visibility_off')}</span>`;

    /** @type {*} */ (global).FinanceBudgetParts = {
        esc, icon, money, loadError, spinner, shortDate, stampDate, chip, hiddenMark, totals, memberTable,
    };
}(typeof window !== 'undefined' ? window : globalThis));
