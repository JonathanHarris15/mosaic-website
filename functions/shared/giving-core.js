// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/giving-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Giving Core — the pure model for online giving through Stripe (MOS-30).
//
// A church takes gifts through its own Stripe account, connected to Mosaic
// Manager as a Stripe Connect platform (ADR 0088). Givers give through a
// Payment portal: a public page set to one Fund or several (CONTEXT.md,
// Giving and finance). What lives here, and nowhere else:
//
//   1. Fees. What Stripe is expected to take for a card or a bank (ACH)
//      payment, and the amount to charge so the church gets the whole gift
//      when the giver ticks "cover the fee".
//   2. Portals: what makes one valid, and what a signed-out visitor is shown.
//   3. A gift's details before Checkout: what the giver must fill in, and the
//      Stripe Checkout session that charges them.
//   4. What a Stripe charge becomes in the Ledger: one gift row keyed by the
//      charge, with gross, fee and net (the fee is pending until Stripe knows
//      it, which for a bank payment is days later). A refund or a failed bank
//      payment is a row of its own, money out, tied to the gift.
//   5. Payouts: which Ledger rows a payout carried, and which QuickBooks bank
//      deposit is that payout landing in the bank.
//
// Money is whole cents. A day is a 'YYYY-MM-DD' string in the church's time
// zone; the server works it out and passes it in.
//
// Loaded as a classic <script> (window.GivingCore) and exported for Node;
// copied into functions/shared/ by scripts/sync-shared-to-functions.js.

