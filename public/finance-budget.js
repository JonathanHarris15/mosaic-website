// The Budget tab of the Finance page (MOS-24, ADR 0089): the list of budgets
// and one of them to read. Nothing is changed here: "Edit budget" and "Create
// a budget" open the editing mode (finance-budget-editor.js).
//
// Every budget says whether it is published. Three audiences, three doors
// (ADR 0087):
//   - `finance.full` reads budgets and drafts through BudgetStore, and edits;
//   - `finance.reports` reads the budgets in use, from financeTotals;
//   - `finance.member_report` reads published budgets only, and of them only
//     the lines opened to members, from publishedBudgets.
//
// Every rule (what adds up, the year's dates) is BudgetCore's; this file only
// draws and dispatches.
//
// The projection (MOS-37): last year's actual and this year's projected full
// year, greyed beside each line's budget, from financeTotals. Advice only:
// nothing here ever puts a projection into a budget.
//
// Usage: FinanceBudgetTab.mount(element, { db, functions, canEdit, live, uid }).

(function (global) {
    'use strict';

    const Core = /** @type {*} */ (global).BudgetCore;
    const Store = /** @type {*} */ (global).BudgetStore;
    const Projection = /** @type {*} */ (global).ProjectionCore;
    const { esc, icon, money, loadError, spinner, shortDate, stampDate, chip, hiddenMark, totals, memberTable } = /** @type {*} */ (global).FinanceBudgetParts;

    // BudgetCore's shapes, restated (its typedefs live in its own scope).
    /** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} BudgetLine */
    /** @typedef {{year?: ?number, amounts: Record<string, number>, quarters: Record<string, number[]>, membersSee?: Record<string, boolean>, publishedAt?: ?string}} YearBudget */
    /** @typedef {YearBudget & {id: string, year: number, name: string, edits: boolean}} Draft */
    /** @typedef {'published'|'draft'|'unpublished'|'obsolete'} Status */
    /** @typedef {{year: number, draftId: ?string, name?: string, status: Status, changing?: boolean}} Choice a budget to pick */
    /** @typedef {{line: BudgetLine, children: TreeNode[], depth: number}} TreeNode */
    /** @typedef {{startMonth: number, lines: BudgetLine[], budgets: Record<number, YearBudget>, drafts: Record<string, Draft>, loadedYear?: ?number}} BudgetData */
    /** @typedef {{thisYear: number, lastYearActual: ?number, projectedFullYear: ?number, method: ?string, basis: *}} LineProjection */
    /** @typedef {{thisYear: number, lastYear: number, historyStart: ?string, lines: Record<string, LineProjection>}} Projections */

    function today() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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
        for (const y of reply.years) budgets[y] = { year: y, amounts: {}, quarters: {}, publishedAt: (reply.publishedAt || {})[y] };
        if (reply.year != null) {
            const b = budgets[reply.year] || (budgets[reply.year] = { year: reply.year, amounts: {}, quarters: {} });
            for (const l of reply.lines) {
                if (!Core.isBottom(lines, l.id)) continue;
                b.amounts[l.id] = l.budget;
                b.quarters[l.id] = l.quarters;
            }
        }
        return { startMonth: reply.startMonth, lines, budgets, drafts: {}, loadedYear: reply.year };
    }

    /**
     * The budgets to pick from.
     * @param {Choice[]} choices @param {(choice: Choice) => boolean} current
     */
    function picker(choices, current) {
        return `<div class="budget-years" role="group" aria-label="Budgets">${choices.map((c) => `<button type="button" class="budget-year budget-year--${c.status}" data-act="year" data-year="${c.year}" data-draft="${c.draftId || ''}" aria-pressed="${current(c)}">
            <b>FY${c.year}</b>${chip(c.status)}${c.name ? `<small>${esc(c.name)}</small>` : ''}${c.changing ? '<small>Changes waiting</small>' : ''}</button>`).join('')}</div>`;
    }

    /**
     * A member's Budget tab: published budgets, as far as they are open.
     * @param {HTMLElement} root @param {{functions?: *}} opts
     */
    function mountMember(root, opts) {
        /** @param {?number} year */
        async function load(year) {
            root.innerHTML = spinner;
            try {
                const { data } = await opts.functions.httpsCallable('publishedBudgets')(year != null ? { year } : {});
                root.innerHTML = !data.budget ? '<div class="m-empty"><p>No budget has been published yet.</p></div>'
                    : `<div class="budget-bar">${picker(data.years.map((/** @type {number} */ year) => ({ year, draftId: null, status: 'published' })), (c) => c.year === data.year)}
                        <span class="budget-bar__span">${shortDate(data.range.start)} – ${shortDate(data.range.end)} · published ${stampDate(data.publishedAt)}</span></div>
                        ${totals(data.budget.totals)}<div class="budget-list">${memberTable(data.budget)}</div>`;
            } catch (err) {
                console.warn(err);
                root.innerHTML = loadError(/** @type {*} */ (err));
            }
        }
        root.addEventListener('click', (/** @type {*} */ e) => {
            const el = e.target.closest('[data-act]');
            if (el) load(el.dataset.year ? Number(el.dataset.year) : null);
        });
        load(null);
    }

    /**
     * @typedef {{loading: boolean, error: ?Error, data: BudgetData, year: ?number, draftId: ?string, confirmDrop: boolean, sel: ?string,
     *   creating: boolean, createError: ?string, collapsed: Set<string>, notice: ?{text: string, bad?: boolean}, proj: ?Projections}} TabState
     */

    /**
     * @param {HTMLElement} host
     * @param {{db?: *, functions?: *, canEdit?: boolean, live?: boolean, uid?: ?string}} opts
     */
    function mount(host, opts) {
        const canEdit = !!opts.canEdit;
        if (!canEdit && !opts.live) { mountMember(host, opts); return; }
        // The view keeps its own element: the editing mode takes its place in
        // the tab while it is open, and its clicks never reach the view.
        const root = document.createElement('div');
        host.replaceChildren(root);
        /** @type {TabState} */
        const s = {
            // data is set by load() before draw() reads it (draw shows the spinner until then).
            loading: true, error: null, data: /** @type {*} */ (null), year: null, draftId: null, confirmDrop: false, sel: null,
            creating: false, createError: null, collapsed: new Set(), notice: null, proj: null,
        };
        /** @type {?{year: number, lines: Record<string, number>}} what each line has spent or taken in so far */
        let soFar = null;
        /** @param {*} reply financeTotals' answer */
        const keepSoFar = (reply) => {
            if (!reply || reply.year == null) return;
            /** @type {Record<string, number>} */
            const sums = {};
            for (const l of reply.lines || []) sums[l.id] = l.actual || 0;
            soFar = { year: reply.year, lines: sums };
        };
        /** The treasurer reads the books directly, so a year's actuals come on their own. @param {number} year */
        async function loadSoFar(year) {
            const call = opts.functions && opts.functions.httpsCallable('financeTotals');
            if (!call || hasSoFar(year) || !s.data.budgets[year]) return;
            try {
                const res = await call({ year });
                keepSoFar(res.data);
                if (s.year === year) draw();
            } catch (err) { console.warn(err); }
        }

        /** @param {?number} year @param {?string} [draftId] one of the year's drafts, not the budget in use */
        async function load(year, draftId) {
            s.loading = true;
            draw();
            try {
                const call = opts.functions && opts.functions.httpsCallable('financeTotals');
                if (canEdit) {
                    // The treasurer reads the books directly; the projection
                    // still comes from the server, and the tab works without it.
                    const [data, reply] = await Promise.all([
                        Store.loadAll(opts.db),
                        call ? call(year != null ? { year } : {}).catch((/** @type {*} */ err) => { console.warn(err); return null; }) : null,
                    ]);
                    s.data = data;
                    s.proj = reply ? reply.data.projections || null : null;
                    if (reply) keepSoFar(reply.data);
                    else console.warn('Budget projection unavailable: financeTotals failed.');
                } else {
                    const res = await call(year != null ? { year } : {});
                    s.data = fromTotals(res.data);
                    s.proj = res.data.projections || null;
                    keepSoFar(res.data);
                }
                const asked = year != null ? year : s.data.loadedYear;
                const years = Object.keys(s.data.budgets).map(Number);
                const draft = s.data.drafts[draftId || ''] || (years.length ? null : choices().map((c) => s.data.drafts[c.draftId || ''])[0]);
                s.draftId = draft ? draft.id : null;
                s.year = draft ? draft.year : Core.openingYear(years, today(), s.data.startMonth, asked);
                s.error = null;
            } catch (err) {
                s.error = /** @type {Error} */ (err);
            }
            s.loading = false;
            draw();
        }

        /** The draft of changes to a year's budget in use, when there is one. @param {number} year */
        const edits = (year) => Object.values(s.data.drafts).find((d) => d.edits && d.year === year);
        /** Every budget and draft, by year, the one in use first. @return {Choice[]} */
        function choices() {
            const inUse = Object.keys(s.data.budgets).map(Number).map((year) => /** @type {Choice} */ ({
                year, draftId: null, changing: !!edits(year), status: s.data.budgets[year].publishedAt ? 'published' : 'unpublished',
            }));
            const drafts = Object.values(s.data.drafts).filter((d) => !d.edits).map((d) => /** @type {Choice} */ ({
                year: d.year, draftId: d.id, name: d.name, status: Store.obsolete(d, s.data.budgets) ? 'obsolete' : 'draft',
            })).sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
            return inUse.concat(drafts).sort((a, b) => a.year - b.year);
        }
        /** The draft on screen; null for the budget in use. */
        const draftShown = () => (s.draftId && s.data.drafts[s.draftId]) || null;
        /** @return {YearBudget} */
        const budget = () => draftShown() || (s.year != null && s.data.budgets[s.year]) || { year: s.year, amounts: {}, quarters: {} };
        /** The lines as the budget on screen has them: a draft may add and move some. @return {BudgetLine[]} */
        const lines = () => (draftShown() ? Core.draftLines(s.data.lines, draftShown()) : s.data.lines);
        const lineById = (/** @type {string} */ id) => lines().find((l) => l.id === id);

        // ── Drawing ──────────────────────────────────────────────────────────

        function draw() {
            if (s.loading) { root.innerHTML = spinner; return; }
            if (s.error) { root.innerHTML = loadError(s.error); return; }
            if (s.creating) { root.innerHTML = createScreen(); return; }
            const notice = s.notice ? `<div class="m-notice m-notice--${s.notice.bad ? 'error' : 'info'}" role="status">${icon(s.notice.bad ? 'error' : 'check_circle')}<span>${esc(s.notice.text)}</span></div>` : '';
            if (s.year == null) { root.innerHTML = notice + emptyState(); return; }
            root.innerHTML = `${notice}<div class="budget-bar">${picker(choices(), (c) => c.year === s.year && c.draftId === s.draftId)}
                <span class="budget-bar__fill"></span>${canEdit ? `<button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="create">${icon('add')}Create a budget</button>` : ''}</div>
                ${statusStrip()}${overview()}<div class="budget-layout">
                <div class="budget-list">${Core.KINDS.map(section).join('')}${closingBalance()}</div>
                <aside class="budget-side fin-side fin-side--sheet${s.sel ? ' fin-side--open' : ''}" aria-label="Line details">${side()}</aside></div>`;
        }

        function emptyState() {
            return `<div class="m-empty"><p>${canEdit ? 'No budget yet.' : 'The treasurer hasn\'t set up a budget yet.'}</p>
                ${canEdit ? `<button type="button" class="m-btn m-btn--primary" data-act="create">${icon('add')}Create a budget</button>
                <p class="budget-hint">The month the church's year starts is set in <a href="#settings">Settings</a>.</p>` : ''}</div>`;
        }

        /** Which budget this is, whether it is published, who can see it, and what can be done with it. */
        function statusStrip() {
            const year = /** @type {number} */ (s.year);
            const b = budget();
            const draft = draftShown();
            const status = draft ? (Store.obsolete(draft, s.data.budgets) ? 'obsolete' : 'draft') : b.publishedAt ? 'published' : 'unpublished';
            const changes = !draft && edits(year);
            const range = Core.fyRange(year, s.data.startMonth);
            const words = {
                published: `Published${b.publishedAt ? ` ${stampDate(b.publishedAt)}` : ''}. Members can read it.`,
                draft: 'Only people who keep the books can see this. Nothing uses it until it is published.',
                obsolete: `FY${year} was published from another draft, so this one can't be. To change FY${year}, edit the published budget.`,
                unpublished: 'In use for reports, but never published: members can\'t see it.',
            }[status];
            const act = (/** @type {string} */ name, /** @type {string} */ ic, /** @type {string} */ label, primary = false) => `<button type="button" class="m-btn m-btn--${primary ? 'primary' : 'secondary'} m-btn--sm" data-act="${name}">${icon(ic)}${label}</button>`;
            const acts = !canEdit ? '' : status === 'obsolete' ? act('published', 'arrow_back', 'Published budget')
                + (s.confirmDrop ? `<button type="button" class="m-btn m-btn--danger-outline m-btn--sm" data-act="drop-yes">Delete for good</button><button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="drop-no">Keep it</button>` : act('drop', 'delete', 'Delete draft'))
                : act('edit', 'edit', changes || status === 'draft' ? 'Continue editing' : 'Edit budget')
                + (changes ? act('publish', 'publish', 'Publish changes', true) : status === 'published' ? '' : act('publish', 'publish', 'Publish', true));
            return `<div class="budget-status budget-status--${status}"><div class="budget-status__what"><h2>FY${year}${draft ? ` · ${esc(draft.name)}` : ''}</h2>${chip(status)}
                <span class="budget-bar__span">${shortDate(range.start)} – ${shortDate(range.end)}</span></div>
                <p>${words}${changes ? ' <b>Changes to it are waiting to be published.</b>' : ''}</p>
                <div class="budget-status__acts">${acts}</div></div>`;
        }

        function createScreen() {
            // A published year can only be edited; one with drafts can have more.
            const taken = Object.keys(s.data.budgets).map(Number);
            const drafted = Object.values(s.data.drafts).map((d) => d.year);
            const now = Core.periodOf(today(), s.data.startMonth).year;
            /** @type {number[]} */
            const open = [];
            for (let y = now - 2; y <= Math.max(now, ...taken, ...drafted) + 1; y++) if (!taken.includes(y)) open.push(y);
            const pick = open.find((y) => y > now) || open[open.length - 1];
            const copies = Object.keys(s.data.budgets).map(Number).sort((a, b) => b - a);
            return `<form class="m-card budget-create" data-form="create"><h2>Create a budget</h2>
                <p class="budget-hint">It starts as a draft. Only people who keep the books see it until you publish it.</p>
                <label class="m-field"><span class="m-label">Financial year</span><select class="m-select" name="year">${open.map((y) => {
                    const r = Core.fyRange(y, s.data.startMonth);
                    return `<option value="${y}"${y === pick ? ' selected' : ''}>FY${y} · ${shortDate(r.start)} – ${shortDate(r.end)}</option>`;
                }).join('')}</select></label>
                <label class="m-field"><span class="m-label">Name</span><input class="m-input" name="name" maxlength="40" value="Draft ${Object.values(s.data.drafts).filter((d) => !d.edits).length + 1}" required/></label>
                <p class="budget-hint">A year can have several drafts. Once one is published, the rest are obsolete.</p>
                <fieldset class="budget-create__from"><legend class="m-label">Start from</legend>
                    ${copies.map((y, i) => `<label class="budget-create__choice"><input type="radio" name="from" value="${y}"${i ? '' : ' checked'}/><span><b>A copy of FY${y}</b>
                        <small>Its amounts, quarter splits and what members see. Changing the copy leaves FY${y} alone.</small></span></label>`).join('')}
                    <label class="budget-create__choice"><input type="radio" name="from" value=""${copies.length ? '' : ' checked'}/><span><b>An empty budget</b>
                        <small>The church's budget lines, every amount at $0.</small></span></label></fieldset>
                ${s.createError ? `<div class="m-notice m-notice--error" role="alert">${icon('error')}<span>${esc(s.createError)}</span></div>` : ''}
                <div class="budget-create__acts"><button type="submit" class="m-btn m-btn--primary">Create draft</button>
                    <button type="button" class="m-btn m-btn--quiet" data-act="create-cancel">Cancel</button></div></form>`;
        }

        /** @param {string} kind @return {TreeNode[]} */
        function visibleRows(kind) {
            const sums = Core.rollupFor(lines(), budget());
            /** @type {TreeNode[]} */
            const rows = [];
            /** A retired line shows in the years it had a budget. @param {TreeNode} node */
            const walk = (node) => {
                if (node.line.retired && !(sums[node.line.id] > 0)) return;
                rows.push(node);
                if (!s.collapsed.has(node.line.id)) node.children.forEach(walk);
            };
            Core.buildTree(lines()).roots.filter((/** @type {TreeNode} */ n) => n.line.kind === kind).forEach(walk);
            return rows;
        }

        /** @param {string} kind */
        function section(kind) {
            const b = budget();
            const sums = Core.rollupFor(lines(), b);
            const total = Core.budgetTotals(lines(), b.amounts)[kind];
            const rows = visibleRows(kind);
            const proj = showProjections();
            const title = Core.KIND_LABELS[kind];
            const hidden = Core.hiddenFromMembers(lines(), b);
            const inner = rows.map((node) => {
                const l = node.line;
                const bottom = !node.children.length;
                const folded = s.collapsed.has(l.id);
                const twist = bottom ? '<span class="budget-twist-sp"></span>'
                    : `<button type="button" class="budget-twist" data-act="fold" data-id="${l.id}" aria-expanded="${!folded}" aria-label="${folded ? 'Open' : 'Fold'} ${esc(l.name)}">${icon(folded ? 'chevron_right' : 'expand_more')}</button>`;
                const hid = canEdit && hidden.has(l.id);
                const closed = canEdit && !bottom && !hid && !Core.membersSeeUnder(l, b) ? `<span class="m-row__sub budget-closed">${icon('visibility_off')}Members see only the sum</span>` : '';
                return `<div class="m-row m-row--interactive budget-row${bottom ? '' : ' budget-row--parent'}${l.retired ? ' budget-row--retired' : ''}${s.sel === l.id ? ' m-row--current' : ''}"
                        style="--d:${node.depth}" role="button" tabindex="0" data-act="pick" data-id="${l.id}" aria-pressed="${s.sel === l.id}">
                    ${twist}<span class="budget-num">${l.number}</span>
                    <span class="m-row__main"><span class="m-row__title">${esc(l.name)}</span>${l.retired ? '<span class="m-row__sub">Retired</span>' : ''}${closed}</span>${hid ? hiddenMark : ''}
                    ${proj ? projCells(l) : ''}${usedCell(l, sums[l.id] || 0)}<span class="budget-amt">${money(sums[l.id] || 0)}</span></div>`;
            }).join('');
            return `<section class="m-section"><div class="budget-sechead"><h2 class="m-section__title">${title}</h2>
                <span class="budget-sectotal">${money(total)}</span></div><div class="m-card-list">${rows.length ? colHead(kind) + inner : `<div class="budget-none">No ${title.toLowerCase()} lines yet.</div>`}</div></section>`;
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
        const hasSoFar = (year = s.year) => !!soFar && soFar.year === year;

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
            const budgeted = Core.rollupFor(lines(), budget())[l.id] || 0;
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

        const yearTotals = () => Core.budgetTotals(lines(), budget().amounts || {});
        const GRAPH = ['--graph-1', '--graph-2', '--graph-3', '--graph-4', '--graph-5', '--graph-6'];

        // The year at a glance (from the prototype's layout C): three totals,
        // then where spending goes, one coloured part per top spending line.
        function overview() {
            const t = yearTotals();
            const cards = totals(t);
            const sums = Core.rollupFor(lines(), budget());
            /** @type {BudgetLine[]} */
            const tops = /** @type {TreeNode[]} */ (Core.buildTree(lines()).roots)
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
            const line = s.sel && lineById(s.sel);
            if (!line) return `<p class="budget-hint">Pick a line to see its quarters${s.proj ? ' and what it usually costs' : ''}.</p>`;
            // On a phone the panel is a sheet, closed from its bar.
            return `<div class="fin-side__bar"><b>Budget line</b><button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="close">${icon('close')}Close</button></div>
                <div class="m-card budget-panel">${panel(line)}</div>`;
        }

        /** @param {number} q */
        function quarterLabel(q) {
            const r = Core.quarterRange(s.year, q, s.data.startMonth);
            const m = (/** @type {string} */ iso) => Core.MONTH_NAMES[Number(iso.split('-')[1]) - 1].slice(0, 3);
            return `Q${q} · ${m(r.start)}–${m(r.end)}`;
        }

        /** @param {BudgetLine} l */
        function panel(l) {
            const bottom = Core.isBottom(lines(), l.id);
            const count = lines().filter((x) => !x.retired && Core.isBottom(lines(), x.id) && isUnder(x, l.id)).length;
            return `<div class="budget-panel__head"><div><div class="budget-panel__kicker">${Core.KIND_LABELS[l.kind]} line${l.retired ? ' · retired' : ''}</div>
                <h3 class="budget-panel__title">${l.number} ${esc(l.name)}</h3></div>
                <button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="close" aria-label="Close">${icon('close')}</button></div>
                <div class="budget-computed">FY${s.year} budget <b>${Core.formatMoney(Core.rollupFor(lines(), budget())[l.id] || 0)}</b>${bottom ? '' : `, the sum of ${count} line${count === 1 ? '' : 's'} under it`}</div>
                ${showProjections() ? guide(l) : ''}${quarters(l, bottom)}`;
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
            const qs = [1, 2, 3, 4].map((quarter) => Core.rollupFor(lines(), b, { quarter })[l.id] || 0);
            const how = own ? 'own split' : bottom ? 'even, a quarter of the year' : 'sum of the lines under it';
            return `<div class="m-field"><span class="m-label">Quarters · ${how}</span><div class="budget-qread">
                ${qs.map((v, i) => `<div title="${quarterLabel(i + 1)}"><span>Q${i + 1}</span><b>${Core.formatMoney(v)}</b></div>`).join('')}</div></div>`;
        }

        // ── Doing ────────────────────────────────────────────────────────────

        /**
         * Open the editing mode: on a new draft, on the draft on screen, or on
         * the changes to the budget in use, started when there are none.
         * @param {number} year @param {'edit'|'publish'} screen @param {{from: ?number, name: string}} [fresh] when creating a budget
         */
        async function edit(year, screen, fresh) {
            const books = await Store.loadAll(opts.db);
            let draft = s.draftId ? books.drafts[s.draftId] : Object.values(books.drafts).find((/** @type {Draft} */ d) => d.edits && d.year === year);
            if (fresh) draft = await Store.createDraft(opts.db, books.lines, year, fresh.from == null ? null : books.budgets[fresh.from], fresh.name);
            else if (s.draftId && !draft) throw new Error('Someone deleted or published this draft.');
            else if (!draft) draft = await Store.startEdits(opts.db, books.lines, books.budgets[year]);
            books.drafts[draft.id] = draft;
            await loadSoFar(year);
            /** @type {Record<string, number>} */
            const spent = {};
            if (soFar && hasSoFar(year)) for (const [id, cents] of Object.entries(soFar.lines)) if (Core.isBottom(books.lines, id)) spent[id] = cents;
            Object.assign(s, { creating: false, createError: null, notice: null, sel: null });
            const box = document.createElement('div');
            host.replaceChildren(box);
            /** @type {*} */ (global).FinanceBudgetEditor.open(box, {
                db: opts.db, uid: opts.uid || null, books, id: draft.id, screen, projections: s.proj,
                actuals: hasSoFar(year) ? spent : null,
                onClose: (/** @type {{year: number, draftId?: string, notice?: string, published?: boolean}} */ done) => {
                    s.notice = done.notice ? { text: done.notice } : null;
                    soFar = null;
                    host.replaceChildren(root);
                    const shown = load(done.year, done.draftId);
                    global.scrollTo(0, 0);
                    if (done.published) shown.then(() => offerCleanup(done.year));
                },
            });
            global.scrollTo(0, 0);
        }
        /**
         * Right after a year is published: a popup to delete the drafts it made
         * obsolete. Closing it any other way keeps them all.
         * @param {number} year
         */
        function offerCleanup(year) {
            const left = Object.values(s.data.drafts).filter((d) => d.year === year && Store.obsolete(d, s.data.budgets));
            if (s.error || !left.length) return;
            const one = left.length === 1;
            const box = document.createElement('dialog');
            box.className = 'm-card budget-popup';
            box.setAttribute('aria-labelledby', 'budget-popup-title');
            box.innerHTML = `<form method="dialog"><h2 class="m-section__title" id="budget-popup-title">FY${year} is published</h2>
                <p>${one ? 'Another draft' : `${left.length} other drafts`} for FY${year} can't be published any more. Delete ${one ? 'it' : 'them'}?</p>
                <div class="budget-popup__list">${left.map((d) => `<label class="budget-create__choice"><input type="checkbox" name="draft" value="${esc(d.id)}" checked/><span><b>${esc(d.name)}</b></span></label>`).join('')}</div>
                <p class="budget-hint">Deleting can't be undone.</p>
                <div class="budget-create__acts"><button type="submit" value="keep" class="m-btn m-btn--secondary" autofocus>Keep ${one ? 'it' : 'all'}</button>
                    <button type="submit" value="delete" class="m-btn m-btn--danger-outline"></button></div></form>`;
            const ticked = () => [.../** @type {NodeListOf<HTMLInputElement>} */ (box.querySelectorAll('input:checked'))].map((i) => i.value);
            const button = /** @type {HTMLButtonElement} */ (box.querySelector('[value="delete"]'));
            const count = () => {
                const n = ticked().length;
                button.disabled = !n;
                button.textContent = n ? `Delete ${n} draft${n === 1 ? '' : 's'}` : 'Delete';
            };
            count();
            box.addEventListener('change', count);
            box.addEventListener('close', () => {
                const ids = box.returnValue === 'delete' ? ticked() : [];
                box.remove();
                if (!ids.length) return;
                orSay(Promise.all(ids.map((id) => Store.deleteDraft(opts.db, id))).then(() => {
                    s.notice = { text: `FY${year} is published, and ${ids.length} other draft${ids.length === 1 ? ' is' : 's are'} deleted.` };
                    return load(year);
                }));
            });
            document.body.append(box);
            box.showModal();
        }
        /** @param {Promise<void>} opening */
        const orSay = (opening) => opening.catch((err) => {
            console.warn(err);
            if (s.creating) s.createError = err.message;
            else s.notice = { bad: true, text: `That didn't work. ${err.message}` };
            draw();
        });

        root.addEventListener('click', (/** @type {*} */ e) => {
            const el = e.target.closest('[data-act]');
            if (!el) return;
            const id = el.dataset.id;
            s.notice = null;
            switch (el.dataset.act) {
                case 'retry': load(s.year, s.draftId); return;
                case 'year':
                    s.sel = null;
                    s.year = Number(el.dataset.year);
                    s.draftId = el.dataset.draft || null;
                    s.confirmDrop = false;
                    if (!canEdit) { load(s.year); return; }
                    loadSoFar(s.year);
                    break;
                case 'fold': if (s.collapsed.has(id)) s.collapsed.delete(id); else s.collapsed.add(id); break;
                case 'pick': s.sel = id; break;
                case 'close': s.sel = null; break;
                case 'published': s.draftId = null; s.sel = null; loadSoFar(/** @type {number} */ (s.year)); break;
                case 'drop': s.confirmDrop = true; break;
                case 'drop-no': s.confirmDrop = false; break;
                case 'drop-yes':
                    s.confirmDrop = false;
                    orSay(Store.deleteDraft(opts.db, s.draftId).then(() => load(s.year)));
                    return;
                case 'create': s.creating = true; s.createError = null; break;
                case 'create-cancel': s.creating = false; break;
                case 'edit':
                case 'publish': orSay(edit(/** @type {number} */ (s.year), el.dataset.act)); return;
                default: return;
            }
            draw();
        });

        root.addEventListener('keydown', (/** @type {*} */ e) => {
            if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][data-act]')) {
                e.preventDefault();
                e.target.click();
            }
        });

        root.addEventListener('submit', (/** @type {*} */ e) => {
            e.preventDefault();
            const form = new FormData(e.target);
            orSay(edit(Number(form.get('year')), 'edit', { from: form.get('from') ? Number(form.get('from')) : null, name: String(form.get('name')) }));
        });

        load(null);
    }

    /** @type {*} */ (global).FinanceBudgetTab = { mount };
}(typeof window !== 'undefined' ? window : globalThis));
