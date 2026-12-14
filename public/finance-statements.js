// The Statements tab of the Finance page (MOS-34).
//
// The Givers tab's shape: the list on the left, a side card on the right.
// The list is every giver with a gift in the picked calendar year, each with
// how many gifts, the total, and where its statement stands: not made yet,
// made, or needing a corrected one because a gift changed since. The side
// card shows a picked giver's letter as it will print, with Download and
// Make. With nothing picked, it shows the letter as it will print for the
// first giver. Edit letter opens the words and the logo beside that preview,
// with buttons that put in each field (shown as [Giver's name], saved as
// {name}). The church's name and address are Church details in Settings.
//
// Only `finance.full` opens this tab (finance-tabs.js). Who gets a statement
// and the letter are StatementCore's; making the PDFs, the zip and the logo
// go through the financeStatements function (StatementStore.call).
//
// Usage: FinanceStatementsTab.mount(element, { db, functions, uid }).

(function (global) {
    'use strict';

    const Core = /** @type {*} */ (global).StatementCore;
    const Store = /** @type {*} */ (global).StatementStore;

    const LOGO_PATH = 'finance/statements/letterhead';
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    /** @param {*} s @return {string} */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c]);
    }
    const icon = (/** @type {string} */ name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
    const plural = (/** @type {number} */ n, /** @type {string} */ word) => `${n} ${word}${n === 1 ? '' : 's'}`;

    /** @param {*} stamp a Firestore Timestamp, Date or nothing @return {string} "Jan 12" */
    function madeOn(stamp) {
        const d = stamp && typeof stamp.toDate === 'function' ? stamp.toDate() : stamp instanceof Date ? stamp : null;
        return d ? `${MONTHS[d.getMonth()]} ${d.getDate()}` : '';
    }

    /** Statements are made in January for the year before. @param {Date} now */
    function openingYear(now) {
        return now.getMonth() <= 2 ? now.getFullYear() - 1 : now.getFullYear();
    }

    /**
     * @param {HTMLElement} root
     * @param {{db: *, functions: *, uid?: ?string, now?: Date}} opts
     */
    function mount(root, opts) {
        const now = opts.now || new Date();
        const s = {
            year: openingYear(now),
            loading: true,
            /** @type {?Error} */ error: null,
            /** @type {*} */ data: null,
            query: '',
            /** @type {'all'|'new'|'correct'} */ show: 'all',
            /** @type {?string} */ sel: null,
            /** @type {?{body: string}} */ draft: null,
            editing: false,
            /** @type {?string} */ logoUrl: null,
            /** @type {?{text: string, bad?: boolean}} */ notice: null,
            /** @type {?string} */ busy: null,
        };

        async function load() {
            s.loading = true;
            draw();
            try {
                // Unsaved words in the letter survive a reload (a new logo,
                // another year); everything else is read fresh.
                const unsaved = s.data && dirty() ? s.draft : null;
                s.data = await Store.loadYear(opts.db, s.year);
                const t = s.data.template;
                s.draft = unsaved || { body: t.body };
                s.error = null;
                loadLogo();
            } catch (err) {
                s.error = /** @type {Error} */ (err);
            }
            s.loading = false;
            draw();
        }

        async function loadLogo() {
            if (s.logoUrl) { URL.revokeObjectURL(s.logoUrl); s.logoUrl = null; }
            if (!s.data.template.logo) return;
            try {
                s.logoUrl = URL.createObjectURL(await Store.fileBlob(LOGO_PATH));
                draw();
            } catch (e) { /* the preview goes without it */ }
        }

        const entry = (/** @type {?string} */ id) => (s.data.list.find((/** @type {*} */ x) => x.giverId === id) || null);
        const template = () => Object.assign({}, s.data.template, s.draft);
        const dirty = () => !!s.draft && s.draft.body !== s.data.template.body;

        // ── Drawing ──────────────────────────────────────────────────────────

        function draw() {
            if (s.loading) {
                root.innerHTML = '<div class="m-loading"><span class="m-spinner"></span></div>';
                return;
            }
            if (s.error) {
                root.innerHTML = `<div class="m-notice m-notice--error"><span>Statements couldn't be loaded. Check your connection.</span>
                    <button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="retry">Try again</button></div>`;
                return;
            }
            const focused = /** @type {*} */ (document.activeElement);
            const keep = focused && root.contains(focused) && focused.dataset && focused.dataset.keep
                ? { key: focused.dataset.keep, at: focused.selectionStart, end: focused.selectionEnd, scroll: focused.scrollTop } : null;
            const notice = s.notice ? `<div class="m-notice${s.notice.bad ? ' m-notice--error' : ''}" role="status">${esc(s.notice.text)}</div>` : '';
            root.innerHTML = s.editing
                ? notice + `<div class="stm-edit">${editorCard()}<aside class="stm-edit__preview" aria-label="Preview">${previewCard(true)}</aside></div>`
                : notice + bar() + summary() + `<div class="stm-layout${s.sel ? ' stm-layout--picked' : ''}">
                <div class="stm-list">${list()}</div>
                <aside class="stm-side fin-side${s.sel ? ' fin-side--open' : ''}" aria-label="${s.sel ? 'Statement' : 'The letter'}">${s.sel ? giverCard() : previewCard(false)}</aside></div>`;
            if (keep) {
                const el = /** @type {*} */ (root.querySelector(`[data-keep="${keep.key}"]`));
                if (el) { el.focus(); if (keep.at != null) el.setSelectionRange(keep.at, keep.end); el.scrollTop = keep.scroll; }
            }
        }

        function bar() {
            const c = Core.counts(s.data.list);
            const years = [now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2];
            if (years.indexOf(s.year) === -1) years.push(s.year);
            const chip = (/** @type {string} */ show, /** @type {string} */ label, /** @type {number} */ n, /** @type {string} */ sym) =>
                `<button type="button" class="stm-chip" data-act="show" data-show="${show}" aria-pressed="${s.show === show}">${icon(sym)}${label}<b>${n}</b></button>`;
            const made = c.made + c.correct + c.gone > 0;
            const makeLabel = !made ? `Make ${plural(s.data.models.length, 'statement')}` : 'Make all again';
            return `<div class="stm-bar">
                <label class="stm-year"><span class="m-label">Year</span>
                    <select class="m-select" data-act="year">${years.sort((a, b) => b - a).map((y) => `<option value="${y}" ${y === s.year ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
                <span class="m-search stm-search">${icon('search')}
                    <input type="search" placeholder="Search givers" aria-label="Search givers" data-field="query" data-keep="query" value="${esc(s.query)}"/></span>
                ${chip('new', 'Not made', c.new, 'draft')}
                ${chip('correct', 'Needs a correction', c.correct + c.gone, 'error')}
                <span class="stm-bar__fill"></span>
                <button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="zip" ${!made || s.busy ? 'disabled' : ''}>${icon('download')}Download all (.zip)</button>
                <button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="make-all" ${!s.data.models.length || s.busy ? 'disabled' : ''}>${icon(s.busy === 'make-all' ? 'hourglass_top' : 'description')}${s.busy === 'make-all' ? 'Making…' : makeLabel}</button>
            </div>`;
        }

        function summary() {
            const c = Core.counts(s.data.list);
            const total = s.data.models.reduce((/** @type {number} */ n, /** @type {*} */ m) => n + m.totalCents, 0);
            if (!s.data.models.length && !c.total) return '';
            const parts = [`<b>${plural(s.data.models.length, 'giver')}</b> gave ${Core.money(total)} in ${s.year}.`];
            if (c.made + c.correct) parts.push(`${c.made + c.correct} statement${c.made + c.correct === 1 ? '' : 's'} made.`);
            if (c.correct + c.gone) parts.push(`<span class="stm-warn">${plural(c.correct + c.gone, 'giver')} need${c.correct + c.gone === 1 ? 's' : ''} a corrected statement.</span>`);
            if (c.new && c.made + c.correct) parts.push(`${c.new} not made yet.`);
            return `<p class="stm-summary">${parts.join(' ')}</p>`;
        }

        /** @param {string} state @param {*} rec */
        function stateBadge(state, rec) {
            if (state === 'made') return `<span class="stm-state stm-state--made">${icon('check_circle')}Made ${esc(madeOn(rec && rec.generatedAt))}</span>`;
            if (state === 'correct') return `<span class="stm-state stm-state--fix">${icon('error')}Gifts changed</span>`;
            if (state === 'gone') return `<span class="stm-state stm-state--fix">${icon('error')}No gifts now</span>`;
            return `<span class="stm-state">${icon('draft')}Not made</span>`;
        }

        function list() {
            if (!s.data.list.length) {
                return `<div class="m-empty"><span class="material-symbols-outlined">description</span>
                    <p>No one has a gift in ${s.year} yet. Statements list gifts from a known giver; anonymous cash and registrations are never on one.</p></div>`;
            }
            const q = s.query.trim().toLowerCase();
            const rows = s.data.list.filter((/** @type {*} */ x) => (!q || x.name.toLowerCase().indexOf(q) !== -1)
                && (s.show === 'all' || (s.show === 'new' ? x.state === 'new' : x.state === 'correct' || x.state === 'gone')));
            if (!rows.length) return `<div class="stm-none">${q ? 'No giver matches that search.' : s.show === 'new' ? 'Every statement is made.' : 'Nothing needs a correction.'}</div>`;
            const head = `<div class="stm-head"><span>Giver</span><span>Statement</span><span>Given in ${s.year}</span></div>`;
            return head + `<div class="m-card-list">${rows.map((/** @type {*} */ x) => `<div class="m-row m-row--interactive stm-row${s.sel === x.giverId ? ' m-row--current' : ''}" role="button" tabindex="0" data-act="pick" data-id="${esc(x.giverId)}" aria-pressed="${s.sel === x.giverId}">
                    <span class="m-row__main"><span class="m-row__title">${esc(x.name)}</span>
                    <span class="m-row__sub">${x.gifts ? plural(x.gifts, 'gift') : 'No gifts this year'}</span></span>
                    ${stateBadge(x.state, x.record)}
                    <span class="stm-money">${Core.money(x.totalCents)}</span></div>`).join('')}</div>`;
        }

        /**
         * The letter as it prints, drawn from the same blocks as the PDF.
         * @param {*} statement
         */
        function paper(statement) {
            const blocks = Core.letter(template(), statement, { fundNames: s.data.fundNames, today: todayString() });
            const body = blocks.map((/** @type {*} */ b) => {
                if (b.kind === 'text') return `<p>${b.lines.map(esc).join('<br>')}</p>`;
                return `<table class="stm-paper__gifts"><tbody>${b.rows.map((/** @type {*} */ r) => `<tr><td>${esc(r.date)}</td><td class="stm-num">${esc(r.amount)}</td>${b.showFund ? `<td>${esc(r.fund)}</td>` : ''}</tr>`).join('')}
                    <tr class="stm-paper__total"><td>Total</td><td class="stm-num">${esc(b.total)}</td>${b.showFund ? '<td></td>' : ''}</tr></tbody></table>`;
            }).join('');
            const logo = s.logoUrl ? `<img class="stm-paper__logo" src="${esc(s.logoUrl)}" alt="">` : '';
            return `<div class="stm-paper" aria-label="Statement preview">${logo}${body}</div>`;
        }

        function todayString() {
            const p = (/** @type {number} */ n) => String(n).padStart(2, '0');
            return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
        }

        function giverCard() {
            const x = entry(s.sel);
            if (!x) return previewCard(false);
            const made = x.state === 'made';
            const actions = [];
            if (x.state === 'correct' || x.state === 'new') {
                actions.push(`<button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="make-one" ${s.busy ? 'disabled' : ''}>${icon('description')}${x.state === 'correct' ? 'Make corrected statement' : 'Make this statement'}</button>`);
            }
            if (x.record && x.state !== 'gone') {
                actions.push(`<button type="button" class="m-btn m-btn--${made ? 'primary' : 'secondary'} m-btn--sm" data-act="download" ${s.busy ? 'disabled' : ''}>${icon('download')}Download${made ? '' : ' the old one'}</button>`);
            }
            if (x.statement) actions.push(`<button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="pdf" ${s.busy ? 'disabled' : ''}>${icon('picture_as_pdf')}Open as PDF</button>`);
            const why = x.state === 'correct'
                ? `<div class="stm-fix">${icon('error')}<div><b>Needs a corrected statement.</b> A gift was added, changed or removed after ${esc(madeOn(x.record.generatedAt)) || 'it was made'}. The one already made said ${Core.money(x.record.totalCents)}; it should say ${Core.money(x.totalCents)}.</div></div>`
                : x.state === 'gone'
                    ? `<div class="stm-fix">${icon('error')}<div><b>No gifts in ${s.year} now.</b> A statement was made for ${Core.money(x.record.totalCents)}, but those gifts were moved or deleted. The next “Make all again” takes it away.</div></div>`
                    : '';
            return `<div class="m-card stm-panel">
                <div class="stm-panel__head"><div><div class="stm-kicker">${s.year} statement</div>
                    <h3 class="stm-title">${esc(x.name)}</h3></div>
                    <button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="close" aria-label="Close">${icon('close')}</button></div>
                ${why}
                <div class="stm-acts">${actions.join('')}</div>
                ${x.statement ? paper(x.statement) : ''}
            </div>`;
        }

        /** The letter as every giver gets it, shown with the first giver. @param {boolean} editing */
        function previewCard(editing) {
            const d = /** @type {*} */ (s.draft);
            const errors = Core.templateErrors(d);
            const sample = s.data.models[0] || null;
            const church = s.data.template.church;
            const where = church ? `Signed ${esc(church)}. ` : '<b>No church name yet.</b> ';
            return `<div class="m-card stm-panel">
                <div class="stm-panel__head"><div><div class="stm-kicker">Every statement</div><h3 class="stm-title">The letter</h3></div>
                    ${editing ? '' : `<button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="edit-letter">${icon('edit')}Edit letter</button>`}</div>
                ${editing ? '' : `<p class="stm-hint">Pick a giver to see their own statement. ${where}The church's name and address are in <a href="#settings">Settings</a>.</p>`}
                ${!s.data.template.saved && !dirty() ? '<p class="stm-hint">This is the standard letter. Edit it to make it your church\'s own.</p>' : ''}
                ${sample && !errors.length ? `<div class="stm-acts"><span class="stm-hint">Shown for ${esc(sample.name)}</span>
                    <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="pdf" data-id="${esc(sample.giverId)}" ${s.busy ? 'disabled' : ''}>${icon('picture_as_pdf')}Open as PDF</button></div>
                    ${paper(sample)}` : sample ? '<p class="stm-hint">Fix the letter to see it here.</p>' : `<p class="stm-hint">No one has a gift in ${s.year} to show it with yet.</p>`}
            </div>`;
        }

        function editorCard() {
            const d = /** @type {*} */ (s.draft);
            const errors = Core.templateErrors(d);
            const warnings = Core.templateWarnings(d);
            const logo = s.data.template.logo;
            const fields = Core.PLACEHOLDERS.map((/** @type {string} */ p) =>
                `<button type="button" class="stm-field" data-act="insert" data-key="${p}">${icon('add')}${esc(Core.FIELD_WORDS[p])}</button>`).join('');
            return `<div class="m-card stm-panel stm-editor">
                <div class="stm-panel__head"><div><div class="stm-kicker">Every statement</div><h3 class="stm-title">Edit the letter</h3></div>
                    <button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="close-editor" aria-label="Close the editor">${icon('close')}</button></div>
                <div class="m-field"><span class="m-label">Logo at the top</span>
                    <div class="stm-logo">${logo ? `${icon('image')}<span>${esc(logo.name || 'Logo')}</span>
                        <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="logo-remove">Remove</button>`
                        : '<span class="stm-hint">No logo. The letter starts with the giver\'s name.</span>'}
                        <label class="m-btn m-btn--secondary m-btn--sm stm-upload">${icon('upload')}${logo ? 'Replace' : 'Add a logo'}<input type="file" accept="image/png,image/jpeg" data-act="logo" hidden></label></div></div>
                <div class="m-field"><span class="m-label">Put in a field where the cursor is</span>
                    <div class="stm-fields">${fields}</div></div>
                <label class="m-field"><span class="m-label">Letter</span>
                    <textarea class="m-input stm-body" rows="18" data-field="body" data-keep="body">${esc(Core.fieldsToWords(d.body))}</textarea>
                    <span class="stm-hint">Words in [brackets] are filled in for each giver. Leave a blank line between paragraphs. [List of gifts] goes on a line of its own.</span></label>
                ${errors.length ? `<span class="stm-err" role="alert">${esc(Core.TEMPLATE_WORDS[errors[0]])}</span>` : ''}
                ${!errors.length && warnings.length ? `<span class="stm-err stm-err--soft" role="status">${esc(Core.TEMPLATE_WORDS[warnings[0]])}</span>` : ''}
                <div class="stm-acts"><button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="save-letter" ${!dirty() || errors.length || s.busy ? 'disabled' : ''}>Save letter</button>
                    ${dirty() ? '<button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="undo-letter">Undo changes</button>' : '<span class="stm-hint">No changes yet.</span>'}</div>
            </div>`;
        }

        // ── Doing ────────────────────────────────────────────────────────────

        /**
         * @param {string} what which button is busy
         * @param {() => Promise<?string>} job returns what to say
         * @param {boolean} [reload]
         */
        async function run(what, job, reload) {
            s.busy = what;
            s.notice = null;
            draw();
            try {
                const said = await job();
                if (reload) await load();
                if (said) s.notice = { text: said };
            } catch (err) {
                const e = /** @type {*} */ (err);
                s.notice = { text: (e && e.message && e.code !== 'internal') ? e.message : 'That didn\'t work. Try again.', bad: true };
            }
            s.busy = null;
            draw();
        }

        /** @param {string} giverId */
        function openPdf(giverId) {
            run('pdf', async () => {
                const reply = await Store.call(opts.functions, { action: 'preview', year: s.year, giverId, template: s.draft });
                const url = URL.createObjectURL(Store.blobOf(reply.pdf, 'application/pdf'));
                const win = global.open(url, '_blank');
                if (!win) Store.save(Store.blobOf(reply.pdf, 'application/pdf'), reply.fileName);
                setTimeout(() => URL.revokeObjectURL(url), 60000);
                return null;
            });
        }

        root.addEventListener('click', (/** @type {*} */ e) => {
            const el = e.target.closest('[data-act]');
            if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
            const act = el.dataset.act;
            switch (act) {
                case 'retry': load(); return;
                case 'pick': s.sel = el.dataset.id; s.notice = null; break;
                case 'close': s.sel = null; break;
                case 'edit-letter': s.editing = true; s.sel = null; s.notice = null; break;
                case 'close-editor':
                    if (dirty()) { s.notice = { text: 'Save the letter first, or undo your changes.', bad: true }; break; }
                    s.editing = false; s.notice = null; break;
                case 'insert': {
                    const area = /** @type {?HTMLTextAreaElement} */ (root.querySelector('textarea[data-field="body"]'));
                    if (!area || !s.draft) return;
                    const words = `[${Core.FIELD_WORDS[el.dataset.key]}]`;
                    const at = area.selectionStart != null ? area.selectionStart : area.value.length;
                    const end = area.selectionEnd != null ? area.selectionEnd : at;
                    const text = area.value.slice(0, at) + words + area.value.slice(end);
                    s.draft.body = Core.wordsToFields(text);
                    draw();
                    const again = /** @type {?HTMLTextAreaElement} */ (root.querySelector('textarea[data-field="body"]'));
                    if (again) { again.focus(); again.setSelectionRange(at + words.length, at + words.length); }
                    return;
                }
                case 'show': s.show = s.show === el.dataset.show ? 'all' : el.dataset.show; break;
                case 'undo-letter': {
                    s.draft = { body: s.data.template.body };
                    break;
                }
                case 'save-letter':
                    run('save', async () => {
                        await Store.saveTemplate(opts.db, /** @type {*} */ (s.draft), opts.uid);
                        Object.assign(s.data.template, s.draft, { saved: true });
                        s.editing = false;
                        return 'Letter saved. Statements made from now on use it.';
                    });
                    return;
                case 'logo-remove':
                    run('logo', async () => {
                        await Store.call(opts.functions, { action: 'logo', data: null });
                        return 'Logo removed.';
                    }, true);
                    return;
                case 'make-all': {
                    if (dirty()) { s.notice = { text: 'Save the letter first, or undo your changes.', bad: true }; break; }
                    run('make-all', async () => {
                        const reply = await Store.call(opts.functions, { action: 'generate', year: s.year });
                        return `${plural(reply.made, 'statement')} made${reply.removed ? `, ${reply.removed} taken away` : ''}.`;
                    }, true);
                    return;
                }
                case 'make-one': {
                    if (dirty()) { s.notice = { text: 'Save the letter first, or undo your changes.', bad: true }; break; }
                    const x = entry(s.sel);
                    run('make-one', async () => {
                        await Store.call(opts.functions, { action: 'generate', year: s.year, giverIds: [s.sel] });
                        return `Statement made for ${x ? x.name : 'this giver'}.`;
                    }, true);
                    return;
                }
                case 'download': {
                    const x = entry(s.sel);
                    if (!x || !x.record) return;
                    run('download', async () => {
                        Store.save(await Store.fileBlob(x.record.path), x.record.fileName || Core.fileName(x, s.year));
                        return null;
                    });
                    return;
                }
                case 'zip':
                    run('zip', async () => {
                        const reply = await Store.call(opts.functions, { action: 'zip', year: s.year });
                        Store.save(await Store.fileBlob(reply.path), reply.fileName);
                        return `${plural(reply.count, 'statement')} downloaded in one .zip file.`;
                    });
                    return;
                case 'pdf': openPdf(el.dataset.id || /** @type {string} */ (s.sel)); return;
            }
            draw();
        });

        root.addEventListener('keydown', (/** @type {*} */ e) => {
            if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][data-act]')) {
                e.preventDefault();
                e.target.click();
            }
        });

        root.addEventListener('input', (/** @type {*} */ e) => {
            const t = e.target;
            const f = t.dataset.field;
            if (f === 'query') { s.query = t.value; draw(); return; }
            if (s.draft && f === 'body') {
                s.draft.body = Core.wordsToFields(t.value);
                draw();
            }
        });

        root.addEventListener('change', (/** @type {*} */ e) => {
            const t = e.target;
            if (t.dataset.act === 'year') {
                s.year = Number(t.value);
                s.sel = null;
                s.notice = null;
                load();
                return;
            }
            if (t.dataset.act === 'logo' && t.files && t.files[0]) {
                const file = t.files[0];
                run('logo', async () => {
                    const data = await new Promise((resolve, reject) => {
                        const r = new FileReader();
                        r.onload = () => resolve(String(r.result).split(',')[1] || '');
                        r.onerror = () => reject(r.error);
                        r.readAsDataURL(file);
                    });
                    await Store.call(opts.functions, { action: 'logo', data, type: file.type, name: file.name });
                    return 'Logo saved. It prints at the top of every statement.';
                }, true);
            }
        });

        load();
        return { reload: load };
    }

    /** @type {*} */ (global).FinanceStatementsTab = { mount };
}(typeof window !== 'undefined' ? window : globalThis));
