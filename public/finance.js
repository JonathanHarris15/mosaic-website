// Finance page (MOS-23). Who gets in, and which tabs they see. Each tab says
// what will live there until its own ticket builds it.

// What each tab will hold, keyed by tab id. Reports has two lines because it
// IS two things: Live totals for finance.full and finance.reports, the
// Published report for finance.member_report.
/** @type {Readonly<Record<string, string | {live: string, published: string}>>} */
const FINANCE_TAB_LINES = Object.freeze({
    ledger: 'Every dollar in and out, labelled by budget line and fund, will be kept here.',
    statements: 'Year-end giving statements will be made here, ready to download.',
    reports: {
        live: 'Live totals by budget line and fund will show here. Never who gave.',
        published: 'Finance reports will show here once they are published to members.',
    },
});

// The tabs that draw themselves, and the global each one mounts through.
/** @type {Readonly<Record<string, string>>} */
const FINANCE_TAB_MOUNTS = Object.freeze({
    budget: 'FinanceBudgetTab',
    funds: 'FinanceFundsSection',
    givers: 'FinanceGiversTab',
    settings: 'FinanceSettingsTab',
});

// Sections a tab carries below its own, each in its own panel: the panel's
// id, and the global it mounts through. Scheduled payments (MOS-36) sit on
// the Budget tab, under the budget lines they come out of.
/** @type {Readonly<Record<string, ReadonlyArray<{panel: string, global: string}>>>} */
const FINANCE_TAB_SECTIONS = Object.freeze({
    budget: [{panel: 'finance-scheduled-panel', global: 'FinanceScheduledSection'}],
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
            const said = FINANCE_TAB_LINES[tab.id] || '';
            const line = typeof said === 'string' ? said
                : (this.seesLiveTotals ? said.live : said.published);
            return {symbol: tab.symbol, line};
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
        // financeTotals. Givers (MOS-26): finance.full only, writes through
        // financeGiver. Settings (MOS-28): finance.full only, through the
        // quickbooks* callables.
        mountTab() {
            const id = this.tab;
            if (!FINANCE_TAB_MOUNTS[id] || this.mounted[id]) return;
            const self = /** @type {any} */ (this);
            const w = /** @type {any} */ (window);
            self.$nextTick(() => {
                const el = document.getElementById(`finance-${id}-panel`);
                if (!el || this.mounted[id]) return;
                this.mounted[id] = true;
                const opts = {
                    db: w.firebase.firestore(),
                    functions: w.firebase.app().functions('us-central1'),
                    canEdit: this.editsBudget,
                    uid: auth.currentUser && auth.currentUser.uid,
                };
                w[FINANCE_TAB_MOUNTS[id]].mount(el, opts);
                for (const sec of FINANCE_TAB_SECTIONS[id] || []) {
                    const box = document.getElementById(sec.panel);
                    if (box) w[sec.global].mount(box, opts);
                }
            });
        },

        // Read by finance.full only: finance_settings is behind the closed door.
        async loadPostedThrough() {
            try {
                const w = /** @type {any} */ (window);
                const snap = await w.firebase.firestore().collection('finance_settings').doc('quickbooks').get();
                this.postedThrough = (snap.exists && snap.data().postedThrough) || '';
            } catch (e) { /* the stub says less; nothing else depends on it */ }
        },

        async init() {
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
