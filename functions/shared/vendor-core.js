// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/vendor-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Vendor Core — the one name for "who a charge is from" (MOS-36, MOS-34).
//
// QuickBooks spells a vendor however whoever posted it typed it: "Adobe Inc.",
// "ADOBE", "Adobe, Inc". Scheduled payments match a charge to a payment by
// vendor, and the spending categorizer learns a vendor's budget line from its
// history; both must agree on when two names are the same vendor. That rule
// lives here and nowhere else:
//
//   lowercase; "&" and other punctuation become spaces, apostrophes vanish;
//   company endings (inc, llc, co, corp, corporation, company, ltd) come off
//   the end; spaces collapse. A name that is only a company word keeps it.
//
// Loaded as a classic <script> (window.VendorCore) and exported for Node;
// copied into functions/shared/ by scripts/sync-shared-to-functions.js.

(function (global) {
    'use strict';

    const ENDINGS = new Set(['inc', 'llc', 'co', 'corp', 'corporation', 'company', 'ltd']);

    /**
     * @param {*} who a vendor's name as QuickBooks or a person wrote it
     * @return {string} its key; '' when there is no name
     */
    function vendorKey(who) {
        const words = String(who == null ? '' : who).toLowerCase()
            .replace(/['’]/g, '')
            .replace(/\bl\.l\.c\b\.?/g, 'llc')
            .replace(/[^a-z0-9]+/g, ' ')
            .trim()
            .split(' ')
            .filter(Boolean);
        while (words.length > 1 && ENDINGS.has(words[words.length - 1])) words.pop();
        return words.join(' ');
    }

    const VendorCore = { vendorKey };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = VendorCore;
    } else {
        /** @type {*} */ (global).VendorCore = VendorCore;
    }
}(typeof window !== 'undefined' ? window : globalThis));
