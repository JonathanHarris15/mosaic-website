// The Budget tab of the Finance page (MOS-24).
//
// Layout B of the approved prototype: the Budget lines as folding trees in
// three sections (Spending, Savings target, Revenue), and a side card that
// edits the picked line or, with nothing picked, shows the totals and the
// year's start month.
//
// Two audiences, two doors (ADR 0087):
//   - `finance.full` reads and writes the collections through BudgetStore;
//   - `finance.reports` sees the same tree read-only, from the financeTotals
//     function, and never touches a finance_* collection.
//
// Every rule (what adds up, what may be saved, retire or delete, the year's
// dates) is BudgetCore's; this file only draws and dispatches.
//
// The projection (MOS-37): last year's actual and this year's projected full
// year, greyed beside each line's budget, from financeTotals for both
// audiences. Advice only: nothing here ever puts a projection into a budget.
//
// Usage: FinanceBudgetTab.mount(element, { db, functions, canEdit }).

(function (global) {
    'use strict';

    const Core = /** @type {*} */ (global).BudgetCore;
    const Store = /** @type {*} */ (global).BudgetStore;
    const Projection = /** @type {*} */ (global).ProjectionCore;

    // BudgetCore's shapes, restated (its typedefs live in its own scope).
    /** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} BudgetLine */
    /** @typedef {{year?: ?number, amounts: Record<string, number>, quarters: Record<string, number[]>}} YearBudget */
    /** @typedef {{line: BudgetLine, children: TreeNode[], depth: number}} TreeNode */
    /** @typedef {{startMonth: number, lines: BudgetLine[], budgets: Record<number, YearBudget>, loadedYear?: ?number}} BudgetData */
    /** @typedef {{kind: string, title: string}} Section */
    /** @typedef {{parentId: ?string, kind: ?string}} Adding */
    /** @typedef {{id: string, draft: Array<?number>}} Split */
    /** @typedef {{thisYear: number, lastYearActual: ?number, projectedFullYear: ?number, method: ?string, basis: *}} LineProjection */
    /** @typedef {{thisYear: number, lastYear: number, historyStart: ?string, lines: Record<string, LineProjection>}} Projections */

    const SECTIONS = Core.KINDS.map((/** @type {string} */ kind) => ({ kind, title: Core.KIND_LABELS[kind] }));
    const sectionTitle = (/** @type {?string} */ kind) => (kind && Core.KIND_LABELS[kind]) || '';

    /** @param {*} s @return {string} */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c]);
    }
    /**
     * Plain words for a failed load. Firebase errors carry a code such as
     * "permission-denied" or "internal" that means nothing to a treasurer.
     * @param {{code?: string, message?: string}} err
     * @return {string}
     */
    function loadErrorWords(err) {
        const code = String(err && err.code || '').replace(/^functions\//, '');
        if (code === 'permission-denied') return 'Your account may not see the budget.';
        if (code === 'unavailable' || code === 'internal' || code === 'deadline-exceeded') return 'Check your connection.';
        return '';
    }
    const icon = (/** @type {string} */ name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
    const money = (/** @type {number} */ cents) => `<span class="budget-money${cents < 0 ? ' budget-neg' : ''}">${Core.formatMoney(cents)}</span>`;
    const plain = (/** @type {number} */ cents) => (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100));

    function today() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    /** @param {string} iso */
    function shortDate(iso) {
        const [y, m, d] = iso.split('-').map(Number);
        return `${Core.MONTH_NAMES[m - 1].slice(0, 3)} ${d}, ${y}`;
    }

    /**
     * The reply of financeTotals, turned into the shape BudgetStore.loadAll gives.
     * @param {*} reply
     * @return {BudgetData}
     */
    function fromTotals(reply) {
        /** @type {BudgetLine[]} */
        const lines = reply.lines.map((/** @type {*} */ l) => ({
            id: l.id, number: l.number, name: l.name, parentId: l.parentId, kind: l.kind, retired: l.retired,
        }));
        /** @type {Record<number, YearBudget>} */
        const budgets = {};
        for (const y of reply.years) budgets[y] = { year: y, amounts: {}, quarters: {} };
        if (reply.year != null) {
            const b = budgets[reply.year] || (budgets[reply.year] = { year: reply.year, amounts: {}, quarters: {} });
            for (const l of reply.lines) {
                if (!Core.isBottom(lines, l.id)) continue;
                b.amounts[l.id] = l.budget;
                b.quarters[l.id] = l.quarters;
            }
        }
        return { startMonth: reply.startMonth, lines, budgets, loadedYear: reply.year };
    }

    /**
     * @typedef {{loading: boolean, error: ?Error, data: BudgetData, year: ?number,
     *   sel: ?string, adding: ?Adding, split: ?Split, collapsed: Set<string>,
     *   showRetired: boolean, notice: ?{text: string, bad?: boolean}, fieldError: ?string,
     *   proj: ?Projections}} TabState
     */

    /**
     * @param {HTMLElement} root
     * @param {{db?: *, functions?: *, canEdit?: boolean}} opts
     */
    function mount(root, opts) {
        const canEdit = !!opts.canEdit;
        /** @type {TabState} */
        const s = {
            // data is set by load() before draw() reads it (draw shows the spinner until then).
            loading: true, error: null, data: /** @type {*} */ (null), year: null,
            sel: null, adding: null, split: null, collapsed: new Set(),
            showRetired: false, notice: null, fieldError: null, proj: null,
        };
        /** @type {?{year: number, lines: Record<string, number>}} what each line has spent or taken in so far */
        let soFar = null;
        /** @param {*} reply financeTotals' answer */
        const keepSoFar = (reply) => {
            if (!reply || reply.year == null) return;
            /** @type {Record<string, number>} */
            const lines = {};
            for (const l of reply.lines || []) lines[l.id] = l.actual || 0;
            soFar = { year: reply.year, lines };
        };
        /** The treasurer reads the books directly, so a year's actuals come on their own. @param {number} year */
        async function loadSoFar(year) {
            const call = opts.functions && opts.functions.httpsCallable('financeTotals');
            if (!call || (soFar && soFar.year === year)) return;
            try {
                const res = await call({ year });
                keepSoFar(res.data);
                if (s.year === year) draw();
            } catch (err) { console.warn(err); }
        }

        /** @param {?number} year */
        async function load(year) {
            s.loading = true;
            draw();
            try {
                const call = opts.functions && opts.functions.httpsCallable('financeTotals');
                if (canEdit) {
                    // The treasurer reads the books directly; the projection
                    // still comes from the server, and the tab works without it.
                    const [data, totals] = await Promise.all([
                        Store.loadAll(opts.db),
                        call ? call({}).catch((/** @type {*} */ err) => { console.warn(err); return null; }) : null,
                    ]);
                    s.data = data;
                    s.proj = totals ? totals.data.projections || null : null;
                    if (totals) keepSoFar(totals.data);
                    if (!totals) console.warn('Budget projection unavailable: financeTotals failed.');
                } else {
                    const res = await call(year != null ? { year } : {});
                    s.data = fromTotals(res.data);
                    s.proj = res.data.projections || null;
                    keepSoFar(res.data);
                }
                const asked = year != null ? year : s.data.loadedYear;
                s.year = Core.openingYear(yearsOf(), today(), s.data.startMonth, asked);
                s.error = null;
            } catch (err) {
                s.error = /** @type {Error} */ (err);
            }
            s.loading = false;
            draw();
        }

        const yearsOf = () => Object.keys(s.data.budgets).map(Number).sort((a, b) => a - b);
        const budget = () => (s.year != null && s.data.budgets[s.year]) || { year: s.year, amounts: {}, quarters: {} };
        const lineById = (/** @type {string} */ id) => s.data.lines.find((l) => l.id === id);

        // ── Drawing ──────────────────────────────────────────────────────────

        function draw() {
            if (s.loading) {
                root.innerHTML = '<div class="m-loading"><span class="m-spinner"></span></div>';
                return;
            }
            if (s.error) {
                root.innerHTML = `<div class="m-notice m-notice--error"><span>The budget couldn't be loaded. ${esc(loadErrorWords(s.error))}</span>
                    <button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="retry">Try again</button></div>`;
                return;
            }
            const notice = s.notice ? `<div class="m-notice${s.notice.bad ? ' m-notice--error' : ''}" role="status">${esc(s.notice.text)}</div>` : '';
            if (!s.data.lines.length) {
                root.innerHTML = notice + emptyState();
                return;
            }
            root.innerHTML = notice + yearBar() + overview() + `<div class="budget-layout">
                <div class="budget-list">${SECTIONS.map(section).join('')}${closingBalance()}</div>
                <aside class="budget-side fin-side fin-side--sheet${s.sel || s.adding ? ' fin-side--open' : ''}" aria-label="Line details">${side()}</aside></div>`;
        }

        function emptyState() {
            const action = canEdit
                ? `<button type="button" class="m-btn m-btn--primary" data-act="add" data-parent="">${icon('add')}Add the first line</button>`
                : '';
            const adding = s.adding ? `<div class="m-card budget-panel" style="max-width:420px">${addForm()}</div>` : '';
            return `<div class="m-empty"><p>No budget lines yet. ${canEdit ? 'Add them here, or a developer can load last year\'s spreadsheet.' : 'The treasurer hasn\'t set up the budget.'}</p>${s.adding ? '' : action}
                ${canEdit ? `<p class="budget-hint">The month the church's year starts is set in <a href="#settings">Settings</a>.</p>` : ''}</div>${adding}`;
        }

        function yearBar() {
            const years = yearsOf();
            const latest = years[years.length - 1];
            const buttons = years.map((y) => `<button type="button" data-act="year" data-year="${y}" aria-pressed="${y === s.year}">FY${y}</button>`).join('');
            const range = s.year != null ? Core.fyRange(s.year, s.data.startMonth) : null;
            let start = '';
            if (canEdit && !years.length) {
                // Late in a year the first budget is usually next year's: offer both.
                const now = Core.periodOf(today(), s.data.startMonth);
                const offer = now.quarter === 4 ? [now.year, now.year + 1] : [now.year];
                start = offer.map((y) => `<button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="start" data-year="${y}">${icon('add')}Start FY${y}</button>`).join('');
            } else if (canEdit && s.year === latest) {
                start = `<button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="start" data-year="${latest + 1}" data-from="${latest}">${icon('content_copy')}Start FY${latest + 1} from FY${latest}</button>`;
            }
            return `<div class="budget-bar">
                ${years.length ? `<div class="budget-years" role="group" aria-label="Financial year">${buttons}</div>` : ''}
                ${range ? `<span class="budget-bar__span">${shortDate(range.start)} – ${shortDate(range.end)}</span>` : ''}
                ${start}<span class="budget-bar__fill"></span>
                <label class="m-check"><input type="checkbox" data-act="show-retired" ${s.showRetired ? 'checked' : ''}/> Show retired</label>
            </div>`;
        }

        /** @param {string} kind @return {TreeNode[]} */
        function visibleRows(kind) {
            const b = budget();
            const tree = Core.buildTree(s.data.lines);
            /** @type {TreeNode[]} */
            const rows = [];
            const shown = (/** @type {TreeNode} */ node) => {
                const l = node.line;
                if (!l.retired || s.showRetired) return true;
                return Core.rollupFor(s.data.lines, b)[l.id] > 0;
            };
            /** @param {TreeNode} node */
            const walk = (node) => {
                if (!shown(node)) return;
                rows.push(node);
                if (!s.collapsed.has(node.line.id)) node.children.forEach(walk);
            };
            tree.roots.filter((/** @type {TreeNode} */ n) => n.line.kind === kind).forEach(walk);
            return rows;
        }

        /** @param {Section} sec */
        function section(sec) {
            const b = budget();
            const sums = Core.rollupFor(s.data.lines, b);
            const total = Core.budgetTotals(s.data.lines, sums)[sec.kind];
            const rows = visibleRows(sec.kind);
            const proj = showProjections();
            let inner = rows.map((node) => {
                const l = node.line;
                const bottom = !node.children.length;
                const folded = s.collapsed.has(l.id);
                const twist = bottom ? '<span class="budget-twist-sp"></span>'
                    : `<button type="button" class="budget-twist" data-act="fold" data-id="${l.id}" aria-expanded="${!folded}" aria-label="${folded ? 'Open' : 'Fold'} ${esc(l.name)}">${icon(folded ? 'chevron_right' : 'expand_more')}</button>`;
                return `<div class="m-row m-row--interactive budget-row${bottom ? '' : ' budget-row--parent'}${l.retired ? ' budget-row--retired' : ''}${s.sel === l.id ? ' m-row--current' : ''}"
                        style="--d:${node.depth}" role="button" tabindex="0" data-act="pick" data-id="${l.id}" aria-pressed="${s.sel === l.id}">
                    ${twist}<span class="budget-num">${l.number}</span>
                    <span class="m-row__main"><span class="m-row__title">${esc(l.name)}</span>${l.retired ? '<span class="m-row__sub">Retired</span>' : ''}</span>
                    ${proj ? projCells(l) : ''}${usedCell(l, sums[l.id] || 0)}<span class="budget-amt">${money(sums[l.id] || 0)}</span></div>`;
            }).join('');
            if (rows.length) inner = colHead(sec.kind) + inner;
            if (!rows.length) inner = `<div class="budget-none">No ${sec.title.toLowerCase()} lines yet.</div>`;
            if (canEdit) inner += `<button type="button" class="budget-add" data-act="add" data-parent="" data-kind="${sec.kind}">${icon('add')}Add a line to ${sec.title}</button>`;
            return `<section class="m-section"><div class="budget-sechead"><h2 class="m-section__title">${sec.title}</h2>
                <span class="budget-sectotal">${money(total)}</span></div><div class="m-card-list">${inner}</div></section>`;
        }

        // ── The projection (MOS-37) ─────────────────────────────────────────

        // In the list only while planning or living the year: beside a past
        // year's budget, this year's pace would read as that year's result.
        const showProjections = () => !!s.proj && s.year != null && s.year >= s.proj.thisYear;
        const dollars = (/** @type {number} */ cents) => Core.formatMoney(Math.round(cents / 100) * 100);
        /** @param {?number} cents */
        const projMoney = (cents) => (cents == null ? '<span class="budget-proj__none">—</span>' : esc(dollars(cents)));

        /** @param {string} kind */
        function colHead(kind) {
            const p = s.proj;
            const proj = showProjections() && p;
            return `<div class="budget-colhead" aria-hidden="true"><span class="budget-colhead__fill"></span>
                ${proj ? `<span class="budget-proj">FY${p.lastYear} actual</span><span class="budget-proj">FY${p.thisYear} projected</span>` : ''}
                ${hasSoFar() ? `<span class="budget-used">${kind === 'revenue' ? 'Received' : 'Spent'} so far</span>` : ''}
                <span class="budget-colhead__amt">FY${s.year} budget</span></div>`;
        }

        /** Whether what each line has done so far is known for the year shown. */
        const hasSoFar = () => !!soFar && soFar.year === s.year;

        /**
         * What a line has spent (or taken in) so far, with a bar of how much
         * of its budget that is: amber past nine tenths, red once over.
         * @param {BudgetLine} l @param {number} budgeted
         */
        function usedCell(l, budgeted) {
            if (!hasSoFar()) return '';
            const used = /** @type {*} */ (soFar).lines[l.id] || 0;
            const pct = budgeted > 0 ? Math.round((used / budgeted) * 100) : (used ? 100 : 0);
            const spend = l.kind !== 'revenue';
            const tone = spend && pct > 100 ? ' budget-used--over' : spend && pct >= 90 ? ' budget-used--near' : '';
            const words = budgeted > 0 ? `${pct}% of its budget` : 'No budget';
            return `<span class="budget-used${tone}" title="${words}"><span class="budget-money">${esc(dollars(used))}</span>
                <span class="budget-usedbar" aria-hidden="true"><i style="width:${Math.min(100, pct)}%"></i></span></span>`;
        }

        /** @param {BudgetLine} l */
        function projCells(l) {
            const p = /** @type {Projections} */ (s.proj).lines[l.id];
            if (!p) return '<span class="budget-proj"></span><span class="budget-proj"></span>';
            const hover = esc(Projection.basisWords(p));
            // Amber when the year's pace runs past what this year has budgeted.
            const budgeted = Core.rollupFor(s.data.lines, budget())[l.id] || 0;
            const over = l.kind !== 'revenue' && p.projectedFullYear != null && s.year === p.thisYear && budgeted > 0 && p.projectedFullYear > budgeted;
            return `<span class="budget-proj" title="FY${p.thisYear - 1} actual">${projMoney(p.lastYearActual)}</span>
                <span class="budget-proj${over ? ' budget-proj--over' : ''}" title="${over ? 'On pace to go over its budget. ' : ''}${hover}">${projMoney(p.projectedFullYear)}</span>`;
        }

        /** @param {BudgetLine} l */
        function guide(l) {
            const all = /** @type {Projections} */ (s.proj);
            const p = all.lines[l.id];
            if (!p) return '';
            const actual = p.lastYearActual == null
                ? `<span class="budget-guide__none">${all.historyStart ? `History starts ${shortDate(all.historyStart)}` : 'No history yet'}</span>`
                : esc(dollars(p.lastYearActual));
            return `<div class="budget-guide">
                <div class="budget-guide__head">${icon('insights')}To help you decide<span>Advice only. It never fills in a budget.</span></div>
                <div class="budget-guide__nums">
                    <div><span>FY${all.lastYear} actual</span><b>${actual}</b></div>
                    <div><span>FY${all.thisYear} projected</span><b>${p.projectedFullYear == null ? '<span class="budget-guide__none">—</span>' : esc(dollars(p.projectedFullYear))}</b>
                        ${p.method ? `<small>${Projection.METHOD_LABELS[p.method]}</small>` : ''}</div></div>
                <p class="budget-hint">${esc(Projection.basisWords(p))}</p></div>`;
        }

        const yearTotals = () => Core.budgetTotals(s.data.lines, budget().amounts || {});
        const GRAPH = ['--graph-1', '--graph-2', '--graph-3', '--graph-4', '--graph-5', '--graph-6'];

        // The year at a glance (from the prototype's layout C): three totals,
        // then where spending goes, one coloured part per top spending line.
        function overview() {
            const t = yearTotals();
            const cards = `<div class="budget-totals">
                <div class="budget-total"><span>Revenue</span><b>${money(t.revenue)}</b></div>
                <div class="budget-total"><span>Spending</span><b>${money(t.spending)}</b>${t.savings ? `<small>plus ${Core.formatMoney(t.savings)} savings target</small>` : ''}</div>
                <div class="budget-total budget-total--bal"><span>Budget balance</span><b>${money(t.balance)}</b><small>Revenue less spending${t.savings ? ' and savings' : ''}</small></div></div>`;
            const sums = Core.rollupFor(s.data.lines, budget());
            /** @type {BudgetLine[]} */
            const tops = /** @type {TreeNode[]} */ (Core.buildTree(s.data.lines).roots)
                .map((n) => n.line)
                .filter((l) => l.kind === 'spending' && !l.retired && (sums[l.id] || 0) > 0);
            if (tops.length < 2 || !t.spending) return cards;
            const pct = (/** @type {BudgetLine} */ l) => ((sums[l.id] || 0) / t.spending) * 100;
            const colour = (/** @type {number} */ i) => `var(${GRAPH[i % GRAPH.length]})`;
            return cards + `<div class="budget-mix">
                <div class="budget-mix__title">Where FY${s.year} spending goes</div>
                <div class="budget-mixbar" role="img" aria-label="${esc(tops.map((l) => `${l.name} ${Math.round(pct(l))}%`).join(', '))}">${tops.map((l, i) => `<span style="width:${pct(l)}%;background:${colour(i)}"></span>`).join('')}</div>
                <div class="budget-legend">${tops.map((l, i) => `<span><i style="background:${colour(i)}"></i>${l.number} ${esc(l.name)}<b>${Math.round(pct(l))}%</b></span>`).join('')}</div></div>`;
        }

        function closingBalance() {
            const t = yearTotals();
            return `<div class="budget-closing"><h2>Budget balance<small>Revenue less spending and the savings target</small></h2>${money(t.balance)}</div>`;
        }

        function side() {
            // On a phone the panel is a sheet, closed from its bar.
            const bar = (/** @type {string} */ title) => `<div class="fin-side__bar"><b>${title}</b><button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="close">${icon('close')}Close</button></div>`;
            if (s.adding) return `${bar('New line')}<div class="m-card budget-panel">${addForm()}</div>`;
            const line = s.sel && lineById(s.sel);
            if (line) return `${bar('Budget line')}<div class="m-card budget-panel">${panel(line)}</div>`;
            return canEdit
                ? `<p class="budget-hint">Pick a line to change it. The month the year starts is set in <a href="#settings">Settings</a>.</p>`
                : '<p class="budget-hint">View only. Pick a line to see its quarters.</p>';
        }

        /** @param {number} q */
        function quarterLabel(q) {
            const r = Core.quarterRange(s.year, q, s.data.startMonth);
            const m = (/** @type {string} */ iso) => Core.MONTH_NAMES[Number(iso.split('-')[1]) - 1].slice(0, 3);
            return `Q${q} · ${m(r.start)}–${m(r.end)}`;
        }

        /** @param {BudgetLine} l */
        function panel(l) {
            const b = budget();
            const bottom = Core.isBottom(s.data.lines, l.id);
            const edit = canEdit && !l.retired && s.year != null;
            const sums = Core.rollupFor(s.data.lines, b);
            const kindTitle = sectionTitle(l.kind);
            let html = `<div class="budget-panel__head"><div><div class="budget-panel__kicker">${kindTitle} line${l.retired ? ' · retired' : ''}</div>
                <h3 class="budget-panel__title">${l.number} ${esc(l.name)}</h3></div>
                <button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="close" aria-label="Close">${icon('close')}</button></div>`;
            if (canEdit && !l.retired) {
                html += `<div class="budget-fields">
                    <label class="m-field"><span class="m-label">Number</span><input class="m-input" inputmode="numeric" data-field="number" value="${l.number}"/></label>
                    <label class="m-field"><span class="m-label">Name</span><input class="m-input" data-field="name" value="${esc(l.name)}"/></label></div>`;
                if (s.fieldError) html += `<span class="budget-err" role="alert">${esc(s.fieldError)}</span>`;
            }
            if (s.year == null) {
                html += '<p class="budget-hint">Start a year to give lines a budget.</p>';
            } else if (bottom && edit) {
                html += `<label class="m-field"><span class="m-label">FY${s.year} budget</span>
                    <span class="budget-money-in"><span>$</span><input data-field="amount" inputmode="decimal" value="${plain(b.amounts[l.id] || 0)}"/></span></label>`;
            } else if (!bottom) {
                const count = s.data.lines.filter((x) => Core.isBottom(s.data.lines, x.id) && isUnder(x, l.id)).length;
                html += `<div class="budget-computed">FY${s.year} budget <b>${Core.formatMoney(sums[l.id] || 0)}</b>, the sum of ${count} line${count === 1 ? '' : 's'} under it. Change those to change this.</div>`;
            } else {
                html += `<div class="budget-computed">FY${s.year} budget <b>${Core.formatMoney(sums[l.id] || 0)}</b></div>`;
            }
            if (showProjections()) html += guide(l);
            if (s.year != null) html += s.split && s.split.id === l.id ? splitEditor(l) : quarters(l, bottom);
            if (canEdit) html += actions(l, bottom);
            return html;
        }

        /** @param {BudgetLine} line @param {string} ancestorId */
        function isUnder(line, ancestorId) {
            /** @type {string | null | undefined} */
            let cur = line.parentId;
            while (cur) {
                if (cur === ancestorId) return true;
                const p = lineById(cur);
                cur = p && p.parentId;
            }
            return false;
        }

        /** @param {BudgetLine} l @param {boolean} bottom */
        function quarters(l, bottom) {
            const b = budget();
            const own = Array.isArray(b.quarters[l.id]) && canEdit;
            /** @type {number[]} */
            const qs = [1, 2, 3, 4].map((quarter) => Core.rollupFor(s.data.lines, b, { quarter })[l.id] || 0);
            const how = own ? 'own split' : bottom ? 'even, a quarter of the year' : 'sum of the lines under it';
            return `<div class="m-field"><span class="m-label">Quarters · ${how}</span><div class="budget-qread">
                ${qs.map((v, i) => `<div title="${quarterLabel(i + 1)}"><span>Q${i + 1}</span><b>${Core.formatMoney(v)}</b></div>`).join('')}</div></div>`;
        }

        /** @param {BudgetLine} l */
        function splitEditor(l) {
            const split = /** @type {Split} */ (s.split); // drawn only while a split is open
            const year = budget().amounts[l.id] || 0;
            const sum = split.draft.reduce((/** @type {number} */ a, v) => a + (v || 0), 0);
            const ok = sum === year && split.draft.every((v) => v != null);
            const gap = year - sum;
            const status = ok ? `Adds up to ${Core.formatMoney(year)}.`
                : `Quarters add up to ${Core.formatMoney(sum)}, but the year is ${Core.formatMoney(year)}: ${Core.formatMoney(Math.abs(gap))} ${gap > 0 ? 'short' : 'over'}.`;
            return `<div class="budget-split${ok ? '' : ' budget-split--bad'}">
                <div class="budget-split__title">Quarter split</div>
                <div class="budget-split__grid">${split.draft.map((v, i) => `<label class="m-field"><span class="m-label">${quarterLabel(i + 1)}</span>
                    <span class="budget-money-in"><span>$</span><input data-field="q" data-q="${i}" inputmode="decimal" value="${v == null ? '' : plain(v)}"/></span></label>`).join('')}</div>
                <p class="budget-split__status budget-split__status--${ok ? 'ok' : 'bad'}" data-split-status>${status}</p>
                <div class="budget-acts" style="border:0;padding:0">
                    <button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="split-save" ${ok ? '' : 'disabled'}>Save split</button>
                    <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="split-even">Use even quarters</button>
                    <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="split-cancel">Cancel</button></div></div>`;
        }

        /** @param {BudgetLine} l @param {boolean} bottom */
        function actions(l, bottom) {
            const verdict = Core.removal(s.data.lines, l.id, { budgets: Object.values(s.data.budgets) });
            /** @param {string} act @param {string} ic @param {string} label @param {string} [cls] */
            const btn = (act, ic, label, cls) => `<button type="button" class="m-btn ${cls || 'm-btn--secondary'} m-btn--sm" data-act="${act}" data-id="${l.id}">${icon(ic)}${label}</button>`;
            const acts = [];
            let why;
            if (l.retired) {
                acts.push(btn('restore', 'unarchive', 'Bring back'));
                why = 'A retired line stays in past years and is left out of pickers.';
            } else {
                acts.push(btn('add', 'add', 'Add a line under'));
                if (bottom && s.year != null && !(s.split && s.split.id === l.id)) acts.push(btn('split', 'view_week', 'Edit quarter split'));
                if (verdict === 'delete') {
                    acts.push(btn('delete', 'delete', 'Delete', 'm-btn--danger-outline'));
                    why = 'Nothing has touched this line yet, so it can still be deleted.';
                } else if (verdict === 'retire') {
                    acts.push(btn('retire', 'archive', 'Retire'));
                    why = 'This line has had a budget, so it can be retired but not deleted. Retired lines leave pickers and stay in past years.';
                } else {
                    why = 'To take this line away, first retire or delete the lines under it.';
                }
            }
            return `<div class="budget-acts">${acts.join('')}</div><p class="budget-hint">${why}</p>`;
        }

        function addForm() {
            const adding = /** @type {Adding} */ (s.adding); // drawn only while adding
            const parent = adding.parentId ? lineById(adding.parentId) : null;
            const where = parent ? `Under ${parent.number} ${esc(parent.name)}` : (sectionTitle(adding.kind) || 'A top line');
            return `<div class="budget-panel__head"><div><div class="budget-panel__kicker">${where}</div><h3 class="budget-panel__title">New line</h3></div>
                <button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="close" aria-label="Close">${icon('close')}</button></div>
                <form class="budget-panel" data-form="add">
                <div class="budget-fields">
                    <label class="m-field"><span class="m-label">Number</span><input class="m-input" name="number" inputmode="numeric" required/></label>
                    <label class="m-field"><span class="m-label">Name</span><input class="m-input" name="name" required/></label></div>
                ${s.fieldError ? `<span class="budget-err" role="alert">${esc(s.fieldError)}</span>` : ''}
                <p class="budget-hint">${parent ? 'It takes the kind of the line above it.' : 'Spending is 1000–4999, the savings target 5000s, revenue 6000s.'}</p>
                <div><button type="submit" class="m-btn m-btn--primary m-btn--sm">Add line</button></div></form>`;
        }

        // ── Doing ────────────────────────────────────────────────────────────

        /**
         * @param {() => Promise<*>} work
         * @param {?string} [success] notice to show when it worked
         */
        async function run(work, success) {
            try {
                await work();
                s.fieldError = null;
                if (success) s.notice = { text: success };
                s.data = await Store.loadAll(opts.db);
            } catch (err) {
                s.fieldError = /** @type {Error} */ (err).message;
            }
            draw();
        }

        root.addEventListener('click', (/** @type {*} */ e) => {
            const el = e.target.closest('[data-act]');
            if (!el || el.tagName === 'SELECT' || el.type === 'checkbox') return;
            const act = el.dataset.act;
            const id = el.dataset.id;
            if (act === 'pick' && e.target.closest('.budget-twist')) return;
            s.notice = null;
            switch (act) {
                case 'retry': load(s.year); return;
                case 'year':
                    s.split = null;
                    s.year = Number(el.dataset.year);
                    if (!canEdit) { load(s.year); return; }
                    loadSoFar(s.year);
                    break;
                case 'fold': s.collapsed.has(id) ? s.collapsed.delete(id) : s.collapsed.add(id); break;
                case 'pick': s.sel = id; s.adding = null; s.split = null; s.fieldError = null; break;
                case 'close': s.sel = null; s.adding = null; s.split = null; s.fieldError = null; break;
                case 'add': {
                    s.fieldError = null;
                    const parentId = id || null;
                    if (parentId && Object.values(s.data.budgets).some((b) => (b.amounts[parentId] || 0) > 0)) {
                        s.notice = { bad: true, text: 'This line has a budget, so it can\'t have lines under it. Add the new line beside it instead.' };
                        break;
                    }
                    s.adding = { parentId, kind: el.dataset.kind || null };
                    s.sel = null;
                    break;
                }
                case 'split': {
                    const b = budget();
                    s.split = { id, draft: [1, 2, 3, 4].map((quarter) => Core.lineBudget(b, id, { quarter })) };
                    break;
                }
                case 'split-cancel': s.split = null; break;
                case 'split-even': {
                    const split = /** @type {Split} */ (s.split);
                    run(() => Store.setAmount(opts.db, s.data.lines, budget(), split.id, budget().amounts[split.id] || 0, null), 'Quarters are even again.');
                    s.split = null;
                    return;
                }
                case 'split-save': {
                    const split = /** @type {Split} */ (s.split);
                    const sid = split.id;
                    const draft = split.draft.slice();
                    s.split = null;
                    run(() => Store.setAmount(opts.db, s.data.lines, budget(), sid, budget().amounts[sid] || 0, draft), 'Quarter split saved.');
                    return;
                }
                case 'start': {
                    const year = Number(el.dataset.year);
                    const from = el.dataset.from ? s.data.budgets[Number(el.dataset.from)] : null;
                    run(() => Store.startYear(opts.db, s.data.lines, from, year),
                        from ? `FY${year} started from FY${from.year}. Changing it leaves FY${from.year} as it was.` : `FY${year} started.`)
                        .then(() => { s.year = year; draw(); });
                    return;
                }
                case 'retire': run(() => Store.removeLine(opts.db, s.data.lines, s.data.budgets, id), 'Line retired.'); return;
                case 'delete':
                    s.sel = null;
                    run(() => Store.removeLine(opts.db, s.data.lines, s.data.budgets, id), 'Line deleted.');
                    return;
                case 'restore': run(() => Store.restoreLine(opts.db, s.data.lines, id), 'Line brought back.'); return;
            }
            draw();
        });

        root.addEventListener('keydown', (/** @type {*} */ e) => {
            if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][data-act]')) {
                e.preventDefault();
                e.target.click();
            }
            if (e.key === 'Enter' && e.target.matches('input[data-field]')) e.target.blur();
        });

        root.addEventListener('input', (/** @type {*} */ e) => {
            if (e.target.dataset.field !== 'q' || !s.split) return;
            s.split.draft[Number(e.target.dataset.q)] = Core.parseMoney(e.target.value || '0');
            const box = e.target.closest('.budget-split');
            const year = budget().amounts[s.split.id] || 0;
            const sum = s.split.draft.reduce((/** @type {number} */ a, v) => a + (v || 0), 0);
            const ok = sum === year && s.split.draft.every((v) => v != null);
            box.classList.toggle('budget-split--bad', !ok);
            const status = box.querySelector('[data-split-status]');
            status.className = `budget-split__status budget-split__status--${ok ? 'ok' : 'bad'}`;
            status.textContent = ok ? `Adds up to ${Core.formatMoney(year)}.`
                : `Quarters add up to ${Core.formatMoney(sum)}, but the year is ${Core.formatMoney(year)}: ${Core.formatMoney(Math.abs(year - sum))} ${year > sum ? 'short' : 'over'}.`;
            box.querySelector('[data-act="split-save"]').disabled = !ok;
        });

        root.addEventListener('change', (/** @type {*} */ e) => {
            const t = e.target;
            if (t.dataset.act === 'show-retired') { s.showRetired = t.checked; draw(); return; }
            const line = s.sel && lineById(s.sel);
            if (!line) return;
            if (t.dataset.field === 'name' || t.dataset.field === 'number') {
                const number = t.dataset.field === 'number' ? Number(t.value) : line.number;
                const name = t.dataset.field === 'name' ? t.value : line.name;
                run(() => Store.saveLine(opts.db, s.data.lines, s.data.budgets, { id: line.id, number, name, parentId: line.parentId }));
            }
            if (t.dataset.field === 'amount') {
                const cents = Core.parseMoney(t.value);
                if (cents == null) { s.fieldError = 'Type an amount in dollars, like 1200 or 99.50.'; draw(); return; }
                const hadSplit = Array.isArray(budget().quarters[line.id]) && cents !== (budget().amounts[line.id] || 0);
                run(() => Store.setAmount(opts.db, s.data.lines, budget(), line.id, cents, hadSplit ? null : budget().quarters[line.id] || null),
                    hadSplit ? 'Amount saved. Its quarters are even again; set the split again if it should still be uneven.' : null);
            }
        });

        root.addEventListener('submit', (/** @type {*} */ e) => {
            if (e.target.dataset.form !== 'add') return;
            e.preventDefault();
            const form = new FormData(e.target);
            const number = Number(form.get('number'));
            const add = /** @type {Adding} */ (s.adding);
            run(async () => {
                if (!add.parentId && add.kind && Core.kindForNumber(number) !== add.kind) {
                    throw new Error(Core.errorWords('number-kind'));
                }
                // A line added to a section goes under its thousand (2800 under 2000), as on the treasurer's sheet.
                const thousand = s.data.lines.find((l) => !l.retired && l.number === Math.floor(number / 1000) * 1000 && l.number !== number);
                const parentId = add.parentId || (thousand ? thousand.id : null);
                const line = await Store.saveLine(opts.db, s.data.lines, s.data.budgets, { number, name: form.get('name'), parentId });
                s.adding = null;
                s.sel = line.id;
            }, 'Line added.');
        });

        load(null);
        return { reload: () => load(s.year) };
    }

    /** @type {*} */ (global).FinanceBudgetTab = { mount, fromTotals };
}(typeof window !== 'undefined' ? window : globalThis));
