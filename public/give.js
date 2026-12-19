// The give page: a Payment portal as a giver sees it (MOS-30).
//
// One door, givePortal (ADR 0051): `read` says what the portal shows and
// whether it takes gifts; `checkout` starts a Stripe Checkout session on the
// church's own Stripe account, which Stripe draws here in its own frame.
// The giver picks card or bank first, so "cover the fee" is the exact fee
// (GivingCore.coverFee). Stripe comes back to /give/<link>?session=… when
// the gift is made, and the page says thank you.
//
// The page runs for a stranger on a phone. Nothing here waits for ever, and
// anything that fails says so.

(function () {
    'use strict';

    const w = /** @type {any} */ (window);
    const Giving = w.GivingCore;

    /** @param {string} why */
    function fatal(why) {
        const box = document.getElementById('fatal');
        const line = document.getElementById('fatal-why');
        const main = document.getElementById('give-main');
        if (line) line.textContent = why || 'Something went wrong before the page could load.';
        if (box) box.hidden = false;
        if (main) main.hidden = true;
    }
    window.addEventListener('error', (e) => fatal(e && e.message));
    window.addEventListener('unhandledrejection', (e) => {
        const r = e && e.reason;
        if (w.MosaicAppCheck && w.MosaicAppCheck.isTokenFailure(r)) return;
        fatal(r && r.message);
    });

    const config = w.MosaicFirebaseProject && w.MosaicFirebaseProject.form;
    if (!config || !config.projectId) throw new Error('firebase-config.js must load before give.js');

    // App Check, the same way the form page does it (app-check-client.js).
    const AppCheck = w.MosaicAppCheck;
    const appCheckCfg = (AppCheck && AppCheck.configFrom(window)) || w.MOSAIC_APP_CHECK || {};
    if (AppCheck && AppCheck.hopIfNeeded(location, appCheckCfg, window).hopped) return;
    if (!w.firebase.apps.length) w.firebase.initializeApp(config);
    if (AppCheck) {
        AppCheck.prepareDebugToken(window, location, appCheckCfg);
        AppCheck.activate(w.firebase, appCheckCfg, document, console);
    }
    const fns = w.firebase.app().functions('us-central1');
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
        if (new URLSearchParams(location.search).get('emulator') === '1') fns.useEmulator(location.hostname, 5001);
    }

    const CALL_TIMEOUT = 20000;
    /**
     * @param {*} data
     * @return {Promise<*>}
     */
    function door(data) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Giving did not answer. Check your connection and try again.')), CALL_TIMEOUT);
            fns.httpsCallable('givePortal')(data).then(
                (/** @type {*} */ r) => { clearTimeout(timer); resolve(r.data); },
                (/** @type {*} */ e) => { clearTimeout(timer); reject(e); });
        });
    }

    /** @return {string} the portal's link part */
    function slugFromLocation() {
        const m = String(location.pathname).match(/\/give\/([a-z0-9-]+)\/?$/);
        if (m) return m[1];
        return new URLSearchParams(location.search).get('p') || '';
    }

    /** @param {*} s */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c]);
    }
    const icon = (/** @type {string} */ n) => `<span class="material-symbols-outlined" aria-hidden="true">${n}</span>`;
    /** @param {number} cents */
    const money = (cents) => '$' + (cents / 100).toLocaleString('en-US', {
        minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2,
    });

    const PRESETS = [2500, 5000, 10000, 25000];
    const main = /** @type {HTMLElement} */ (document.getElementById('give-main'));
    const slug = slugFromLocation();
    const params = new URLSearchParams(location.search);

    /** @type {{view: *, amount: string, fundId: string, frequency: string, method: string, coverFee: boolean,
     *   name: string, email: string, address: string, error: string, busy: boolean, stage: string}} */
    const s = {
        view: null, amount: '', fundId: '', frequency: 'once', method: 'card', coverFee: false,
        name: '', email: '', address: '', error: '', busy: false, stage: 'loading',
    };

    /** @return {number} the amount typed, in cents, or NaN */
    function amountCents() {
        const t = s.amount.replace(/[$,\s]/g, '');
        if (!/^\d+(\.\d{1,2})?$/.test(t)) return NaN;
        return Math.round(Number(t) * 100);
    }

    function said(/** @type {string} */ ic, /** @type {string} */ title, /** @type {string} */ body) {
        return `<div class="give-said"><span class="material-symbols-outlined give-said__icon" aria-hidden="true">${ic}</span>
            <h1 class="m-headline-lg">${esc(title)}</h1><p class="m-body-md">${body}</p></div>`;
    }

    function drawForm() {
        const v = s.view;
        const cents = amountCents();
        const ok = Number.isFinite(cents) && cents >= Giving.MIN_CENTS;
        const charge = ok && s.coverFee ? Giving.coverFee(cents, s.method) : cents;
        const extra = ok ? Giving.coverFee(cents, s.method) - cents : 0;
        const monthly = s.frequency === 'monthly';
        const fundPick = v.funds.length > 1 ? `
            <fieldset class="give-block">
                <legend class="give-label">Where should it go?</legend>
                <div class="give-choices">${v.funds.map((/** @type {*} */ f) => `
                    <label class="give-choice"><input type="radio" name="fund" value="${esc(f.id)}" ${s.fundId === f.id ? 'checked' : ''}><span>${esc(f.name)}</span></label>`).join('')}
                </div>
            </fieldset>` : '';
        return `
            <section class="give-card">
                <h1 class="give-title">${esc(v.title)}</h1>
                ${v.text ? `<p class="give-text">${esc(v.text)}</p>` : ''}
                ${v.funds.length === 1 ? `<p class="give-to">${icon('savings')} Gifts go to <b>${esc(v.funds[0].name)}</b></p>` : ''}
                <form id="give-form" novalidate>
                    ${fundPick}
                    <fieldset class="give-block">
                        <legend class="give-label">How much?</legend>
                        <div class="give-presets">${PRESETS.map((c) => `
                            <button type="button" class="give-preset${cents === c ? ' is-on' : ''}" data-amount="${c / 100}">${money(c)}</button>`).join('')}
                        </div>
                        <label class="give-amount"><span aria-hidden="true">$</span>
                            <input class="m-input" inputmode="decimal" autocomplete="transaction-amount" name="amount" value="${esc(s.amount)}" placeholder="Other amount" aria-label="Amount in dollars"></label>
                    </fieldset>
                    <fieldset class="give-block">
                        <legend class="give-label">How often?</legend>
                        <div class="give-toggle">
                            <label><input type="radio" name="frequency" value="once" ${!monthly ? 'checked' : ''}><span>One time</span></label>
                            <label><input type="radio" name="frequency" value="monthly" ${monthly ? 'checked' : ''}><span>Every month</span></label>
                        </div>
                    </fieldset>
                    <fieldset class="give-block">
                        <legend class="give-label">Pay with</legend>
                        <div class="give-toggle">
                            <label><input type="radio" name="method" value="card" ${s.method === 'card' ? 'checked' : ''}><span>${icon('credit_card')} Card</span></label>
                            <label><input type="radio" name="method" value="bank" ${s.method === 'bank' ? 'checked' : ''}><span>${icon('account_balance')} Bank account</span></label>
                        </div>
                        <p class="give-hint">${s.method === 'bank' ? 'A bank payment costs the church less, and takes a few days to go through.' : 'A card payment goes through at once.'}</p>
                    </fieldset>
                    <label class="give-cover">
                        <input type="checkbox" name="coverFee" ${s.coverFee ? 'checked' : ''}>
                        <span>Add ${ok ? `<b>${money(extra)}</b>` : 'the fee'} to cover Stripe's fee, so the church gets all of my gift</span>
                    </label>
                    <fieldset class="give-block">
                        <legend class="give-label">About you</legend>
                        <label class="m-field"><span class="m-field__label">Name</span>
                            <input class="m-input" name="name" autocomplete="name" maxlength="120" value="${esc(s.name)}"></label>
                        <label class="m-field"><span class="m-field__label">Email</span>
                            <input class="m-input" name="email" type="email" autocomplete="email" maxlength="200" value="${esc(s.email)}"></label>
                        <label class="m-field"><span class="m-field__label">Mailing address</span>
                            <textarea class="m-input" name="address" rows="2" autocomplete="street-address" maxlength="300">${esc(s.address)}</textarea></label>
                        <p class="give-hint">For your receipt and your year-end giving statement.</p>
                    </fieldset>
                    ${s.error ? `<p class="give-error" role="alert">${icon('error')} ${esc(s.error)}</p>` : ''}
                    <button type="submit" class="m-btn m-btn--primary m-btn--lg give-go" ${s.busy ? 'disabled' : ''}>
                        ${s.busy ? '<span class="m-spinner"></span> Opening payment…' : (ok ? `Give ${money(charge)}${monthly ? ' every month' : ''}` : 'Give')}
                    </button>
                </form>
                ${v.manageUrl ? `<p class="give-manage">Already give every month? <a href="${esc(v.manageUrl)}" target="_blank" rel="noopener">Change or stop your monthly gift</a></p>` : ''}
            </section>`;
    }

    function draw() {
        const v = s.view;
        if (v && v.churchName) {
            /** @type {HTMLElement} */ (document.getElementById('give-church')).textContent = v.churchName;
            document.title = `Give · ${v.churchName}`;
        }
        if (s.stage === 'loading') main.innerHTML = '<div class="give-said"><span class="m-spinner m-spinner--lg"></span></div>';
        else if (s.stage === 'error') {
            main.innerHTML = said('cloud_off', 'This did not load.', `${esc(s.error)}<br><button type="button" class="m-btn m-btn--primary give-retry" data-retry>Try again</button>`);
        } else if (s.stage === 'closed') main.innerHTML = said('info', v.title || 'Giving', esc(v.why));
        else if (s.stage === 'thanks') {
            main.innerHTML = said('favorite', 'Thank you for your gift.',
                'Stripe emails your receipt. A bank payment takes a few days to go through.');
        } else if (s.stage === 'form') main.innerHTML = drawForm();
        else if (s.stage === 'paying') {
            main.innerHTML = `<section class="give-card give-card--pay">
                <button type="button" class="m-btn m-btn--quiet m-btn--sm give-back" data-back>${icon('arrow_back')} Change my gift</button>
                <div id="give-checkout"></div></section>`;
        }
    }

    /** @type {*} */
    let checkout = null;

    async function load() {
        s.stage = 'loading';
        draw();
        try {
            s.view = await door({action: 'read', slug});
        } catch (err) {
            s.error = /** @type {*} */ (err).message || 'Check your connection and try again.';
            s.stage = 'error';
            draw();
            return;
        }
        const v = s.view;
        if (params.get('session')) {
            s.stage = 'thanks';
            history.replaceState(null, '', location.pathname);
        } else if (!v.open) s.stage = 'closed';
        else {
            s.stage = 'form';
            if (v.funds.length === 1) s.fundId = v.funds[0].id;
            if (v.you) {
                s.name = s.name || v.you.name || '';
                s.email = s.email || v.you.email || '';
                s.address = s.address || v.you.address || '';
            }
        }
        draw();
    }

    async function pay() {
        const fundIds = s.view.funds.map((/** @type {*} */ f) => f.id);
        const gift = {
            amountCents: amountCents(), fundId: s.fundId || undefined, frequency: s.frequency,
            method: s.method, coverFee: s.coverFee, name: s.name.trim(), email: s.email.trim(),
            address: s.address.trim(),
        };
        const errors = Giving.giftErrors(gift, fundIds);
        if (errors.length) {
            s.error = Giving.errorWords(errors[0]);
            draw();
            return;
        }
        s.error = '';
        s.busy = true;
        draw();
        try {
            const res = await door({action: 'checkout', slug, origin: location.origin, gift});
            if (typeof w.Stripe !== 'function') throw new Error('Stripe\'s payment form did not load. Check your connection and try again.');
            const stripe = w.Stripe(res.publishableKey, {stripeAccount: res.accountId});
            s.busy = false;
            s.stage = 'paying';
            draw();
            checkout = await stripe.initEmbeddedCheckout({fetchClientSecret: () => Promise.resolve(res.clientSecret)});
            checkout.mount('#give-checkout');
            window.scrollTo(0, 0);
        } catch (err) {
            s.busy = false;
            s.stage = 'form';
            s.error = /** @type {*} */ (err).message || 'That didn\'t work. Try again.';
            draw();
        }
    }

    main.addEventListener('click', (ev) => {
        const t = /** @type {HTMLElement} */ (ev.target);
        const preset = t.closest('[data-amount]');
        if (preset) {
            s.amount = String(preset.getAttribute('data-amount'));
            s.error = '';
            draw();
        } else if (t.closest('[data-retry]')) load();
        else if (t.closest('[data-back]')) {
            if (checkout) { checkout.destroy(); checkout = null; }
            s.stage = 'form';
            draw();
        }
    });
    main.addEventListener('input', (ev) => {
        const el = /** @type {HTMLInputElement} */ (ev.target);
        if (el.name === 'amount') {
            s.amount = el.value;
            // The total and the fee follow the amount; the box keeps its cursor.
            const caret = el.selectionStart;
            draw();
            const again = /** @type {?HTMLInputElement} */ (main.querySelector('[name="amount"]'));
            if (again) { again.focus(); again.setSelectionRange(caret, caret); }
        } else if (el.name === 'name' || el.name === 'email' || el.name === 'address') {
            s[el.name] = el.value;
        }
    });
    main.addEventListener('change', (ev) => {
        const el = /** @type {HTMLInputElement} */ (ev.target);
        if (el.name === 'fund') s.fundId = el.value;
        else if (el.name === 'frequency') s.frequency = el.value;
        else if (el.name === 'method') s.method = el.value;
        else if (el.name === 'coverFee') s.coverFee = el.checked;
        else return;
        draw();
    });
    main.addEventListener('submit', (ev) => {
        ev.preventDefault();
        pay();
    });

    load();
}());
