// The Funds section of the Budget tab (MOS-25).
//
// Funds are envelopes inside the one bank account. This section lists each
// fund's balance today, General first; the cash in bank it is worked out
// from; repeating transfers; and recent transfers. A side card, the same
// pattern as the budget lines below it, does one thing at a time: move money,
// start a repeating transfer, make a fund, change one, or type the bank balance.
//
// Two audiences, two doors (ADR 0087):
//   - `finance.full` reads and writes through FundsStore;
//   - `finance.reports` sees the balances read-only, from the financeTotals
//     function, and never touches a finance_* collection.
//
// Every rule (balances, General, what falls due when, what may be saved) is
// FundsCore's; money is shown and read with BudgetCore's formatMoney and
// parseMoney. This file only draws and dispatches.
//
// Usage: FinanceFundsSection.mount(element, { db, functions, canEdit, uid }).

(function (global) {
    'use strict';

    const Core = /** @type {*} */ (global).FundsCore;
    const Store = /** @type {*} */ (global).FundsStore;
    const Budget = /** @type {*} */ (global).BudgetCore;

    /** @typedef {{id: string, name: string, startingBalanceCents: number, startDate: string, closed: boolean}} Fund */
    /** @typedef {{id: string, from: string, to: string, cents: number, date: string, note: string, scheduleId: ?string}} Transfer */
    /** @typedef {{id: string, from: string, to: string, cents: number, note: string, rule: {day: number, months?: ?number[]}, start: string, end: ?string, active: boolean}} Schedule */
    /** @typedef {{funds: Fund[], transfers: Transfer[], schedules: Schedule[], bankBalances: Array<{cents: number, asOf: string, enteredAt?: number}>}} FundsData */
    /** @typedef {{id: string, name: string, closed: boolean, balance: ?number}} ShownFund */
    /** @typedef {{kind: 'move'|'repeat'|'new'|'bank'|'fund', id?: string}} Side */

    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const RECENT = 6;

    /** @param {*} s @return {string} */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c]);
    }
    const icon = (/** @type {string} */ name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
    const money = (/** @type {?number} */ cents) => (cents == null
        ? '<span class="budget-money funds-unknown">Not known</span>'
        : `<span class="budget-money${cents < 0 ? ' budget-neg' : ''}">${Budget.formatMoney(cents)}</span>`);
    const plain = (/** @type {number} */ cents) => (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100));

    function today() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    /** @param {string} iso @param {boolean} [year] */
    function shortDate(iso, year) {
        const [y, m, d] = iso.split('-').map(Number);
        return `${MONTHS[m - 1]} ${d}${year ? ', ' + y : ''}`;
    }

    /**
     * @param {HTMLElement} root
     * @param {{db?: *, functions?: *, canEdit?: boolean, uid?: string}} opts
     */
    function mount(root, opts) {
        const canEdit = !!opts.canEdit;
        const s = {
            loading: true,
            /** @type {?Error} */ error: null,
            /** @type {?FundsData} */ data: null,
            /** @type {?{bank: ?{cents: number, asOf: string}, funds: ShownFund[]}} */ shown: null,
            /** @type {?Side} */ side: null,
            /** @type {?{text: string}} */ notice: null,
            /** @type {?string} */ fieldError: null,
            day: today(),
        };

        async function load() {
            s.loading = true;
            draw();
            try {
                s.day = today();
                if (canEdit) {
                    const data = await Store.loadAll(opts.db);
                    s.data = data;
                    s.shown = shownFrom(data);
                } else {
                    const res = await opts.functions.httpsCallable('financeTotals')({});
                    s.shown = res.data.fundBalances;
                }
                s.error = null;
            } catch (err) {
                s.error = /** @type {Error} */ (err);
            }
            s.loading = false;
            draw();
        }

        /** @param {FundsData} data */
        function shownFrom(data) {
            const b = Core.balances(data, s.day);
            return {
                bank: b.bank,
                funds: [{ id: Core.GENERAL, name: Core.GENERAL_NAME, closed: false, balance: b.general }]
                    .concat(data.funds.map((f) => ({ id: f.id, name: f.name, closed: f.closed, balance: b.funds[f.id] }))),
            };
        }

        const fundName = (/** @type {string} */ id) => {
            if (id === Core.GENERAL) return Core.GENERAL_NAME;
            const f = s.data && s.data.funds.find((x) => x.id === id);
            return f ? f.name : 'A removed fund';
        };
        const balanceOf = (/** @type {string} */ id) => {
            const f = s.shown && s.shown.funds.find((x) => x.id === id);
            return f ? f.balance : null;
        };

        // ── Drawing ──────────────────────────────────────────────────────────

        function draw() {
            if (s.loading) {
                root.innerHTML = '<div class="m-loading"><span class="m-spinner"></span></div>';
                return;
            }
            if (s.error || !s.shown) {
                root.innerHTML = `<div class="m-notice m-notice--error"><span>The funds couldn't be loaded.</span>
                    <button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="retry">Try again</button></div>`;
                return;
            }
            const notice = s.notice ? `<div class="m-notice" role="status">${esc(s.notice.text)}</div>` : '';
            root.innerHTML = `<section class="m-section funds">
                <div class="budget-sechead"><h2 class="m-section__title">Funds</h2><span class="funds-asof">Today, ${shortDate(s.day, true)}</span></div>
                ${notice}
                <div class="budget-layout">
                    <div class="budget-list">${fundList()}${bankLine()}${canEdit ? schedulesList() + recentList() : ''}</div>
                    <aside class="budget-side" aria-label="Funds">${side()}</aside>
                </div></section>`;
        }

        function fundList() {
            const shown = /** @type {*} */ (s.shown);
            // Closed funds go last; a reader doesn't see an empty closed one at all.
            const listed = shown.funds.filter((/** @type {ShownFund} */ f) => !f.closed || f.balance !== 0 || canEdit)
                .sort((/** @type {ShownFund} */ a, /** @type {ShownFund} */ b) => Number(a.closed) - Number(b.closed));
            const rows = listed.map((/** @type {ShownFund} */ f) => {
                const general = f.id === Core.GENERAL;
                const sub = general ? 'Cash in bank less the other funds' : fundSub(f);
                const picked = s.side && s.side.kind === 'fund' && s.side.id === f.id;
                const act = canEdit && !general ? ` role="button" tabindex="0" data-act="pick" data-id="${f.id}" aria-pressed="${picked}"` : '';
                return `<div class="m-row${act ? ' m-row--interactive' : ''} funds-row${general ? ' funds-row--general' : ''}${f.closed ? ' budget-row--retired' : ''}${picked ? ' m-row--current' : ''}"${act}>
                    <span class="m-row__main"><span class="m-row__title">${esc(f.name)}</span><span class="m-row__sub">${esc(sub)}</span></span>
                    <span class="budget-amt">${money(f.balance)}</span></div>`;
            }).join('');
            const add = canEdit ? `<button type="button" class="budget-add" data-act="side" data-side="new">${icon('add')}New fund</button>` : '';
            return `<div class="m-card-list">${rows}${add}</div>`;
        }

        /** @param {ShownFund} f */
        function fundSub(f) {
            if (f.closed) return 'Closed';
            if (f.balance != null && f.balance < 0) return 'Below zero: more has gone out than was set aside';
            if (!s.data) return '';
            const next = s.data.schedules
                .filter((x) => x.active && (x.to === f.id || x.from === f.id))
                .map((x) => ({ x, on: Core.nextDue(x, s.day) }))
                .filter((n) => n.on)
                .sort((a, b) => (a.on < b.on ? -1 : 1))[0];
            if (next) return `${Budget.formatMoney(next.x.cents)} ${next.x.to === f.id ? 'in' : 'out'} on ${shortDate(/** @type {string} */ (next.on))}`;
            const fund = s.data.funds.find((x) => x.id === f.id);
            return fund && fund.startingBalanceCents ? `Started with ${Budget.formatMoney(fund.startingBalanceCents)} on ${shortDate(fund.startDate, true)}` : '';
        }

        function bankLine() {
            const bank = /** @type {*} */ (s.shown).bank;
            const what = bank
                ? `Cash in bank <b>${Budget.formatMoney(bank.cents)}</b> <span class="funds-when">as of ${shortDate(bank.asOf, true)}</span>`
                : 'No bank balance typed in yet, so General isn\'t known.';
            const btn = canEdit ? `<button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="side" data-side="bank">${icon('edit')}${bank ? 'Update' : 'Type it in'}</button>` : '';
            return `<div class="funds-bank${bank ? '' : ' funds-bank--missing'}">${icon('account_balance')}<span>${what}</span>${btn}</div>`;
        }

        function schedulesList() {
            const data = /** @type {FundsData} */ (s.data);
            const active = data.schedules.filter((x) => x.active);
            const rows = active.map((x) => {
                const next = Core.nextDue(x, s.day);
                return `<div class="m-row funds-move">
                    <span class="m-row__main"><span class="m-row__title">${esc(fundName(x.from))} ${icon('arrow_forward')} ${esc(fundName(x.to))}</span>
                    <span class="m-row__sub">${esc(Core.ruleWords(x.rule))}${next ? ' · next ' + shortDate(next) : ''}${x.end ? ' · until ' + shortDate(x.end, true) : ''}${x.note ? ' · ' + esc(x.note) : ''}</span></span>
                    <span class="budget-amt">${money(x.cents)}</span>
                    <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="stop" data-id="${x.id}">Stop</button></div>`;
            }).join('');
            return `<div><h3 class="funds-subhead">Repeating transfers</h3><div class="m-card-list">${rows || '<div class="budget-none">None yet.</div>'}
                <button type="button" class="budget-add" data-act="side" data-side="repeat">${icon('event_repeat')}New repeating transfer</button></div></div>`;
        }

        function recentList() {
            const data = /** @type {FundsData} */ (s.data);
            const recent = data.transfers.filter((t) => t.date <= s.day).slice(-RECENT).reverse();
            const rows = recent.map((t) => `<div class="m-row funds-move">
                    <span class="funds-date">${shortDate(t.date)}</span>
                    <span class="m-row__main"><span class="m-row__title">${esc(fundName(t.from))} ${icon('arrow_forward')} ${esc(fundName(t.to))}</span>
                    <span class="m-row__sub">${t.scheduleId ? 'Repeating' : 'One-off'}${t.note ? ' · ' + esc(t.note) : ''}</span></span>
                    <span class="budget-amt">${money(t.cents)}</span>
                    <button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="untransfer" data-id="${t.id}" aria-label="Take back this transfer" title="Take back">${icon('undo')}</button></div>`).join('');
            return `<div><h3 class="funds-subhead">Recent transfers</h3><div class="m-card-list">${rows || '<div class="budget-none">No money moved yet.</div>'}
                <button type="button" class="budget-add" data-act="side" data-side="move">${icon('swap_horiz')}Move money</button></div></div>`;
        }

        function side() {
            if (!canEdit) return '<p class="budget-hint">View only. The treasurer moves money between funds.</p>';
            const head = (/** @type {string} */ kicker, /** @type {string} */ title) => `<div class="budget-panel__head"><div><div class="budget-panel__kicker">${kicker}</div>
                <h3 class="budget-panel__title">${title}</h3></div>
                <button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="close" aria-label="Close">${icon('close')}</button></div>`;
            const err = s.fieldError ? `<span class="budget-err" role="alert">${esc(s.fieldError)}</span>` : '';
            const k = s.side && s.side.kind;
            if (k === 'move') return `<div class="m-card budget-panel">${head('Funds', 'Move money')}<form class="budget-panel" data-form="move">${ends()}${amountField('Amount')}
                ${dateField('date', 'On', s.day)}${noteField()}<p class="budget-hint" data-preview></p>${err}
                <div><button type="submit" class="m-btn m-btn--primary m-btn--sm">Move money</button></div></form></div>`;
            if (k === 'repeat') return `<div class="m-card budget-panel">${head('Funds', 'Repeating transfer')}<form class="budget-panel" data-form="repeat">${ends()}${amountField('Amount each time')}
                ${dayField()}${monthsField()}
                <div class="budget-fields funds-two">${dateField('start', 'First on or after', s.day)}${dateField('end', 'Last (optional)', '', true)}</div>
                ${noteField()}${err}<p class="budget-hint">Written each morning as it falls due. Stopping it keeps the ones already made.</p>
                <div><button type="submit" class="m-btn m-btn--primary m-btn--sm">Start it</button></div></form></div>`;
            if (k === 'new') return `<div class="m-card budget-panel">${head('Funds', 'New fund')}<form class="budget-panel" data-form="new">
                <label class="m-field"><span class="m-label">Name</span><input class="m-input" name="name" required placeholder="Member Benevolence"/></label>
                <div class="budget-fields funds-two">${amountField('Starting balance', '0')}${dateField('startDate', 'As of', s.day)}</div>
                ${err}<p class="budget-hint">Money already set aside for it. General goes down by the same amount.</p>
                <div><button type="submit" class="m-btn m-btn--primary m-btn--sm">Make fund</button></div></form></div>`;
            if (k === 'bank') {
                const data = /** @type {FundsData} */ (s.data);
                const past = data.bankBalances.slice().sort((a, b) => (a.asOf < b.asOf ? 1 : -1)).slice(0, 4)
                    .map((b) => `<li>${shortDate(b.asOf, true)} <b>${Budget.formatMoney(b.cents)}</b></li>`).join('');
                return `<div class="m-card budget-panel">${head('Bank', 'Cash in bank')}<form class="budget-panel" data-form="bank">
                    <div class="budget-fields funds-two">${amountField('Balance')}${dateField('asOf', 'On', s.day)}</div>
                    ${err}<p class="budget-hint">What the bank says the account held at the end of that day. General is this less the other funds.</p>
                    <div><button type="submit" class="m-btn m-btn--primary m-btn--sm">Save</button></div></form>
                    ${past ? `<div class="m-field"><span class="m-label">Typed in before</span><ul class="funds-history">${past}</ul></div>` : ''}</div>`;
            }
            if (k === 'fund') return fundPanel(/** @type {string} */ (/** @type {Side} */ (s.side).id), head, err);
            return `<div class="m-card budget-panel funds-start">
                <button type="button" class="m-btn m-btn--primary" data-act="side" data-side="move">${icon('swap_horiz')}Move money</button>
                <button type="button" class="m-btn m-btn--secondary" data-act="side" data-side="repeat">${icon('event_repeat')}Repeating transfer</button>
                <button type="button" class="m-btn m-btn--secondary" data-act="side" data-side="new">${icon('add')}New fund</button></div>
                <p class="budget-hint">Pick a fund to rename or close it.</p>`;
        }

        /**
         * @param {string} id
         * @param {(k: string, t: string) => string} head
         * @param {string} err
         */
        function fundPanel(id, head, err) {
            const data = /** @type {FundsData} */ (s.data);
            const f = data.funds.find((x) => x.id === id);
            if (!f) return '';
            const bal = /** @type {number} */ (balanceOf(id));
            const moves = data.transfers.filter((t) => t.from === id || t.to === id).slice(-5).reverse()
                .map((t) => `<li>${shortDate(t.date, true)} · ${t.to === id ? 'in from ' + esc(fundName(t.from)) : 'out to ' + esc(fundName(t.to))} <b>${Budget.formatMoney(t.to === id ? t.cents : -t.cents)}</b></li>`).join('');
            const closeWhy = Core.closeError(id, bal, data.schedules);
            const acts = f.closed
                ? `<button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="reopen" data-id="${id}">${icon('unarchive')}Open again</button>`
                : `<button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="side" data-side="move">${icon('swap_horiz')}Move money</button>
                   <button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="close-fund" data-id="${id}" ${closeWhy ? 'disabled' : ''}>${icon('archive')}Close</button>`;
            return `<div class="m-card budget-panel">${head(f.closed ? 'Fund · closed' : 'Fund', esc(f.name))}
                <div class="budget-computed">Balance today <b>${Budget.formatMoney(bal)}</b></div>
                ${f.closed ? '' : `<label class="m-field"><span class="m-label">Name</span><input class="m-input" data-field="name" value="${esc(f.name)}"/></label>
                <div class="budget-fields funds-two"><label class="m-field"><span class="m-label">Starting balance</span>
                    <span class="budget-money-in"><span>$</span><input data-field="start" inputmode="decimal" value="${plain(f.startingBalanceCents || 0)}"/></span></label>
                    <label class="m-field"><span class="m-label">As of</span><input class="m-input" type="date" data-field="startDate" value="${f.startDate}"/></label></div>`}
                ${err}
                ${moves ? `<div class="m-field"><span class="m-label">Latest transfers</span><ul class="funds-history">${moves}</ul></div>` : ''}
                <div class="budget-acts">${acts}</div>
                <p class="budget-hint">${f.closed ? 'A closed fund keeps its history and leaves the pickers.' : closeWhy ? Core.errorWords(closeWhy) : 'It\'s empty, so it can be closed.'}</p></div>`;
        }

        function options(/** @type {string} */ picked) {
            const data = /** @type {FundsData} */ (s.data);
            const open = [{ id: Core.GENERAL, name: Core.GENERAL_NAME }].concat(data.funds.filter((f) => !f.closed));
            return open.map((f) => `<option value="${f.id}" ${f.id === picked ? 'selected' : ''}>${esc(f.name)}</option>`).join('');
        }

        function ends() {
            const data = /** @type {FundsData} */ (s.data);
            const picked = s.side && s.side.id;
            const firstOther = (data.funds.find((f) => !f.closed) || { id: '' }).id;
            return `<div class="funds-ends">
                <label class="m-field"><span class="m-label">From</span><select class="m-select" name="from">${options(Core.GENERAL)}</select></label>
                <label class="m-field"><span class="m-label">To</span><select class="m-select" name="to">${options(picked || firstOther)}</select></label></div>`;
        }
        /** @param {string} label @param {string} [value] */
        const amountField = (label, value) => `<label class="m-field"><span class="m-label">${label}</span>
            <span class="budget-money-in"><span>$</span><input name="amount" inputmode="decimal" ${value == null ? 'required' : `value="${value}"`}/></span></label>`;
        /** @param {string} name @param {string} label @param {string} value @param {boolean} [optional] */
        const dateField = (name, label, value, optional) => `<label class="m-field"><span class="m-label">${label}</span>
            <input class="m-input" type="date" name="${name}" value="${value}" ${optional ? '' : 'required'}/></label>`;
        const noteField = () => '<label class="m-field"><span class="m-label">Note (optional)</span><input class="m-input" name="note" placeholder="What it\'s for"/></label>';
        const dayField = () => `<label class="m-field"><span class="m-label">Day of the month</span><select class="m-select" name="day">
            ${Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('')}<option value="31">Last day</option></select></label>`;
        const monthsField = () => `<fieldset class="m-field funds-months"><legend class="m-label">Months</legend>
            <label class="m-check"><input type="checkbox" name="every" checked data-act="every"/> Every month</label>
            <div class="funds-monthgrid" hidden>${MONTHS.map((m, i) => `<label class="m-check"><input type="checkbox" name="month" value="${i + 1}"/> ${m}</label>`).join('')}</div></fieldset>`;

        // ── Doing ────────────────────────────────────────────────────────────

        /** @param {() => Promise<*>} work @param {string} done */
        async function run(work, done) {
            try {
                await work();
                s.fieldError = null;
                s.notice = { text: done };
                s.data = await Store.loadAll(opts.db);
                s.shown = shownFrom(/** @type {FundsData} */ (s.data));
            } catch (err) {
                s.fieldError = /** @type {Error} */ (err).message;
            }
            draw();
        }

        /** @param {*} v @return {number} cents, or throws in plain words */
        function cents(v) {
            const c = Budget.parseMoney(v);
            if (c == null) throw new Error(Core.errorWords('bad-amount'));
            return c;
        }

        root.addEventListener('click', (/** @type {*} */ e) => {
            const el = e.target.closest('[data-act]');
            if (!el || el.tagName === 'SELECT' || el.type === 'checkbox') return;
            const id = el.dataset.id;
            s.notice = null;
            switch (el.dataset.act) {
                case 'retry': load(); return;
                case 'pick': s.side = { kind: 'fund', id }; s.fieldError = null; break;
                case 'side': s.side = { kind: el.dataset.side, id: s.side && s.side.kind === 'fund' ? s.side.id : undefined }; s.fieldError = null; break;
                case 'close': s.side = null; s.fieldError = null; break;
                case 'stop': run(() => Store.stopSchedule(opts.db, id), 'Repeating transfer stopped. The ones already made stay.'); return;
                case 'untransfer': run(() => Store.removeTransfer(opts.db, id), 'Transfer taken back.'); return;
                case 'close-fund': run(() => Store.closeFund(opts.db, s.data, id, s.day), 'Fund closed.'); return;
                case 'reopen': run(() => Store.reopenFund(opts.db, id), 'Fund open again.'); return;
            }
            draw();
        });

        root.addEventListener('keydown', (/** @type {*} */ e) => {
            if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][data-act]')) {
                e.preventDefault();
                e.target.click();
            }
        });

        root.addEventListener('change', (/** @type {*} */ e) => {
            const t = e.target;
            if (t.dataset.act === 'every') {
                t.closest('fieldset').querySelector('.funds-monthgrid').hidden = t.checked;
                return;
            }
            const f = s.side && s.side.kind === 'fund' && s.data && s.data.funds.find((x) => x.id === /** @type {Side} */ (s.side).id);
            if (!f || !t.dataset.field) return;
            run(async () => {
                const edit = { id: f.id, name: f.name, startingBalanceCents: f.startingBalanceCents, startDate: f.startDate };
                if (t.dataset.field === 'name') edit.name = t.value;
                if (t.dataset.field === 'start') edit.startingBalanceCents = cents(t.value);
                if (t.dataset.field === 'startDate') edit.startDate = t.value;
                await Store.saveFund(opts.db, /** @type {FundsData} */ (s.data).funds, edit);
            }, 'Fund saved.');
        });

        root.addEventListener('input', (/** @type {*} */ e) => {
            const form = e.target.closest('form[data-form="move"]');
            if (!form) return;
            const preview = form.querySelector('[data-preview]');
            const c = Budget.parseMoney(form.elements.amount.value);
            const from = form.elements.from.value;
            const to = form.elements.to.value;
            if (c == null || !c || from === to) { preview.textContent = ''; return; }
            const fb = balanceOf(from);
            const tb = balanceOf(to);
            preview.textContent = `${fundName(from)} goes to ${fb == null ? 'less' : Budget.formatMoney(fb - c)}, ${fundName(to)} to ${tb == null ? 'more' : Budget.formatMoney(tb + c)}.`;
        });

        root.addEventListener('submit', (/** @type {*} */ e) => {
            const form = e.target;
            const kind = form.dataset.form;
            if (!kind) return;
            e.preventDefault();
            const v = (/** @type {string} */ n) => (form.elements[n] ? form.elements[n].value : '');
            const data = /** @type {FundsData} */ (s.data);
            if (kind === 'move') {
                run(async () => {
                    await Store.addTransfer(opts.db, data.funds, { from: v('from'), to: v('to'), cents: cents(v('amount')), date: v('date'), note: v('note') }, opts.uid);
                    s.side = null;
                }, 'Money moved.');
            }
            if (kind === 'repeat') {
                const every = form.elements.every.checked;
                const months = every ? null : Array.from(form.querySelectorAll('input[name="month"]:checked')).map((/** @type {*} */ x) => Number(x.value));
                run(async () => {
                    await Store.saveSchedule(opts.db, data.funds, {
                        from: v('from'), to: v('to'), cents: cents(v('amount')),
                        rule: { day: Number(v('day')), months }, start: v('start'), end: v('end') || null, note: v('note'),
                    }, opts.uid);
                    s.side = null;
                }, 'Repeating transfer started.');
            }
            if (kind === 'new') {
                run(async () => {
                    const f = await Store.saveFund(opts.db, data.funds, { name: v('name'), startingBalanceCents: cents(v('amount') || '0'), startDate: v('startDate') });
                    s.side = { kind: 'fund', id: f.id };
                }, 'Fund made.');
            }
            if (kind === 'bank') {
                run(async () => {
                    await Store.setBankBalance(opts.db, { cents: cents(v('amount')), asOf: v('asOf') }, opts.uid);
                    s.side = null;
                }, 'Bank balance saved.');
            }
        });

        load();
        return { reload: load };
    }

    /** @type {*} */ (global).FinanceFundsSection = { mount };
}(typeof window !== 'undefined' ? window : globalThis));
