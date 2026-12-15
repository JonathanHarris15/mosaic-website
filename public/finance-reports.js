// The Reports tab of the Finance page (MOS-33). Mockup 02.
//
// The Budget report: revenue and expenses, actual against planned
// for the range and the year to date, then where things stand. Laid out to
// print on one letter page (finance-reports.css), so Print / PDF is the
// browser's own print-to-PDF.
//
// Two audiences, two doors (ADR 0087):
//   - staff (`finance.reports` and up) build it live for any quarter, month,
//     year or two days, through the financeReport function, and switch
//     between Member view and Full detail. Whoever keeps the books
//     (`finance.full`) publishes it; a note says when the live figures no
//     longer match what was published.
//   - a member (`finance.member_report` only) reads published reports,
//     through the publishedReports function, in Member view.
//
// Every figure is ReportCore's, worked out on the server; money is shown
// with BudgetCore's formatMoney. This file only draws and dispatches.
//
// Usage: FinanceReportsTab.mount(element, { functions, canEdit, live }).

(function (global) {
    'use strict';

    const win = /** @type {*} */ (global);
    const Budget = /** @type {*} */ (global).BudgetCore;
    const Report = /** @type {*} */ (global).ReportCore;
    const Funds = /** @type {*} */ (global).FundsCore;

    const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    /** @param {*} s @return {string} */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c]);
    }
    const icon = (/** @type {string} */ name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;

    /** @param {string} iso @param {{withYear?: boolean}} [o] */
    function day(iso, o) {
        const [y, m, d] = iso.split('-').map(Number);
        return o && o.withYear === false ? `${Budget.MONTH_NAMES[m - 1]} ${d}` : `${Budget.MONTH_NAMES[m - 1]} ${d}, ${y}`;
    }
    /** The church's own day a moment fell on. @param {string} stamp ISO time */
    const churchDay = (stamp) => Funds.churchToday(new Date(stamp));
    /** @param {string} iso */
    const shortDay = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${SHORT[m - 1]} ${d}, ${y}`; };

    /** @param {{start: string, end: string}} r */
    function rangeWords(r) {
        const sameYear = r.start.slice(0, 4) === r.end.slice(0, 4);
        return `${day(r.start, { withYear: !sameYear })} – ${day(r.end)}`;
    }

    /** @param {?number} cents */
    const money = (cents) => (cents == null ? '—' : Budget.formatMoney(cents));

    /**
     * A difference in plain words, over or under budget in both tables: over
     * is good for revenue and bad for expenses.
     * @param {?number} d actual less budget @param {'revenue'|'expenses'} side
     */
    function diff(d, side) {
        if (d == null) return '<span class="report-quiet">—</span>';
        if (d === 0) return '<span class="report-quiet">On budget</span>';
        const good = side === 'revenue' ? d > 0 : d < 0;
        return `<span class="${good ? 'report-good' : 'report-bad'}">${money(Math.abs(d))} ${d > 0 ? 'over' : 'under'}</span>`;
    }

    /**
     * @param {HTMLElement} root
     * @param {{functions: *, canEdit?: boolean, live?: boolean, quickBooksOn?: () => boolean}} opts
     */
    function mount(root, opts) {
        const canPublish = !!opts.canEdit;
        const live = opts.live !== false;
        const s = {
            loading: true,
            busy: false,
            /** @type {?string} */ error: null,
            /** @type {?string} */ notice: null,
            /** @type {*} */ reply: null,
            /** @type {*} */ shown: null,
            /** @type {Array<*>} */ list: [],
            detail: false,
            /** @type {'quarter'|'month'|'year'|'custom'} */ pick: 'quarter',
            customOpen: false,
            confirmPublish: false,
        };
        const call = (/** @type {string} */ name, /** @type {*} */ data) =>
            opts.functions.httpsCallable(name)(data).then((/** @type {*} */ r) => r.data);

        /** @param {?{start: string, end: string}} range */
        async function loadLive(range) {
            s.loading = true;
            draw();
            try {
                s.reply = await call('financeReport', range ? { range } : {});
                s.shown = s.reply.model;
                s.pick = s.shown.kind;
                s.error = null;
            } catch (err) {
                s.error = /** @type {*} */ (err).message || 'The report couldn\'t be loaded.';
            }
            s.loading = false;
            draw();
        }

        /** @param {?string} id */
        async function loadPublished(id) {
            s.loading = true;
            draw();
            try {
                const r = await call('publishedReports', id ? { id } : {});
                s.list = r.reports;
                s.reply = r.report;
                s.shown = r.report && r.report.model;
                s.error = null;
            } catch (err) {
                s.error = /** @type {*} */ (err).message || 'The reports couldn\'t be loaded.';
            }
            s.loading = false;
            draw();
        }

        const startMonth = () => (s.reply && s.reply.startMonth) || 1;

        /** The financial year the shown range falls in. */
        const shownYear = () => Budget.periodOf(s.shown.range.start, startMonth()).year;

        // ── Drawing ──────────────────────────────────────────────────────────

        function draw() {
            if (s.loading) {
                root.innerHTML = '<div class="m-loading"><span class="m-spinner"></span></div>';
                return;
            }
            if (s.error) {
                root.innerHTML = `<div class="m-notice m-notice--error"><span>${esc(s.error)}</span>
                    <button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="retry">Try again</button></div>`;
                return;
            }
            if (!live && !s.shown) {
                root.innerHTML = `<div class="m-empty">${icon('monitoring')}<p>No finance report has been published yet.</p>
                    <p class="report-quiet">The treasurer publishes a report each quarter. It will appear here.</p></div>`;
                return;
            }
            const model = s.detail || !live ? s.shown : Report.memberView(s.shown);
            root.innerHTML = `<section class="report">
                ${live ? liveBar() : memberBar()}
                ${s.notice ? `<div class="m-notice" role="status">${esc(s.notice)}</div>` : ''}
                ${paper(model)}
            </section>`;
        }

        /** Every period of the years on hand, in one picker: quarters, the whole year, months. */
        function periodOptions() {
            const year = shownYear();
            const sm = startMonth();
            const years = Array.from(new Set((s.reply.years || []).concat([year]))).sort((a, b) => b - a);
            const at = s.shown.range;
            const opt = (/** @type {string} */ value, /** @type {string} */ label, /** @type {{start: string, end: string}} */ r) =>
                `<option value="${value}"${s.pick !== 'custom' && r.start === at.start && r.end === at.end ? ' selected' : ''}>${esc(label)}</option>`;
            const short = (/** @type {string} */ iso) => SHORT[Number(iso.slice(5, 7)) - 1];
            return years.map((y) => {
                const fy = Budget.fyRange(y, sm);
                const quarters = [1, 2, 3, 4].map((q) => {
                    const r = Budget.quarterRange(y, q, sm);
                    return opt(`q:${y}:${q}`, `FY${y} Q${q} · ${short(r.start)}–${short(r.end)}`, r);
                }).join('');
                const months = [];
                for (let i = 0; i < 12; i++) {
                    const my = Number(fy.start.slice(0, 4)) + Math.floor((sm - 1 + i) / 12);
                    const m = ((sm - 1 + i) % 12) + 1;
                    const r = Report.monthOf(my, m);
                    months.push(opt(`m:${r.start}`, `${Budget.MONTH_NAMES[m - 1]} ${my}`, r));
                }
                return `<optgroup label="FY${y}">${quarters}${opt(`y:${y}`, `FY${y} whole year`, fy)}${months.join('')}</optgroup>`;
            }).join('') + `<option value="custom"${s.pick === 'custom' ? ' selected' : ''}>Pick dates…</option>`;
        }

        function liveBar() {
            const custom = s.pick === 'custom' || s.customOpen;
            const detail = `<div class="m-seg" role="group" aria-label="How much detail">
                <button type="button" class="m-seg__opt" aria-pressed="${!s.detail}" data-act="detail" data-on="0">Member view</button>
                <button type="button" class="m-seg__opt" aria-pressed="${s.detail}" data-act="detail" data-on="1">Full detail</button></div>`;
            const publishWords = `Publish ${esc(s.shown.kind === 'quarter' ? 'Q' + Budget.periodOf(s.shown.range.start, startMonth()).quarter : s.shown.label)}${s.reply.published ? ' again' : ''}`;
            const print = `<button type="button" class="m-btn m-btn--secondary" data-act="print">${icon('print')}Print / PDF</button>`;
            const publish = canPublish ? `<button type="button" class="m-btn m-btn--primary" data-act="publish"${s.busy ? ' disabled' : ''}>${icon('publish')}${publishWords}</button>` : '';
            // On a phone the two actions fold into one menu.
            const menu = `<details class="report-menu"><summary class="m-btn m-btn--secondary" aria-label="More">${icon('more_horiz')}</summary>
                <div class="report-menu__list">${print}${publish}</div></details>`;
            return `<div class="report-bar">
                <label class="report-period"><span class="sr-only">Period</span>
                    <select class="m-select" data-act="period">${periodOptions()}</select></label>
                ${detail}
                <span class="report-fill"></span>
                <span class="report-acts">${print}${publish}</span>${menu}
            </div>
            ${custom ? `<form class="report-custom" data-act="range">
                <label class="m-field"><span class="m-field__label">From</span><input class="m-input" type="date" name="start" value="${s.shown.range.start}" required></label>
                <label class="m-field"><span class="m-field__label">To</span><input class="m-input" type="date" name="end" value="${s.shown.range.end}" required></label>
                <button type="submit" class="m-btn m-btn--secondary">Show</button></form>` : ''}
            ${statusLine()}
            ${s.confirmPublish ? confirmBox() : ''}`;
        }
        function confirmBox() {
            const r = s.reply;
            const posted = r.postedThrough;
            const behind = posted && posted < s.shown.range.end;
            const again = r.published ? ' This replaces the copy members read now; the old one is kept for staff.' : '';
            return `<div class="m-notice report-confirm" role="alertdialog" aria-label="Publish to members">
                ${icon('publish')}<div><p><b>Publish ${esc(s.shown.label)} to members?</b> They will see these figures, frozen as they are now, in Member view.${esc(again)}</p>
                ${opts.quickBooksOn && !opts.quickBooksOn() ? `<p class="report-warn">${icon('cloud_off')}QuickBooks isn't connected, so no spending is in these figures.</p>` : ''}
                ${behind ? `<p class="report-warn">${icon('warning')}Spending is only posted through ${shortDay(posted)}, before this range ends. Charges after that aren't in yet.</p>` : ''}
                <div class="report-confirm__btns"><button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="publish-yes">Publish</button>
                <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="publish-no">Cancel</button></div></div></div>`;
        }

        function statusLine() {
            const r = s.reply;
            const bits = [];
            // How far spending goes is said once, on the paper itself.
            if (r.published) {
                bits.push(r.published.changed
                    ? `<span class="report-changed">${icon('update')}Published ${shortDay(churchDay(r.published.publishedAt))}. The figures have changed since; publish again to update what members see.</span>`
                    : `${icon('check_circle')}<span>Published to members ${shortDay(churchDay(r.published.publishedAt))}</span>`);
            } else if (canPublish) {
                bits.push(`${icon('visibility_off')}<span>Not published to members</span>`);
            }
            return bits.length ? `<p class="report-status">${bits.join('<span class="report-dot">·</span>')}</p>` : '';
        }

        function memberBar() {
            const opts2 = s.list.map((p) => `<option value="${esc(p.id)}"${s.reply && p.id === s.reply.id ? ' selected' : ''}>${esc(p.label)}</option>`).join('');
            return `<div class="report-bar">
                <label class="report-year"><span class="sr-only">Report</span><select class="m-select" data-act="pick">${opts2}</select></label>
                <span class="report-fill"></span>
                <button type="button" class="m-btn m-btn--secondary" data-act="print">${icon('print')}Print / PDF</button></div>`;
        }

        /** @param {*} m the model */
        function paper(m) {
            const prepared = live ? m.preparedOn : churchDay(s.reply.publishedAt);
            const span = m.kind === 'quarter' ? 'quarter' : 'period';
            const church = s.reply.churchName ? `${s.reply.churchName} · ` : '';
            const head = (/** @type {string} */ budget) => `<thead>
                <tr><th colspan="2"></th><th class="report-grp" colspan="3">This ${span}</th><th class="report-grp report-divl" colspan="3">Year to date</th></tr>
                <tr><th class="report-code">Line</th><th></th><th>Actual</th><th>${budget}</th><th>Difference</th><th class="report-divl">Actual</th><th>${budget}</th><th>Difference</th></tr></thead>`;
            const rows = (/** @type {Array<*>} */ list, /** @type {'revenue'|'expenses'} */ side) => list.map((r) => line(r, side)).join('');
            const tot = (/** @type {string} */ name, /** @type {*} */ t, /** @type {'revenue'|'expenses'} */ side) => `<tr class="report-total"><td></td><td>${name}</td>
                <td>${money(t.period.actual)}</td><td>${money(t.period.planned)}</td><td>${diff(t.period.difference, side)}</td>
                <td class="report-divl">${money(t.ytd.actual)}</td><td>${money(t.ytd.planned)}</td><td>${diff(t.ytd.difference, side)}</td></tr>`;
            const cash = m.cash;
            const setAside = m.setAside;
            const funds = cash.funds.filter((/** @type {*} */ f) => f.id !== Funds.GENERAL)
                .concat(cash.funds.filter((/** @type {*} */ f) => f.id === Funds.GENERAL));
            return `<article class="report-paper" aria-label="${esc(m.label)} budget report">
                <header class="report-head">
                    <h2>${esc(church)}${esc(m.label)} Budget Report</h2>
                    <p>${rangeWords(m.range)} · ${live ? 'prepared' : 'published'} ${day(prepared)}${m.postedThrough ? ` · spending posted through ${day(m.postedThrough)}` : ''}</p>
                </header>
                <h3>Revenue</h3>
                <div class="report-scroll"><table class="report-table">${head('Budget')}<tbody>${rows(m.revenue.rows, 'revenue')}${tot('Total revenue', m.revenue.total, 'revenue')}</tbody></table></div>
                <h3>Expenses</h3>
                <div class="report-scroll"><table class="report-table">${head('Budget')}<tbody>${rows(m.expenses.rows, 'expenses')}${tot('Total expenses', m.expenses.total, 'expenses')}</tbody></table></div>
                <h3>Where things stand</h3>
                <div class="report-cards">
                    <div class="report-card"><span>Net this ${span}</span><b class="${m.net.period < 0 ? 'report-bad' : ''}">${signed(m.net.period)}</b><small>Revenue less expenses</small></div>
                    <div class="report-card"><span>Net year to date</span><b class="${m.net.ytd < 0 ? 'report-bad' : ''}">${signed(m.net.ytd)}</b><small>Revenue less expenses</small></div>
                    <div class="report-card"><span>Set aside from General</span><b>${money(setAside.period.actual)}</b><small>${setAside.period.planned ? `Savings target ${money(setAside.period.planned)} · ` : ''}${money(setAside.ytd.actual)} year to date</small></div>
                    <div class="report-card"><span>Cash in bank</span><b>${cash.bank ? money(cash.bank.cents) : 'Not known'}</b><small>${cash.bank ? 'As of ' + shortDay(cash.bank.asOf) : 'No bank balance typed in yet'}</small></div>
                </div>
                <table class="report-table report-funds"><thead><tr><th>Of the cash in bank</th><th>Balance</th></tr></thead><tbody>
                    ${funds.map((/** @type {*} */ f) => `<tr><td>${f.id === Funds.GENERAL ? 'General (everything else)' : esc(f.name)}</td><td>${f.balance == null ? 'Not known' : money(f.balance)}</td></tr>`).join('')}
                </tbody></table>
                <p class="report-foot">Actual is what the ledger shows for each budget line; budget is what was budgeted for the same days. Giving and spending are before card fees. Set aside is money moved from General into other funds. Funds as of ${shortDay(cash.asOf)}.</p>
            </article>`;
        }

        /** @param {number} cents */
        const signed = (cents) => (cents < 0 ? '−' + money(-cents) : money(cents));

        /** @param {*} r @param {'revenue'|'expenses'} side */
        function line(r, side) {
            const own = `<tr class="report-row report-depth-${Math.min(r.depth, 3)}"><td class="report-code">${r.number == null ? '' : r.number}</td><td class="report-name">${esc(r.name)}</td>
                <td>${money(r.period.actual)}</td><td>${money(r.period.planned)}</td><td>${diff(r.period.difference, side)}</td>
                <td class="report-divl">${money(r.ytd.actual)}</td><td>${money(r.ytd.planned)}</td><td>${diff(r.ytd.difference, side)}</td></tr>`;
            return own + r.children.map((/** @type {*} */ c) => line(c, side)).join('');
        }

        // ── Acting ───────────────────────────────────────────────────────────

        /** @param {{start: string, end: string}} range */
        const show = (range) => { s.notice = null; s.customOpen = false; s.confirmPublish = false; loadLive(range); };

        async function publish() {
            s.busy = true;
            s.confirmPublish = false;
            draw();
            try {
                const done = await call('financeReport', { action: 'publish', range: s.shown.range });
                await loadLive(s.shown.range);
                s.notice = `${done.label} is published. Members see it on their Reports tab.`;
            } catch (err) {
                s.notice = /** @type {*} */ (err).message || 'It couldn\'t be published. Try again.';
            }
            s.busy = false;
            draw();
        }

        root.addEventListener('click', (e) => {
            const el = /** @type {HTMLElement} */ (e.target).closest('[data-act]');
            if (!el || el.tagName === 'SELECT' || el.tagName === 'FORM') return;
            const act = el.getAttribute('data-act');
            if (act === 'retry') return live ? loadLive(null) : loadPublished(null);
            if (act === 'print') { const menu = el.closest('details'); if (menu) menu.open = false; return win.print(); }  // beforeprint marks the page
            if (act === 'detail') { s.detail = el.getAttribute('data-on') === '1'; return draw(); }
            if (act === 'publish') { s.confirmPublish = true; return draw(); }
            if (act === 'publish-no') { s.confirmPublish = false; return draw(); }
            if (act === 'publish-yes') return publish();
            return undefined;
        });

        root.addEventListener('change', (e) => {
            const el = /** @type {HTMLSelectElement} */ (e.target);
            const act = el.getAttribute('data-act');
            if (act === 'period') {
                const [kind, a, b] = el.value.split(':');
                const sm = startMonth();
                if (kind === 'custom') { s.customOpen = true; draw(); return; }
                if (kind === 'q') show(Budget.quarterRange(Number(a), Number(b), sm));
                else if (kind === 'y') show(Budget.fyRange(Number(a), sm));
                else if (kind === 'm') { const [y, m] = a.split('-').map(Number); show(Report.monthOf(y, m)); }
            } else if (act === 'pick') {
                loadPublished(el.value);
            }
        });

        root.addEventListener('submit', (e) => {
            e.preventDefault();
            const form = /** @type {HTMLFormElement} */ (e.target);
            const range = { start: /** @type {*} */ (form.elements).start.value, end: /** @type {*} */ (form.elements).end.value };
            if (!Report.isRange(range)) {
                s.notice = 'Pick a first and last day, the first not after the last.';
                return draw();
            }
            return show(range);
        });

        // Print / PDF, from the button or the browser's own menu: only the
        // paper prints, and only while this tab is the one showing.
        win.addEventListener('beforeprint', () => {
            if (root.offsetParent) document.body.classList.add('report-printing');
        });
        win.addEventListener('afterprint', () => document.body.classList.remove('report-printing'));

        if (live) loadLive(null); else loadPublished(null);
    }

    const FinanceReportsTab = { mount };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = FinanceReportsTab;
    }
    if (global) {
        /** @type {*} */ (global).FinanceReportsTab = FinanceReportsTab;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : null));
