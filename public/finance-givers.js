// The Givers tab of the Finance page (MOS-26).
//
// The same shape as the Budget tab: the list on the left, a side card on the
// right. The list is every giver (merged ones hidden), searchable, with a
// Needs a look filter and each giver's total for this calendar year. The side
// card edits the picked giver: details, linked People, outside line, its
// gifts (each can be moved to another giver), and merging it into another.
// With nothing picked, it holds the two church lines a gift lands on.
//
// Only `finance.full` opens this tab (finance-tabs.js). Every rule is
// GiverCore's; every write to a giver goes through the financeGiver function
// (GiverStore.call), because the line a gift lands on is decided there.
//
// Usage: FinanceGiversTab.mount(element, { db, functions }).

(function (global) {
    'use strict';

    const Core = /** @type {*} */ (global).GiverCore;
    const Store = /** @type {*} */ (global).GiverStore;
    const Money = /** @type {*} */ (global).BudgetCore;

    /** @typedef {{id: string, kind: string, name: string, email: string, address: string, personIds: string[], outsideLineId: ?string, needsLook: boolean, mergedInto: ?string}} Giver */
    /** @typedef {{id: ?string, kind: string, name: string, email: string, address: string, personIds: string[], outsideLineId: ?string, needsLook: boolean}} Draft */

    /** @param {*} s @return {string} */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c]);
    }
    const icon = (/** @type {string} */ name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
    const money = (/** @type {number} */ cents) => `<span class="givers-money">${Money.formatMoney(cents || 0)}</span>`;

    /**
     * @param {HTMLElement} root
     * @param {{db: *, functions: *, year?: number}} opts
     */
    function mount(root, opts) {
        const year = opts.year || new Date().getFullYear();
        const s = {
            loading: true,
            /** @type {?Error} */ error: null,
            /** @type {*} */ data: null,
            query: '',
            needsLookOnly: false,
            /** @type {?string} */ sel: null,
            /** @type {?Draft} */ draft: null,
            /** @type {?Array<*>} */ gifts: null,
            peopleQuery: '',
            /** @type {?{query: string, targetId: ?string}} */ merging: null,
            /** @type {?{giftId: string, query: string}} */ moving: null,
            /** @type {?{text: string, bad?: boolean}} */ notice: null,
            /** @type {?string} */ fieldError: null,
            busy: false,
        };

        const giverById = (/** @type {?string} */ id) => s.data.givers.find((/** @type {Giver} */ g) => g.id === id) || null;
        const personById = (/** @type {string} */ id) => s.data.people.find((/** @type {*} */ p) => p.id === id) || null;
        const lineById = (/** @type {?string} */ id) => s.data.lines.find((/** @type {*} */ l) => l.id === id) || null;
        const lineLabel = (/** @type {?string} */ id) => {
            const l = lineById(id);
            return l ? `${l.number} ${l.name}` : 'No line';
        };
        function peopleIndex() {
            /** @type {Record<string, {name: string}>} */
            const out = {};
            for (const p of s.data.people) out[p.id] = p;
            return out;
        }

        async function load() {
            s.loading = true;
            draw();
            try {
                s.data = await Store.loadAll(opts.db, year);
                s.error = null;
            } catch (err) {
                s.error = /** @type {Error} */ (err);
            }
            s.loading = false;
            draw();
        }

        /** @param {?string} id */
        async function pick(id) {
            s.sel = id;
            s.merging = null;
            s.moving = null;
            s.fieldError = null;
            s.peopleQuery = '';
            s.gifts = null;
            const g = id && id !== 'new' ? giverById(id) : null;
            s.draft = id === 'new'
                ? { id: null, kind: 'person', name: '', email: '', address: '', personIds: [], outsideLineId: null, needsLook: false }
                : g ? { id: g.id, kind: g.kind, name: g.name, email: g.email, address: g.address, personIds: g.personIds.slice(), outsideLineId: g.outsideLineId, needsLook: g.needsLook } : null;
            draw();
            // On a narrow screen the card sits above the list: bring it into view.
            const side = root.querySelector('.givers-side');
            if (id && side && global.matchMedia && global.matchMedia('(max-width: 1023px)').matches) side.scrollIntoView({ block: 'start' });
            if (g) {
                try {
                    s.gifts = await Store.giftsOf(opts.db, g.id);
                } catch (err) {
                    s.gifts = [];
                }
                if (s.sel === g.id) draw();
            }
        }

        // ── Drawing ──────────────────────────────────────────────────────────

        function draw() {
            if (s.loading) {
                root.innerHTML = '<div class="m-loading"><span class="m-spinner"></span></div>';
                return;
            }
            if (s.error) {
                root.innerHTML = `<div class="m-notice m-notice--error"><span>Givers couldn't be loaded. Check your connection.</span>
                    <button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="retry">Try again</button></div>`;
                return;
            }
            const notice = s.notice ? `<div class="m-notice${s.notice.bad ? ' m-notice--error' : ''}" role="status">${esc(s.notice.text)}</div>` : '';
            const focused = /** @type {*} */ (document.activeElement);
            const keep = focused && root.contains(focused) && focused.dataset && focused.dataset.keep
                ? { key: focused.dataset.keep, at: focused.selectionStart } : null;
            root.innerHTML = notice + bar() + `<div class="givers-layout${s.draft ? ' givers-layout--picked' : ''}">
                <div class="givers-list">${list()}</div>
                <aside class="givers-side" aria-label="Giver details">${side()}</aside></div>`;
            if (keep) {
                const el = /** @type {*} */ (root.querySelector(`[data-keep="${keep.key}"]`));
                if (el) { el.focus(); if (keep.at != null) el.setSelectionRange(keep.at, keep.at); }
            }
        }

        function bar() {
            const flagged = s.data.givers.filter((/** @type {Giver} */ g) => !g.mergedInto && g.needsLook).length;
            return `<div class="givers-bar">
                <span class="m-search givers-search">${icon('search')}
                    <input type="search" placeholder="Search givers, emails or people" aria-label="Search givers" data-field="query" data-keep="query" value="${esc(s.query)}"/></span>
                <button type="button" class="givers-chip" data-act="needs-look" aria-pressed="${s.needsLookOnly}">${icon('flag')}Needs a look<b>${flagged}</b></button>
                <span class="givers-bar__fill"></span>
                <button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="pick" data-id="new">${icon('add')}New giver</button>
            </div>`;
        }

        function list() {
            const rows = Core.listGivers(s.data.givers, s.query, s.needsLookOnly, peopleIndex());
            if (!s.data.givers.length) {
                return `<div class="m-empty"><span class="material-symbols-outlined">volunteer_activism</span>
                    <p>No givers yet. Add one here, or they'll appear as gifts come in.</p></div>`;
            }
            if (!rows.length) return `<div class="givers-none">${s.needsLookOnly ? 'Nothing needs a look.' : 'No giver matches that search.'}</div>`;
            const head = `<div class="givers-head"><span>Giver</span><span>Given in ${year}</span></div>`;
            return head + `<div class="m-card-list">${rows.map((/** @type {Giver} */ g) => {
                const names = g.personIds.map((id) => (personById(id) || { name: 'Someone no longer in People' }).name);
                const sub = [Core.KIND_LABELS[g.kind]].concat(names.length ? [names.join(', ')] : ['Not linked to People']);
                return `<div class="m-row m-row--interactive givers-row${s.sel === g.id ? ' m-row--current' : ''}" role="button" tabindex="0" data-act="pick" data-id="${esc(g.id)}" aria-pressed="${s.sel === g.id}">
                    <span class="m-row__main"><span class="m-row__title">${esc(g.name)}${g.needsLook ? ' <span class="givers-flag">Needs a look</span>' : ''}</span>
                    <span class="m-row__sub">${esc(sub.join(' · '))}</span></span>
                    ${money(s.data.totals[g.id] || 0)}</div>`;
            }).join('')}</div>`;
        }

        function side() {
            if (!s.draft) return settingsCard();
            return giverCard();
        }

        /** The lines a gift may land on, as <option>s. @param {?string} chosen */
        function lineOptions(chosen) {
            return Core.giftLines(s.data.lines)
                .map((/** @type {*} */ l) => `<option value="${esc(l.id)}" ${l.id === chosen ? 'selected' : ''}>${l.number} ${esc(l.name)}</option>`).join('');
        }

        function settingsCard() {
            const options = (/** @type {?string} */ chosen) => '<option value="">Choose a line…</option>' + lineOptions(chosen);
            const live = s.data.givers.filter((/** @type {Giver} */ g) => !g.mergedInto);
            return `<div class="m-card givers-panel">
                <div><div class="givers-kicker">Givers</div><h3 class="givers-title">${live.length} giver${live.length === 1 ? '' : 's'}</h3></div>
                <p class="givers-hint">Pick a giver to see their gifts and details. A gift is a <b>Member gift</b> when anyone linked to its giver was a Member on the gift's date. Any other gift lands on the giver's <b>outside line</b>, or the default below.</p>
                <label class="m-field"><span class="m-label">Line for Member gifts</span>
                    <select class="m-select" data-act="setting" data-key="memberLineId">${options(s.data.memberLineId)}</select></label>
                <label class="m-field"><span class="m-label">Default outside line</span>
                    <select class="m-select" data-act="setting" data-key="outsideLineId">${options(s.data.outsideLineId)}</select></label>
                <p class="givers-hint">Changing these affects new gifts only. Gifts already in keep their line.</p>
                ${s.fieldError ? `<span class="givers-err" role="alert">${esc(s.fieldError)}</span>` : ''}
            </div>`;
        }

        function giverCard() {
            const d = /** @type {Draft} */ (s.draft);
            const saved = d.id ? giverById(d.id) : null;
            const kinds = Core.KINDS.map((/** @type {string} */ k) => `<button type="button" class="m-seg__opt" data-act="kind" data-kind="${k}" aria-pressed="${d.kind === k}">${Core.KIND_LABELS[k]}</button>`).join('');
            const fallback = lineById(s.data.outsideLineId);
            const outsideOptions = `<option value="">Church default${fallback ? `: ${fallback.number}` : ''}</option>` + lineOptions(d.outsideLineId);
            const look = saved && saved.needsLook ? `<div class="givers-look">${icon('flag')}<div><b>Needs a look.</b> This giver came in with an email nobody matched. Its gifts land on the outside line until you link the right people and confirm.
                <div class="givers-look__acts"><button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="confirm">Confirm giver</button>
                <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="merge-open">Merge into an existing giver</button></div></div></div>` : '';
            return `<div class="m-card givers-panel">
                <div class="givers-panel__head"><div><div class="givers-kicker">${d.id ? Core.KIND_LABELS[d.kind] : 'New giver'}</div>
                    <h3 class="givers-title">${esc(d.name || 'Unnamed giver')}</h3></div>
                    <button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="close" aria-label="Close">${icon('close')}</button></div>
                ${look}
                <form class="givers-form" data-form="giver" novalidate>
                    <div class="m-seg givers-kinds" role="group" aria-label="Kind of giver">${kinds}</div>
                    <label class="m-field"><span class="m-label">Name, as it reads on a statement</span>
                        <input class="m-input" data-field="name" data-keep="name" value="${esc(d.name)}" placeholder="${d.kind === 'couple' ? 'Tom & Mary Reyes' : d.kind === 'organization' ? 'Harbor Fellowship' : 'Full name'}"/></label>
                    <label class="m-field"><span class="m-label">Email</span>
                        <input class="m-input" type="email" data-field="email" data-keep="email" value="${esc(d.email)}"/></label>
                    <label class="m-field"><span class="m-label">Mailing address</span>
                        <textarea class="m-input givers-address" rows="2" data-field="address" data-keep="address">${esc(d.address)}</textarea></label>
                    ${peoplePicker(d)}
                    <label class="m-field"><span class="m-label">Outside line</span>
                        <select class="m-select" data-field="outsideLineId">${outsideOptions}</select>
                        <span class="givers-hint">Used when no one linked was a Member on the gift's date.</span></label>
                    ${s.fieldError ? `<span class="givers-err" role="alert">${esc(s.fieldError)}</span>` : ''}
                    <div><button type="submit" class="m-btn m-btn--primary m-btn--sm" ${s.busy ? 'disabled' : ''}>${d.id ? 'Save' : 'Add giver'}</button></div>
                </form>
                ${d.id ? gifts() : ''}
                ${d.id && saved && !saved.needsLook ? mergeBlock() : ''}
                ${d.id && saved && saved.needsLook && s.merging ? mergeBlock() : ''}
            </div>`;
        }

        /** @param {Draft} d */
        function peoplePicker(d) {
            const chips = d.personIds.map((id) => {
                const p = personById(id);
                return `<span class="givers-person">${icon('person')}${esc(p ? p.name : 'Someone no longer in People')}
                    <button type="button" class="givers-person__x" data-act="unlink" data-id="${esc(id)}" aria-label="Unlink ${esc(p ? p.name : '')}">${icon('close')}</button></span>`;
            }).join('');
            const q = s.peopleQuery.trim().toLowerCase();
            const matches = q ? s.data.people.filter((/** @type {*} */ p) => d.personIds.indexOf(p.id) === -1
                && (p.name.toLowerCase().indexOf(q) !== -1 || p.email.toLowerCase().indexOf(q) !== -1)).slice(0, 6) : [];
            return `<div class="m-field"><span class="m-label">Linked people</span>
                <div class="givers-people">${chips || '<span class="givers-hint">Not linked to anyone in People.</span>'}</div>
                <input class="m-input" type="search" data-field="peopleQuery" data-keep="peopleQuery" placeholder="Link someone from People…" value="${esc(s.peopleQuery)}"/>
                ${matches.length ? `<div class="givers-matches">${matches.map((/** @type {*} */ p) => `<button type="button" data-act="link" data-id="${esc(p.id)}">${icon('add')}${esc(p.name)}${p.email ? `<small>${esc(p.email)}</small>` : ''}</button>`).join('')}</div>` : ''}
                ${q && !matches.length ? '<span class="givers-hint">No one in People matches.</span>' : ''}
                <span class="givers-hint">${d.kind === 'couple' ? 'Link both spouses. If either is a Member on a gift\'s date, it is a Member gift.' : 'Membership and My giving follow the people linked here.'}</span></div>`;
        }

        function gifts() {
            if (s.gifts == null) return `<div class="givers-sub"><h4>Gifts</h4><div class="m-loading"><span class="m-spinner"></span></div></div>`;
            const own = s.gifts.filter(Core.isGiverRow);
            if (!own.length) return `<div class="givers-sub"><h4>Gifts</h4><p class="givers-hint">No gifts yet.</p></div>`;
            return `<div class="givers-sub"><h4>Gifts <span>${own.length}</span></h4><div class="givers-gifts">${own.map((/** @type {*} */ r) => {
                const moving = s.moving && s.moving.giftId === r.id;
                return `<div class="givers-gift">
                    <div class="givers-gift__main"><span class="givers-gift__date">${esc(Core.formatDay(r.date))}</span>
                        <span class="givers-gift__line">${esc(r.kind === 'registration' ? 'Registration · ' + lineLabel(r.lineId) : lineLabel(r.lineId))}${r.lineByHand ? ' · changed by hand' : ''}</span>
                        ${r.lineReason ? `<span class="givers-gift__why">${esc(r.lineReason)}</span>` : ''}</div>
                    ${money(r.grossCents)}
                    <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="move-open" data-id="${esc(r.id)}">Move</button>
                    ${moving ? movePicker() : ''}</div>`;
            }).join('')}</div></div>`;
        }

        /** @param {string} query @param {?string} exclude */
        function giverMatches(query, exclude) {
            const q = query.trim();
            if (!q) return [];
            return Core.listGivers(s.data.givers, q, false, peopleIndex()).filter((/** @type {Giver} */ g) => g.id !== exclude).slice(0, 6);
        }

        function movePicker() {
            const mv = /** @type {{giftId: string, query: string}} */ (s.moving);
            const found = giverMatches(mv.query, s.sel);
            return `<div class="givers-move"><input class="m-input" type="search" data-field="moveQuery" data-keep="moveQuery" placeholder="Move to which giver?" value="${esc(mv.query)}"/>
                ${found.map((/** @type {Giver} */ g) => `<button type="button" data-act="move" data-id="${esc(g.id)}">${icon('arrow_forward')}${esc(g.name)}</button>`).join('')}
                <p class="givers-hint">Its line is decided again from the new giver's people on the gift's date.</p>
                <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="move-cancel">Cancel</button></div>`;
        }

        function mergeBlock() {
            const from = /** @type {Giver} */ (giverById(s.sel));
            if (!s.merging) {
                return `<div class="givers-sub"><button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="merge-open">${icon('call_merge')}Merge into another giver…</button>
                    <p class="givers-hint">For a duplicate: its gifts move to the other giver and this one is kept only as a pointer.</p></div>`;
            }
            const target = s.merging.targetId ? giverById(s.merging.targetId) : null;
            const count = (s.gifts || []).filter(Core.isGiverRow).length;
            if (target) {
                return `<div class="givers-sub givers-merge"><h4>Merge</h4>
                    <p>All ${count} gift${count === 1 ? '' : 's'} of <b>${esc(from.name)}</b> move to <b>${esc(target.name)}</b>, each re-filed by its date. ${esc(target.name)} keeps its name and gains anyone linked here.</p>
                    <div class="givers-look__acts"><button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="merge" ${s.busy ? 'disabled' : ''}>Merge</button>
                    <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="merge-cancel">Cancel</button></div></div>`;
            }
            const found = giverMatches(s.merging.query, s.sel);
            return `<div class="givers-sub givers-merge"><h4>Merge into…</h4>
                <input class="m-input" type="search" data-field="mergeQuery" data-keep="mergeQuery" placeholder="Search for the giver to keep" value="${esc(s.merging.query)}"/>
                <div class="givers-matches">${found.map((/** @type {Giver} */ g) => `<button type="button" data-act="merge-pick" data-id="${esc(g.id)}">${icon('arrow_forward')}${esc(g.name)}</button>`).join('')}</div>
                <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="merge-cancel">Cancel</button></div>`;
        }

        // ── Doing ────────────────────────────────────────────────────────────

        /**
         * @param {() => Promise<string>} work answers the notice to show
         * @param {?string} [then] giver to pick afterwards
         */
        async function run(work, then) {
            s.busy = true;
            draw();
            try {
                s.notice = { text: await work() };
                s.fieldError = null;
            } catch (err) {
                s.busy = false;
                s.fieldError = /** @type {Error} */ (err).message;
                draw();
                return;
            }
            s.busy = false;
            try {
                s.data = await Store.loadAll(opts.db, year);
            } catch (err) {
                s.notice = { text: s.notice.text + ' The list could not be refreshed; reload the page to see it.', bad: true };
            }
            await pick(then === undefined ? s.sel : then);
        }

        /** @param {number} n */
        const refiledWords = (n) => (n ? ` ${n} gift${n === 1 ? '' : 's'} re-filed.` : '');

        /** @param {Draft} d */
        function save(d) {
            run(async () => {
                const reply = await Store.call(opts.functions, { action: 'save', giver: d });
                s.sel = reply.id;
                return (d.id ? 'Saved.' : 'Giver added.') + refiledWords(reply.refiled);
            });
        }

        root.addEventListener('click', (/** @type {*} */ e) => {
            const el = e.target.closest('[data-act]');
            if (!el || el.tagName === 'SELECT') return;
            const act = el.dataset.act;
            const id = el.dataset.id;
            const d = s.draft;
            if (act !== 'link' && act !== 'unlink' && act !== 'kind') s.notice = null;
            switch (act) {
                case 'retry': load(); return;
                case 'pick': pick(id); return;
                case 'close': pick(null); return;
                case 'needs-look': s.needsLookOnly = !s.needsLookOnly; break;
                case 'kind': if (d) d.kind = el.dataset.kind; break;
                case 'link': if (d) { d.personIds.push(id); s.peopleQuery = ''; } break;
                case 'unlink': if (d) d.personIds = d.personIds.filter((p) => p !== id); break;
                case 'confirm': if (d) save(Object.assign({}, d, { needsLook: false })); return;
                case 'move-open': s.moving = { giftId: id, query: '' }; break;
                case 'move-cancel': s.moving = null; break;
                case 'move': {
                    const giftId = /** @type {*} */ (s.moving).giftId;
                    const to = giverById(id);
                    s.moving = null;
                    run(async () => {
                        await Store.call(opts.functions, { action: 'moveGift', giftId, toGiverId: id });
                        return `Gift moved to ${to ? to.name : 'the other giver'}.`;
                    });
                    return;
                }
                case 'merge-open': s.merging = { query: '', targetId: null }; break;
                case 'merge-cancel': s.merging = null; break;
                case 'merge-pick': if (s.merging) s.merging.targetId = id; break;
                case 'merge': {
                    const into = /** @type {*} */ (s.merging).targetId;
                    const fromId = s.sel;
                    run(async () => {
                        const reply = await Store.call(opts.functions, { action: 'merge', fromId, intoId: into });
                        return `Merged. ${reply.moved} gift${reply.moved === 1 ? '' : 's'} moved.`;
                    }, into);
                    return;
                }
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
            if (f === 'peopleQuery') { s.peopleQuery = t.value; draw(); return; }
            if (f === 'moveQuery' && s.moving) { s.moving.query = t.value; draw(); return; }
            if (f === 'mergeQuery' && s.merging) { s.merging.query = t.value; draw(); return; }
            if (s.draft && (f === 'name' || f === 'email' || f === 'address')) {
                /** @type {*} */ (s.draft)[f] = t.value;
                if (f === 'name') {
                    const title = root.querySelector('.givers-title');
                    if (title) title.textContent = t.value || 'Unnamed giver';
                }
            }
        });

        root.addEventListener('change', (/** @type {*} */ e) => {
            const t = e.target;
            if (t.dataset.act === 'setting') {
                const key = t.dataset.key;
                run(async () => {
                    await Store.saveChurchLines(opts.db, s.data.lines, { [key]: t.value || null });
                    return 'Saved. New gifts will use it.';
                }, null);
                return;
            }
            if (t.dataset.field === 'outsideLineId' && s.draft) s.draft.outsideLineId = t.value || null;
        });

        root.addEventListener('submit', (/** @type {*} */ e) => {
            if (e.target.dataset.form !== 'giver' || !s.draft) return;
            e.preventDefault();
            save(s.draft);
        });

        load();
        return { reload: load };
    }

    /** @type {*} */ (global).FinanceGiversTab = { mount };
}(typeof window !== 'undefined' ? window : globalThis));
