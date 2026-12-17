// Finance page tabs — which of the seven an account gets (MOS-23, ADR 0087).
//
// Ledger, Givers and Statements show names and amounts, so they need
// finance.full, the same key the rules ask for. Budget shows lines and sums,
// never a name: finance.full edits it, finance.reports reads it through the
// financeTotals function (MOS-24), and a member reads what has been published
// to them through publishedBudgets (ADR 0089). Funds is the same: balances, never a name
// (MOS-25). Reports is open to any finance key: an
// elder sees live totals there, a member the published report, and which one
// is decided by a Cloud Function, never by this list.
//
// Loaded as a classic <script> (window.FinanceTabs) and exported for Node.

(function (global) {
    'use strict';

    const Access = (typeof require !== 'undefined')
        ? require('./access-core.js')
        : (/** @type {any} */ (global).AccessCore || null);

    /** @typedef {{ id: string, label: string, symbol: string, needs: 'full'|'reports'|'any' }} FinanceTab */

    /** @type {readonly FinanceTab[]} */
    const TABS = Object.freeze([
        {id: 'ledger', label: 'Ledger', symbol: 'receipt_long', needs: 'full'},
        {id: 'budget', label: 'Budget', symbol: 'account_tree', needs: 'any'},
        {id: 'funds', label: 'Funds', symbol: 'savings', needs: 'reports'},
        // MOS-36. Its own tab, like Funds: the Budget tab is long already.
        {id: 'scheduled', label: 'Scheduled', symbol: 'event_repeat', needs: 'reports'},
        {id: 'givers', label: 'Givers', symbol: 'volunteer_activism', needs: 'full'},
        {id: 'statements', label: 'Statements', symbol: 'description', needs: 'full'},
        {id: 'reports', label: 'Reports', symbol: 'monitoring', needs: 'any'},
        // MOS-28. Connected accounts (QuickBooks; Stripe in MOS-30).
        {id: 'settings', label: 'Settings', symbol: 'settings', needs: 'full'},
    ]);

    /**
     * @param {object|string|null|undefined} account
     * @return {FinanceTab[]}
     */
    function tabsFor(account) {
        if (!Access || !Access.canSeeFinance(account)) return [];
        const full = Access.financeFull(account);
        const reports = full || Access.financeReports(account);
        return TABS.filter((tab) => tab.needs === 'any' || full
            || (tab.needs === 'reports' && reports));
    }

    /**
     * The tab to open on: the one the address names when this account has
     * it, otherwise its first tab. A member opens on Reports: there may be no
     * published budget, and the report carries the budget's figures anyway.
     * null when it has none.
     * @param {object|string|null|undefined} account
     * @param {string} hash location.hash, with or without the #
     * @return {?string}
     */
    function openingTab(account, hash) {
        const tabs = tabsFor(account);
        if (!tabs.length) return null;
        const wanted = String(hash || '').replace(/^#/, '');
        const match = tabs.find((t) => t.id === wanted);
        const reports = tabs.every((t) => t.needs === 'any') && tabs.find((t) => t.id === 'reports');
        return (match || reports || tabs[0]).id;
    }

    const FinanceTabs = {TABS, tabsFor, openingTab};

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = FinanceTabs;
    }
    if (global) {
        /** @type {any} */ (global).FinanceTabs = FinanceTabs;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : null));
