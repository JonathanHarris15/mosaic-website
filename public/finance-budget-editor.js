// The Budget tab's editing mode (ADR 0089): the one place a budget is changed.
//
// It always works on a draft. A year nobody has published yet can have several;
// once it is published, editing it opens a draft of the changes, and the
// published budget stays in use until they are published. Two screens:
//   - edit: every line with its amount to type, whether members see the lines
//     under it, and a panel that renames, moves, splits or takes out a line;
//   - publish: what members will see and what will happen, before it does.
//
// Every rule is BudgetCore's or BudgetStore's (a line with money in it can't
// be taken out, for one); this file draws, dispatches, and shows the refusal.
// Each change is saved as it is made.
//
// Usage: FinanceBudgetEditor.open(element, { db, uid, books, id, screen,
//   actuals, projections, onClose }). `actuals` is what each bottom line has
//   spent or taken in this year, when known.

(function (global) {
    'use strict';

    const Core = /** @type {*} */ (global).BudgetCore;
    const Store = /** @type {*} */ (global).BudgetStore;
    const { esc, icon, money, chip, hiddenMark, totals, memberTable } = /** @type {*} */ (global).FinanceBudgetParts;

    /** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} BudgetLine */
    /** @typedef {{line: BudgetLine, children: TreeNode[], depth: number}} TreeNode */
    /** @typedef {{db: *, uid: ?string, books: *, id: string, screen?: 'edit'|'publish', actuals?: ?Record<string, number>, projections?: *, onClose: (result: {year: number, draftId?: string, notice?: string, published?: boolean}) => void}} Opts */

    const plain = (/** @type {number} */ cents) => (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100));
    const dollars = (/** @type {number} */ cents) => Core.formatMoney(Math.round(cents / 100) * 100);
    const count = (/** @type {number} */ n, /** @type {string} */ word) => `${n} ${word}${n === 1 ? '' : 's'}`;

    /** @param {HTMLElement} host @param {Opts} opts */
    function open(host, opts) {
        const { db, id: draftId } = opts;
        // A fresh element each time, so the last editor's listeners go with it.
        const root = document.createElement('div');
        host.replaceChildren(root);
        const books = opts.books;
        const year = books.drafts[draftId].year;
        /** The budget in use that this draft changes; null for a budget of its own. */
        const published = books.drafts[draftId].edits ? books.budgets[year] : null;
        const s = {
            screen: opts.screen || 'edit',
            /** @type {?string} the line whose panel is open */ sel: null,
            /** @type {?{parentId: ?string, kind: ?string}} */ adding: null,
            /** @type {?Array<?number>} quarter amounts being typed */ split: null,
            /** @type {?string} */ error: null,
            confirmDrop: false,
            busy: false,
            /** @type {'saved'|'saving'} */ state: 'saved',
            /** @type {Set<string>} */ folded: new Set(),
        };
        /** @type {Promise<*>} changes save one after another */
        let queue = Promise.resolve();

        const draft = () => books.drafts[draftId];
        /** @return {BudgetLine[]} */
        const lines = () => Core.draftLines(books.lines, draft());
        const lineById = (/** @type {string} */ id) => lines().find((l) => l.id === id);
        /** The year's other drafts, obsolete once this one is published. @return {Array<{name: string}>} */
        const siblings = () => (published ? [] : Object.values(books.drafts).filter((o) => o.year === year && !o.edits && o.id !== draftId));
        const isNew = (/** @type {string} */ id) => draft().added.some((/** @type {BudgetLine} */ l) => l.id === id);
        /** Taken out in this draft (a line retired long ago isn't). */
        const takenOut = () => books.lines.filter((/** @type {BudgetLine} */ l) => !l.retired && (draft().changes[l.id] || {}).retired);
        const longRetired = () => lines().filter((l) => l.retired && !takenOut().some((/** @type {BudgetLine} */ t) => t.id === l.id));
        const shown = (/** @type {BudgetLine} */ l, /** @type {Record<string, number>} */ sums) => !l.retired || (sums[l.id] || 0) > 0;

        // ── Columns to compare with ──────────────────────────────────────────

        /** The figure beside each amount: this year as it is in use, else the last budget before it. */
        function compare() {
            const last = Math.max(...Object.keys(books.budgets).map(Number).filter((y) => y < year));
            const b = published || books.budgets[last];
            return b ? { label: published ? 'In use now' : `FY${last} budget`, sums: Core.rollupFor(lines(), b) } : null;
        }
        /** What has happened so far (a published year), or the projection (a year being planned). */
        function guide() {
            if (published && opts.actuals) return { label: 'So far', sums: Core.rollup(lines(), opts.actuals) };
            const p = opts.projections;
            if (published || !p) return null;
            /** @type {Record<string, number>} */
            const leaves = {};
            for (const [id, l] of Object.entries(p.lines)) leaves[id] = /** @type {*} */ (l).projectedFullYear || 0;
            return { label: `FY${p.thisYear} projected`, sums: Core.rollup(lines(), leaves) };
        }

        // ── Drawing ──────────────────────────────────────────────────────────

        // A save that lands between pressing a button and letting go would swap
        // the button away and lose the click, so drawing waits for the release.
        let pressed = false;
        let waiting = false;
        root.addEventListener('pointerdown', () => {
            pressed = true;
            const release = () => setTimeout(() => {
                pressed = false;
                if (waiting) draw();
            });
            global.addEventListener('pointerup', release, { once: true });
            global.addEventListener('pointercancel', release, { once: true });
        });

        /** Redraw, keeping the box being typed in: its text, its cursor and the focus. */
        function draw() {
            waiting = pressed;
            if (pressed) return;
            const at = /** @type {*} */ (document.activeElement);
            const key = at && root.contains(at) && at.dataset ? at.dataset.key : null;
            const typed = key && at.tagName === 'INPUT' && at.type !== 'checkbox' ? { value: at.value, from: at.selectionStart, to: at.selectionEnd } : null;
            root.innerHTML = s.screen === 'publish' ? publishScreen() : editScreen();
            if (!key) return;
            const again = /** @type {*} */ (root.querySelector(`[data-key="${key}"]`));
            if (!again) return;
            if (typed) again.value = typed.value;
            again.focus({ preventScroll: true });
            if (typed) again.setSelectionRange(typed.from, typed.to);
        }

        const errorBox = () => (s.error ? `<div class="m-notice m-notice--error budget-edit__error" role="alert">${icon('error')}<span>${esc(s.error)}</span></div>` : '');

        function editScreen() {
            const d = draft();
            const t = Core.budgetTotals(lines(), d.amounts);
            return `<div class="budget-edit">
                <header class="budget-edit__bar">
                    <div class="budget-edit__title"><h2>${published ? `Editing FY${year}` : `FY${year} · ${esc(draft().name)}`}</h2>${chip('draft')}
                        <span class="budget-edit__saved" role="status" data-saved>${savedWords()}</span></div>
                    <div class="budget-edit__acts">
                        <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="drop">${icon('delete')}${published ? 'Discard changes' : 'Delete draft'}</button>
                        <button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="done">Done for now</button>
                        <button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="publish-step">${icon('publish')}${published ? 'Publish changes' : 'Publish'}</button></div>
                    ${s.sel || s.adding ? '' : errorBox()}
                </header>
                <p class="budget-hint">${published
                    ? `The FY${year} budget in use stays as it is until you publish these changes. A line with money in it can be renamed, moved or given another amount, but not taken out.`
                    : 'Only people who keep the books can see a draft. Nothing uses it until you publish it.'}</p>
                ${s.confirmDrop ? dropBox() : ''}
                ${totals(t)}
                <p class="budget-edit__eye">${icon('visibility')}<span>The switch on a line with others under it decides whether <b>members see those lines</b>, or only their sum.</span></p>
                <div class="budget-list">${Core.KINDS.map(section).join('')}</div>
                ${outList()}</div>`;
        }
        const savedWords = () => (s.state === 'saving' ? 'Saving…' : `${icon('check')}Saved`);

        function dropBox() {
            return `<div class="m-notice m-notice--warning" role="alertdialog" aria-label="${published ? 'Discard changes' : 'Delete draft'}">${icon('delete')}
                <span><b>${published ? `Discard these changes to FY${year}?` : `Delete this FY${year} draft?`}</b> ${published ? 'The budget in use stays as it is.' : 'Everything typed into it is lost.'} This can't be undone.</span>
                <button type="button" class="m-btn m-btn--danger-outline m-btn--sm" data-act="drop-yes">${published ? 'Discard' : 'Delete'}</button>
                <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="drop-no">Keep it</button></div>`;
        }

        /** @param {string} kind */
        function section(kind) {
            const d = draft();
            const sums = Core.rollupFor(lines(), d);
            const cmp = compare();
            const gd = guide();
            const title = Core.KIND_LABELS[kind];
            const total = Core.budgetTotals(lines(), d.amounts)[kind];
            /** @type {string[]} */
            const rows = [];
            /** @param {TreeNode} node */
            const walk = (node) => {
                if (!shown(node.line, sums)) return;
                rows.push(row(node, sums, cmp, gd));
                if (!s.folded.has(node.line.id)) node.children.forEach(walk);
                if (s.adding && s.adding.parentId === node.line.id) rows.push(addForm());
            };
            /** @type {TreeNode[]} */ (Core.buildTree(lines()).roots).filter((n) => n.line.kind === kind).forEach(walk);
            const head = rows.length ? `<div class="budget-colhead" aria-hidden="true"><span class="budget-colhead__fill"></span>
                ${gd ? `<span class="budget-proj">${gd.label}</span>` : ''}${cmp ? `<span class="budget-proj">${cmp.label}</span>` : ''}
                <span class="budget-edit__amt">FY${year} budget</span><span class="budget-edit__more"></span></div>` : '';
            const adding = s.adding && !s.adding.parentId && s.adding.kind === kind;
            return `<section class="m-section"><div class="budget-sechead"><h2 class="m-section__title">${title}</h2><span class="budget-sectotal">${money(total)}</span></div>
                <div class="m-card-list">${head}${rows.join('') || `<div class="budget-none">No ${title.toLowerCase()} lines yet.</div>`}
                ${adding ? addForm() : `<button type="button" class="budget-add" data-act="add" data-kind="${kind}">${icon('add')}Add a line to ${title}</button>`}</div></section>`;
        }

        /**
         * @param {TreeNode} node @param {Record<string, number>} sums
         * @param {?{label: string, sums: Record<string, number>}} cmp @param {?{label: string, sums: Record<string, number>}} gd
         */
        function row(node, sums, cmp, gd) {
            const l = node.line;
            const bottom = !node.children.length;
            const fold = s.folded.has(l.id);
            const sel = s.sel === l.id;
            const cell = (/** @type {?{sums: Record<string, number>}} */ c) => (c ? `<span class="budget-proj">${c.sums[l.id] ? esc(dollars(c.sums[l.id])) : '<span class="budget-proj__none">—</span>'}</span>` : '');
            const see = Core.membersSeeUnder(l, draft());
            const hid = Core.hiddenFromMembers(lines(), draft()).has(l.id);
            const name = `${l.number} ${esc(l.name)}`;
            return `<div class="m-row budget-row budget-row--edit${hid ? ' budget-row--hidden' : ''}${bottom ? '' : ' budget-row--parent'}${sel ? ' m-row--current' : ''}" style="--d:${node.depth}">
                ${bottom ? '<span class="budget-twist-sp"></span>' : `<button type="button" class="budget-twist" data-act="fold" data-id="${l.id}" aria-expanded="${!fold}" aria-label="${fold ? 'Open' : 'Fold'} ${esc(l.name)}">${icon(fold ? 'chevron_right' : 'expand_more')}</button>`}
                <span class="budget-num">${l.number}</span>
                <span class="m-row__main"><span class="m-row__title">${esc(l.name)}${isNew(l.id) ? '<span class="budget-tag">New</span>' : draft().changes[l.id] ? '<span class="budget-tag">Changed</span>' : ''}</span></span>
                ${hid ? hiddenMark : bottom ? '' : `<button type="button" class="budget-see" data-act="see" data-id="${l.id}" data-key="see-${l.id}" role="switch" aria-checked="${see}" aria-label="Members see the lines under ${name}">${icon(see ? 'visibility' : 'visibility_off')}<span>${see ? 'Members see these' : 'Sum only'}</span></button>`}
                ${cell(gd)}${cell(cmp)}
                ${bottom ? `<label class="budget-money-in budget-edit__amt"><span>$</span><input data-field="amount" data-id="${l.id}" data-key="amt-${l.id}" inputmode="decimal" aria-label="${name} budget" value="${plain(draft().amounts[l.id] || 0)}"/></label>`
                    : `<span class="budget-edit__amt budget-amt">${money(sums[l.id] || 0)}</span>`}
                <button type="button" class="m-icon-btn m-icon-btn--ghost budget-edit__more" data-act="pick" data-id="${l.id}" data-key="pick-${l.id}" aria-expanded="${sel}" aria-label="Change ${name}">${icon(sel ? 'close' : 'edit')}</button></div>
                ${sel ? panel(l, bottom) : ''}`;
        }

        /** Lines this one can sit under: its own section, not itself or a line under it. @param {BudgetLine} l */
        function places(l) {
            const under = new Set([l.id]);
            const all = /** @type {TreeNode[]} */ (Core.flatten(Core.buildTree(lines())));
            for (const n of all) if (n.line.parentId && under.has(n.line.parentId)) under.add(n.line.id);
            return all.filter((n) => n.line.kind === l.kind && !n.line.retired && !under.has(n.line.id));
        }

        /** @param {BudgetLine} l @param {boolean} bottom */
        function panel(l, bottom) {
            const opts2 = places(l).map((n) => `<option value="${n.line.id}"${n.line.id === l.parentId ? ' selected' : ''}>${'  '.repeat(n.depth)}${n.line.number} ${esc(n.line.name)}</option>`).join('');
            return `<div class="budget-edit__panel">${errorBox()}
                <form class="budget-edit__fields" data-form="line">
                    <label class="m-field"><span class="m-label">Number</span><input class="m-input" name="number" data-key="num-${l.id}" inputmode="numeric" value="${l.number}" required/></label>
                    <label class="m-field"><span class="m-label">Name</span><input class="m-input" name="name" data-key="name-${l.id}" value="${esc(l.name)}" required/></label>
                    <label class="m-field"><span class="m-label">Sits under</span><select class="m-select" name="parentId" data-key="parent-${l.id}"><option value="">Nothing, a top line</option>${opts2}</select></label>
                    <button type="submit" class="m-btn m-btn--secondary m-btn--sm">Save line</button></form>
                ${isNew(l.id) ? '' : '<p class="budget-hint">Its name, number and place change in every year once you publish. QuickBooks charges are matched by number.</p>'}
                ${bottom ? (s.split ? splitEditor(l) : quarters(l)) : ''}
                <div class="budget-acts">
                    <button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="add" data-id="${l.id}">${icon('add')}Add a line under this</button>
                    ${bottom && !s.split ? `<button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="split">${icon('view_week')}Split by quarter</button>` : ''}
                    <button type="button" class="m-btn m-btn--danger-outline m-btn--sm" data-act="remove" data-id="${l.id}">${icon('remove_circle')}Take this line out</button></div></div>`;
        }

        /** @param {number} q */
        function quarterLabel(q) {
            const r = Core.quarterRange(year, q, books.startMonth);
            const m = (/** @type {string} */ iso) => Core.MONTH_NAMES[Number(iso.split('-')[1]) - 1].slice(0, 3);
            return `Q${q} · ${m(r.start)}–${m(r.end)}`;
        }
        /** @param {BudgetLine} l */
        function quarters(l) {
            const own = Array.isArray(draft().quarters[l.id]);
            return `<div class="m-field"><span class="m-label">Quarters · ${own ? 'own split' : 'even, a quarter of the year'}</span><div class="budget-qread">
                ${[1, 2, 3, 4].map((quarter) => `<div><span>${quarterLabel(quarter)}</span><b>${Core.formatMoney(Core.lineBudget(draft(), l.id, { quarter }))}</b></div>`).join('')}</div></div>`;
        }

        /** @param {string} id */
        function splitCheck(id) {
            const split = /** @type {Array<?number>} */ (s.split);
            const all = draft().amounts[id] || 0;
            const sum = split.reduce((/** @type {number} */ a, v) => a + (v || 0), 0);
            const ok = sum === all && split.every((v) => v != null);
            return { ok, words: ok ? `Adds up to ${Core.formatMoney(all)}.`
                : `Quarters add up to ${Core.formatMoney(sum)}, but the year is ${Core.formatMoney(all)}: ${Core.formatMoney(Math.abs(all - sum))} ${all > sum ? 'short' : 'over'}.` };
        }
        /** @param {BudgetLine} l */
        function splitEditor(l) {
            const split = /** @type {Array<?number>} */ (s.split);
            const { ok, words } = splitCheck(l.id);
            return `<div class="budget-split${ok ? '' : ' budget-split--bad'}"><div class="budget-split__title">Split by quarter</div>
                <div class="budget-split__grid">${split.map((v, i) => `<label class="m-field"><span class="m-label">${quarterLabel(i + 1)}</span>
                    <span class="budget-money-in"><span>$</span><input data-field="q" data-q="${i}" data-key="q-${i}" inputmode="decimal" value="${v == null ? '' : plain(v)}"/></span></label>`).join('')}</div>
                <p class="budget-split__status budget-split__status--${ok ? 'ok' : 'bad'}" data-split-status>${words}</p>
                <div class="budget-split__acts"><button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="split-save" ${ok ? '' : 'disabled'}>Save split</button>
                    <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="split-even">Use even quarters</button>
                    <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="split-cancel">Cancel</button></div></div>`;
        }

        function addForm() {
            const a = /** @type {{parentId: ?string, kind: ?string}} */ (s.adding);
            const parent = a.parentId ? lineById(a.parentId) : null;
            return `<div class="budget-edit__panel">${errorBox()}<form class="budget-edit__fields" data-form="add">
                <label class="m-field"><span class="m-label">Number</span><input class="m-input" name="number" data-key="add-number" inputmode="numeric" required/></label>
                <label class="m-field"><span class="m-label">Name</span><input class="m-input" name="name" data-key="add-name" required/></label>
                <button type="submit" class="m-btn m-btn--primary m-btn--sm">Add line</button>
                <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="add-cancel">Cancel</button></form>
                <p class="budget-hint">${parent ? `Under ${parent.number} ${esc(parent.name)}.` : 'Spending is 1000–4999, the savings target 5000s, revenue 6000s. It goes under its thousand: 2800 under 2000.'}</p></div>`;
        }

        /** Lines taken out in this draft, and ones retired before it, to put back. */
        function outList() {
            const list = (/** @type {string} */ title, /** @type {BudgetLine[]} */ ls) => (ls.length ? `<details class="budget-out"${ls === out ? ' open' : ''}><summary>${title} (${ls.length})</summary>
                ${ls.map((l) => `<div class="budget-out__row"><span class="budget-num">${l.number}</span><span>${esc(l.name)}</span>
                    <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="restore" data-id="${l.id}">${icon('undo')}Put back</button></div>`).join('')}</details>` : '');
            const out = takenOut();
            return list('Taken out in this draft', out) + list('Retired in earlier years', longRetired());
        }

        // ── Publishing ───────────────────────────────────────────────────────

        function publishScreen() {
            const d = draft();
            const changed = books.lines.filter((/** @type {BudgetLine} */ l) => d.changes[l.id] && d.changes[l.id].retired == null).length;
            const back = books.lines.filter((/** @type {BudgetLine} */ l) => l.retired && (d.changes[l.id] || {}).retired === false).length;
            const out = takenOut().length;
            const does = [
                published ? `It replaces the FY${year} budget in use now.` : `It becomes the church's FY${year} budget: reports and elders use it.`,
                siblings().length ? `${siblings().length === 1 ? `The other FY${year} draft (${siblings().map((o) => esc(o.name)).join(', ')}) becomes` : `The ${siblings().length} other FY${year} drafts (${siblings().map((o) => esc(o.name)).join(', ')}) become`} obsolete. You can delete ${siblings().length === 1 ? 'it' : 'them'} next.` : '',
                published ? '' : `From then on, FY${year} can only be edited, not started over.`,
                d.added.length ? `${count(d.added.length, 'new line')} can be used from then on.` : '',
                changed ? `${count(changed, 'line')} renamed, renumbered or moved, in every year.` : '',
                back ? `${count(back, 'retired line')} brought back.` : '',
                out ? `${count(out, 'line')} taken out. ${out === 1 ? 'It stays' : 'They stay'} in past years, but new charges can't be put there.` : '',
            ].filter(Boolean);
            const view = Core.memberBudget(lines(), d);
            return `<div class="budget-edit">
                <header class="budget-edit__bar"><div class="budget-edit__title"><h2>Publish ${published ? `changes to ` : ''}FY${year}${published ? '' : ` · ${esc(draft().name)}`}</h2>${chip('draft')}</div>
                    <div class="budget-edit__acts"><button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="back">${icon('arrow_back')}Back to editing</button>
                        <button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="publish"${s.busy ? ' disabled' : ''}>${icon('publish')}${s.busy ? 'Publishing…' : `Publish FY${year}`}</button></div></header>
                ${errorBox()}
                <div class="m-card budget-does"><h3>When you publish</h3><ul>${does.map((w) => `<li>${w}</li>`).join('')}<li>Every member can read the version below on their Budget tab.</li></ul></div>
                <h3 class="budget-preview__title">${icon('visibility')}What members will see</h3>
                <div class="budget-preview">${totals(view.totals)}${memberTable(view) || '<div class="budget-none">No line has an amount yet.</div>'}</div></div>`;
        }

        // ── Doing ────────────────────────────────────────────────────────────

        /**
         * Save one change after the ones before it, then redraw from what was
         * stored. A refusal is shown, and leaves the draft as it was.
         * @param {() => Promise<*>} work answers the draft as stored
         * @param {() => void} [then] on success, before redrawing
         */
        function save(work, then) {
            s.state = 'saving';
            const box = root.querySelector('[data-saved]');
            if (box) box.innerHTML = savedWords();
            queue = queue.then(async () => {
                try {
                    books.drafts[draftId] = await work();
                    s.error = null;
                    if (then) then();
                } catch (err) {
                    s.error = /** @type {Error} */ (err).message;
                }
                s.state = 'saved';
                draw();
            });
            return queue;
        }
        const tidy = () => { s.sel = null; s.adding = null; s.split = null; s.error = null; s.confirmDrop = false; };

        async function leave() {
            await queue;
            // Opened to look and left alone: no draft to leave behind.
            if (published && !Store.draftChanged(draft(), published, books.lines)) await Store.deleteDraft(db, draftId);
            opts.onClose({ year, draftId: published ? undefined : draftId });
        }

        async function drop() {
            await queue;
            try {
                await Store.deleteDraft(db, draftId);
                opts.onClose({ year, notice: published ? `Changes discarded. FY${year} is as it was.` : `The FY${year} draft “${draft().name}” is deleted.` });
            } catch (err) {
                s.error = /** @type {Error} */ (err).message;
                draw();
            }
        }

        async function publish() {
            s.busy = true;
            draw();
            try {
                await queue;
                await Store.publishDraft(db, await Store.loadAll(db), draftId, opts.uid);
                opts.onClose({ year, published: !published, notice: `FY${year} is published. Members can read it on their Budget tab.` });
            } catch (err) {
                s.busy = false;
                s.error = /** @type {Error} */ (err).message;
                draw();
            }
        }

        root.addEventListener('click', (/** @type {*} */ e) => {
            const el = e.target.closest('[data-act]');
            if (!el) return;
            pressed = false;
            const id = el.dataset.id;
            switch (el.dataset.act) {
                case 'done': leave(); return;
                case 'drop': s.confirmDrop = true; break;
                case 'drop-no': s.confirmDrop = false; break;
                case 'drop-yes': drop(); return;
                case 'publish-step': tidy(); queue.then(() => { s.screen = 'publish'; draw(); global.scrollTo(0, 0); }); return;
                case 'back': s.screen = 'edit'; s.error = null; break;
                case 'publish': publish(); return;
                case 'fold': if (s.folded.has(id)) s.folded.delete(id); else s.folded.add(id); break;
                case 'pick': { const same = s.sel === id; tidy(); s.sel = same ? null : id; break; }
                case 'see': save(() => Store.setMembersSee(db, draftId, id, el.getAttribute('aria-checked') !== 'true')); return;
                case 'add':
                    tidy();
                    s.adding = { parentId: id || null, kind: el.dataset.kind || null };
                    if (id) s.folded.delete(id);
                    draw();
                    /** @type {*} */ (root.querySelector('[name="number"]')).focus();
                    return;
                case 'add-cancel': tidy(); break;
                case 'remove': save(() => Store.removeLine(db, books, draftId, id), tidy); return;
                case 'restore': save(() => Store.restoreLine(db, books, draftId, id), tidy); return;
                case 'split': s.split = [1, 2, 3, 4].map((quarter) => Core.lineBudget(draft(), s.sel, { quarter })); break;
                case 'split-cancel': s.split = null; break;
                case 'split-even':
                case 'split-save': {
                    const at = /** @type {string} */ (s.sel);
                    const parts = el.dataset.act === 'split-save' ? s.split : null;
                    save(() => Store.setAmount(db, books.lines, draftId, at, draft().amounts[at] || 0, parts), () => { s.split = null; });
                    return;
                }
                default: return;
            }
            draw();
        });

        root.addEventListener('keydown', (/** @type {*} */ e) => {
            if (e.key !== 'Enter' || e.target.dataset.field !== 'amount') return;
            // Enter goes down the column, as in a spreadsheet.
            e.preventDefault();
            const all = /** @type {HTMLInputElement[]} */ ([...root.querySelectorAll('input[data-field="amount"]')]);
            const next = all[all.indexOf(e.target) + (e.shiftKey ? -1 : 1)];
            if (next) { next.focus(); next.select(); } else e.target.blur();
        });

        root.addEventListener('input', (/** @type {*} */ e) => {
            if (e.target.dataset.field !== 'q' || !s.split || !s.sel) return;
            s.split[Number(e.target.dataset.q)] = Core.parseMoney(e.target.value || '0');
            const { ok, words } = splitCheck(s.sel);
            const box = e.target.closest('.budget-split');
            box.classList.toggle('budget-split--bad', !ok);
            const status = box.querySelector('[data-split-status]');
            status.className = `budget-split__status budget-split__status--${ok ? 'ok' : 'bad'}`;
            status.textContent = words;
            box.querySelector('[data-act="split-save"]').disabled = !ok;
        });

        root.addEventListener('change', (/** @type {*} */ e) => {
            if (e.target.dataset.field !== 'amount') return;
            const id = e.target.dataset.id;
            const cents = Core.parseMoney(e.target.value || '0');
            if (cents == null) {
                s.error = 'Type an amount in dollars, like 1200 or 99.50.';
                e.target.value = plain(draft().amounts[id] || 0);
                setTimeout(draw);
                return;
            }
            // A new amount makes an old split wrong, so its quarters go even.
            const had = draft().quarters[id];
            const keep = Array.isArray(had) && cents === (draft().amounts[id] || 0) ? had : null;
            if (s.sel === id) s.split = null;
            save(() => Store.setAmount(db, books.lines, draftId, id, cents, keep));
        });

        root.addEventListener('submit', (/** @type {*} */ e) => {
            e.preventDefault();
            const form = new FormData(e.target);
            const number = Number(form.get('number'));
            const name = form.get('name');
            /** @param {*} edit */
            const write = (edit) => Store.saveLine(db, books, draftId, edit).then((/** @type {*} */ r) => r.draft);
            if (e.target.dataset.form === 'line') {
                save(() => write({ id: s.sel, number, name, parentId: form.get('parentId') || null }), tidy);
                return;
            }
            const add = s.adding;
            if (!add) return;
            save(() => {
                if (!add.parentId && Core.kindForNumber(number) !== add.kind) throw new Error(Core.errorWords('number-kind'));
                // A line added to a section goes under its thousand (2800 under 2000), as on the treasurer's sheet.
                const thousand = lines().find((l) => !l.retired && l.number === Math.floor(number / 1000) * 1000 && l.number !== number);
                return write({ number, name, parentId: add.parentId || (thousand ? thousand.id : null) });
            }, tidy);
        });

        draw();
    }

    /** @type {*} */ (global).FinanceBudgetEditor = { open };
}(typeof window !== 'undefined' ? window : globalThis));
