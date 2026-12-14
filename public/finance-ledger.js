// The Ledger tab of the Finance page (MOS-27). Mockup 01 in the project files.
//
// Left: the headline cards (cash in bank, General, each open fund, how many
// rows need a look), the filters (money in, money out, needs a look, a fund,
// a date range, a month at a time by default) and the list itself, newest
// first, with gifts nested under the bank deposit they went into.
//
// Right: the Checks & cash panel, which adds a gift that came in by hand, and
// the Undeposited list under it. Picking a row in either list opens it in
// the panel: a check or cash gift not yet in a deposit is fixed or deleted
// there; any other row (and a deposited gift) only changes line or fund.
//
// Only `finance.full` opens this tab (finance-tabs.js). Every rule is
// LedgerCore's; every write goes through the financeEntry function
// (LedgerStore.call), which decides a gift's line from the giver rule.
//
// Usage: FinanceLedgerTab.mount(element, { db, functions }).

(function (global) {
    'use strict';

    const Core = /** @type {*} */ (global).LedgerCore;
    const Store = /** @type {*} */ (global).LedgerStore;
    const Funds = /** @type {*} */ (global).FundsCore;
    const Cat = /** @type {*} */ (global).CategorizeCore;
    const Money = /** @type {*} */ (global).BudgetCore;
    const Givers = /** @type {*} */ (global).GiverStore;

    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

    /** @param {*} s @return {string} */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c]);
    }
    const icon = (/** @type {string} */ name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
    const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
    /** @param {number} y @param {number} m 1–12 */
    const monthEnd = (y, m) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
    /** @param {string} day @param {boolean} [withYear] @return {string} "Jan 3" or "Jan 3, 2027" */
    function shortDate(day, withYear) {
        const [y, m, d] = String(day).split('-').map(Number);
        return `${MONTHS[m - 1].slice(0, 3)} ${d}${withYear ? ', ' + y : ''}`;
    }
    /** @param {number} cents @return {string} "$1,041.67", "−$42.18": the Ledger shows every cent */
    const dollars = (cents) => (cents < 0 ? '−' : '') + '$' + (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    /** @param {number} cents @return {string} cents as the field shows them, "200.00" */
    const asField = (cents) => (cents / 100).toFixed(2);

    /** A blank Checks & cash form. @param {string} today */
    function blankForm(today) {
        return {
            id: /** @type {?string} */ (null),
            source: 'check', giverId: /** @type {?string} */ (null), giverQuery: '',
            amount: '', checkNumber: '', checkDate: '', receivedDate: today,
            fundId: 'general', lineId: /** @type {?string} */ (null), pickLine: false,
            newGiver: /** @type {?{name: string, kind: string}} */ (null),
        };
    }

    /**
     * @param {HTMLElement} root
     * @param {{db: *, functions: *, today?: string}} opts
     */
    function mount(root, opts) {
        const today = opts.today || Funds.churchToday();
        const [ty, tm] = today.split('-').map(Number);
        const s = {
            loading: true,
            /** @type {?Error} */ error: null,
            /** @type {*} */ around: null,
            /** @type {Array<*>} */ rows: [],
            listLoading: false,
            filter: { show: 'all', fundId: '', from: `${ty}-${pad(tm)}-01`, to: monthEnd(ty, tm) },
            form: blankForm(today),
            /** @type {?*} */ picked: null,
            /** @type {?{lineId: ?string, lineReason: string}} */ preview: null,
            /** @type {?{text: string, bad?: boolean}} */ notice: null,
            /** @type {?string} */ fieldError: null,
            busy: false,
        };
        let previewTurn = 0;
        let fees = false;

        const lineById = (/** @type {?string} */ id) => s.around.lines.find((/** @type {*} */ l) => l.id === id) || null;
        const lineLabel = (/** @type {?string} */ id) => {
            const l = lineById(id);
            return l ? `<span class="ledger-num">${esc(l.number)}</span> ${esc(l.name)}` : '';
        };
        const fundName = (/** @type {string} */ id) => (id === Funds.GENERAL ? Funds.GENERAL_NAME
            : ((s.around.funds.find((/** @type {*} */ f) => f.id === id) || { name: 'A removed fund' }).name));
        const openFunds = () => s.around.funds.filter((/** @type {*} */ f) => !f.closed)
            .sort((/** @type {*} */ a, /** @type {*} */ b) => a.name.localeCompare(b.name));
        const giverById = (/** @type {?string} */ id) => s.around.givers.find((/** @type {*} */ g) => g.id === id) || null;
        const allRows = () => {
            /** @type {Map<string, *>} */
            const m = new Map();
            for (const r of s.around.marked.concat(s.around.waiting, s.rows)) m.set(r.id, r);
            return [...m.values()];
        };

        async function load() {
            s.loading = true;
            draw();
            try {
                const [around, rows] = await Promise.all([
                    Store.loadAround(opts.db), Store.loadRange(opts.db, s.filter.from, s.filter.to),
                ]);
                s.around = around;
                s.rows = rows;
                s.error = null;
            } catch (err) {
                s.error = /** @type {Error} */ (err);
            }
            s.loading = false;
            draw();
            if (!s.error) askPreview();
        }

        async function reloadRange() {
            s.listLoading = true;
            draw();
            try {
                s.rows = await Store.loadRange(opts.db, s.filter.from, s.filter.to);
            } catch (err) {
                s.notice = { text: 'The list couldn\'t be loaded. Check your connection.', bad: true };
            }
            s.listLoading = false;
            draw();
        }

        async function refresh() {
            try {
                const [around, rows] = await Promise.all([
                    Store.loadAround(opts.db), Store.loadRange(opts.db, s.filter.from, s.filter.to),
                ]);
                s.around = around;
                s.rows = rows;
            } catch (err) { /* the notice already says what was saved */ }
            draw();
        }

        // ── Where a gift lands, asked of the server ─────────────────────────

        async function askPreview() {
            const f = s.form;
            const turn = ++previewTurn;
            if (f.lineId || (f.source === 'check' && !f.giverId) || !Core.isDate(f.receivedDate)) {
                s.preview = null;
                drawSide();
                return;
            }
            try {
                const answer = await Store.call(opts.functions, { action: 'preview', entry: { source: f.source, giverId: f.giverId, receivedDate: f.receivedDate } });
                if (turn === previewTurn) { s.preview = answer; drawSide(); }
            } catch (err) {
                if (turn === previewTurn) { s.preview = null; drawSide(); }
            }
        }

        // ── Drawing ─────────────────────────────────────────────────────────

        function draw() {
            if (s.loading) {
                root.innerHTML = '<div class="m-loading"><span class="m-spinner"></span></div>';
                return;
            }
            if (s.error) {
                root.innerHTML = `<div class="m-notice m-notice--error"><span>The Ledger couldn't be loaded. Check your connection.</span>
                    <button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="retry">Try again</button></div>`;
                return;
            }
            const focused = /** @type {*} */ (document.activeElement);
            const keep = focused && root.contains(focused) && focused.dataset && focused.dataset.keep
                ? { key: focused.dataset.keep, at: focused.selectionStart } : null;
            const notice = s.notice ? `<div class="m-notice${s.notice.bad ? ' m-notice--error' : ''}" role="status">${esc(s.notice.text)}</div>` : '';
            root.innerHTML = notice + `<div class="ledger-layout">
                <section class="ledger-main" aria-label="Ledger">${cards()}${bar()}${table()}</section>
                <aside class="ledger-side" aria-label="Checks and cash">${panel()}</aside></div>`;
            if (keep) {
                const el = /** @type {*} */ (root.querySelector(`[data-keep="${keep.key}"]`));
                if (el) { el.focus(); try { if (keep.at != null) el.setSelectionRange(keep.at, keep.at); } catch (e) { /* a date field has no caret */ } }
            }
        }

        // Redraw only the panel: typing must not rebuild the list under it.
        function drawSide() {
            const side = root.querySelector('.ledger-side');
            if (!side) { draw(); return; }
            const focused = /** @type {*} */ (document.activeElement);
            const keep = focused && side.contains(focused) && focused.dataset && focused.dataset.keep
                ? { key: focused.dataset.keep, at: focused.selectionStart } : null;
            side.innerHTML = panel();
            if (keep) {
                const el = /** @type {*} */ (side.querySelector(`[data-keep="${keep.key}"]`));
                if (el) { el.focus(); try { if (keep.at != null) el.setSelectionRange(keep.at, keep.at); } catch (e) { /* a date field has no caret */ } }
            }
        }

        function cards() {
            const h = Core.headline({ funds: s.around.funds, transfers: s.around.transfers, bankBalances: s.around.bankBalances, rows: allRows() }, today);
            const card = (/** @type {string} */ label, /** @type {string} */ value, /** @type {string} */ extra) =>
                `<div class="ledger-card${extra}"><span>${label}</span><b>${value}</b></div>`;
            const unknown = '<span class="ledger-unknown">Not known</span>';
            const money = (/** @type {?number} */ c) => (c == null ? unknown : `<span class="ledger-money${c < 0 ? ' ledger-neg' : ''}">${Money.formatMoney(c)}</span>`);
            return `<div class="ledger-cards">
                ${card(h.bank ? `Cash in bank · entered ${shortDate(h.bank.asOf)}` : 'Cash in bank', h.bank ? money(h.bank.cents) : '<span class="ledger-unknown">Type it in on Funds</span>', '')}
                ${card('General fund', money(h.general), '')}
                ${h.funds.map((/** @type {*} */ f) => card(`${esc(f.name)} fund`, money(f.balance), '')).join('')}
                <button type="button" class="ledger-card ledger-card--look${h.needsLook ? ' ledger-card--flag' : ''}" data-act="show" data-show="look"><span>Needs a look</span><b>${h.needsLook}</b></button>
            </div>`;
        }

        function bar() {
            const chip = (/** @type {string} */ id, /** @type {string} */ label) =>
                `<button type="button" class="ledger-chip" data-act="show" data-show="${id}" aria-pressed="${s.filter.show === id}">${label}</button>`;
            const fundOpts = [['', 'Any fund'], [Funds.GENERAL, Funds.GENERAL_NAME]]
                .concat(s.around.funds.slice().sort((/** @type {*} */ a, /** @type {*} */ b) => a.name.localeCompare(b.name)).map((/** @type {*} */ f) => [f.id, f.name]))
                .map(([id, name]) => `<option value="${esc(id)}"${s.filter.fundId === id ? ' selected' : ''}>${esc(name)}</option>`).join('');
            return `<div class="ledger-bar">
                <div class="ledger-chips" role="group" aria-label="Show">${chip('all', 'All')}${chip('in', 'Money in')}${chip('out', 'Money out')}${chip('look', 'Needs a look')}</div>
                <span class="ledger-bar__fill"></span>
                <label class="ledger-fund"><span class="sr-only">Fund</span><select class="m-field__input" data-field="fundId" aria-label="Fund">${fundOpts}</select></label>
                <div class="ledger-range" role="group" aria-label="Dates">
                    <button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="month" data-step="-1" aria-label="Month before" title="Month before">${icon('chevron_left')}</button>
                    <input type="date" class="m-field__input" data-field="from" value="${esc(s.filter.from)}" aria-label="From"/>
                    <span aria-hidden="true">–</span>
                    <input type="date" class="m-field__input" data-field="to" value="${esc(s.filter.to)}" aria-label="To"/>
                    <button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="month" data-step="1" aria-label="Month after" title="Month after">${icon('chevron_right')}</button>
                </div>
            </div>`;
        }

        /** The words over the list: "January 2027", or the range. */
        function rangeWords() {
            const { from, to } = s.filter;
            const [fy, fm] = from.split('-').map(Number);
            if (from === `${fy}-${pad(fm)}-01` && to === monthEnd(fy, fm)) return `${MONTHS[fm - 1]} ${fy}`;
            return `${shortDate(from, true)} to ${shortDate(to, true)}`;
        }

        /**
         * The categorizer's pick on a row that Needs a look (MOS-32), when it
         * names a line that can still take charges.
         * @param {*} r
         * @return {?*} the pick
         */
        function pickOf(r) {
            const p = r.needsLook && !r.lineByHand && r.pick;
            return p && p.lineId && lineById(p.lineId) ? p : null;
        }

        /** @param {*} r */
        function lineCell(r) {
            if (r.kind === 'deposit') return '';
            if (r.needsLook || !r.lineId) {
                const p = pickOf(r);
                const flag = `<span class="ledger-flag">Needs a look</span>`;
                if (!p) return flag;
                return `${flag}<span class="ledger-pick"><span class="ledger-pick__line">${p.source === 'jev' ? 'Jev' : 'Usually'}: ${lineLabel(p.lineId)}</span>
                    <button type="button" class="m-btn m-btn--secondary m-btn--sm ledger-accept" data-act="accept" data-id="${esc(r.id)}"${s.busy ? ' disabled' : ''}>Accept</button></span>`;
            }
            return lineLabel(r.lineId) + (r.lineByHand ? ' <span class="ledger-hand" title="Changed by hand">· by hand</span>' : '');
        }

        /** @param {*} r @param {Array<*>} children */
        function depositWords(r, children) {
            if (!children.length) return '<span class="ledger-tag ledger-tag--warn">No gifts linked yet</span>';
            const sum = children.reduce((n, c) => n + (c.grossCents || 0), 0);
            const gifts = `${children.length} gift${children.length === 1 ? '' : 's'}`;
            return sum === r.grossCents
                ? `<span class="ledger-tag ledger-tag--ok">${icon('check')}${gifts}</span>`
                : `<span class="ledger-tag ledger-tag--warn">${gifts} · ${dollars(Math.abs(r.grossCents - sum))} ${sum < r.grossCents ? 'short' : 'over'}</span>`;
        }

        /** @param {*} r @param {{child?: boolean, children?: Array<*>}} o */
        function tr(r, o) {
            const out = r.direction === 'out';
            const deposit = r.kind === 'deposit';
            const who = r.giverId || r.who !== Core.ANONYMOUS ? esc(r.who || '') : `<i>${Core.ANONYMOUS}</i>`;
            const fund = deposit || (r.fundId || Funds.GENERAL) === Funds.GENERAL ? '' : `<span class="ledger-fundtag">${esc(fundName(r.fundId))}</span>`;
            const amount = `<span class="ledger-money${deposit ? ' ledger-in' : ''}">${out ? '−' : deposit ? '+' : ''}${dollars(r.grossCents || 0)}</span>`;
            const picked = s.picked && s.picked.id === r.id;
            return `<tr class="ledger-row${deposit ? ' ledger-row--deposit' : ''}${o.child ? ' ledger-row--child' : ''}${picked ? ' ledger-row--picked' : ''}" data-act="pick" data-id="${esc(r.id)}" tabindex="0">
                <td class="ledger-date">${o.child ? '' : shortDate(r.date)}</td>
                <td class="ledger-who">${o.child ? '<span class="ledger-hook" aria-hidden="true">↳</span>' : ''}${deposit ? `<b>${esc(r.who || 'Bank deposit')}</b>` : who}</td>
                <td class="ledger-line">${deposit ? depositWords(r, o.children || []) : lineCell(r)}</td>
                <td class="ledger-fundcell">${fund}</td>
                <td class="ledger-from">${esc(Core.cameFrom(r))}${Cat.rowLabel(r) ? ` · <span class="ledger-auto">${esc(Cat.rowLabel(r))}</span>` : ''}</td>
                <td class="ledger-amt">${amount}</td>
                ${fees ? `<td class="ledger-fee">${r.feeCents ? dollars(r.feeCents) : '—'}</td>` : ''}
            </tr>`;
        }

        function table() {
            const f = { show: s.filter.show, fundId: s.filter.fundId || null, from: s.filter.from, to: s.filter.to };
            const view = Core.nest(Core.filterRows(s.rows, f));
            const head = `<div class="ledger-head"><h2 class="ledger-title">Ledger</h2>
                <p class="ledger-sub">Every dollar in and out, from every source. ${esc(rangeWords())}.</p></div>`;
            if (s.listLoading) return head + '<div class="m-loading"><span class="m-spinner"></span></div>';
            if (!view.length) {
                const why = s.rows.length ? 'Nothing here matches these filters.' : 'Nothing in the Ledger for these dates yet.';
                return head + `<div class="m-empty ledger-empty">${icon('receipt_long')}<p>${why}</p>
                    ${s.rows.length ? '<button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="show" data-show="all">Show all</button>' : '<p class="ledger-hint">Add a check or cash on the right, or connect QuickBooks in Settings.</p>'}</div>`;
            }
            // The Fee column shows only when something in view paid one (MOS-30's card gifts).
            fees = view.some((/** @type {*} */ v) => v.row.feeCents || v.children.some((/** @type {*} */ c) => c.feeCents));
            const body = view.map((/** @type {*} */ v) => tr(v.row, { children: v.children })
                + v.children.map((/** @type {*} */ c) => tr(c, { child: true })).join('')).join('');
            return head + `<div class="ledger-scroll"><table class="ledger-table">
                <thead><tr><th scope="col">Date</th><th scope="col">Who</th><th scope="col">Budget line</th><th scope="col">Fund</th><th scope="col" class="ledger-from">Came from</th><th scope="col" class="ledger-amt">Amount</th>${fees ? '<th scope="col" class="ledger-fee">Fee</th>' : ''}</tr></thead>
                <tbody>${body}</tbody></table></div>`;
        }

        // ── The panel on the right ──────────────────────────────────────────

        function panel() {
            return `<div class="m-card ledger-panel">${s.picked && !Core.mayChange(s.picked) ? labelPanel(s.picked) : entryPanel()}</div>${undepositedList()}`;
        }

        function fundPicker(/** @type {string} */ current) {
            const open = openFunds();
            const all = [{ id: Funds.GENERAL, name: Funds.GENERAL_NAME }].concat(open);
            if (current && !all.some((f) => f.id === current)) all.push({ id: current, name: fundName(current) });
            if (all.length <= 3) {
                return `<div class="m-seg ledger-seg" role="group" aria-label="Fund">${all.map((f) =>
                    `<button type="button" class="m-seg__opt" aria-pressed="${f.id === current}" data-act="fund" data-id="${esc(f.id)}">${esc(f.name)}</button>`).join('')}</div>`;
            }
            return `<select class="m-field__input" data-field="form.fundId" aria-label="Fund">${all.map((f) =>
                `<option value="${esc(f.id)}"${f.id === current ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select>`;
        }

        function linePicker(/** @type {?string} */ current, /** @type {string} */ field) {
            const lines = Money.pickable(s.around.lines);
            return `<select class="m-field__input" data-field="${field}" aria-label="Budget line">
                ${current ? '' : '<option value="">Pick a line</option>'}
                ${lines.map((/** @type {*} */ l) => `<option value="${esc(l.id)}"${l.id === current ? ' selected' : ''}>${esc(l.number)} ${esc(l.name)}</option>`).join('')}</select>`;
        }

        function giverField() {
            const f = s.form;
            const g = giverById(f.giverId);
            if (g) {
                return `<div class="ledger-picked">${icon(g.kind === 'organization' ? 'apartment' : 'person')}<span>${esc(g.name)}</span>
                    <button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="ungiver" aria-label="Change giver" title="Change giver">${icon('close')}</button></div>`;
            }
            if (f.newGiver) {
                return `<div class="ledger-newgiver">
                    <input class="m-field__input" data-field="form.newGiver.name" data-keep="newname" value="${esc(f.newGiver.name)}" placeholder="Name, the way it reads on a statement" aria-label="New giver's name"/>
                    <div class="m-seg ledger-seg" role="group" aria-label="Kind">${['person', 'couple', 'organization'].map((k) =>
                        `<button type="button" class="m-seg__opt" aria-pressed="${f.newGiver && f.newGiver.kind === k}" data-act="newkind" data-kind="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
                    <p class="ledger-hint">Link them to People on the Givers tab later; until then their gifts land on the outside line.</p>
                    <div class="ledger-row-acts"><button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="makegiver">Add giver</button>
                    <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="nonewgiver">Cancel</button></div></div>`;
            }
            const q = f.giverQuery.trim().toLowerCase();
            const hits = q ? s.around.givers.filter((/** @type {*} */ x) => String(x.name).toLowerCase().indexOf(q) !== -1 || String(x.email || '').toLowerCase().indexOf(q) !== -1).slice(0, 6) : [];
            const list = q ? `<div class="ledger-matches">${hits.map((/** @type {*} */ x) =>
                `<button type="button" data-act="giver" data-id="${esc(x.id)}">${icon(x.kind === 'organization' ? 'apartment' : 'person')}${esc(x.name)}${x.needsLook ? '<small>needs a look</small>' : ''}</button>`).join('')}
                <button type="button" data-act="newgiver">${icon('person_add')}New giver “${esc(f.giverQuery.trim())}”</button></div>` : '';
            return `<span class="m-search">${icon('search')}<input type="search" data-field="form.giverQuery" data-keep="giver" value="${esc(f.giverQuery)}" placeholder="${f.source === 'cash' ? 'Anonymous, or search givers' : 'Search givers'}" aria-label="Giver" autocomplete="off"/></span>${list}`;
        }

        function entryPanel() {
            const f = s.form;
            const editing = !!f.id;
            const check = f.source === 'check';
            const err = s.fieldError ? `<span class="ledger-err" role="alert">${esc(s.fieldError)}</span>` : '';
            const lands = f.lineId || f.pickLine
                ? `<div class="m-field"><span class="m-field__label">Budget line</span>${linePicker(f.lineId, 'form.lineId')}
                    <button type="button" class="ledger-link" data-act="autoline">Use the giver rule instead</button></div>`
                : s.preview
                    ? `<div class="ledger-lands${s.preview.lineId ? '' : ' ledger-lands--bad'}">${icon(s.preview.lineId ? 'check' : 'error')}<span>${s.preview.lineId
                        ? `Lands on <b>${lineLabel(s.preview.lineId)}</b>: ${esc(s.preview.lineReason)}.` : esc(s.preview.lineReason)}
                        <button type="button" class="ledger-link" data-act="pickline">Change</button></span></div>`
                    : (check && !f.giverId ? '<p class="ledger-hint">Pick the giver to see which budget line it lands on.</p>' : '');
            return `<div class="ledger-panel__head"><div><h3 class="ledger-panel__title">${editing ? (check ? 'Fix this check' : 'Fix this cash') : 'Checks &amp; cash'}</h3>
                <p class="ledger-sub">${editing ? 'Not in a bank deposit yet, so it can still change.' : 'Add a gift that came in by hand.'}</p></div>
                ${editing ? `<button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="close" aria-label="Close">${icon('close')}</button>` : ''}</div>
                <div class="m-seg ledger-kind" role="group" aria-label="Check or cash">
                    <button type="button" class="m-seg__opt" aria-pressed="${check}" data-act="source" data-source="check">Check</button>
                    <button type="button" class="m-seg__opt" aria-pressed="${!check}" data-act="source" data-source="cash">Cash</button></div>
                <div class="ledger-form">
                    <div class="m-field"><span class="m-field__label">Giver${check ? '' : ' <small>(optional)</small>'}</span>${giverField()}</div>
                    <div class="ledger-two">
                        <label class="m-field"><span class="m-field__label">Amount</span><input class="m-field__input" inputmode="decimal" data-field="form.amount" data-keep="amount" value="${esc(f.amount)}" placeholder="$0.00"/></label>
                        ${check ? `<label class="m-field"><span class="m-field__label">Check #</span><input class="m-field__input" data-field="form.checkNumber" data-keep="checkno" value="${esc(f.checkNumber)}"/></label>` : ''}
                    </div>
                    <div class="ledger-two">
                        ${check ? `<label class="m-field"><span class="m-field__label">Check date</span><input type="date" class="m-field__input" data-field="form.checkDate" value="${esc(f.checkDate)}" max="${today}"/></label>` : ''}
                        <label class="m-field"><span class="m-field__label">Received</span><input type="date" class="m-field__input" data-field="form.receivedDate" value="${esc(f.receivedDate)}" max="${today}"/></label>
                    </div>
                    <div class="m-field"><span class="m-field__label">Fund ${check ? '<small>(from the memo line)</small>' : ''}</span>${fundPicker(f.fundId)}</div>
                    ${lands}
                    ${err}
                    <button type="button" class="m-btn m-btn--primary ledger-save" data-act="save"${s.busy ? ' disabled' : ''}>${editing ? 'Save changes' : (check ? 'Add check' : 'Add cash')}</button>
                    ${editing ? '<button type="button" class="m-btn m-btn--quiet ledger-delete" data-act="remove">' + icon('delete') + 'Delete this entry</button>' : ''}
                </div>`;
        }

        /** @param {*} r */
        function labelPanel(r) {
            const err = s.fieldError ? `<span class="ledger-err" role="alert">${esc(s.fieldError)}</span>` : '';
            const deposit = r.kind === 'deposit';
            const why = r.depositId ? 'It is in a bank deposit, so only its line and fund can change here.'
                : r.source === 'quickbooks' ? 'From QuickBooks. A new line is sent back to QuickBooks.'
                    : 'Only its line and fund can change here.';
            const facts = `<dl class="ledger-facts"><dt>Date</dt><dd>${shortDate(r.date, true)}</dd>
                <dt>Amount</dt><dd>${r.direction === 'out' ? '−' : ''}${dollars(r.grossCents || 0)}${r.feeCents ? ` <small>(fee ${dollars(r.feeCents)})</small>` : ''}</dd>
                <dt>Came from</dt><dd>${esc(Core.cameFrom(r))}</dd>
                ${r.lineReason ? `<dt>${r.needsLook ? 'Why it needs a look' : 'Why this line'}</dt><dd>${esc(r.lineReason)}</dd>` : ''}</dl>`;
            const p = pickOf(r);
            const pickBox = p ? `<div class="ledger-pickbox">
                    <div class="ledger-kicker">${p.source === 'jev' ? 'Jev\'s pick' : 'Its usual line'}</div>
                    <div class="ledger-pickbox__line">${lineLabel(p.lineId)}</div>
                    <p class="ledger-hint">${esc(p.reason)}.${p.held ? ' ' + esc(p.held) + '.' : ''}</p>
                    <button type="button" class="m-btn m-btn--primary" data-act="accept" data-id="${esc(r.id)}"${s.busy ? ' disabled' : ''}>${icon('check')}Accept ${esc((lineById(p.lineId) || {name: 'this line'}).name)}</button>
                </div>` : '';
            return `<div class="ledger-panel__head"><div><div class="ledger-kicker">${deposit ? 'Bank deposit' : r.direction === 'out' ? 'Money out' : 'Money in'}</div>
                <h3 class="ledger-panel__title">${esc(r.who || (deposit ? 'Bank deposit' : ''))}</h3></div>
                <button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="close" aria-label="Close">${icon('close')}</button></div>
 ${facts}
                ${pickBox}
                ${deposit ? '<p class="ledger-hint">A bank deposit is the bank\'s side of gifts already counted, so it has no line or fund of its own. Linking checks and cash to it comes next.</p>'
                    : `<p class="ledger-hint">${why}</p>
                    <label class="m-field"><span class="m-field__label">Budget line</span>${linePicker(r.needsLook ? null : r.lineId, 'picked.lineId')}</label>
                    <div class="m-field"><span class="m-field__label">Fund</span>${fundPickerFor(r)}</div>
                    ${err}
                    <button type="button" class="m-btn m-btn--primary ledger-save" data-act="relabel"${s.busy ? ' disabled' : ''}>Save</button>`}`;
        }

        /** @param {*} r */
        function fundPickerFor(r) {
            const all = [{ id: Funds.GENERAL, name: Funds.GENERAL_NAME }].concat(openFunds());
            const cur = r.$fundId || r.fundId || Funds.GENERAL;
            if (!all.some((f) => f.id === cur)) all.push({ id: cur, name: fundName(cur) });
            return `<select class="m-field__input" data-field="picked.fundId" aria-label="Fund">${all.map((f) =>
                `<option value="${esc(f.id)}"${f.id === cur ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select>`;
        }

        function undepositedList() {
            const u = Core.undeposited(s.around.waiting);
            const groups = u.groups.map((/** @type {*} */ g) => `<div class="ledger-ugroup"><h4>Received ${esc(shortDate(g.date))}</h4>
                ${g.rows.map((/** @type {*} */ r) => `<button type="button" class="ledger-uitem${s.picked && s.picked.id === r.id ? ' ledger-uitem--picked' : ''}" data-act="pick" data-id="${esc(r.id)}">
                    <span><b>${r.giverId ? esc(r.who) : `<i>${Core.ANONYMOUS}</i>`}</b> · ${r.source === 'check' ? 'check' + (r.check && r.check.number ? ' #' + esc(r.check.number) : '') : 'cash'}</span>
                    <span class="ledger-money">${dollars(r.grossCents)}</span></button>`).join('')}</div>`).join('');
            return `<section class="m-card ledger-undep" aria-label="Undeposited">
                <div class="ledger-undep__head"><h3 class="ledger-panel__title">Undeposited</h3>
                <span class="ledger-money">${u.count} · ${dollars(u.cents)}</span></div>
                <p class="ledger-sub">Checks and cash entered but not yet matched to a bank deposit.</p>
                ${groups || '<p class="ledger-hint ledger-allin">' + icon('task_alt') + 'Everything entered has reached the bank.</p>'}</section>`;
        }

        // ── Acting ──────────────────────────────────────────────────────────

        /** The form as an entry for the server, or an error to show. */
        function entryOf() {
            const f = s.form;
            const cents = Money.parseMoney(f.amount);
            const entry = {
                source: f.source, giverId: f.giverId, grossCents: cents == null ? null : cents,
                checkNumber: f.source === 'check' ? f.checkNumber : '', checkDate: f.source === 'check' ? f.checkDate : '',
                receivedDate: f.receivedDate, fundId: f.fundId, lineId: f.lineId || null,
            };
            const errors = Core.entryErrors(entry, today);
            return errors.length ? { error: Core.errorWords(errors[0]) } : { entry };
        }

        async function save() {
            const checked = entryOf();
            if (!checked.entry) { s.fieldError = checked.error || null; drawSide(); return; }
            const entry = checked.entry;
            s.busy = true;
            s.fieldError = null;
            drawSide();
            const editing = s.form.id;
            try {
                const reply = await Store.call(opts.functions, editing ? { action: 'edit', id: editing, entry } : { action: 'add', entry });
                const who = entry.giverId ? (giverById(entry.giverId) || { name: '' }).name : Core.ANONYMOUS;
                const line = lineById(reply.lineId);
                s.notice = { text: `${editing ? 'Saved' : 'Added'}: ${who}, ${dollars(/** @type {number} */ (entry.grossCents))}${line ? ` on ${line.number} ${line.name}` : ', needs a look'}.` };
                const keepDay = s.form.receivedDate;
                const keepSource = s.form.source;
                s.form = blankForm(today);
                // Sunday's checks come in a pile: keep the kind and the day.
                if (!editing) { s.form.receivedDate = keepDay; s.form.source = keepSource; }
                s.picked = null;
                s.preview = null;
                s.busy = false;
                await refresh();
                askPreview();
            } catch (err) {
                s.busy = false;
                s.fieldError = /** @type {Error} */ (err).message;
                drawSide();
            }
        }

        async function remove() {
            const id = s.form.id;
            if (!id || !window.confirm('Delete this entry? It can\'t be brought back.')) return;
            s.busy = true;
            try {
                await Store.call(opts.functions, { action: 'remove', id });
                s.notice = { text: 'Deleted.' };
                s.form = blankForm(today);
                s.picked = null;
            } catch (err) {
                s.fieldError = /** @type {Error} */ (err).message;
            }
            s.busy = false;
            await refresh();
        }

        async function relabelPicked() {
            const r = s.picked;
            if (!r) return;
            /** @type {{action: string, id: string, lineId?: string, fundId?: string}} */
            const data = { action: 'label', id: r.id };
            if (r.$lineId && r.$lineId !== r.lineId) data.lineId = r.$lineId;
            if (r.$fundId && r.$fundId !== r.fundId) data.fundId = r.$fundId;
            if (!data.lineId && !data.fundId) { s.picked = null; draw(); return; }
            s.busy = true;
            s.fieldError = null;
            drawSide();
            try {
                await Store.call(opts.functions, data);
                s.notice = { text: `Saved: ${r.who || 'the row'}${data.lineId ? ' is on ' + (lineById(data.lineId) || { name: 'its new line' }).name : ''}${data.fundId ? (data.lineId ? ',' : '') + ' in ' + fundName(data.fundId) : ''}.` };
                s.picked = null;
                s.busy = false;
                await refresh();
            } catch (err) {
                s.busy = false;
                s.fieldError = /** @type {Error} */ (err).message;
                drawSide();
            }
        }

        /**
         * Accept a row's pick in one click: the same change as picking that
         * line by hand, so it is written back to QuickBooks.
         * @param {string} id
         */
        async function accept(id) {
            const r = allRows().find((x) => x.id === id);
            const p = r && pickOf(r);
            if (!r || !p || s.busy) return;
            s.busy = true;
            s.fieldError = null;
            draw();
            try {
                await Store.call(opts.functions, { action: 'label', id: r.id, lineId: p.lineId });
                s.notice = { text: `Saved: ${r.who || 'the charge'} is on ${(lineById(p.lineId) || { name: 'its line' }).name}.` };
                if (s.picked && s.picked.id === id) s.picked = null;
                s.busy = false;
                await refresh();
            } catch (err) {
                s.busy = false;
                s.notice = { text: /** @type {Error} */ (err).message, bad: true };
                draw();
            }
        }

        /** @param {string} id */
        function pick(id) {
            const r = allRows().find((x) => x.id === id);
            if (!r) return;
            s.fieldError = null;
            s.notice = null;
            if (Core.mayChange(r)) {
                s.picked = r;
                s.form = Object.assign(blankForm(today), {
                    id: r.id, source: r.source, giverId: r.giverId || null,
                    amount: asField(r.grossCents || 0),
                    checkNumber: r.check ? r.check.number : '', checkDate: r.check ? r.check.date : '',
                    receivedDate: r.receivedDate || r.date, fundId: r.fundId || Funds.GENERAL,
                    lineId: r.lineByHand ? r.lineId : null,
                });
                s.preview = null;
                askPreview();
            } else {
                s.picked = Object.assign({}, r, { $lineId: r.needsLook ? null : r.lineId, $fundId: r.fundId || Funds.GENERAL });
            }
            draw();
            const side = root.querySelector('.ledger-side');
            if (side && window.matchMedia && window.matchMedia('(max-width: 1099px)').matches) side.scrollIntoView({ block: 'start' });
        }

        /** @param {number} step */
        function stepMonth(step) {
            const [y, m] = s.filter.from.split('-').map(Number);
            const at = new Date(Date.UTC(y, m - 1 + step, 1));
            const ny = at.getUTCFullYear();
            const nm = at.getUTCMonth() + 1;
            s.filter.from = `${ny}-${pad(nm)}-01`;
            s.filter.to = monthEnd(ny, nm);
            reloadRange();
        }

        async function makeGiver() {
            const g = s.form.newGiver;
            if (!g || !g.name.trim()) { s.fieldError = 'Type the new giver\'s name.'; drawSide(); return; }
            s.busy = true;
            drawSide();
            try {
                const reply = await Givers.call(opts.functions, { action: 'save', giver: { kind: g.kind, name: g.name.trim(), email: '', address: '', personIds: [], outsideLineId: null, needsLook: false } });
                s.around.givers.push({ id: reply.id, kind: g.kind, name: g.name.trim(), personIds: [], needsLook: false });
                s.form.giverId = reply.id;
                s.form.newGiver = null;
                s.form.giverQuery = '';
                s.fieldError = null;
                askPreview();
            } catch (err) {
                s.fieldError = /** @type {Error} */ (err).message;
            }
            s.busy = false;
            drawSide();
        }

        root.addEventListener('click', (ev) => {
            const el = /** @type {*} */ (ev.target).closest('[data-act]');
            if (!el || !root.contains(el) || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
            const act = el.dataset.act;
            if (act === 'retry') load();
            else if (act === 'show') { s.filter.show = el.dataset.show; draw(); }
            else if (act === 'month') stepMonth(Number(el.dataset.step));
            else if (act === 'pick') pick(el.dataset.id);
            else if (act === 'close') { s.picked = null; s.form = blankForm(today); s.fieldError = null; s.preview = null; draw(); askPreview(); }
            else if (act === 'source') { s.form.source = el.dataset.source; s.fieldError = null; drawSide(); askPreview(); }
            else if (act === 'fund') { s.form.fundId = el.dataset.id; drawSide(); }
            else if (act === 'giver') { s.form.giverId = el.dataset.id; s.form.giverQuery = ''; s.fieldError = null; drawSide(); askPreview(); }
            else if (act === 'ungiver') { s.form.giverId = null; s.preview = null; drawSide(); askPreview(); }
            else if (act === 'newgiver') { s.form.newGiver = { name: s.form.giverQuery.trim(), kind: 'person' }; drawSide(); }
            else if (act === 'nonewgiver') { s.form.newGiver = null; drawSide(); }
            else if (act === 'newkind' && s.form.newGiver) { s.form.newGiver.kind = el.dataset.kind; drawSide(); }
            else if (act === 'makegiver') makeGiver();
            else if (act === 'pickline') { s.form.pickLine = true; s.form.lineId = s.preview && s.preview.lineId; drawSide(); }
            else if (act === 'autoline') { s.form.pickLine = false; s.form.lineId = null; drawSide(); askPreview(); }
            else if (act === 'save') save();
            else if (act === 'remove') remove();
            else if (act === 'relabel') relabelPicked();
            else if (act === 'accept') accept(el.dataset.id);
        });

        root.addEventListener('keydown', (ev) => {
            const el = /** @type {*} */ (ev.target);
            if ((ev.key === 'Enter' || ev.key === ' ') && el.tagName === 'TR' && el.dataset.act === 'pick') {
                ev.preventDefault();
                pick(el.dataset.id);
            }
        });

        /** @param {Event} ev */
        function onField(ev) {
            const el = /** @type {*} */ (ev.target);
            const field = el.dataset && el.dataset.field;
            if (!field) return;
            const v = el.value;
            if (field === 'fundId') { s.filter.fundId = v; draw(); return; }
            if (field === 'from' || field === 'to') {
                if (ev.type !== 'change' || !Core.isDate(v)) return;
                s.filter[/** @type {'from'|'to'} */ (field)] = v;
                if (s.filter.from > s.filter.to) s.filter[field === 'from' ? 'to' : 'from'] = v;
                reloadRange();
                return;
            }
            if (field === 'picked.lineId' && s.picked) { s.picked.$lineId = v || null; return; }
            if (field === 'picked.fundId' && s.picked) { s.picked.$fundId = v; return; }
            if (field === 'form.newGiver.name' && s.form.newGiver) { s.form.newGiver.name = v; return; }
            const key = field.replace(/^form\./, '');
            /** @type {*} */ (s.form)[key] = key === 'lineId' ? (v || null) : v;
            if (key === 'giverQuery') drawSide();
            if (key === 'receivedDate' && ev.type === 'change') askPreview();
        }
        root.addEventListener('input', onField);
        root.addEventListener('change', onField);

        load();
    }

    const FinanceLedgerTab = { mount };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = FinanceLedgerTab;
    }
    if (global) {
        /** @type {any} */ (global).FinanceLedgerTab = FinanceLedgerTab;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : null));
