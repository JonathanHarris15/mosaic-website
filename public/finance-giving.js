// Finance → Settings: online giving (MOS-30, ADR 0088).
//
// Two parts, drawn into one slot of the Settings tab:
//   - the Stripe card: Connect Stripe, finish Stripe's setup, what account is
//     connected and whether it takes gifts yet, and Disconnect;
//   - Giving pages (Payment portals, CONTEXT.md): each a public page at
//     /give/<link>, set to one fund or several, open or closed, with what
//     it has taken so far;
//   - any Stripe payout still waiting for its QuickBooks bank deposit, so
//     one that never meets a deposit doesn't go unseen.
//
// The church's Stripe account id lives where no client reads it
// (finance_private). This reads finance_stripe_connection/status, which says what the
// server knows, and acts through the stripe* callables. Portals are
// finance.full's to write straight to finance_portals; a giver reads them
// only through givePortal (ADR 0051). What makes a portal valid is
// GivingCore's, so this page and the server agree.
//
// Usage: FinanceGiving.mount(element, { db, functions, uid }).

(function (global) {
    'use strict';

    const Giving = /** @type {*} */ (global).GivingCore;
    const Funds = /** @type {*} */ (global).FundsCore;

    /** @param {*} s @return {string} */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c]);
    }
    /** @param {string} iso YYYY-MM-DD @return {string} like Dec 2, 2026 */
    const day = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'});
    /** @param {number} cents */
    const money = (cents) => '$' + (cents / 100).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
    const icon = (/** @type {string} */ name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;

    /**
     * Plain words for a failed call.
     * @param {*} err
     * @return {string}
     */
    function callWords(err) {
        const code = String(err && err.code || '').replace(/^functions\//, '');
        if (code === 'not-found' || code === 'unimplemented') {
            return 'Online giving isn\'t set up for this site yet. A developer needs to add Mosaic Manager\'s Stripe keys.';
        }
        if (code === 'unavailable' || code === 'deadline-exceeded') return 'Check your connection and try again.';
        return (err && err.message) || 'That didn\'t work. Try again.';
    }

    /**
     * @param {HTMLElement} root
     * @param {{db: *, functions: *, uid?: ?string}} opts
     */
    function mount(root, opts) {
        /** @type {{loading: boolean, status: *, portals: Array<*>, funds: Array<*>, busy: string,
         *   notice: ?{text: string, bad?: boolean}, confirming: boolean,
         *   totals: Record<string, number>, waiting: Array<*>,
         *   editing: ?{id?: string, title: string, slug: string, text: string, fundIds: string[], active: boolean,
         *     slugTouched: boolean}, editError: string, copied: string}} */
        const s = {
            loading: true, status: null, portals: [], funds: [], totals: {}, waiting: [], busy: '', notice: null,
            confirming: false, editing: null, editError: '', copied: '',
        };
        const call = (/** @type {string} */ name, /** @type {*} */ data) =>
            opts.functions.httpsCallable(name)(data || {});

        async function load() {
            try {
                const [status, portals, funds, rows, waiting] = await Promise.all([
                    opts.db.collection('finance_stripe_connection').doc('status').get(),
                    opts.db.collection('finance_portals').get(),
                    opts.db.collection('finance_funds').get(),
                    opts.db.collection('finance_ledger').where('source', '==', 'stripe').get(),
                    opts.db.collection('finance_stripe_payouts').where('depositId', '==', null).get(),
                ]);
                s.totals = Giving.portalTotals(rows.docs.map((/** @type {*} */ d) => d.data()));
                s.waiting = waiting.docs.map((/** @type {*} */ d) => Object.assign({id: d.id}, d.data()))
                    .sort((/** @type {*} */ a, /** @type {*} */ b) => (a.arrivalDay < b.arrivalDay ? -1 : 1));
                s.status = status.exists ? status.data() : null;
                s.portals = portals.docs.map((/** @type {*} */ d) => Object.assign({id: d.id}, d.data()))
                    .sort((/** @type {*} */ a, /** @type {*} */ b) => a.title.localeCompare(b.title));
                s.funds = funds.docs.map((/** @type {*} */ d) => Object.assign({id: d.id}, d.data()))
                    .map((/** @type {*} */ f) => Object.assign(f, {closed: f.closed === true}))
                    .sort((/** @type {*} */ a, /** @type {*} */ b) => a.name.localeCompare(b.name));
            } catch (err) {
                s.notice = {text: 'Could not load online giving. Refresh the page.', bad: true};
            }
            s.loading = false;
            draw();
        }

        // ── The Stripe connection ──────────────────────────────────────────

        async function connect() {
            s.busy = 'connect';
            s.notice = null;
            draw();
            try {
                const res = await call('stripeConnectStart', {origin: location.origin});
                location.href = res.data.url;
                return;
            } catch (err) {
                s.notice = {text: callWords(err), bad: true};
            }
            s.busy = '';
            draw();
        }

        async function check() {
            s.busy = 'check';
            draw();
            try {
                const res = await call('stripeConnectCheck', {});
                const st = res.data || {};
                if (st.state === 'connected') s.notice = {text: 'Stripe is connected. Your giving pages can take gifts.'};
                else if (st.state === 'onboarding') s.notice = {text: 'Stripe still needs a few details before it can take gifts. Press Finish setting up.'};
            } catch (err) {
                s.notice = {text: callWords(err), bad: true};
            }
            s.busy = '';
            await load();
        }

        async function disconnect() {
            s.busy = 'disconnect';
            draw();
            try {
                await call('stripeDisconnect', {});
                s.confirming = false;
                s.notice = {text: 'Stripe is disconnected. Giving pages are closed; past gifts stay in the ledger.'};
            } catch (err) {
                s.notice = {text: callWords(err), bad: true};
            }
            s.busy = '';
            await load();
        }

        // ── Giving pages ───────────────────────────────────────────────────

        /** @param {?*} p a stored portal, or null for a new one */
        function edit(p) {
            s.editing = p ? {
                id: p.id, title: p.title, slug: p.slug, text: p.text || '',
                fundIds: p.fundIds.slice(), active: p.active !== false, slugTouched: true,
            } : {title: '', slug: '', text: '', fundIds: [Funds.GENERAL], active: true, slugTouched: false};
            s.editError = '';
            draw();
            const first = /** @type {?HTMLInputElement} */ (root.querySelector('[data-edit="title"]'));
            if (first) first.focus();
        }

        async function savePortal() {
            const e = /** @type {*} */ (s.editing);
            const taken = s.portals.filter((p) => p.id !== e.id).map((p) => p.slug);
            const portal = {slug: e.slug, title: e.title.trim(), text: e.text.trim(), fundIds: e.fundIds, active: e.active};
            const errors = Giving.portalErrors(portal, s.funds, taken);
            if (errors.length) {
                s.editError = Giving.errorWords(errors[0]);
                draw();
                return;
            }
            s.busy = 'save';
            draw();
            try {
                const stamp = {updatedAt: new Date(), updatedBy: opts.uid || null};
                if (e.id) {
                    await opts.db.collection('finance_portals').doc(e.id).set(Object.assign(portal, stamp), {merge: true});
                } else {
                    await opts.db.collection('finance_portals').add(Object.assign(portal, stamp,
                        {createdAt: new Date(), createdBy: opts.uid || null}));
                }
                s.editing = null;
                s.notice = {text: `Saved. The page is at ${location.origin}/give/${portal.slug}`};
            } catch (err) {
                s.editError = 'Could not save. Try again.';
            }
            s.busy = '';
            await load();
        }

        /** @param {string} id */
        async function toggle(id) {
            const p = s.portals.find((x) => x.id === id);
            if (!p) return;
            s.busy = 'toggle:' + id;
            draw();
            try {
                await opts.db.collection('finance_portals').doc(id).set({
                    active: p.active === false, updatedAt: new Date(), updatedBy: opts.uid || null,
                }, {merge: true});
            } catch (err) {
                s.notice = {text: 'Could not change it. Try again.', bad: true};
            }
            s.busy = '';
            await load();
        }

        /** @param {string} slug */
        async function copy(slug) {
            const url = `${location.origin}/give/${slug}`;
            try {
                await navigator.clipboard.writeText(url);
                s.copied = slug;
            } catch (err) {
                s.notice = {text: `Copy this link: ${url}`};
            }
            draw();
            setTimeout(() => { if (s.copied === slug) { s.copied = ''; draw(); } }, 2000);
        }

        // ── Drawing ────────────────────────────────────────────────────────

        function drawStripe() {
            const st = s.status || {state: 'none'};
            const confirm = `
                <div class="qb-confirm" role="alertdialog" aria-labelledby="st-confirm-title">
                    <p id="st-confirm-title"><b>Disconnect Stripe?</b> Your giving pages stop taking gifts at once. Monthly gifts keep running in Stripe until you cancel them there. Past gifts stay in the ledger.</p>
                    <div class="qb-acts">
                        <button type="button" class="m-btn m-btn--danger m-btn--sm" data-give="disconnect" ${s.busy ? 'disabled' : ''}>Disconnect</button>
                        <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-give="cancel">Cancel</button>
                    </div>
                </div>`;
            const head = (/** @type {string} */ title, /** @type {string} */ sub) => `
                <div class="qb-head">
                    <span class="qb-mark" aria-hidden="true">${icon('volunteer_activism')}</span>
                    <div class="qb-head__text">
                        <h3 class="qb-title">${esc(title)}</h3>
                        <p class="qb-sub">${sub}</p>
                    </div>
                </div>`;
            if (st.state === 'connected') {
                return `
                    ${head(st.accountName || 'Your Stripe account', '<span class="m-status m-status--good">Taking gifts</span> Stripe')}
                    ${st.needsInfo ? `<div class="m-notice m-notice--warning" role="status">${icon('info')}<div class="m-notice__body"><p class="m-notice__text">Stripe has asked for more details. Gifts still come in; answer Stripe soon so payouts don't stop.</p></div></div>` : ''}
                    <p class="qb-hint">Gifts land in the ledger as they're made, with Stripe's fee beside each one. Refunds and payouts are managed in your own Stripe dashboard.</p>
                    ${s.confirming ? confirm : `
                    <div class="qb-acts">
                        <a class="m-btn m-btn--secondary m-btn--sm" href="https://dashboard.stripe.com" target="_blank" rel="noopener">${icon('open_in_new')} Open Stripe</a>
                        ${st.needsInfo ? `<button type="button" class="m-btn m-btn--secondary m-btn--sm" data-give="connect" ${s.busy ? 'disabled' : ''}>Answer Stripe</button>` : ''}
                        <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-give="ask-disconnect" ${s.busy ? 'disabled' : ''}>Disconnect Stripe</button>
                    </div>`}`;
            }
            if (st.state === 'onboarding') {
                return `
                    ${head(st.accountName || 'Stripe', '<span class="m-status m-status--warn">Not finished</span> Stripe')}
                    <p class="qb-hint">Stripe needs a few more details (the church's EIN, bank account and someone to contact) before it can take gifts. If you already use Stripe, sign in there and it reuses what it knows.</p>
                    ${s.confirming ? confirm : `
                    <div class="qb-acts">
                        <button type="button" class="m-btn m-btn--primary" data-give="connect" ${s.busy ? 'disabled' : ''}>${s.busy === 'connect' ? '<span class="m-spinner"></span> Opening Stripe…' : 'Finish setting up'}</button>
                        <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-give="check" ${s.busy ? 'disabled' : ''}>${s.busy === 'check' ? '<span class="m-spinner"></span>' : 'Check again'}</button>
                        <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-give="ask-disconnect" ${s.busy ? 'disabled' : ''}>Start over</button>
                    </div>`}`;
            }
            return `
                ${head(st.state === 'disconnected' ? 'Not connected' : 'Take gifts online', 'Stripe')}
                <ul class="qb-list">
                    <li>${icon('credit_card')}<span>Givers give by card or bank account on your church's own giving pages, once or every month.</span></li>
                    <li>${icon('receipt_long')}<span>Each gift lands in the ledger by itself, with its giver, fund and Stripe's fee.</span></li>
                    <li>${icon('account_balance')}<span>Stripe pays into your bank, and each payout is matched to its QuickBooks deposit.</span></li>
                </ul>
                <div class="qb-acts">
                    <button type="button" class="m-btn m-btn--primary" data-give="connect" ${s.busy ? 'disabled' : ''}>${s.busy === 'connect' ? '<span class="m-spinner"></span> Opening Stripe…' : 'Connect Stripe'}</button>
                </div>
                <p class="qb-hint">You'll sign in to Stripe, or make an account. The money goes to your church's own Stripe account and bank; Mosaic Manager never holds it.</p>`;
        }

        /** @param {string[]} ids */
        function fundNames(ids) {
            const byId = new Map(s.funds.map((f) => [f.id, f.name]));
            return ids.map((id) => (id === Funds.GENERAL ? Funds.GENERAL_NAME : byId.get(id) || 'A removed fund')).join(', ');
        }

        function drawEditor() {
            const e = /** @type {*} */ (s.editing);
            const choices = [{id: Funds.GENERAL, name: Funds.GENERAL_NAME}].concat(s.funds.filter((f) => !f.closed));
            return `
                <div class="gp-editor">
                    <label class="m-field"><span class="m-field__label">Title</span>
                        <input class="m-input" type="text" maxlength="80" data-edit="title" value="${esc(e.title)}" placeholder="Like Give to Mosaic"></label>
                    <label class="m-field"><span class="m-field__label">Link</span>
                        <span class="gp-link"><span class="gp-link__base">${esc(location.host)}/give/</span><input class="m-input" type="text" maxlength="50" data-edit="slug" value="${esc(e.slug)}" placeholder="give"></span></label>
                    <label class="m-field"><span class="m-field__label">A few words under the title <span class="gp-optional">(optional)</span></span>
                        <textarea class="m-input" rows="2" maxlength="600" data-edit="text" placeholder="Like Thank you for giving to the work of the church.">${esc(e.text)}</textarea></label>
                    <fieldset class="gp-funds">
                        <legend class="m-field__label">Gifts go to</legend>
                        ${choices.map((f) => `
                            <label class="gp-fund"><input type="checkbox" data-fund="${esc(f.id)}" ${e.fundIds.indexOf(f.id) !== -1 ? 'checked' : ''}><span>${esc(f.name)}</span></label>`).join('')}
                        <p class="qb-hint">Pick one and givers don't choose. Pick several and they choose one.</p>
                    </fieldset>
                    ${s.editError ? `<p class="gp-error" role="alert">${icon('error')} ${esc(s.editError)}</p>` : ''}
                    <div class="qb-acts">
                        <button type="button" class="m-btn m-btn--primary m-btn--sm" data-give="save" ${s.busy ? 'disabled' : ''}>${s.busy === 'save' ? '<span class="m-spinner"></span> Saving…' : 'Save'}</button>
                        <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-give="cancel-edit">Cancel</button>
                    </div>
                </div>`;
        }

        function drawPortals() {
            const st = s.status || {};
            const live = st.state === 'connected' && st.canTakePayments;
            const rows = s.portals.map((p) => {
                if (s.editing && s.editing.id === p.id) return `<div class="m-row gp-row gp-row--editing">${drawEditor()}</div>`;
                const open = p.active !== false;
                return `
                    <div class="m-row gp-row">
                        <div class="m-row__main">
                            <div class="m-row__title">${esc(p.title)} ${open ? (live ? '<span class="m-status m-status--good">Open</span>' : '<span class="m-status">Waiting for Stripe</span>') : '<span class="m-status">Closed</span>'}</div>
                            <div class="m-row__sub">/give/${esc(p.slug)} · ${esc(fundNames(p.fundIds))} · ${esc(money(s.totals[p.id] || 0))} given so far</div>
                        </div>
                        <div class="gp-acts">
                            <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-give="copy" data-slug="${esc(p.slug)}" aria-label="Copy the link to ${esc(p.title)}">${s.copied === p.slug ? icon('check') + ' Copied' : icon('link') + ' Copy link'}</button>
                            <a class="m-btn m-btn--quiet m-btn--sm" href="/give/${esc(p.slug)}" target="_blank" rel="noopener">${icon('visibility')} View</a>
                            <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-give="edit" data-id="${esc(p.id)}" ${s.editing ? 'disabled' : ''}>Edit</button>
                            <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-give="toggle" data-id="${esc(p.id)}" ${s.busy ? 'disabled' : ''}>${open ? 'Close' : 'Open'}</button>
                        </div>
                    </div>`;
            }).join('');
            const adding = s.editing && !s.editing.id;
            return `
                <section class="m-section qb-section qb-section--wide">
                    <h2 class="m-section__title">Giving pages</h2>
                    <p class="qb-hint gp-intro">Each page has its own link to put in the bulletin, on the website or in a text. A closed page tells givers so and takes nothing.</p>
                    <div class="m-card m-card-list">
                        ${rows || (adding ? '' : '<div class="gp-empty">No giving pages yet.</div>')}
                        ${adding ? `<div class="m-row gp-row gp-row--editing">${drawEditor()}</div>` : ''}
                    </div>
                    ${s.editing ? '' : `<div class="qb-acts gp-add"><button type="button" class="m-btn m-btn--secondary m-btn--sm" data-give="new">${icon('add')} New giving page</button></div>`}
                </section>`;
        }

        // A payout older than this with no deposit is worth a person's look.
        const LATE_DAYS = 7;

        function drawWaiting() {
            if (!s.waiting.length) return '';
            const today = new Date().toISOString().slice(0, 10);
            const late = (/** @type {string} */ day) => (Date.parse(today) - Date.parse(day)) / 86400000 > LATE_DAYS;
            return `
                <section class="m-section qb-section qb-section--wide">
                    <h2 class="m-section__title">Payouts waiting for their deposit</h2>
                    <p class="qb-hint gp-intro">Stripe paid these into the bank. Each links to its gifts by itself once the same amount comes in from QuickBooks as a bank deposit. One still here a week later needs a look: link its deposit by hand in the Ledger.</p>
                    <div class="m-card m-card-list">${s.waiting.map((p) => `
                        <div class="m-row gp-row">
                            <div class="m-row__main">
                                <div class="m-row__title">${esc(money(p.amountCents))} ${late(p.arrivalDay) ? '<span class="m-status m-status--warn">Needs a look</span>' : '<span class="m-status">Waiting</span>'}</div>
                                <div class="m-row__sub">Paid out ${esc(day(p.arrivalDay))} · ${p.rowIds.length} gift${p.rowIds.length === 1 ? '' : 's'}</div>
                            </div>
                        </div>`).join('')}
                    </div>
                </section>`;
        }

        function draw() {
            if (s.loading) {
                root.innerHTML = '<div class="m-loading"><span class="m-spinner"></span></div>';
                return;
            }
            const had = /** @type {?HTMLElement} */ (document.activeElement && root.contains(document.activeElement) ? document.activeElement : null);
            const focused = had && had.getAttribute('data-edit');
            const caret = had && 'selectionStart' in had ? /** @type {HTMLInputElement} */ (had).selectionStart : null;
            root.innerHTML = `
                <div class="gp-page">
                    ${s.notice ? `<div class="m-notice${s.notice.bad ? ' m-notice--error' : ' m-notice--info'}" role="status">${icon(s.notice.bad ? 'error' : 'check_circle')}<div class="m-notice__body"><p class="m-notice__text">${esc(s.notice.text)}</p></div></div>` : ''}
                    <section class="m-section qb-section">
                        <h2 class="m-section__title">Online giving</h2>
                        <div class="m-card qb-card">${drawStripe()}</div>
                    </section>
                    ${drawPortals()}
                    ${drawWaiting()}
                </div>`;
            const back = focused && /** @type {?HTMLInputElement} */ (root.querySelector(`[data-edit="${focused}"]`));
            if (back) {
                back.focus();
                if (caret != null) back.setSelectionRange(caret, caret);
            }
        }

        root.addEventListener('click', (ev) => {
            const btn = /** @type {HTMLElement} */ (ev.target).closest('[data-give]');
            if (!btn || btn.hasAttribute('disabled')) return;
            const act = btn.getAttribute('data-give');
            const id = String(btn.getAttribute('data-id') || '');
            if (act === 'connect') connect();
            else if (act === 'check') check();
            else if (act === 'ask-disconnect') { s.confirming = true; draw(); }
            else if (act === 'cancel') { s.confirming = false; draw(); }
            else if (act === 'disconnect') disconnect();
            else if (act === 'new') edit(null);
            else if (act === 'edit') edit(s.portals.find((p) => p.id === id));
            else if (act === 'cancel-edit') { s.editing = null; draw(); }
            else if (act === 'save') savePortal();
            else if (act === 'toggle') toggle(id);
            else if (act === 'copy') copy(String(btn.getAttribute('data-slug')));
        });
        root.addEventListener('input', (ev) => {
            const input = /** @type {HTMLInputElement} */ (ev.target);
            const field = input.getAttribute('data-edit');
            const e = s.editing;
            if (!field || !e) return;
            if (field === 'title') {
                e.title = input.value;
                // The link follows the title until it is typed in itself.
                if (!e.slugTouched) {
                    e.slug = Giving.slugFrom(input.value);
                    const slug = /** @type {?HTMLInputElement} */ (root.querySelector('[data-edit="slug"]'));
                    if (slug) slug.value = e.slug;
                }
            } else if (field === 'slug') {
                e.slug = input.value.trim().toLowerCase();
                e.slugTouched = true;
            } else if (field === 'text') e.text = input.value;
        });
        root.addEventListener('change', (ev) => {
            const input = /** @type {HTMLInputElement} */ (ev.target);
            const fund = input.getAttribute('data-fund');
            if (fund && s.editing) {
                const ids = s.editing.fundIds.filter((x) => x !== fund);
                if (input.checked) ids.push(fund);
                s.editing.fundIds = ids;
            }
        });

        // Back from Stripe's onboarding. `again` means Stripe's link ran out
        // before it was finished: a fresh one is the same as pressing
        // Finish setting up. The address is cleaned so a reload doesn't
        // repeat it.
        const back = new URLSearchParams(location.search).get('stripe');
        if (back && typeof history !== 'undefined') history.replaceState(null, '', location.pathname + location.hash);
        draw();
        if (back === 'again') connect();
        else if (back === 'back') check();
        else load();
    }

    const FinanceGiving = {mount};
    if (typeof module !== 'undefined' && module.exports) module.exports = FinanceGiving;
    else /** @type {*} */ (global).FinanceGiving = FinanceGiving;
}(typeof window !== 'undefined' ? window : globalThis));
