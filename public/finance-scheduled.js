// The Scheduled tab of the Finance page (MOS-36). Its own tab, like Funds,
// because the Budget tab is long already.
//
// Money the church sends or is charged on a schedule, kept on a Budget line.
// The section lists what's coming up (with its pay link, missed ones in red),
// repeating charges spotted in QuickBooks spending and offered for tracking,
// and every scheduled payment; the side card shows what the church commits to
// this financial year, by payee and by line, or edits one payment.
//
// Two audiences, two doors (ADR 0087):
//   - `finance.full` reads and writes through ScheduledStore;
//   - `finance.reports` reads payments and marks from the financeScheduled
//     function (no pay links or notes) and line names from financeTotals,
//     and never touches a finance_* collection.
//
// Every rule (dates, state, matching, spotting, totals, what may be saved) is
// ScheduledCore's; money is shown and read with BudgetCore. This file only
// draws and dispatches.
//
// Usage: FinanceScheduledSection.mount(element, { db, functions, canEdit, uid }).

(function (global) {
    'use strict';

    const Core = /** @type {*} */ (global).ScheduledCore;
    const Store = /** @type {*} */ (global).ScheduledStore;
    const Budget = /** @type {*} */ (global).BudgetCore;
    const Funds = /** @type {*} */ (global).FundsCore;

    /** @typedef {{id: string, payee: string, vendorKey: string, cents: number, lineId: string, rule: {day: number, months?: ?number[]}, method: string, payLink: string, note: string, start: string, end: ?string}} Scheduled */
    /** @typedef {{id: string, scheduledId: string, date: string, state: string, by: string, rowId?: string}} Mark */
    /** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} Line */
    /** @typedef {{scheduled: Scheduled[], marks: Mark[], dismissed: string[], spending: Array<*>, lines: Line[], startMonth: number}} Data */
    /** @typedef {{kind: 'new'|'edit', id?: string, prefill?: *}} Side */

    /** Coming up shows the payments due within this many days; the rest wait behind "Show more". */
    const SOON_DAYS = 30;
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    /** @param {*} s @return {string} */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c]);
    }
    const icon = (/** @type {string} */ name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
    const money = (/** @type {number} */ cents) => `<span class="budget-money">${Budget.formatMoney(cents)}</span>`;
    const plain = (/** @type {number} */ cents) => (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100));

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
            /** @type {?Data} */ data: null,
            /** @type {?Side} */ side: null,
            /** @type {?string} */ notice: null,
            /** @type {?string} */ fieldError: null,
            showEnded: false,
            allUpcoming: false,
            day: Funds.churchToday(),
        };

        async function load() {
            s.loading = true;
            draw();
            try {
                s.day = Funds.churchToday();
                if (canEdit) {
                    const [stored, lines, settings] = await Promise.all([
                        Store.loadAll(opts.db),
                        opts.db.collection('finance_lines').get(),
                        opts.db.collection('finance_settings').doc('main').get(),
                    ]);
                    const month = settings.exists && settings.data().fyStartMonth;
                    s.data = Object.assign(stored, {
                        lines: lines.docs.map((/** @type {*} */ d) => Object.assign({ id: d.id }, d.data())),
                        startMonth: Number.isInteger(month) ? month : 1,
                    });
                } else {
                    const [sched, totals] = await Promise.all([
                        opts.functions.httpsCallable('financeScheduled')({}),
                        opts.functions.httpsCallable('financeTotals')({}),
                    ]);
                    s.data = {
                        scheduled: sched.data.scheduled, marks: sched.data.marks, dismissed: [], spending: [],
                        lines: totals.data.lines, startMonth: totals.data.startMonth,
                    };
                }
                s.error = null;
            } catch (err) {
                s.error = /** @type {Error} */ (err);
            }
            s.loading = false;
            draw();
        }

        const data = () => /** @type {Data} */ (s.data);
        const lineName = (/** @type {string} */ id) => {
            const l = data().lines.find((x) => x.id === id);
            return l ? `${l.number} ${l.name}` : 'A removed line';
        };
        const live = () => data().scheduled.filter((x) => !x.end || x.end >= s.day);
        const fyYear = () => Budget.periodOf(s.day, data().startMonth).year;

        // ── Drawing ──────────────────────────────────────────────────────────

        function draw() {
            if (s.loading) {
                root.innerHTML = '<div class="m-loading"><span class="m-spinner"></span></div>';
                return;
            }
            if (s.error || !s.data) {
                root.innerHTML = `<div class="m-notice m-notice--error"><span>Scheduled payments couldn't be loaded.</span>
                    <button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="retry">Try again</button></div>`;
                return;
            }
            const notice = s.notice ? `<div class="m-notice" role="status">${esc(s.notice)}</div>` : '';
            root.innerHTML = `<section class="m-section sched">
                <div class="budget-sechead"><h2 class="m-section__title">Scheduled payments</h2></div>
                ${notice}
                <div class="budget-layout">
                    <div class="budget-list">${canEdit ? `<div class="fin-narrow">${newButton()}</div>` + repeatingList() : ''}${upcomingList()}${allList()}</div>
                    <aside class="budget-side fin-side${s.side ? ' fin-side--open' : ''}" aria-label="Scheduled payments">${side()}</aside>
                </div></section>`;
        }

        /** @param {string} status @param {?Mark} mark @param {string} date */
        function statusWords(status, mark, date) {
            if (status === 'paid') return mark && mark.by === 'quickbooks' ? 'Charge found in QuickBooks' : 'Marked by hand';
            if (status === 'skipped') return 'Not paid this time';
            if (status === 'missed') return `No charge in the ${Core.MATCH_DAYS} days after`;
            if (status === 'due') return date === s.day ? 'Today' : 'Waiting for the charge';
            const n = Core.daysBetween(s.day, date);
            return n === 1 ? 'Tomorrow' : `In ${n} days`;
        }

        const BADGES = /** @type {Record<string, string>} */ ({
            missed: '<span class="m-badge m-badge--error">Missed</span>',
            due: '<span class="m-badge m-badge--warning">Due</span>',
            paid: '<span class="m-badge m-badge--success">Paid</span>',
            skipped: '<span class="m-badge m-badge--neutral">Skipped</span>',
            upcoming: '',
        });

        function upcomingList() {
            const all = Core.upcoming(data().scheduled, data().marks, s.day);
            // What needs doing, and the next month; the rest behind "Show more".
            const soon = all.filter((/** @type {*} */ o) => o.status !== 'upcoming' || Core.daysBetween(s.day, o.date) <= SOON_DAYS);
            const list = s.allUpcoming ? all : soon;
            const later = all.length - soon.length;
            const more = all.length - list.length;
            const rows = list.map((/** @type {*} */ o) => {
                const x = /** @type {Scheduled} */ (o.scheduled);
                const open = o.status !== 'paid' && o.status !== 'skipped';
                const pay = open && x.payLink
                    ? `<a class="m-btn m-btn--secondary m-btn--sm" href="${esc(x.payLink)}" target="_blank" rel="noopener noreferrer">${icon('open_in_new')}Pay</a>` : '';
                let acts = '';
                const markBtn = (/** @type {string} */ state, /** @type {string} */ label) => `<button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="mark" data-state="${state}" data-id="${x.id}" data-date="${o.date}">${label}</button>`;
                if (canEdit && open) {
                    // Paying ahead is found in QuickBooks like any other; a
                    // date still to come only needs skipping, say on a furlough.
                    acts = (o.status === 'upcoming' ? '' : markBtn('paid', 'Mark paid')) + markBtn('skipped', 'Skip');
                } else if (canEdit && o.mark && o.mark.by === 'hand') {
                    // A QuickBooks match is the charge itself; undoing it would
                    // only be matched again by the next sync.
                    acts = `<button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="unmark" data-mark="${esc(o.mark.id)}" aria-label="Undo ${o.status}" title="Undo">${icon('undo')}</button>`;
                }
                // A row with a Pay button or two marks takes a line of its own on a phone.
                const wide = pay || (canEdit && open && o.status !== 'upcoming');
                return `<div class="m-row sched-row sched-row--${o.status}${wide ? ' sched-row--wide' : ''}">
                    <span class="sched-date">${shortDate(o.date)}</span>
                    <span class="m-row__main"><span class="m-row__title">${esc(x.payee)} ${BADGES[o.status]}</span>
                    <span class="m-row__sub">${esc(statusWords(o.status, o.mark, o.date))} · ${esc(Core.METHOD_WORDS[x.method] || '')} · ${esc(lineName(x.lineId))}</span></span>
                    <span class="budget-amt">${money(x.cents)}</span>
                    <span class="sched-acts">${pay}${acts}</span></div>`;
            }).join('');
            const toggle = more ? `<button type="button" class="budget-add" data-act="all-upcoming">${icon('expand_more')}Show ${more} more</button>`
                : later ? `<button type="button" class="budget-add" data-act="all-upcoming">${icon('expand_less')}Only the next ${SOON_DAYS} days</button>` : '';
            return `<div><h3 class="funds-subhead">Coming up</h3><div class="m-card-list">${rows || `<div class="budget-none">Nothing due in the next ${s.allUpcoming ? 'two months' : SOON_DAYS + ' days'}.</div>`}${toggle}</div></div>`;
        }

        function repeatingList() {
            const found = Core.repeatingCharges(data().spending, data().scheduled, data().dismissed, s.day);
            if (!found.length) return '';
            const cards = found.map((/** @type {*} */ g) => `<div class="sched-suggest">
                ${icon('autorenew')}
                <div class="sched-suggest__text"><p>Looks like <b>${esc(g.payee)}</b> charges <b>${Budget.formatMoney(g.cents)}</b> every ${g.every}. Track it?</p>
                <p class="sched-suggest__why">${g.count} charges, the last on ${shortDate(g.lastDate, true)}${g.lineId ? ' · ' + esc(lineName(g.lineId)) : ''}</p></div>
                <div class="sched-suggest__acts">
                    <button type="button" class="m-btn m-btn--primary m-btn--sm" data-act="track" data-key="${esc(g.vendorKey)}">Track it</button>
                    <button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="dismiss" data-key="${esc(g.vendorKey)}">Don't track</button></div></div>`).join('');
            return `<div><h3 class="funds-subhead">Spotted in QuickBooks</h3><div class="sched-suggests">${cards}</div></div>`;
        }

        function allList() {
            const range = Budget.fyRange(fyYear(), data().startMonth);
            const shown = s.showEnded ? data().scheduled : live();
            const ended = data().scheduled.length - live().length;
            const rows = shown.map((x) => {
                const yearly = Core.yearlyTotals([x], range, data().marks).total;
                const picked = s.side && s.side.kind === 'edit' && s.side.id === x.id;
                const act = canEdit ? ` role="button" tabindex="0" data-act="pick" data-id="${x.id}" aria-pressed="${picked}"` : '';
                const over = x.end && x.end < s.day;
                return `<div class="m-row${act ? ' m-row--interactive' : ''} sched-item${over ? ' budget-row--retired' : ''}${picked ? ' m-row--current' : ''}"${act}>
                    <span class="m-row__main"><span class="m-row__title">${esc(x.payee)}</span>
                    <span class="m-row__sub">${esc(Core.ruleWords(x.rule))} · ${esc(Core.METHOD_WORDS[x.method] || '')} · ${esc(lineName(x.lineId))}${over ? ' · ended ' + shortDate(/** @type {string} */ (x.end), true) : x.end ? ' · until ' + shortDate(x.end, true) : ''}</span></span>
                    <span class="sched-yearly">${yearly ? Budget.formatMoney(yearly) + ' in FY' + fyYear() : ''}</span>
                    <span class="budget-amt">${money(x.cents)}</span></div>`;
            }).join('');
            const toggle = ended ? `<label class="m-check sched-ended"><input type="checkbox" data-act="show-ended" ${s.showEnded ? 'checked' : ''}/> Show ${ended} ended</label>` : '';
            return `<div><div class="sched-allhead"><h3 class="funds-subhead">All scheduled payments</h3>${toggle}</div>
                <div class="m-card-list">${rows || '<div class="budget-none">None yet.</div>'}</div></div>`;
        }

        const newButton = () => `<button type="button" class="m-btn m-btn--primary" data-act="new">${icon('add')}New scheduled payment</button>`;

        function side() {
            const head = (/** @type {string} */ kicker, /** @type {string} */ title) => `<div class="budget-panel__head"><div><div class="budget-panel__kicker">${kicker}</div>
                <h3 class="budget-panel__title">${title}</h3></div>
                <button type="button" class="m-icon-btn m-icon-btn--ghost" data-act="close" aria-label="Close">${icon('close')}</button></div>`;
            if (canEdit && s.side) return `<div class="fin-side__bar"><b>Scheduled payment</b><button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="close">${icon('close')}Close</button></div>` + form(head);
            const start = canEdit
                ? `<div class="fin-wide">${newButton()}</div>`
                : '<p class="budget-hint">View only. The treasurer keeps scheduled payments.</p>';
            return start + totalsCard();
        }

        function totalsCard() {
            const year = fyYear();
            const range = Budget.fyRange(year, data().startMonth);
            const t = Core.yearlyTotals(data().scheduled, range, data().marks);
            const payees = t.byPayee.map((/** @type {*} */ p) => `<li><span>${esc(p.payee)} <span class="sched-times">×${p.count}</span></span><b>${Budget.formatMoney(p.cents)}</b></li>`).join('');
            const lines = t.byLine.map((/** @type {*} */ l) => `<li><span>${esc(lineName(l.lineId))}</span><b>${Budget.formatMoney(l.cents)}</b></li>`).join('');
            return `<div class="m-card budget-panel sched-totals">
                <div class="budget-panel__kicker">FY${year} · ${shortDate(range.start, true)} to ${shortDate(range.end, true)}</div>
                <div class="sched-total"><span>Committed this year</span><b>${Budget.formatMoney(t.total)}</b></div>
                ${payees ? `<div class="m-field"><span class="m-label">By payee</span><ul class="sched-sums">${payees}</ul></div>
                <div class="m-field"><span class="m-label">By budget line</span><ul class="sched-sums">${lines}</ul></div>` : '<p class="budget-hint">Nothing scheduled this year yet.</p>'}
                <p class="budget-hint">Every date in the year counts, paid or still to come. Skipped ones don't.</p></div>`;
        }

        /** @param {(k: string, t: string) => string} head */
        function form(head) {
            const side = /** @type {Side} */ (s.side);
            const x = side.kind === 'edit' ? data().scheduled.find((y) => y.id === side.id) : null;
            if (side.kind === 'edit' && !x) return '';
            /** @type {*} */
            const v = x || Object.assign({ payee: '', cents: null, lineId: '', rule: { day: 1 }, method: 'link', payLink: '', note: '', start: s.day, end: null }, side.prefill || {});
            const err = s.fieldError ? `<span class="budget-err" role="alert">${esc(s.fieldError)}</span>` : '';
            const pickable = Budget.pickable(data().lines).filter((/** @type {Line} */ l) => l.kind === 'spending');
            if (v.lineId && !pickable.some((/** @type {Line} */ l) => l.id === v.lineId)) {
                const cur = data().lines.find((l) => l.id === v.lineId);
                if (cur) pickable.unshift(cur);
            }
            const lineOpts = `<option value="">Pick a line</option>` + pickable.map((/** @type {Line} */ l) => `<option value="${l.id}" ${l.id === v.lineId ? 'selected' : ''}>${l.number} ${esc(l.name)}</option>`).join('');
            const every = !v.rule.months;
            // 29th and 30th fall on a short month's last day (FundsCore.ruleDates).
            const days = Array.from({ length: 30 }, (_, i) => `<option value="${i + 1}" ${v.rule.day === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('')
                + `<option value="31" ${v.rule.day >= 31 ? 'selected' : ''}>Last day</option>`;
            const months = MONTHS.map((m, i) => `<label class="m-check"><input type="checkbox" name="month" value="${i + 1}" ${!every && v.rule.months.includes(i + 1) ? 'checked' : ''}/> ${m}</label>`).join('');
            const methods = Core.METHODS.map((/** @type {string} */ m) => `<option value="${m}" ${v.method === m ? 'selected' : ''}>${Core.METHOD_WORDS[m]}</option>`).join('');
            const marked = x ? data().marks.filter((mk) => mk.scheduledId === x.id).length : 0;
            const acts = x ? `<div class="budget-acts">
                ${!x.end || x.end > s.day ? `<button type="button" class="m-btn m-btn--secondary m-btn--sm" data-act="stop" data-id="${x.id}">${icon('stop_circle')}Stop after today</button>` : ''}
                ${marked ? '' : `<button type="button" class="m-btn m-btn--quiet m-btn--sm" data-act="remove" data-id="${x.id}">${icon('delete')}Delete</button>`}</div>
                <p class="budget-hint">${marked ? 'Stopping keeps its past dates and what was marked on them.' : 'Nothing is marked on it yet, so it can be deleted.'}</p>` : '';
            return `<div class="m-card budget-panel">${head(x ? 'Scheduled payment' : 'New', x ? esc(x.payee) : 'Scheduled payment')}
                <form class="budget-panel" data-form="scheduled">
                <label class="m-field"><span class="m-label">Paid to</span><input class="m-input" name="payee" required value="${esc(v.payee)}" placeholder="Faraway Mission"/></label>
                <div class="budget-fields funds-two">
                    <label class="m-field"><span class="m-label">Amount</span><span class="budget-money-in"><span>$</span><input name="amount" inputmode="decimal" required value="${v.cents ? plain(v.cents) : ''}"/></span></label>
                    <label class="m-field"><span class="m-label">How it's paid</span><select class="m-select" name="method">${methods}</select></label></div>
                <label class="m-field"><span class="m-label">Budget line</span><select class="m-select" name="lineId">${lineOpts}</select></label>
                <label class="m-field"><span class="m-label">Day of the month</span><select class="m-select" name="day">${days}</select></label>
                <fieldset class="m-field funds-months"><legend class="m-label">Months</legend>
                    <label class="m-check"><input type="checkbox" name="every" ${every ? 'checked' : ''} data-act="every"/> Every month</label>
                    <div class="funds-monthgrid" ${every ? 'hidden' : ''}>${months}</div></fieldset>
                <label class="m-field"><span class="m-label">Pay link (optional)</span><input class="m-input" name="payLink" type="url" value="${esc(v.payLink)}" placeholder="https://"/></label>
                <div class="budget-fields funds-two">
                    <label class="m-field"><span class="m-label">First on or after</span><input class="m-input" type="date" name="start" required value="${v.start}"/></label>
                    <label class="m-field"><span class="m-label">Last (optional)</span><input class="m-input" type="date" name="end" value="${v.end || ''}"/></label></div>
                <label class="m-field"><span class="m-label">Note (optional)</span><input class="m-input" name="note" value="${esc(v.note)}" placeholder="What it's for"/></label>
                ${err}<p class="budget-hint">Marked paid on its own when a QuickBooks charge from the same payee, for about the same amount, lands within ${Core.MATCH_DAYS} days of the date.</p>
                <div><button type="submit" class="m-btn m-btn--primary m-btn--sm">${x ? 'Save' : 'Add it'}</button></div></form>${acts}</div>`;
        }

        // ── Doing ────────────────────────────────────────────────────────────

        /** @param {() => Promise<*>} work @param {string} done */
        async function run(work, done) {
            try {
                await work();
                s.fieldError = null;
                s.notice = done;
                const lines = data().lines;
                const startMonth = data().startMonth;
                s.data = Object.assign(await Store.loadAll(opts.db), { lines, startMonth });
            } catch (err) {
                s.fieldError = /** @type {Error} */ (err).message;
                if (!s.side) s.notice = s.fieldError;
            }
            draw();
        }

        /** @param {string} key */
        const suggestion = (key) => Core.repeatingCharges(data().spending, data().scheduled, data().dismissed, s.day)
            .find((/** @type {*} */ g) => g.vendorKey === key);

        root.addEventListener('click', (/** @type {*} */ e) => {
            const el = e.target.closest('[data-act]');
            if (!el || el.tagName === 'SELECT' || el.type === 'checkbox') return;
            const id = el.dataset.id;
            s.notice = null;
            switch (el.dataset.act) {
                case 'retry': load(); return;
                case 'pick': s.side = { kind: 'edit', id }; s.fieldError = null; break;
                case 'new': s.side = { kind: 'new' }; s.fieldError = null; break;
                case 'all-upcoming': s.allUpcoming = !s.allUpcoming; break;
                case 'close': s.side = null; s.fieldError = null; break;
                case 'mark': run(() => Store.markByHand(opts.db, id, el.dataset.date, el.dataset.state, opts.uid),
                    el.dataset.state === 'paid' ? 'Marked paid.' : 'Skipped.'); return;
                case 'unmark': run(() => Store.clearMark(opts.db, el.dataset.mark), 'Taken back.'); return;
                case 'stop': run(async () => {
                    await Store.stopScheduled(opts.db, data().scheduled.find((x) => x.id === id), s.day);
                    s.side = null;
                }, 'Stopped. Its past dates stay.'); return;
                case 'remove': run(async () => {
                    await Store.removeScheduled(opts.db, id);
                    s.side = null;
                }, 'Deleted.'); return;
                case 'track': {
                    const g = suggestion(el.dataset.key);
                    if (!g) break;
                    const made = Core.fromRepeatingCharge(g, s.day);
                    // With no line (its charges still need a look), the form opens to pick one.
                    if (!made.lineId) { s.side = { kind: 'new', prefill: made }; break; }
                    run(async () => {
                        const saved = await Store.saveScheduled(opts.db, made);
                        s.side = { kind: 'edit', id: saved.id };
                    }, `${g.payee} is tracked now. Check the details on the right.`);
                    return;
                }
                case 'dismiss': {
                    const g = suggestion(el.dataset.key);
                    if (g) run(() => Store.dismiss(opts.db, g, opts.uid), `${g.payee} won't be offered again.`);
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

        root.addEventListener('change', (/** @type {*} */ e) => {
            const t = e.target;
            if (t.dataset.act === 'every') t.closest('fieldset').querySelector('.funds-monthgrid').hidden = t.checked;
            if (t.dataset.act === 'show-ended') { s.showEnded = t.checked; draw(); }
        });

        root.addEventListener('submit', (/** @type {*} */ e) => {
            const f = e.target;
            if (f.dataset.form !== 'scheduled') return;
            e.preventDefault();
            const field = (/** @type {string} */ n) => (f.elements[n] ? f.elements[n].value : '');
            const months = f.elements.every.checked ? null
                : Array.from(f.querySelectorAll('input[name="month"]:checked')).map((/** @type {*} */ x) => Number(x.value));
            const side = /** @type {Side} */ (s.side);
            run(async () => {
                const c = Budget.parseMoney(field('amount'));
                if (!c) throw new Error(Core.errorWords('bad-amount'));
                const saved = await Store.saveScheduled(opts.db, {
                    id: side.kind === 'edit' ? side.id : undefined,
                    payee: field('payee'), cents: c, lineId: field('lineId'), method: field('method'),
                    rule: { day: Number(field('day')), months }, payLink: field('payLink'), note: field('note'),
                    start: field('start'), end: field('end') || null,
                });
                s.side = { kind: 'edit', id: saved.id };
            }, side.kind === 'edit' ? 'Saved.' : 'Scheduled payment added.');
        });

        load();
        return { reload: load };
    }

    /** @type {*} */ (global).FinanceScheduledSection = { mount };
}(typeof window !== 'undefined' ? window : globalThis));
