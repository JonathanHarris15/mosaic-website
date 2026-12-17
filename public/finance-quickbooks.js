// MOS-28. /finance/connect/quickbooks/disconnected: where Intuit sends
// someone who disconnected Mosaic Manager from QuickBooks' side (ADR 0088).
// A sync, if they are signed in as the treasurer, makes Settings say so
// straight away.
//
// Intuit's sign-in itself comes back to /finance/connect/quickbooks, which
// is the quickbooksReturn function, not this page: an address that receives
// a sign-in code must answer with a redirect, never HTML.

(function () {
    'use strict';

    const el = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
    const win = /** @type {any} */ (window);

    let started = false;
    win.firebase.auth().onAuthStateChanged(async (/** @type {*} */ user) => {
        if (started) return;
        started = true;
        if (user) {
            await win.firebase.app().functions('us-central1')
                .httpsCallable('quickbooksSync')({}).catch(() => {});
        }
        el('qbr-icon').textContent = 'link_off';
        el('qbr-title').textContent = 'QuickBooks is disconnected';
        el('qbr-text').textContent = 'Mosaic Manager no longer reads or writes your books. Everything already in the ledger stays. To connect again, open Finance settings.';
        el('qbr-spin').hidden = true;
        el('qbr-back').hidden = false;
    });
}());
