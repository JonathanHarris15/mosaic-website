// Finance page tabs — which of the five an account gets (MOS-23, ADR 0087).
//
// Ledger, Budget, Givers and Statements show names and amounts, so they need
// finance.full, the same key the rules ask for. Reports is open to any
// finance key: an elder sees live totals there, a member the published
// report, and which one is decided by a Cloud Function, never by this list.
//
// Loaded as a classic <script> (window.FinanceTabs) and exported for Node.

(function (global) {
    'use strict';

    const Access = (typeof require !== 'undefined')
        ? require('./access-core.js')
        : (/** @type {any} */ (global).AccessCore || null);

    /** @typedef {{ id: string, label: string, symbol: string, needs: 'full'|'any' }} FinanceTab */

    /** @type {readonly FinanceTab[]} */
    const TABS = Object.freeze([
        {id: 'ledger', label: 'Ledger', symbol: 'receipt_long', needs: 'full'},
        {id: 'budget', label: 'Budget', symbol: 'account_tree', needs: 'full'},
        {id: 'givers', label: 'Givers', symbol: 'volunteer_activism', needs: 'full'},
        {id: 'statements', label: 'Statements', symbol: 'description', needs: 'full'},
        {id: 'reports', label: 'Reports', symbol: 'monitoring', needs: 'any'},
    ]);

    /**
     * @param {object|string|null|undefined} account
     * @return {FinanceTab[]}
     */
    function tabsFor(account) {
        if (!Access || !Access.canSeeFinance(account)) return [];
        const full = Access.financeFull(account);
        return TABS.filter((tab) => tab.needs === 'any' || full);
    }

    /**
     * The tab to open on: the one the address names when this account has
     * it, otherwise its first tab. null when it has none.
     * @param {object|string|null|undefined} account
     * @param {string} hash location.hash, with or without the #
     * @return {?string}
     */
    function openingTab(account, hash) {
        const tabs = tabsFor(account);
        if (!tabs.length) return null;
        const wanted = String(hash || '').replace(/^#/, '');
        const match = tabs.find((t) => t.id === wanted);
        return (match || tabs[0]).id;
    }

    const FinanceTabs = {TABS, tabsFor, openingTab};

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = FinanceTabs;
    }
    if (global) {
        /** @type {any} */ (global).FinanceTabs = FinanceTabs;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : null));