(function (global) {
    'use strict';

    // ── Fees ─────────────────────────────────────────────────────────────────

    // Stripe's standard US pricing. A church on a nonprofit rate pays less,
    // so a giver who covers the fee gives the church a little extra; never
    // a little short.
    const FEES = Object.freeze({
        card: Object.freeze({ percent: 0.029, fixedCents: 30, capCents: null }),
        bank: Object.freeze({ percent: 0.008, fixedCents: 0, capCents: 500 }),
    });
    const METHODS = Object.freeze(['card', 'bank']);
    const METHOD_LABELS = Object.freeze({ card: 'Card', bank: 'Bank account' });
    const FREQUENCIES = Object.freeze(['once', 'monthly']);

    const MIN_CENTS = 100;
    const MAX_CENTS = 10000000;

    /**
     * What Stripe is expected to take from a payment of `grossCents`.
     * @param {string} method card | bank
     * @param {number} grossCents
     * @return {number}
     */
    function feeFor(method, grossCents) {
        const f = FEES[/** @type {'card'|'bank'} */ (method)] || FEES.card;
        const fee = Math.round(grossCents * f.percent) + f.fixedCents;
        return f.capCents == null ? fee : Math.min(fee, f.capCents);
    }

    /**
     * The smallest charge that leaves at least `amountCents` once Stripe's
     * fee is taken: what a giver who covers the fee pays.
     * @param {number} amountCents what the giver wants the church to get
     * @param {string} method card | bank
     * @return {number}
     */
    function coverFee(amountCents, method) {
        const f = FEES[/** @type {'card'|'bank'} */ (method)] || FEES.card;
        let gross = Math.ceil((amountCents + f.fixedCents) / (1 - f.percent));
        if (f.capCents != null) gross = Math.min(gross, amountCents + f.capCents);
        // Rounding can land a cent either side; step to the exact smallest.
        while (gross - feeFor(method, gross) < amountCents) gross += 1;
        while (gross > amountCents && gross - 1 - feeFor(method, gross - 1) >= amountCents) gross -= 1;
        return gross;
    }

    // ── Portals ──────────────────────────────────────────────────────────────

    const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;
    const TITLE_MAX = 80;
    const TEXT_MAX = 600;
    const MAX_FUNDS = 20;

    /**
     * @typedef {{id?: string, slug: string, title: string, text?: string, fundIds: string[],
     *   active: boolean}} Portal
     */
    /** @typedef {{id: string, name: string, closed?: boolean}} FundRef */

    /**
     * What is wrong with a portal before it is saved. General is never a
     * stored fund, so it is always allowed.
     * @param {Portal} portal
     * @param {FundRef[]} funds stored funds
     * @param {string[]} takenSlugs other portals' links
     * @return {string[]} error codes
     */
    function portalErrors(portal, funds, takenSlugs) {
        const p = portal || /** @type {Portal} */ ({});
        const slug = String(p.slug || '');
        if (!SLUG.test(slug)) return ['slug'];
        if ((takenSlugs || []).indexOf(slug) !== -1) return ['slug-taken'];
        const title = String(p.title || '').trim();
        if (!title) return ['title'];
        if (title.length > TITLE_MAX) return ['title-long'];
        if (String(p.text || '').length > TEXT_MAX) return ['text-long'];
        const ids = Array.isArray(p.fundIds) ? p.fundIds : [];
        if (!ids.length) return ['funds'];
        if (ids.length > MAX_FUNDS || new Set(ids).size !== ids.length) return ['funds'];
        const open = new Set((funds || []).filter((f) => !f.closed).map((f) => f.id));
        if (ids.some((id) => id !== 'general' && !open.has(id))) return ['fund-closed'];
        return [];
    }

    /**
     * A portal's link part from its title: "Building Fund 2027" → "building-fund-2027".
     * @param {string} title
     * @return {string}
     */
    function slugFrom(title) {
        return String(title || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');
    }

    /**
     * Whether a portal takes gifts right now, and if not, why in plain words.
     * @param {?Portal} portal
     * @param {?{canTakePayments?: boolean}} connection the church's Stripe, or null
     * @return {{open: boolean, why: string}}
     */
    function portalState(portal, connection) {
        if (!portal) return { open: false, why: 'This giving page doesn\'t exist. Check the link.' };
        if (!portal.active) return { open: false, why: 'This giving page is closed. Thank you for your generosity.' };
        if (!connection || !connection.canTakePayments) {
            return { open: false, why: 'Online giving isn\'t open yet. Please check back soon.' };
        }
        return { open: true, why: '' };
    }

    /**
     * What a signed-out visitor is shown: never the portal's id, who made it,
     * or a fund that has since closed.
     * @param {Portal} portal
     * @param {FundRef[]} funds stored funds
     * @param {?{canTakePayments?: boolean, churchName?: string}} connection
     * @param {string} generalName what the church calls General
     */
    function publicPortal(portal, funds, connection, generalName) {
        const state = portalState(portal, connection);
        const byId = new Map((funds || []).map((f) => [f.id, f]));
        const shown = (portal ? portal.fundIds : [])
            .map((id) => (id === 'general' ? { id, name: generalName || 'General' } : byId.get(id)))
            .filter((f) => f && !f.closed)
            .map((f) => ({ id: /** @type {FundRef} */ (f).id, name: /** @type {FundRef} */ (f).name }));
        return {
            title: portal ? portal.title : '',
            text: portal ? String(portal.text || '') : '',
            funds: shown,
            open: state.open && shown.length > 0,
            why: state.open && !shown.length ? 'This giving page has no fund to give to right now.' : state.why,
            churchName: (connection && connection.churchName) || '',
        };
    }

    // ── A gift before Checkout ───────────────────────────────────────────────

    /**
     * @typedef {{amountCents: number, fundId?: string, frequency: string, method: string,
     *   coverFee: boolean, name: string, email: string, address: string}} GiftInput
     */

    const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    /**
     * What is wrong with a gift before it goes to Stripe.
     * @param {GiftInput} input
     * @param {string[]} fundIds the funds the portal shows
     * @return {string[]}
     */
    function giftErrors(input, fundIds) {
        const g = input || /** @type {GiftInput} */ ({});
        if (!Number.isInteger(g.amountCents) || g.amountCents < MIN_CENTS) return ['amount'];
        if (g.amountCents > MAX_CENTS) return ['amount-high'];
        if (fundIds.length > 1 && fundIds.indexOf(String(g.fundId || '')) === -1) return ['fund'];
        if (FREQUENCIES.indexOf(g.frequency) === -1) return ['frequency'];
        if (METHODS.indexOf(g.method) === -1) return ['method'];
        if (!String(g.name || '').trim() || String(g.name).length > 120) return ['name'];
        if (!EMAIL.test(String(g.email || '').trim()) || String(g.email).length > 200) return ['email'];
        if (!String(g.address || '').trim() || String(g.address).length > 300) return ['address'];
        return [];
    }

    /**
     * The fund a gift goes to: the portal's only fund, or the one picked.
     * @param {GiftInput} input
     * @param {string[]} fundIds
     */
    function giftFund(input, fundIds) {
        return fundIds.length === 1 ? fundIds[0] : String(input.fundId);
    }

    /**
     * The Stripe Checkout session for a gift, made on the church's own
     * account (direct charge). Embedded, so the giver stays on our page.
     * Everything the webhook needs later rides in metadata: Stripe sends it
     * back on every charge, including each month of a monthly gift.
     * @param {GiftInput} input checked by giftErrors
     * @param {{id: string, fundIds: string[]}} portal
     * @param {{returnUrl: string, fundName: string, personId?: ?string}} ctx
     * @return {Record<string, *>} the session's parameters
     */
    function checkoutParams(input, portal, ctx) {
        const fundId = giftFund(input, portal.fundIds);
        const gross = input.coverFee ? coverFee(input.amountCents, input.method) : input.amountCents;
        const monthly = input.frequency === 'monthly';
        const metadata = {
            mosaic: 'gift',
            portalId: portal.id,
            fundId,
            amountCents: String(input.amountCents),
            coverFee: input.coverFee ? 'yes' : 'no',
            name: String(input.name).trim(),
            email: String(input.email).trim().toLowerCase(),
            address: String(input.address).trim(),
            personId: ctx.personId || '',
        };
        /** @type {Record<string, *>} */
        const priceData = {
            currency: 'usd',
            unit_amount: gross,
            product_data: { name: `Gift to ${ctx.fundName}` },
        };
        if (monthly) priceData.recurring = { interval: 'month' };
        /** @type {Record<string, *>} */
        const params = {
            ui_mode: 'embedded',
            mode: monthly ? 'subscription' : 'payment',
            return_url: ctx.returnUrl,
            customer_email: metadata.email,
            payment_method_types: [input.method === 'bank' ? 'us_bank_account' : 'card'],
            line_items: [{ price_data: priceData, quantity: 1 }],
            metadata,
        };
        if (monthly) params.subscription_data = { metadata };
        else {
            params.submit_type = 'donate';
            // Stripe emails a receipt to this address. A one-time giver is
            // not made a Stripe customer, so "Manage my monthly gift" never
            // emails someone with nothing to manage.
            params.payment_intent_data = { metadata, receipt_email: metadata.email };
        }
        return params;
    }

    // ── A charge in the Ledger ───────────────────────────────────────────────

    /**
     * @typedef {{id: string, amount: number, created: number, status: string,
     *   amount_refunded?: number, payment_method_details?: {type?: string},
     *   balance_transaction?: ?{fee: number, net: number}|string,
     *   payment_intent?: ?{id: string, metadata?: Record<string, string>}|string,
     *   invoice?: ?{id: string, subscription?: ?{id: string, metadata?: Record<string, string>}|string}|string,
     *   metadata?: Record<string, string>}} Charge
     */

    /** @param {*} v @return {?Record<string, *>} the object when Stripe expanded it */
    const expanded = (v) => (v && typeof v === 'object' ? v : null);

    /**
     * The gift details a charge carries, or null when it isn't a Mosaic gift
     * (a church's own Stripe also takes other payments).
     * @param {Charge} charge
     * @return {?Record<string, string>}
     */
    function giftMeta(charge) {
        const invoice = expanded(charge.invoice);
        const sub = invoice && expanded(invoice.subscription);
        const pi = expanded(charge.payment_intent);
        for (const m of [sub && sub.metadata, pi && pi.metadata, charge.metadata]) {
            if (m && m.mosaic === 'gift' && m.portalId) return m;
        }
        return null;
    }

    /** @param {string} chargeId */
    const giftRowId = (chargeId) => `stripe_${chargeId}`;
    /** @param {string} refundId */
    const refundRowId = (refundId) => `stripe_${refundId}`;
    /** @param {string} chargeId */
    const failedPaymentRowId = (chargeId) => `stripe_failed_${chargeId}`;

    /**
     * A charge's gift row. The fee is pending until Stripe has a balance
     * transaction for it (a bank payment's, days later); till then net is the
     * whole amount and the row says so.
     * @param {Charge} charge
     * @param {{day: string, giver: {id: string, name: string, needsLook?: boolean},
     *   answer: {lineId: ?string, reason: string}}} ctx
     * @return {Record<string, *>}
     */
    function giftRow(charge, ctx) {
        const meta = /** @type {Record<string, string>} */ (giftMeta(charge) || {});
        const bt = expanded(charge.balance_transaction);
        const invoice = expanded(charge.invoice);
        const sub = invoice && invoice.subscription;
        const pi = charge.payment_intent;
        const type = (charge.payment_method_details && charge.payment_method_details.type) || '';
        const lineId = ctx.answer.lineId;
        return {
            date: ctx.day,
            receivedDate: ctx.day,
            direction: 'in',
            source: 'stripe',
            kind: 'gift',
            giverId: ctx.giver.id,
            who: ctx.giver.name,
            lineId,
            lineReason: ctx.answer.reason,
            lineByHand: false,
            lineSource: null,
            fundId: meta.fundId || 'general',
            grossCents: charge.amount,
            feeCents: bt ? bt.fee : null,
            netCents: bt ? bt.net : charge.amount,
            feePending: !bt,
            depositId: null,
            needsLook: !lineId,
            imported: false,
            stripe: {
                chargeId: charge.id,
                paymentIntentId: (expanded(pi) || { id: pi || null }).id || null,
                invoiceId: invoice ? invoice.id : (typeof charge.invoice === 'string' ? charge.invoice : null),
                subscriptionId: sub ? (expanded(sub) || { id: sub }).id : null,
                portalId: meta.portalId || null,
                method: type === 'us_bank_account' ? 'bank' : 'card',
                status: charge.status === 'succeeded' ? 'paid' : charge.status === 'failed' ? 'failed' : 'pending',
            },
        };
    }

    /**
     * What a sync may change on a gift row that is already there: Stripe's
     * own facts. Its line, fund, giver and deposit belong to Mosaic Manager.
     * @param {Record<string, *>} row giftRow's answer
     */
    function stripeFacts(row) {
        return {
            grossCents: row.grossCents, feeCents: row.feeCents, netCents: row.netCents,
            feePending: row.feePending, stripe: row.stripe,
        };
    }

    /**
     * Money going back out for a gift: a refund, or a bank payment that
     * failed after it was counted. Same giver, line and fund as the gift, so
     * every total that counted the gift takes it away again.
     * @param {Record<string, *>} gift the gift's row
     * @param {{id: string, day: string, amountCents: number, why: 'refund'|'failed', refundId?: string}} back
     * @return {Record<string, *>}
     */
    function reversalRow(gift, back) {
        return {
            date: back.day,
            receivedDate: back.day,
            direction: 'out',
            source: 'stripe',
            kind: 'gift',
            giverId: gift.giverId || null,
            who: gift.who,
            lineId: gift.lineId || null,
            lineReason: back.why === 'refund' ? 'Refund of a gift' : 'Bank payment failed',
            lineByHand: !!gift.lineByHand,
            lineSource: gift.lineSource || null,
            fundId: gift.fundId || 'general',
            grossCents: back.amountCents,
            feeCents: 0,
            netCents: back.amountCents,
            feePending: false,
            depositId: null,
            needsLook: !gift.lineId,
            imported: false,
            reversalOf: back.id,
            stripe: {
                chargeId: gift.stripe ? gift.stripe.chargeId : null,
                refundId: back.refundId || null,
                portalId: gift.stripe ? gift.stripe.portalId : null,
                why: back.why,
            },
        };
    }

    /**
     * What each Payment portal has taken so far: its gifts less their
     * refunds and failed bank payments, by portal id.
     * @param {Array<Record<string, *>>} rows Ledger rows from Stripe
     * @return {Record<string, number>} cents
     */
    function portalTotals(rows) {
        /** @type {Record<string, number>} */
        const out = {};
        for (const r of rows || []) {
            const id = r.source === 'stripe' && r.kind === 'gift' && r.stripe && r.stripe.portalId;
            if (!id) continue;
            out[id] = (out[id] || 0) + (r.direction === 'out' ? -1 : 1) * (r.grossCents || 0);
        }
        return out;
    }

    // ── Payouts ──────────────────────────────────────────────────────────────

    /**
     * The Ledger rows a payout carried, from its balance transactions.
     * Anything else in it (a dispute, Stripe's own adjustments) is counted
     * as `other`: the deposit then shows the difference honestly.
     * @param {Array<{type: string, source?: ?string|{id: string, charge?: string}, net: number}>} txns
     * @return {{rowIds: string[], otherCents: number}}
     */
    function payoutRows(txns) {
        /** @type {string[]} */
        const rowIds = [];
        let otherCents = 0;
        for (const t of txns || []) {
            const src = typeof t.source === 'string' ? t.source : (t.source && t.source.id) || '';
            if ((t.type === 'charge' || t.type === 'payment') && src) rowIds.push(giftRowId(src));
            else if (t.type === 'refund' && src) rowIds.push(refundRowId(src));
            else if (t.type === 'payment_failure_refund' && t.source && typeof t.source === 'object' && t.source.charge) {
                rowIds.push(failedPaymentRowId(t.source.charge));
            } else if (t.type !== 'payout') otherCents += t.net || 0;
        }
        return { rowIds, otherCents };
    }

    const PAYOUT_DAYS = 4;

    /** @param {string} day @return {number} */
    const dayNumber = (day) => {
        const [y, m, d] = String(day).split('-').map(Number);
        return Math.round(Date.UTC(y, m - 1, d) / 86400000);
    };

    /**
     * The QuickBooks bank deposit a payout became: the same amount, within a
     * few days of when Stripe said it would arrive, and nothing linked to it
     * yet. Two that fit is no answer: a person links it.
     * @param {{amountCents: number, arrivalDay: string}} payout
     * @param {Array<{id: string, date: string, grossCents: number, giftCount?: number,
     *   adjustmentCount?: number}>} deposits
     * @return {?string}
     */
    function payoutDeposit(payout, deposits) {
        const fits = (deposits || []).filter((d) => d.grossCents === payout.amountCents
            && !(d.giftCount || 0) && !(d.adjustmentCount || 0)
            && Math.abs(dayNumber(d.date) - dayNumber(payout.arrivalDay)) <= PAYOUT_DAYS);
        return fits.length === 1 ? fits[0].id : null;
    }

    // ── The connection ───────────────────────────────────────────────────────

    /**
     * What Finance → Settings shows about a church's Stripe account.
     * @param {*} account Stripe's account object
     * @return {{accountName: string, canTakePayments: boolean, needsInfo: boolean}}
     */
    function accountStatus(account) {
        const a = account || {};
        const profile = a.business_profile || {};
        const dash = (a.settings && a.settings.dashboard) || {};
        const due = (a.requirements && a.requirements.currently_due) || [];
        return {
            accountName: String(profile.name || dash.display_name || a.email || 'Your Stripe account'),
            canTakePayments: !!a.charges_enabled,
            needsInfo: !a.charges_enabled || due.length > 0,
        };
    }

    // ── Words ────────────────────────────────────────────────────────────────

    /** @type {Readonly<Record<string, string>>} */
    const ERROR_WORDS = Object.freeze({
        slug: 'Use lowercase letters, numbers and dashes for the link, like building-fund.',
        'slug-taken': 'Another giving page already uses that link.',
        title: 'Give the page a title.',
        'title-long': 'Keep the title under 80 letters.',
        'text-long': 'Keep the text under 600 letters.',
        funds: 'Pick at least one fund.',
        'fund-closed': 'One of those funds is closed. Pick another.',
        amount: 'Type an amount of at least $1.',
        'amount-high': 'For a gift that large, please contact the church.',
        fund: 'Pick where your gift goes.',
        frequency: 'Pick one time or monthly.',
        method: 'Pick card or bank account.',
        name: 'Type your name.',
        email: 'Type your email, so Stripe can send your receipt.',
        address: 'Type your address, for your giving statement.',
    });

    /** @param {string} code @return {string} */
    function errorWords(code) {
        return ERROR_WORDS[code] || 'That can\'t be saved.';
    }

    const GivingCore = {
        FEES, METHODS, METHOD_LABELS, FREQUENCIES, MIN_CENTS, MAX_CENTS, PAYOUT_DAYS,
        feeFor, coverFee,
        portalErrors, slugFrom, portalState, publicPortal,
        giftErrors, giftFund, checkoutParams,
        giftMeta, giftRowId, refundRowId, failedPaymentRowId, giftRow, stripeFacts, reversalRow, portalTotals,
        payoutRows, payoutDeposit,
        accountStatus,
        errorWords,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = GivingCore;
    }
    if (global) {
        /** @type {any} */ (global).GivingCore = GivingCore;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : null));
