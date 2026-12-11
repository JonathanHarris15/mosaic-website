// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/deposit-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Deposit Core — the pure model for Deposit matching (MOS-29).
//
// A Bank deposit is one amount landing in the bank, read from QuickBooks
// (CONTEXT.md, Giving and finance). It is linked to the checks and cash it
// contained. What lives here, and nowhere else:
//
//   1. What an item brings to a deposit: a gift its net (what reached the
//      bank), an Adjustment its signed amount.
//   2. The difference, and Explained: only when the items add up to the
//      deposit to the cent, never by rounding.
//   3. The patch a deposit row carries once its items are known (`settle`):
//      status, difference, counts, and its split by budget line, which is
//      what is written back to QuickBooks.
//   4. Suggestions: sets of Undeposited items that add up to a deposit
//      exactly. Items received in the ten days before it come first, then
//      fewer items, then older ones. The search is bounded so it never hangs.
//   5. An Adjustment: an amount, a line and a required note that explain a
//      difference honestly rather than rounding it away.
//
// Dates are YYYY-MM-DD strings. Money is whole cents.
//
// Loaded as a classic <script> (window.DepositCore) and exported for Node;
// copied into functions/shared/ by scripts/sync-shared-to-functions.js.

(function (global) {
    'use strict';

    /**
     * @typedef {{id: string, date: string, receivedDate?: ?string, direction: string, source: string,
     *   kind: string, lineId?: ?string, grossCents: number, netCents?: number, depositId?: ?string,
     *   imported?: boolean}} Item
     */
    /** @typedef {Omit<Item, 'id'>} Linked an item linked to a deposit, or about to be */
    /**
     * @typedef {{id: string, date: string, grossCents: number, status?: string,
     *   differenceCents?: number}} Deposit
     */
    /**
     * @typedef {{status: 'explained'|'unexplained', differenceCents: number, giftCount: number,
     *   adjustmentCount: number, split: ?Array<{lineId: string, cents: number}>}} Settled
     */

    /** Items received this many days before a deposit are its likely contents. */
    const WINDOW_DAYS = 10;
    /** The most items one suggestion holds. */
    const MAX_SET = 8;
    /** The most candidates searched: the ones received nearest the deposit. */
    const MAX_CANDIDATES = 40;
    /** The most steps a search takes before it settles for what it found. */
    const MAX_STEPS = 50000;
    /** Sets found before ranking stops looking. */
    const MAX_FOUND = 25;
    /** Suggestions shown. */
    const MAX_SUGGESTIONS = 3;

    /** Sources a person links by hand. Stripe payouts link themselves (MOS-30). */
    const LINKABLE = Object.freeze(['check', 'cash', 'stripe']);

    const NOTE_MAX = 300;

    /** @param {string} day @return {number} days since 1970 */
    const dayNumber = (day) => {
        const [y, m, d] = String(day).split('-').map(Number);
        return Math.round(Date.UTC(y, m - 1, d) / 86400000);
    };
    /** @param {Item} item @return {string} */
    const received = (item) => item.receivedDate || item.date;
    const isAdjustment = (/** @type {{kind?: string}} */ r) => r.kind === 'adjustment';

    /** @param {number} cents @return {string} "$1,041.67" */
    function dollars(cents) {
        return '$' + (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    // ── The difference ───────────────────────────────────────────────────────

    /**
     * What an item brings to its deposit, signed: a gift what reached the
     * bank (net of any fee), money out (an Adjustment down) less.
     * @param {Linked} item
     * @return {number}
     */
    function contribution(item) {
        const net = Number.isInteger(item.netCents) ? /** @type {number} */ (item.netCents) : (item.grossCents || 0);
        return item.direction === 'out' ? -(net || item.grossCents || 0) : net;
    }

    /**
     * The deposit less what its items bring: above zero is short, below is over.
     * @param {Deposit} deposit
     * @param {Linked[]} items linked to it
     * @return {number}
     */
    function differenceCents(deposit, items) {
        return (deposit.grossCents || 0) - items.reduce((t, i) => t + contribution(i), 0);
    }

    /**
     * Explained only when something is linked and it adds up to the cent.
     * @param {Deposit} deposit
     * @param {Linked[]} items
     */
    function isExplained(deposit, items) {
        return items.length > 0 && differenceCents(deposit, items) === 0;
    }

    /**
     * An explained deposit by budget line: one amount per line, in line id
     * order, lines that net to nothing left out. null when not explained or
     * when an item has no line yet (it needs a look first).
     * @param {Linked[]} items
     * @return {?Array<{lineId: string, cents: number}>}
     */
    function split(items) {
        /** @type {Map<string, number>} */
        const byLine = new Map();
        for (const i of items) {
            if (!i.lineId) return null;
            byLine.set(i.lineId, (byLine.get(i.lineId) || 0) + contribution(i));
        }
        return [...byLine.entries()].filter(([, c]) => c !== 0)
            .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
            .map(([lineId, cents]) => ({ lineId, cents }));
    }

    /**
     * What a deposit row carries once its linked items are known.
     * @param {Deposit} deposit
     * @param {Linked[]} items linked to it (gifts and Adjustments)
     * @return {Settled}
     */
    function settle(deposit, items) {
        const explained = isExplained(deposit, items);
        return {
            status: explained ? 'explained' : 'unexplained',
            differenceCents: differenceCents(deposit, items),
            giftCount: items.filter((i) => !isAdjustment(i)).length,
            adjustmentCount: items.filter(isAdjustment).length,
            split: explained ? split(items) : null,
        };
    }

    /**
     * What a deposit still lacks: nothing once explained; its whole amount
     * when nothing has been worked out for it yet.
     * @param {Deposit} deposit
     * @return {number}
     */
    function openCents(deposit) {
        if (deposit.status === 'explained') return 0;
        return Number.isInteger(deposit.differenceCents) ? /** @type {number} */ (deposit.differenceCents) : (deposit.grossCents || 0);
    }

    /**
     * "Explained · 4 gifts", "Not explained · $0.01 short".
     * @param {{status?: string, differenceCents?: number, giftCount?: number, adjustmentCount?: number}} s
     * @return {string}
     */
    function words(s) {
        const plural = (/** @type {number} */ k, /** @type {string} */ w) => `${k} ${w}${k === 1 ? '' : 's'}`;
        if (s.status === 'explained') {
            const parts = [plural(s.giftCount || 0, 'gift')];
            if (s.adjustmentCount) parts.push(plural(s.adjustmentCount, 'adjustment'));
            return `Explained · ${parts.join(', ')}`;
        }
        if (!s.giftCount && !s.adjustmentCount) return 'Not explained · link checks or cash';
        const d = s.differenceCents || 0;
        return `Not explained · ${dollars(d)} ${d > 0 ? 'short' : 'over'}`;
    }

    // ── What may be linked ───────────────────────────────────────────────────

    /**
     * A gift that came in by hand (or a Stripe payout's gift) and isn't in a
     * deposit yet. Imported history never is.
     * @param {Item} item
     */
    function canLink(item) {
        return item.kind === 'gift' && item.direction === 'in' && LINKABLE.indexOf(item.source) !== -1
            && !item.depositId && item.imported !== true;
    }

    // ── Suggestions ──────────────────────────────────────────────────────────

    /**
     * Sets of items that add up to `target.cents` exactly, best first: all
     * received in the ten days before the deposit, then fewer items, then
     * older ones. Only items that could be in it: linkable, received on or
     * before its date. Bounded in candidates, set size and steps.
     * @param {{date: string, cents: number}} target
     * @param {Item[]} items
     * @return {Array<{ids: string[], cents: number, inWindow: boolean}>}
     */
    function suggest(target, items) {
        if (!Number.isInteger(target.cents) || target.cents <= 0) return [];
        const day = dayNumber(target.date);
        const cands = items
            .filter((i) => canLink(i) && received(i) <= target.date && contribution(i) > 0)
            .map((i) => {
                const age = day - dayNumber(received(i));
                return { id: i.id, cents: contribution(i), age, inWindow: age <= WINDOW_DAYS };
            })
            // The nearest to the deposit are the likeliest.
            .sort((a, b) => a.age - b.age)
            .slice(0, MAX_CANDIDATES)
            // Largest first prunes soonest; among equal amounts the likeliest
            // (in the window, then oldest) comes first, so skipping repeats
            // keeps the best of them.
            .sort((a, b) => b.cents - a.cents || (a.inWindow === b.inWindow ? b.age - a.age : (a.inWindow ? -1 : 1)));

        const rest = new Array(cands.length + 1).fill(0);
        for (let i = cands.length - 1; i >= 0; i--) rest[i] = rest[i + 1] + cands[i].cents;

        /** @type {number[][]} */
        const found = [];
        /** @type {number[]} */
        const chosen = [];
        let steps = 0;
        /** @param {number} from @param {number} left @return {boolean} stop */
        function look(from, left) {
            if (left === 0) {
                found.push(chosen.slice());
                return found.length >= MAX_FOUND;
            }
            if (chosen.length === MAX_SET || rest[from] < left) return false;
            for (let j = from; j < cands.length; j++) {
                if (++steps > MAX_STEPS) return true;
                const c = cands[j].cents;
                if (c > left) continue;
                // The same amount again at this depth finds the same sums.
                if (j > from && c === cands[j - 1].cents) continue;
                chosen.push(j);
                if (look(j + 1, left - c)) return true;
                chosen.pop();
            }
            return false;
        }
        look(0, target.cents);

        return found.map((set) => {
            const picked = set.map((j) => cands[j]);
            return {
                ids: picked.map((p) => p.id),
                cents: target.cents,
                inWindow: picked.every((p) => p.inWindow),
                age: picked.reduce((t, p) => t + p.age, 0) / picked.length,
            };
        })
            .sort((a, b) => (a.inWindow === b.inWindow ? 0 : a.inWindow ? -1 : 1)
                || a.ids.length - b.ids.length
                || b.age - a.age)
            .slice(0, MAX_SUGGESTIONS)
            .map(({ ids, cents, inWindow }) => ({ ids, cents, inWindow }));
    }

    /**
     * The best set for each deposit still waiting, oldest deposit first, so
     * the Undeposited list can say "Matches the Jan 6 deposit of $250.00".
     * No item is offered to two deposits.
     * @param {Deposit[]} deposits
     * @param {Item[]} items the Undeposited list
     * @return {Array<{depositId: string, date: string, depositCents: number, cents: number, ids: string[]}>}
     */
    function matches(deposits, items) {
        const taken = new Set();
        /** @type {Array<{depositId: string, date: string, depositCents: number, cents: number, ids: string[]}>} */
        const out = [];
        const waiting = deposits.filter((d) => openCents(d) > 0)
            .slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
        for (const d of waiting) {
            const best = suggest({ date: d.date, cents: openCents(d) }, items.filter((i) => !taken.has(i.id)))[0];
            if (!best) continue;
            best.ids.forEach((id) => taken.add(id));
            out.push({ depositId: d.id, date: d.date, depositCents: d.grossCents, cents: best.cents, ids: best.ids });
        }
        return out;
    }

    // ── Adjustments ──────────────────────────────────────────────────────────

    /**
     * What stops an Adjustment being saved.
     * @param {{cents: *, lineId?: ?string, note?: *}} a cents signed: above zero adds to the deposit's items
     * @return {string[]}
     */
    function adjustmentErrors(a) {
        if (!Number.isInteger(a.cents) || a.cents === 0) return ['adjust-amount'];
        if (!a.lineId) return ['adjust-line'];
        const note = String(a.note == null ? '' : a.note).trim();
        if (!note) return ['adjust-note'];
        if (note.length > NOTE_MAX) return ['adjust-note-long'];
        return [];
    }

    /**
     * The Ledger row an Adjustment makes, linked to its deposit and dated
     * with it. Its line was picked by a person.
     * @param {Deposit} deposit
     * @param {{cents: number, lineId: string, note: string}} a checked by adjustmentErrors
     * @return {Linked & {note: string, giverId: null, who: string, lineReason: string, lineByHand: boolean,
     *   lineSource: string, fundId: string, feeCents: number, needsLook: boolean}}
     */
    function adjustmentRow(deposit, a) {
        const note = String(a.note).trim();
        const cents = Math.abs(a.cents);
        return {
            date: deposit.date,
            direction: a.cents > 0 ? 'in' : 'out',
            source: 'adjustment',
            kind: 'adjustment',
            giverId: null,
            who: 'Adjustment',
            note,
            lineId: a.lineId,
            lineReason: `Adjustment: ${note}`,
            lineByHand: true,
            lineSource: 'person',
            fundId: 'general',
            grossCents: cents,
            feeCents: 0,
            netCents: cents,
            depositId: deposit.id,
            needsLook: false,
            imported: false,
        };
    }

    // ── Words ────────────────────────────────────────────────────────────────

    /** @type {Readonly<Record<string, string>>} */
    const ERROR_WORDS = Object.freeze({
        'adjust-amount': 'Type the amount the adjustment makes up, like 5 or -0.01.',
        'adjust-line': 'Pick the budget line the difference belongs on.',
        'adjust-note': 'Say why there is a difference, like "bank counted $5 short".',
        'adjust-note-long': 'Keep the note under 300 letters.',
        'not-deposit': 'That is not a bank deposit.',
        'deposit-deleted': 'This deposit was deleted in QuickBooks. Unlink its gifts instead.',
        'not-linkable': 'Only checks and cash not yet in a deposit can be linked.',
        'in-other': 'One of these is already in another deposit. Refresh and pick again.',
        'nothing-picked': 'Tick the checks or cash that were in this deposit.',
    });

    /** @param {string} code @return {string} */
    function errorWords(code) {
        return ERROR_WORDS[code] || 'That can\'t be saved.';
    }

    const DepositCore = {
        WINDOW_DAYS, MAX_SET, MAX_CANDIDATES,
        contribution, differenceCents, isExplained, split, settle, openCents, words,
        canLink, suggest, matches,
        adjustmentErrors, adjustmentRow,
        errorWords,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = DepositCore;
    }
    if (global) {
        /** @type {any} */ (global).DepositCore = DepositCore;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : null));
