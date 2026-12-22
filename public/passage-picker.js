// Passage picker — the popup under a scripture field.
//
// The field is an ordinary text box. Anything may be typed in it. While it is
// open, this popup shows how the text was read and lets the same reference be
// built by pressing: a book opens its chapters in place, a chapter opens its
// verses. Both write the one string the Sunday stores (ADR 0079).
//
// There is one popup on a page, hung on <body>, so no list box or table cell
// can clip it and it is one size wherever it opens. Below 760px it is a sheet
// at the foot of the screen with its own text box, because the field behind
// it would be covered.
//
// Every press rule is in passage-picker-core.js. This file draws and listens.
//
//     PassagePicker.attach(input, value => …, { onClose })
//
// Loaded as a classic <script> after passage-picker-core.js and
// passage-picker-motion.js, which plays the change between two drawings. Usage colours
// come from UsageStats.scriptureHeatMap, which the page builds at startup;
// without it the picker works and shows none.
(function (global) {
    'use strict';

    const Core = global.PassagePickerCore;
    const Reference = global.ScriptureReference;
    const Motion = global.PassagePickerMotion;

    const SHEET = global.matchMedia('(max-width: 760px)');
    const WIDTH = 720;
    const HEIGHT = 488;
    const MARGIN = 8;

    const TESTAMENTS = [
        { key: 'old', name: 'Old Testament', groups: [['Law', 0, 5], ['History', 5, 17], ['Poetry', 17, 22], ['Prophets', 22, 39]] },
        { key: 'new', name: 'New Testament', groups: [['Gospels and Acts', 39, 44], ['Letters', 44, 65], ['Prophecy', 65, 66]] },
    ];

    /**
     * `opened` is the text when the picker opened, `told` what the page was
     * last given.
     * @typedef {{onChange: (value: string) => void, onClose?: () => void, told: string, opened: string}} Hooks
     */
    /** @type {WeakMap<HTMLInputElement, Hooks>} */
    const attached = new WeakMap();
    // Made on first use. Nothing below reads these before open() has set them.
    /** @type {any} */
    let popup = null;
    /** @type {any} what dims the page behind a sheet */
    let shade = null;
    /** @type {any} the input it is open for, or null */
    let field = null;
    /** @type {any} a PickerState */
    let state = null;
    // Which list the sheet shows.
    let testament = 'old';

    /** @param {unknown} text */
    const escapeHtml = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
    /** @param {string} name */
    const icon = name => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
    /** @param {string} book */
    const testamentOf = book => (Reference.BOOKS.indexOf(book) < 39 ? 'old' : 'new');

    // ── Usage ───────────────────────────────────────────────────────────────

    const heatMap = () => (global.UsageStats && global.UsageStats.scriptureHeatMap) || null;

    /**
     * @param {string} book
     * @param {number} [chapter]
     * @param {number} [verse]
     */
    function usage(book, chapter, verse) {
        const map = heatMap();
        if (!map) return { count: 0, level: 0, label: '' };
        const stat = verse ? map.verseStats[`${book}-${chapter}-${verse}`]
            : chapter ? map.chapterStats[`${book}-${chapter}`]
                : { count: map.bookCounts[book] || 0, lastUsed: null };
        const most = verse ? map.maxVerseCount : chapter ? map.maxChapterCount : map.maxBookCount;
        const count = (stat && stat.count) || 0;
        const place = Reference.nameOf(book) + (chapter ? ` ${chapter}` : '') + (verse ? `:${verse}` : '');
        return {
            count: count,
            level: global.UsageStats.heatLevel(count, most),
            label: `${place} — ${global.UsageStats.formatLabel(stat)}`,
        };
    }

    // ── Drawing ─────────────────────────────────────────────────────────────

    /**
     * @param {string} press what pressing one does
     * @param {string} place the book or chapter they belong to
     * @param {number} count
     * @param {(n: number) => string} stateOf
     * @param {(n: number) => {level: number, label: string}} usageOf
     */
    function numbers(press, place, count, stateOf, usageOf) {
        return `<div class="passage-numbers">${Array.from({ length: count }, (_, i) => {
            const n = i + 1;
            const used = usageOf(n);
            const is = stateOf(n);
            return `<button type="button" class="passage-number passage-number--used${used.level} ${is ? 'is-' + is : ''}"
                data-press="${press}" data-value="${n}" data-number="${escapeHtml(place)} ${n}" data-usage="${escapeHtml(used.label)}"
                aria-label="${press === 'pressVerse' ? 'Verse' : 'Chapter'} ${n}" aria-pressed="${is === 'here'}">${n}</button>`;
        }).join('')}</div>`;
    }

    /** @param {string} book */
    function bookRow(book) {
        const open = state.openBook === book;
        const used = usage(book);
        const row = `<button type="button" class="passage-book ${open ? 'is-open' : ''} ${Core.touches(state, book) ? 'is-chosen' : ''}"
            data-move="${escapeHtml(book)}" data-press="pressBook" data-value="${escapeHtml(book)}" aria-expanded="${open}">
            <span class="passage-book__name">${escapeHtml(book)}</span>
            ${used.count ? `<span class="passage-book__used passage-number--used${used.level}" title="${escapeHtml(used.label)}">${used.count}×</span>` : ''}
            ${icon('expand_more')}</button>`;
        if (!open) return row;
        return `<div class="passage-open" data-move="open ${escapeHtml(book)}">${row}${numbers('pressChapter', book, Reference.chaptersIn(book),
            n => (Core.touches(state, book, n) ? 'here' : ''), n => usage(book, n))}</div>`;
    }

    function bookStep() {
        const searching = state.like.length > 0;
        const lists = TESTAMENTS.map(t => {
            const rows = t.groups.map(([name, from, to]) => {
                const books = Reference.BOOKS.slice(from, to).filter((/** @type {string} */ b) => !searching || state.like.includes(b));
                return books.length ? `<h4 class="passage-group" data-move="group ${name}">${name}</h4>${books.map(bookRow).join('')}` : '';
            }).join('');
            return `<section class="passage-testament ${testament === t.key ? 'is-shown' : ''}" data-testament="${t.key}" aria-label="${t.name}">
                <h3 class="passage-testament__name">${t.name}</h3>
                <div class="passage-testament__list" data-keep-scroll="${t.key}">${rows || '<p class="passage-none">No match here.</p>'}</div></section>`;
        }).join('');
        const tabs = TESTAMENTS.map(t => `<button type="button" role="tab" data-tab="${t.key}" aria-selected="${testament === t.key}">${t.name}</button>`).join('');
        return `${searching ? '' : `<div class="passage-tabs" role="tablist">${tabs}<i class="passage-mark" data-move="tab"></i></div>`}
            <div class="passage-testaments ${searching ? 'is-searching' : ''}">${lists}</div>`;
    }

    /** @param {import('./scripture-reference-core.js').PassageRef} ref */
    function verseHint(ref) {
        const chapter = `${Reference.nameOf(ref.book)} ${state.chapter}`;
        if (state.reaching) return `Press the last verse, in chapter ${state.chapter}.`;
        if (ref.startVerse === null) return `All of ${chapter} is chosen. Press a verse to narrow it.`;
        if (state.saved) return 'Press a verse to change this passage.';
        if (Core.isOneVerse(ref)) return 'Press another verse to make a range.';
        return 'Press a verse to start over.';
    }

    function verseStep() {
        const ref = Core.current(state);
        const whole = ref.startVerse === null;
        const next = Core.canReachOn(state)
            ? `<button type="button" class="m-btn m-btn--sm m-btn--quiet" data-press="reachOn">On to chapter ${ref.endChapter + 1}</button>` : '';
        return `<div class="passage-verses">
            <div class="passage-verses__bar"><p>${escapeHtml(verseHint(ref))}</p>
                ${next}${whole ? '' : '<button type="button" class="m-btn m-btn--sm m-btn--quiet" data-press="wholeChapter">Whole chapter</button>'}</div>
            <div class="passage-verses__scroll" data-keep-scroll="verses">${numbers('pressVerse', `${ref.book} ${state.chapter}`, Reference.versesIn(ref.book, state.chapter),
                n => (whole ? '' : Core.verseIs(state, n)), n => usage(ref.book, state.chapter, n))}</div></div>`;
    }

    /**
     * @param {import('./scripture-reference-core.js').ReferencePart} part
     * @param {number} index
     */
    function chip(part, index) {
        const on = index === state.at;
        const name = part.ref ? Reference.format([part.ref]) : part.text;
        const words = part.ref ? escapeHtml(name) : `${escapeHtml(name)}<span class="passage-chip__why">${escapeHtml(part.why)}</span>`;
        return `<span data-move="chip ${escapeHtml(name)}" class="passage-chip ${on ? 'is-on' : ''} ${part.ref ? '' : 'is-unread'}">
            <button type="button" data-press="edit" data-value="${index}" aria-current="${on}">${words}</button>
            <button type="button" data-press="remove" data-value="${index}" aria-label="Remove ${escapeHtml(name)}">${icon('close')}</button></span>`;
    }

    function draw() {
        const ref = Core.current(state);
        const adding = state.parts.length > 0 && state.at >= state.parts.length;
        const spot = ref ? `${Reference.nameOf(ref.book)} ${state.chapter}` : '';
        const verse = ref && ref.startVerse !== null ? Reference.format([ref]).replace(/^.*?:/, '') : '';
        /** @type {(key: string, name: string, value: string, enabled: boolean) => string} */
        const step = (key, name, value, enabled) => `<button type="button" data-press="goTo" data-value="${key}"
            ${state.step === key ? 'aria-current="step"' : ''} ${enabled ? '' : 'disabled'}><span class="${value && key === 'book' ? 'passage-wide' : ''}">${name}</span><b>${escapeHtml(value)}</b></button>`;
        const legend = heatMap() ? `<span class="passage-legend">Used less<i class="passage-number--used0"></i><i class="passage-number--used1"></i><i class="passage-number--used2"></i><i class="passage-number--used3"></i>more</span>` : '';

        popup.querySelector('[data-region="chips"]').innerHTML = `<div class="passage-chips" data-keep-scroll="chips">
                ${state.parts.map(chip).join('')}
                ${adding ? '<span class="passage-chip is-on is-new" data-move="chip">New passage</span>' : ''}
                ${state.parts.length ? '' : '<p class="passage-none passage-wide">Type a passage, or press one below.</p>'}</div>
            ${state.parts.length && !adding ? `<button type="button" class="m-btn m-btn--sm m-btn--secondary" data-move="add" data-press="addAnother">${icon('add')}<span>Add<span class="passage-wide"> another</span></span></button>` : ''}
            <button type="button" class="m-btn m-btn--sm m-btn--primary" data-done>Done</button>`;
        popup.querySelector('[data-region="steps"]').innerHTML =
            step('book', 'Book and chapter', spot, true) + step('verse', 'Verse', verse, !!ref) + '<i class="passage-mark" data-move="step"></i>';
        popup.dataset.step = state.step;
        popup.dataset.testament = testament;
        popup.querySelector('[data-region="body"]').innerHTML = state.step === 'verse' && ref ? verseStep() : bookStep();
        popup.querySelector('[data-region="foot"]').innerHTML = `<span data-usage-line></span>${legend}`;
        const box = popup.querySelector('.passage-sheet-field');
        if (document.activeElement !== box) box.value = field.value;
    }

    // Redraws in place: lists stay where they were scrolled, and the button
    // the keyboard was on is still the one it is on.
    function redraw() {
        /** @type {Record<string, number>} */
        const kept = {};
        popup.querySelectorAll('[data-keep-scroll]').forEach((/** @type {any} */ el) => { kept[el.dataset.keepScroll] = el.scrollTop; });
        const active = popup.contains(document.activeElement) ? /** @type {HTMLElement} */ (document.activeElement) : null;
        const focused = active && active.dataset.press ? `[data-press="${active.dataset.press}"][data-value="${active.dataset.value || ''}"]` : '';
        draw();
        popup.querySelectorAll('[data-keep-scroll]').forEach((/** @type {any} */ el) => { el.scrollTop = kept[el.dataset.keepScroll] || 0; });
        const chips = popup.querySelector('.passage-chips');
        const on = chips.querySelector('.is-on');
        if (on) chips.scrollLeft = on.offsetLeft + on.offsetWidth - chips.clientWidth;
        if (focused) {
            const again = popup.querySelector(focused)
                || popup.querySelector('.passage-number.is-here, .passage-number, .passage-book.is-open');
            if (again) again.focus({ preventScroll: true });
        }
    }

    // Scrolls `box` only, and only as far as it takes: the end of the thing in
    // view, unless that would push its start out of the top.
    /**
     * @param {Element} box
     * @param {Element} first
     * @param {Element} last
     */
    function bringIntoView(box, first, last) {
        // The group's name stays at the top of the list, over what scrolls.
        const group = /** @type {any} */ (box.querySelector('.passage-group'));
        const top = first.getBoundingClientRect().top - box.getBoundingClientRect().top - (group ? group.offsetHeight : 0);
        const over = last.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;
        if (top < 0) box.scrollTop += top;
        else if (over > 0) box.scrollTop += Math.min(over + MARGIN, top);
    }

    function showOpenBook() {
        const row = popup.querySelector('.passage-book.is-open');
        if (row) bringIntoView(row.closest('.passage-testament__list'), row, row.nextElementSibling || row);
    }

    function place() {
        if (!field) return;
        if (!field.isConnected) { close(); return; }
        if (SHEET.matches) {
            // The part of the screen the keyboard leaves.
            const view = global.visualViewport;
            const seen = view ? view.height : global.innerHeight;
            const under = view ? Math.max(0, global.innerHeight - view.height - view.offsetTop) : 0;
            popup.style.cssText = `bottom: ${under}px; height: ${Math.min(640, Math.round(seen * 0.86))}px;`;
            return;
        }
        const rect = field.getBoundingClientRect();
        const lowest = global.innerHeight - HEIGHT - MARGIN;
        let top = rect.bottom + 6;
        if (top > lowest) top = rect.top - 6 - HEIGHT >= MARGIN ? rect.top - 6 - HEIGHT : Math.max(MARGIN, lowest);
        const left = Math.max(MARGIN, Math.min(rect.left, global.innerWidth - WIDTH - MARGIN));
        popup.style.cssText = `top: ${top}px; left: ${left}px;`;
    }

    // ── Listening ───────────────────────────────────────────────────────────

    /** @param {string} value */
    function tell(value) {
        const hooks = /** @type {Hooks} */ (attached.get(field));
        if (hooks.told === value) return;
        hooks.told = value;
        hooks.onChange(value);
    }

    /**
     * @param {string} name a PassagePickerCore press
     * @param {string|number|undefined} value
     */
    function press(name, value) {
        const before = popup.querySelector(`[data-press="pressBook"][data-value="${value}"]`);
        const list = name === 'pressBook' && before ? before.closest('.passage-testament__list') : null;
        const was = list && before.getBoundingClientRect().top;
        const { step, parts } = state;

        state = Core[name](state, value);
        // Looking around changes no passage, so it changes no text.
        if (state.parts !== parts) {
            field.value = Core.valueOf(state);
            tell(field.value);
        }
        if (state.openBook && name !== 'pressBook') testament = testamentOf(state.openBook);
        const play = Motion.watch(popup);
        redraw();
        popup.querySelector('.passage-sheet-field').value = field.value;

        // The row pressed stays under the finger when a book above it closes.
        const row = list && popup.querySelector(`[data-press="pressBook"][data-value="${value}"]`);
        if (row) row.closest('.passage-testament__list').scrollTop += row.getBoundingClientRect().top - was;
        if (state.step !== step && state.step === 'verse') popup.querySelector('.passage-verses__scroll').scrollTop = 0;
        showOpenBook();
        play();
    }

    // Typed text is passed on as it stands only once it reads as passages, or
    // the picker closes. Half a word is not saved because somebody paused.
    /** @param {string} text */
    function typed(text) {
        state = Core.start(text);
        if (state.openBook) testament = testamentOf(state.openBook);
        const read = Reference.parse(text);
        if (read.ok || !text.trim()) tell(Reference.format(read.refs));
        const play = Motion.watch(popup);
        redraw();
        showOpenBook();
        play();
    }

    /** @param {any} event */
    function onKey(event) {
        const typing = event.target === field || event.target.classList.contains('passage-sheet-field');
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close();
        } else if (event.key === 'Enter' && typing) {
            event.preventDefault();
            const book = state.like[0];
            if (!book) { close(); return; }
            // Enter on half a book finishes the word and shows its chapters.
            const text = field.value.replace(/(\d\s*)?[a-z.\s]+$/i, (/** @type {string} */ m) => (/^\s/.test(m) ? ' ' : '') + Reference.nameOf(book) + ' ');
            field.value = text;
            event.target.value = text;
            typed(text);
        } else if (event.key === 'ArrowDown' && typing) {
            const first = popup.querySelector('.passage-number.is-here, .passage-book.is-open, .passage-book, .passage-number');
            if (first) { event.preventDefault(); first.focus(); }
        }
    }

    function build() {
        popup = document.createElement('div');
        popup.className = 'passage-picker';
        popup.setAttribute('role', 'dialog');
        popup.setAttribute('aria-label', 'Choose a passage');
        popup.hidden = true;
        popup.innerHTML = `<input class="m-input passage-sheet-field" type="text" aria-label="Type a passage" placeholder="Type a passage"
                autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="done">
            <div class="passage-top" data-region="chips"></div><div class="passage-steps" data-region="steps"></div>
            <div class="passage-body" data-region="body"></div><div class="passage-foot" data-region="foot"></div>`;
        shade = document.createElement('div');
        shade.className = 'passage-shade';
        shade.hidden = true;
        document.body.append(shade, popup);

        popup.addEventListener('click', (/** @type {any} */ event) => {
            // The page has outside-click handlers of its own. This is not outside.
            event.stopPropagation();
            const button = event.target.closest('button');
            if (!button) return;
            if ('done' in button.dataset) { close(); return; }
            if (button.dataset.tab) {
                const play = Motion.watch(popup);
                testament = button.dataset.tab;
                redraw();
                play();
                return;
            }
            const { press: name, value } = button.dataset;
            if (name) press(name, value !== undefined && /^\d+$/.test(value) ? Number(value) : value);
        });
        popup.addEventListener('input', (/** @type {any} */ event) => {
            field.value = event.target.value;
            typed(field.value);
        });
        popup.addEventListener('keydown', onKey);
        // A mouse wheel turns one way. Over the passages it moves along them.
        popup.addEventListener('wheel', (/** @type {any} */ event) => {
            const chips = event.target.closest('.passage-chips');
            if (!chips || !event.deltaY || chips.scrollWidth <= chips.clientWidth) return;
            event.preventDefault();
            chips.scrollLeft += event.deltaY;
        }, { passive: false });
        /** @param {any} event */
        const point = event => {
            const from = event.target.closest('[data-usage]');
            const line = popup.querySelector('[data-usage-line]');
            if (line) line.textContent = from ? from.dataset.usage : '';
        };
        popup.addEventListener('pointerover', point);
        popup.addEventListener('focusin', point);

        /** @param {any} event */
        const leave = event => {
            if (field && event.target !== field && !popup.contains(event.target)) close();
        };
        // Beside a sheet the whole tap has to land first. Closing as the
        // finger goes down would hand the rest of it to whatever is behind.
        document.addEventListener('pointerdown', event => { if (!SHEET.matches) leave(event); }, true);
        document.addEventListener('click', event => { if (SHEET.matches) leave(event); }, true);
        document.addEventListener('focusin', leave);
        document.addEventListener('keydown', event => { if (field && event.key === 'Escape') close(); });
        document.addEventListener('scroll', event => {
            if (field && !(event.target instanceof Element && popup.contains(event.target))) place();
        }, { capture: true, passive: true });
        global.addEventListener('resize', place);
        if (global.visualViewport) global.visualViewport.addEventListener('resize', place);
    }

    /** @param {HTMLInputElement} input */
    function open(input) {
        if (field === input || input.disabled) return;
        if (field) close();
        if (!popup) build();
        field = input;
        const hooks = /** @type {Hooks} */ (attached.get(input));
        hooks.told = input.value;
        hooks.opened = input.value;
        state = Core.start(input.value);
        testament = state.openBook ? testamentOf(state.openBook) : 'old';
        input.classList.add('is-picking');
        popup.inert = false;
        document.documentElement.classList.toggle('has-passage-sheet', SHEET.matches);
        draw();
        place();
        Motion.enter(popup, shade, SHEET.matches);
        showOpenBook();
        // The sheet covers the field, so the keyboard stays down until asked.
        if (SHEET.matches) input.blur();
    }

    function close() {
        const input = field;
        if (!input) return;
        const hooks = /** @type {Hooks} */ (attached.get(input));
        // A reference nobody touched is left exactly as it was saved.
        if (input.value !== hooks.opened) {
            const read = Reference.parse(input.value);
            input.value = read.ok ? Reference.format(read.refs) : input.value.trim();
        }
        tell(input.value);
        field = null;
        // Out of reach at once, though it is still on its way off the screen.
        popup.inert = true;
        Motion.leave(popup, shade, SHEET.matches);
        input.classList.remove('is-picking');
        document.documentElement.classList.remove('has-passage-sheet');
        if (hooks.onClose) hooks.onClose();
    }

    /**
     * Makes a text input a scripture field.
     * @param {HTMLInputElement} input
     * @param {(value: string) => void} onChange every settled change
     * @param {{onClose?: () => void}} [options]
     */
    function attach(input, onChange, options) {
        attached.set(input, { onChange: onChange, onClose: options && options.onClose, told: input.value, opened: input.value });
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.classList.add('passage-field');
        // A tap on a phone opens the sheet, which has the box to type in.
        const settle = () => { input.readOnly = SHEET.matches; };
        settle();
        SHEET.addEventListener('change', settle);
        // Beside a sheet, the tap that opens it must not be the one that
        // closes it, so it waits for the whole tap.
        input.addEventListener('focus', () => { if (!SHEET.matches) open(input); });
        input.addEventListener('click', () => open(input));
        input.addEventListener('input', () => { if (field !== input) open(input); typed(input.value); });
        input.addEventListener('keydown', event => {
            if (field === input) onKey(event);
            else if (event.key === 'Enter' || event.key === 'ArrowDown') { event.preventDefault(); open(input); }
        });
    }

    // The value changed somewhere else: another editor, another Sunday, or the
    // page finishing its load. An open picker follows until something in it has
    // been changed; after that, what is being typed stands.
    /**
     * @param {HTMLInputElement} input
     * @param {string} value
     */
    function show(input, value) {
        const text = value || '';
        const hooks = attached.get(input);
        if (!hooks || input.value === text || (field === input && input.value !== hooks.opened)) return;
        input.value = text;
        if (field !== input) return;
        hooks.opened = text;
        hooks.told = text;
        state = Core.start(text);
        redraw();
    }

    global.PassagePicker = { attach: attach, show: show, open: open, close: close };
})(/** @type {any} */ (window));
