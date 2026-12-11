// MOS-28. The page Intuit sends a treasurer back to (ADR 0088).
//
// After sign-in Intuit adds ?code, ?state and ?realmId. This page hands them
// to quickbooksFinish while the treasurer is still signed in here, so the
// server checks finance.full and that this is the person who pressed Connect.
// Then it runs the first sync and goes back to Finance → Settings.
//
// /finance/connect/quickbooks/disconnected is where Intuit sends someone who
// disconnected Mosaic Manager from QuickBooks' side. A sync, if they are
// signed in as the treasurer, makes Settings say so straight away.
//
// Opened with no code at all (from QuickBooks' own app list), it just goes
// to Finance settings.

(function () {
    'use strict';

    const el = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

    /**
     * @param {string} symbol
     * @param {string} title
     * @param {string} text
     */
    function show(symbol, title, text) {
        el('qbr-icon').textContent = symbol;
        el('qbr-title').textContent = title;
        el('qbr-text').textContent = text;
        el('qbr-spin').hidden = true;
        el('qbr-back').hidden = false;
    }

    /** @param {*} err */
    function words(err) {
        const code = String(err && err.code || '').replace(/^functions\//, '');
        if (code === 'not-found') return 'QuickBooks isn\'t set up for this site yet.';
        return (err && err.message) || 'Something went wrong. Try Connect again.';
    }

    const params = new URLSearchParams(location.search);
    const disconnected = /\/disconnected\/?$/.test(location.pathname);
    const win = /** @type {any} */ (window);

    /** @param {*} user */
    async function run(user) {
        const functions = win.firebase.app().functions('us-central1');
        if (disconnected) {
            if (user) await functions.httpsCallable('quickbooksSync')({}).catch(() => {});
            show('link_off', 'QuickBooks is disconnected',
                'Mosaic Manager no longer reads or writes your books. Everything already in the ledger stays. To connect again, open Finance settings.');
            return;
        }
        if (params.get('error')) {
            show('block', 'QuickBooks was not connected', 'Sign-in was cancelled. Nothing changed.');
            return;
        }
        if (!params.get('code')) {
            location.replace('/finance.html#settings');
            return;
        }
        if (!user) {
            show('lock', 'Sign in first', 'Sign in to Mosaic Manager as the treasurer, then press Connect again.');
            return;
        }
        try {
            const done = await functions.httpsCallable('quickbooksFinish')({
                code: params.get('code'), state: params.get('state'), realmId: params.get('realmId'),
            });
            el('qbr-title').textContent = 'Connected. Bringing spending in…';
            await functions.httpsCallable('quickbooksSync')({}).catch(() => {});
            const company = (done.data && done.data.companyName) || '';
            location.replace('/finance.html?quickbooks=connected&company=' + encodeURIComponent(company) + '#settings');
        } catch (err) {
            show('error', 'QuickBooks was not connected', words(err));
        }
    }

    let started = false;
    win.firebase.auth().onAuthStateChanged((/** @type {*} */ user) => {
        if (started) return;
        started = true;
        run(user);
    });
}());
