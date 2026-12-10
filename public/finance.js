// Finance page (MOS-23). Who gets in, and which tabs they see. Each tab says
// what will live there until its own ticket builds it.

// What each tab will hold, in the words the person holding the key needs.
// Reports reads differently for the three keys because it IS different: the
// treasurer and an elder will see live totals, a member the published report.
/** @type {Readonly<Record<string, string>>} */
const FINANCE_TAB_LINES = Object.freeze({
    ledger: 'Every dollar in and out, labelled by budget line and fund, will be kept here.',
    budget: 'Budget lines and this year’s budget will be set up here.',
    givers: 'Givers and what each has given will be listed here.',
    statements: 'Year-end giving statements will be made here, ready to download.',
    reportsLive: 'Live totals by budget line and fund will show here. Never who gave.',
    reportsPublished: 'Finance reports will show here once they are published to members.',
});

function financePage() {
    return {
        loading: true,
        problem: '',
        /** @type {Array<{id: string, label: string, symbol: string, needs: string}>} */
        tabs: [],
        tab: '',
        seesLiveTotals: false,

        get inShell() {
            return new URLSearchParams(location.search).get('shell') === 'mobile';
        },
        get homeHref() { return this.inShell ? 'mobile.html#/home' : 'index.html'; },
        get signInHref() { return this.inShell ? 'mobile.html#/login' : 'index.html'; },

        get current() {
            const tab = this.tabs.find((t) => t.id === this.tab) || {symbol: '', id: ''};
            let line = FINANCE_TAB_LINES[tab.id] || '';
            if (tab.id === 'reports') {
                line = this.seesLiveTotals
                    ? FINANCE_TAB_LINES.reportsLive
                    : FINANCE_TAB_LINES.reportsPublished;
            }
            return {symbol: tab.symbol, line};
        },

        /** @param {string} id */
        open(id) {
            this.tab = id;
            history.replaceState(null, '', '#' + id);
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
                    this.tab = Tabs.openingTab(userData, location.hash) || '';
                } catch (e) {
                    this.problem = 'Could not check your access. Refresh and try again.';
                } finally {
                    this.loading = false;
                }
            });
        },
    };
}

// Exposed for Node-based tests; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {financePage, FINANCE_TAB_LINES};
}
