// Finance page (MOS-23). Who gets in, and which tabs they see. Each tab says
// what will live there until its own ticket builds it.

// What each tab will hold until its ticket builds it, keyed by tab id.
/** @type {Readonly<Record<string, string>>} */
const FINANCE_TAB_LINES = Object.freeze({
});

// The tabs that draw themselves, and the global each one mounts through.
/** @type {Readonly<Record<string, string>>} */
const FINANCE_TAB_MOUNTS = Object.freeze({
    budget: 'FinanceBudgetTab',
    funds: 'FinanceFundsSection',
    scheduled: 'FinanceScheduledSection',
    givers: 'FinanceGiversTab',
    ledger: 'FinanceLedgerTab',
    statements: 'FinanceStatementsTab',
    reports: 'FinanceReportsTab',
    settings: 'FinanceSettingsTab',
});

function financePage() {
    return {
        loading: true,
        problem: '',
        /** @type {Array<{id: string, label: string, symbol: string, needs: 'full'|'reports'|'any'}>} FinanceTab shape (finance-tabs.js) */
        tabs: [],
        tab: '',
        seesLiveTotals: false,
        editsBudget: false,
        /** @type {Record<string, boolean>} */
        mounted: {},
        /** "Spending posted through" from the QuickBooks sync (MOS-28), YYYY-MM-DD. */
        postedThrough: '',
        /** QuickBooks' state (MOS-28) once read: '' until then, or for a reader who can't see it. */
        quickBooks: '',

        /** Why spending is missing, when QuickBooks isn't connected. */
        get quickBooksWords() {
            if (!this.quickBooks || this.quickBooks === 'connected') return '';
            return this.quickBooks === 'expired'
                ? 'QuickBooks needs signing in again, so new spending isn\'t coming in.'
                : 'Spending isn\'t coming in from QuickBooks yet, so spending totals are missing.';
        },

        get postedThroughWords() {
            if (!this.postedThrough) return '';
            const [y, m, d] = this.postedThrough.split('-').map(Number);
            const Budget = /** @type {any} */ (window).BudgetCore;
            return `${Budget.MONTH_NAMES[m - 1].slice(0, 3)} ${d}, ${y}`;
        },

        get inShell() {
            return new URLSearchParams(location.search).get('shell') === 'mobile';
        },
        get homeHref() { return this.inShell ? 'mobile.html#/home' : 'index.html'; },
        get signInHref() { return this.inShell ? 'mobile.html#/login' : 'index.html'; },

        get current() {
            const tab = this.tabs.find((t) => t.id === this.tab) || {symbol: '', id: ''};
            return {symbol: tab.symbol, line: FINANCE_TAB_LINES[tab.id] || ''};
        },

        /** @param {string} id */
        open(id) {
            this.tab = id;
            history.replaceState(null, '', '#' + id);
            this.mountTab();
        },

        // A tab built by its own ticket draws itself into its panel the
        // first time it opens. Budget (MOS-24) and Funds (MOS-25): the
        // treasurer edits through the collections, an elder reads through
        // financeTotals. Scheduled payments (MOS-36): the same, the elder
        // through financeScheduled. Givers (MOS-26): finance.full only, writes through
        // financeGiver. Ledger (MOS-27): finance.full only, writes through
        // financeEntry. Statements (MOS-34): finance.full only, through
        // financeStatements. Settings (MOS-28): finance.full only, through the
        // quickbooks* callables. Reports (MOS-33): Live totals for
        // finance.full and finance.reports through financeReport, the
        // Published report for finance.member_report through publishedReports.
        mountTab() {
            const id = this.tab;
            if (!FINANCE_TAB_MOUNTS[id] || this.mounted[id]) return;
            const self = /** @type {any} */ (this);
            const w = /** @type {any} */ (window);
            self.$nextTick(() => {
                const el = document.getElementById(`finance-${id}-panel`);
                if (!el || this.mounted[id]) return;
                this.mounted[id] = true;
                w[FINANCE_TAB_MOUNTS[id]].mount(el, {
                    db: w.firebase.firestore(),
                    functions: w.firebase.app().functions('us-central1'),
                    canEdit: this.editsBudget,
                    live: this.seesLiveTotals,
                    uid: auth.currentUser && auth.currentUser.uid,
                    quickBooksOn: () => this.quickBooks === 'connected' || !this.quickBooks,
                });
            });
        },

        // Read by finance.full only: finance_settings is behind the closed door.
        async loadPostedThrough() {
            try {
                const w = /** @type {any} */ (window);
                const snap = await w.firebase.firestore().collection('finance_settings').doc('quickbooks').get();
                this.postedThrough = (snap.exists && snap.data().postedThrough) || '';
                this.quickBooks = (snap.exists && snap.data().state) || 'disconnected';
            } catch (e) { /* the stub says less; nothing else depends on it */ }
        },

        async init() {
            // A link inside a tab to another tab ("Change in Settings") is a
            // plain #settings: open it if this account has it.
            window.addEventListener('hashchange', () => {
                const id = location.hash.replace(/^#/, '');
                if (id && id !== this.tab && this.tabs.some((t) => t.id === id)) {
                    this.open(id);
                    window.scrollTo(0, 0);
                }
            });
            auth.onAuthStateChanged(async (/** @type {any} */ user) => {
                // Localhost with ?emulator=1 only; undefined anywhere else.
                if (!user && typeof window.MosaicEmulatorSignIn === 'function') {
                    try { await window.MosaicEmulatorSignIn(); return; }
                    catch (e) { /* fall through to the sign-in redirect */ }
                }
                if (!user) { window.location.href = this.signInHref; return; }
                try {
                    const userData = await getUserData(user.uid);
                    // A viewer, a kiosk, or anyone with every finance key
                    // taken off is sent home before a tab is drawn.
                    const Access = /** @type {any} */ (window).AccessCore;
                    const Tabs = /** @type {any} */ (window).FinanceTabs;
                    if (!Access.canSeeFinance(userData)) {
                        window.location.href = this.homeHref;
                        return;
                    }
                    this.tabs = Tabs.tabsFor(userData);
                    this.seesLiveTotals = Access.financeFull(userData)
                        || Access.financeReports(userData);
                    this.editsBudget = Access.financeFull(userData);
                    if (this.editsBudget) this.loadPostedThrough();
                    this.tab = Tabs.openingTab(userData, location.hash) || '';
                } catch (e) {
                    this.problem = 'Could not check your access. Refresh and try again.';
                } finally {
                    this.loading = false;
                }
                this.mountTab();
            });
        },
    };
}

// Exposed for Node-based tests; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {financePage, FINANCE_TAB_LINES};
}
