// The Settings tab of the Finance page: the QuickBooks connection (MOS-28).
//
// One card, three states (ADR 0088):
//   - not connected: what connecting does, the first date to bring spending
//     in from, and Connect to QuickBooks;
//   - connected: the company, last sync, "Spending posted through", Refresh
//     and Disconnect;
//   - QuickBooks ended the connection: Not connected, and Reconnect.
// Under it, any charge whose new Budget line QuickBooks didn't take, with
// Retry, and the spending categorizer's three settings (MOS-32): the dollar
// limit, how sure Jev must be, and how many past charges make a habit.
//
// The tokens live where no client can read them (finance_private). This tab
// reads only finance_settings/quickbooks, which says what the server knows,
// and acts through the quickbooks* callables. Wording about the connection
// comes from QuickBooksCore.connectionView, so the server and screen agree.
//
// Usage: FinanceSettingsTab.mount(element, { db, functions }).

(function (global) {
    'use strict';

    const Q = /** @type {*} */ (global).QuickBooksCore;
    const Budget = /** @type {*} */ (global).BudgetCore;
    const Cat = /** @type {*} */ (global).CategorizeCore;

    /** @param {*} s @return {string} */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c]);
    }
    const icon = (/** @type {string} */ name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;

    /** @param {string} iso YYYY-MM-DD */
    function day(iso) {
        if (!iso) return '';
        const [y, m, d] = iso.split('-').map(Number);
        return `${Budget.MONTH_NAMES[m - 1].slice(0, 3)} ${d}, ${y}`;
    }

    /** @param {*} t Firestore Timestamp, Date or null */
    function when(t) {
        const d = t && typeof t.toDate === 'function' ? t.toDate() : (t instanceof Date ? t : null);
        if (!d) return '';
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        return `${day(iso)}, ${d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})}`;
    }

    /**
     * Plain words for a failed call.
     * @param {*} err
     * @return {string}
     */
    function callWords(err) {
        const code = String(err && err.code || '').replace(/^functions\//, '');
        if (code === 'not-found' || code === 'unimplemented') {
            return 'QuickBooks isn\'t set up for this site yet. A developer needs to add Mosaic Manager\'s Intuit app keys.';
        }
        if (code === 'unavailable' || code === 'deadline-exceeded') return 'Check your connection and try again.';
        return (err && err.message) || 'That didn\'t work. Try again.';
    }

    function todayIso() {
        const d = new Date();
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        return iso;
    }

    /**
     * @param {HTMLElement} root
     * @param {{db: *, functions: *}} opts
     */
    function mount(root, opts) {
        /** @type {{loading: boolean, status: *, startMonth: number, failed: Array<*>, lines: Record<string, *>,
         *   busy: string, notice: ?{text: string, bad?: boolean}, confirming: boolean, since: string,
         *   churchName: string, nameSaved: string,
         *   auto: {limitDollars: string, confidencePercent: string, historyMin: string},
         *   autoNotice: ?{text: string, bad?: boolean}}} */
        const s = {
            loading: true, status: null, startMonth: 1, failed: [], lines: {},
            busy: '', notice: null, confirming: false, since: '', churchName: '', nameSaved: '',
            auto: {limitDollars: '', confidencePercent: '', historyMin: ''}, autoNotice: null,
        };

        const call = (/** @type {string} */ name, /** @type {*} */ data) =>
            opts.functions.httpsCallable(name)(data || {});

        async function load() {
            try {
                const [status, main, failed, lines] = await Promise.all([
                    opts.db.collection('finance_settings').doc('quickbooks').get(),
                    opts.db.collection('finance_settings').doc('main').get(),
                    opts.db.collection('finance_ledger').where('writeBack.state', '==', 'failed').get(),
                    opts.db.collection('finance_lines').get(),
                ]);
                s.status = status.exists ? status.data() : null;
                const sm = main.exists ? main.data().fyStartMonth : 1;
                s.churchName = (main.exists && main.data().churchName) || '';
                s.startMonth = Number.isInteger(sm) ? sm : 1;
                s.auto = autoForm(Cat.settingsOf(main.exists ? main.data() : {}));
                s.failed = failed.docs.map((/** @type {*} */ d) => Object.assign({id: d.id}, d.data()));
                /** @type {Record<string, *>} */
                const byId = {};
                for (const d of lines.docs) byId[d.id] = d.data();
                s.lines = byId;
                if (!s.since) {
                    s.since = (s.status && s.status.since)
                        || Budget.fyRange(Budget.periodOf(todayIso(), s.startMonth).year, s.startMonth).start;
                }
            } catch (err) {
                s.notice = {text: 'Could not load the settings. Refresh the page.', bad: true};
            }
            s.loading = false;
            draw();
        }

        // MOS-33. The page saves itself (ADR 0032): the name is written when
        // the field is left. Read by financeReport for the report's heading.
        /** @param {string} value */
        async function saveChurchName(value) {
            const name = value.trim().slice(0, 80);
            try {
                await opts.db.collection('finance_settings').doc('main').set({churchName: name}, {merge: true});
                s.churchName = name;
                s.nameSaved = 'Saved.';
            } catch (err) {
                s.nameSaved = 'Could not save the name. Try again.';
            }
            draw();
        }

        /**
         * The settings as the form shows them.
         * @param {{autoFileLimitCents: number, jevConfidence: number, historyMin: number}} c
         */
        function autoForm(c) {
            const dollars = c.autoFileLimitCents / 100;
            return {
                limitDollars: Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2),
                confidencePercent: String(Math.round(c.jevConfidence * 1000) / 10),
                historyMin: String(c.historyMin),
            };
        }

        async function saveAuto() {
            const checked = Cat.settingsPatch(s.auto);
            if (!checked.ok) {
                s.autoNotice = {text: checked.error, bad: true};
                draw();
                return;
            }
            s.busy = 'auto';
            s.autoNotice = null;
            draw();
            try {
                await opts.db.collection('finance_settings').doc('main').set(checked.patch, {merge: true});
                s.auto = autoForm(checked.patch);
                s.autoNotice = {text: 'Saved. The next charges that come in follow these.'};
            } catch (err) {
                s.autoNotice = {text: 'Could not save. Try again.', bad: true};
            }
            s.busy = '';
            draw();
        }

        async function connect() {
            s.busy = 'connect';
            s.notice = null;
            draw();
            try {
                const res = await call('quickbooksStart', {origin: location.origin, since: s.since});
                location.href = res.data.url;
                return;
            } catch (err) {
                s.notice = {text: callWords(err), bad: true};
            }
            s.busy = '';
            draw();
        }

        async function refresh() {
            s.busy = 'refresh';
            s.notice = null;
            draw();
            try {
                const res = await call('quickbooksSync', {});
                const r = res.data || {};
                if (r.state === 'busy') s.notice = {text: 'A sync is already running. Give it a minute.'};
                else if (r.state === 'connected') {
                    const parts = [];
                    if (r.added) parts.push(`${r.added} new`);
                    if (r.updated) parts.push(`${r.updated} changed`);
                    if (r.removed) parts.push(`${r.removed} removed`);
                    s.notice = {text: parts.length ? `Up to date: ${parts.join(', ')}.` : 'Up to date. Nothing new.'};
                }
            } catch (err) {
                s.notice = {text: callWords(err), bad: true};
            }
            s.busy = '';
            await load();
        }

        async function disconnect() {
            s.busy = 'disconnect';
            s.notice = null;
            draw();
            try {
                await call('quickbooksDisconnect', {});
                s.confirming = false;
                s.notice = {text: 'QuickBooks is disconnected. Everything already in the ledger stays.'};
            } catch (err) {
                s.notice = {text: callWords(err), bad: true};
            }
            s.busy = '';
            await load();
        }

        /** @param {string} rowId */
        async function retry(rowId) {
            s.busy = 'retry:' + rowId;
            draw();
            try {
                const res = await call('quickbooksRetry', {rowId});
                if (res.data && res.data.state === 'saved') s.notice = {text: 'Saved to QuickBooks.'};
                else s.notice = {text: (res.data && res.data.message) || 'QuickBooks didn\'t take it.', bad: true};
            } catch (err) {
                s.notice = {text: callWords(err), bad: true};
            }
            s.busy = '';
            await load();
        }

        // ── Drawing ──────────────────────────────────────────────────────

        function drawConnected() {
            const st = s.status;
            const view = Q.connectionView(st);
            const result = st.lastSyncResult || null;
            const filed = result && result.autoFiled ? ` · ${result.autoFiled} filed by themselves` : '';
            const look = filed + (result && result.needsLook ? ` · ${result.needsLook} need${result.needsLook === 1 ? 's' : ''} a look` : '');
            return `
                <div class="qb-head">
                    <span class="qb-mark" aria-hidden="true">${icon('account_balance')}</span>
                    <div class="qb-head__text">
                        <h3 class="qb-title">${esc(view.title)}</h3>
                        <p class="qb-sub"><span class="m-status m-status--good">Connected</span> QuickBooks Online</p>
                    </div>
                </div>
                <dl class="qb-facts">
                    <div><dt>Spending posted through</dt><dd class="qb-big">${st.postedThrough ? esc(day(st.postedThrough)) : 'Nothing posted yet'}</dd></div>
                    <div><dt>Last synced</dt><dd>${st.lastSyncAt ? esc(when(st.lastSyncAt)) + esc(look) : 'Not yet'}</dd></div>
                    <div><dt>Bringing in from</dt><dd>${esc(day(st.since))}</dd></div>
                </dl>
                ${st.lastSyncError ? `<div class="m-notice m-notice--warning" role="status">${icon('sync_problem')}<div class="m-notice__body"><p class="m-notice__text">${esc(st.lastSyncError)}</p></div></div>` : ''}
                <p class="qb-hint">Syncs every night. Posted through is the latest charge in QuickBooks; ask whoever posts them to catch up before you publish a quarter.</p>
                ${s.confirming ? `
                    <div class="qb-confirm" role="alertdialog" aria-labelledby="qb-confirm-title">
                        <p id="qb-confirm-title"><b>Disconnect QuickBooks?</b> Mosaic Manager stops reading and writing your books. Everything already in the ledger stays.</p>
                        <div class="qb-acts">
                            <button type="button" class="m-btn m-btn--danger m-btn--sm" data-act="disconnect" ${s.busy ? 'disabled' : ''}>Disconnect</button>
                            <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="cancel">Cancel</button>
                        </div>
                    </div>` : `
                    <div class="qb-acts">
                        <button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="refresh" ${s.busy ? 'disabled' : ''}>${s.busy === 'refresh' ? '<span class="m-spinner"></span> Syncing…' : icon('sync') + ' Refresh'}</button>
                        <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="ask-disconnect" ${s.busy ? 'disabled' : ''}>Disconnect QuickBooks</button>
                    </div>`}`;
        }

        function drawNotConnected() {
            const view = Q.connectionView(s.status);
            const expired = view.state === 'expired';
            return `
                <div class="qb-head">
                    <span class="qb-mark" aria-hidden="true">${icon('account_balance')}</span>
                    <div class="qb-head__text">
                        <h3 class="qb-title">${esc(view.title)}</h3>
                        <p class="qb-sub">QuickBooks Online</p>
                    </div>
                </div>
                ${expired ? `<div class="m-notice m-notice--warning" role="status">${icon('link_off')}<div class="m-notice__body"><p class="m-notice__text">${esc(view.detail)}</p></div></div>` : `
                <ul class="qb-list">
                    <li>${icon('download')}<span>Posted charges and bank deposits come into the ledger every night.</span></li>
                    <li>${icon('tag')}<span>Each charge lands on the budget line with the same number as its QuickBooks account. Anything that doesn't match is marked <b>Needs a look</b>.</span></li>
                    <li>${icon('sync_alt')}<span>Move a charge to another budget line here, and its account changes in QuickBooks too.</span></li>
                </ul>
                <label class="m-field qb-since">
                    <span class="m-label">Bring in spending from</span>
                    <input class="m-input" type="date" data-field="since" value="${esc(s.since)}" />
                    <span class="qb-hint">The start of this financial year unless you pick another day.</span>
                </label>`}
                <div class="qb-acts">
                    <button type="button" class="m-btn m-btn--primary" data-act="connect" ${s.busy ? 'disabled' : ''}>${s.busy === 'connect' ? '<span class="m-spinner"></span> Opening Intuit…' : (expired ? 'Reconnect to QuickBooks' : 'Connect to QuickBooks')}</button>
                </div>
                <p class="qb-hint">You'll sign in to Intuit and pick your church's company. You can disconnect at any time, here or in QuickBooks.</p>`;
        }

        function drawFailed() {
            if (!s.failed.length) return '';
            const rows = s.failed.map((r) => {
                const line = s.lines[r.lineId];
                const money = Budget.formatMoney(r.grossCents || 0);
                return `
                    <div class="m-row qb-failed">
                        <div class="m-row__main">
                            <div class="m-row__title">${esc(r.who || 'Charge')} · ${esc(money)} · ${esc(day(r.date))}</div>
                            <div class="m-row__sub">${r.kind === 'deposit'
                                ? (r.split ? 'Its split by budget line' : 'Putting its old lines back')
                                : `Moved to ${line ? esc(line.number + ' ' + line.name) : 'another line'}`}. ${esc(r.writeBack && r.writeBack.message || '')}</div>
                        </div>
                        <button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="retry" data-row="${esc(r.id)}" ${s.busy ? 'disabled' : ''}>${s.busy === 'retry:' + r.id ? '<span class="m-spinner"></span>' : 'Retry'}</button>
                    </div>`;
            }).join('');
            return `
                <section class="m-section qb-section">
                    <h2 class="m-section__title">Not saved to QuickBooks</h2>
                    <p class="qb-hint">These were changed here, but QuickBooks didn't take the change: a charge moved to another budget line, or a bank deposit split by the lines of its gifts. They keep the change here until it's saved.</p>
                    <div class="m-card m-card-list">${rows}</div>
                </section>`;
        }

        /** @param {{text: string, bad?: boolean}} n */
        function notice(n) {
            return `<div class="m-notice${n.bad ? ' m-notice--error' : ' m-notice--info'}" role="status">${icon(n.bad ? 'error' : 'check_circle')}<div class="m-notice__body"><p class="m-notice__text">${esc(n.text)}</p></div></div>`;
        }

        function drawAuto() {
            const a = s.auto;
            const n = s.autoNotice;
            return `
                <section class="m-section qb-section">
                    <h2 class="m-section__title">Filing charges by themselves</h2>
                    <div class="m-card qb-card">
                        <p class="qb-hint">A charge whose QuickBooks account matches no budget line is filed for you when
                            the vendor's last charges all went to one line, or when Jev is sure enough. Anything over the
                            limit always waits in <b>Needs a look</b> for you, with a pick ready to accept.</p>
                        <div class="cat-fields">
                            <label class="m-field">
                                <span class="m-label">Never file by itself over</span>
                                <span class="cat-affix"><span aria-hidden="true">$</span><input class="m-input" inputmode="decimal" data-auto="limitDollars" value="${esc(a.limitDollars)}" /></span>
                            </label>
                            <label class="m-field">
                                <span class="m-label">Jev files when at least</span>
                                <span class="cat-affix"><input class="m-input" inputmode="decimal" data-auto="confidencePercent" value="${esc(a.confidencePercent)}" /><span aria-hidden="true">% sure</span></span>
                            </label>
                            <label class="m-field">
                                <span class="m-label">A habit is the vendor's last</span>
                                <span class="cat-affix"><input class="m-input" inputmode="numeric" data-auto="historyMin" value="${esc(a.historyMin)}" /><span aria-hidden="true">charges</span></span>
                            </label>
                        </div>
                        ${n ? notice(n) : ''}
                        <div class="qb-acts">
                            <button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="save-auto" ${s.busy ? 'disabled' : ''}>${s.busy === 'auto' ? '<span class="m-spinner"></span> Saving…' : 'Save'}</button>
                        </div>
                    </div>
                </section>`;
        }

        function draw() {
            if (s.loading) {
                root.innerHTML = '<div class="m-loading"><span class="m-spinner m-spinner--lg"></span></div>';
                return;
            }
            const connected = s.status && s.status.state === 'connected';
            const had = /** @type {?HTMLElement} */ (root.querySelector('[data-auto]:focus'));
            const focused = had && had.getAttribute('data-auto');
            root.innerHTML = `
                <div class="qb-page">
                    ${s.notice ? notice(s.notice) : ''}
                    <section class="m-section qb-section">
                        <h2 class="m-section__title">Connected accounts</h2>
                        <div class="m-card qb-card">${connected ? drawConnected() : drawNotConnected()}</div>
                    </section>
                    ${drawFailed()}
                    <section class="m-section qb-section">
                        <h2 class="m-section__title">Reports</h2>
                        <div class="m-card qb-card">
                            <label class="m-field"><span class="m-field__label">Church name</span>
                                <input class="m-input" type="text" maxlength="80" data-field="churchName" value="${esc(s.churchName)}" placeholder="Like Grace Church">
                                <span class="settings-hint">${s.nameSaved ? esc(s.nameSaved) : 'Printed at the top of every budget report.'}</span></label>
                        </div>
                    </section>
                    ${drawAuto()}
                </div>`;
            // A save redraws the card; the field being typed in keeps the cursor.
            const back = focused && /** @type {?HTMLInputElement} */ (root.querySelector(`[data-auto="${focused}"]`));
            if (back) back.focus();
        }

        root.addEventListener('click', (ev) => {
            const btn = /** @type {HTMLElement} */ (ev.target).closest('[data-act]');
            if (!btn || btn.hasAttribute('disabled')) return;
            const act = btn.getAttribute('data-act');
            if (act === 'connect') connect();
            else if (act === 'refresh') refresh();
            else if (act === 'ask-disconnect') { s.confirming = true; draw(); }
            else if (act === 'cancel') { s.confirming = false; draw(); }
            else if (act === 'disconnect') disconnect();
            else if (act === 'retry') retry(String(btn.getAttribute('data-row')));
            else if (act === 'save-auto') saveAuto();
        });
        root.addEventListener('input', (ev) => {
            const input = /** @type {HTMLInputElement} */ (ev.target);
            const auto = /** @type {?('limitDollars' | 'confidencePercent' | 'historyMin')} */ (input.getAttribute('data-auto'));
            if (auto) s.auto[auto] = input.value;
        });
        root.addEventListener('change', (ev) => {
            const input = /** @type {HTMLInputElement} */ (ev.target);
            if (input.getAttribute('data-field') === 'since') s.since = input.value;
            const auto = /** @type {?('limitDollars' | 'confidencePercent' | 'historyMin')} */ (input.getAttribute('data-auto'));
            // ADR 0032: the page saves itself when a field is left; Save means "now".
            if (auto) { s.auto[auto] = input.value; saveAuto(); }
            if (input.getAttribute('data-field') === 'churchName') saveChurchName(input.value);
        });

        const params = new URLSearchParams(location.search);
        const back = params.get('quickbooks');
        if (back === 'connected') s.notice = {text: `Connected${params.get('company') ? ' to ' + params.get('company') : ''}. Spending is coming in.`};
        draw();
        load();
    }

    const FinanceSettingsTab = {mount};
    if (typeof module !== 'undefined' && module.exports) module.exports = FinanceSettingsTab;
    else /** @type {*} */ (global).FinanceSettingsTab = FinanceSettingsTab;
}(typeof window !== 'undefined' ? window : globalThis));
