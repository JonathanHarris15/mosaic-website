// Passage picker — how it moves.
//
// The picker redraws itself whole after every press, so nothing on screen
// survives for a stylesheet to animate. This compares what was there with
// what is there now, and plays the difference: a thing in both slides from
// its old place to its new one, and a thing only in the new one fades in.
//
//     const play = PassagePickerMotion.watch(popup);
//     redraw();
//     play();
//
// Anything that should move carries `data-move`, a name that stays the same
// from one drawing to the next. Movement explains what a press did. It never
// holds one up: a press during a movement starts from where things are.
// Somebody who has asked for less motion gets none of it.
//
// Loaded as a classic <script> before passage-picker.js.
(function (global) {
    'use strict';

    const EASE = 'cubic-bezier(0.2, 0, 0, 1)'; // --ease-standard
    const MOVE = 260;
    const FADE = 180;
    const STAGGER = 14;
    const FARTHEST = 260;

    const less = global.matchMedia('(prefers-reduced-motion: reduce)');

    /**
     * @param {any} el
     * @param {Record<string, any>} from
     * @param {Record<string, any>} to
     * @param {{duration?: number, delay?: number}} [options]
     */
    function animate(el, from, to, options) {
        if (less.matches) return null;
        return el.animate([from, to], { duration: MOVE, easing: EASE, fill: 'backwards', ...options });
    }

    const clamp = (/** @type {number} */ n) => Math.max(-FARTHEST, Math.min(FARTHEST, n));

    /** @param {any} popup */
    function look(popup) {
        const things = new Map();
        popup.querySelectorAll('[data-move]').forEach((/** @type {any} */ el) => {
            things.set(el.dataset.move, { rect: el.getBoundingClientRect(), open: el.getAttribute('aria-expanded') });
        });
        const numbers = new Map();
        popup.querySelectorAll('.passage-number').forEach((/** @type {any} */ el) => {
            numbers.set(el.dataset.number, { here: el.classList.contains('is-here'), ground: getComputedStyle(el).backgroundColor });
        });
        return { step: popup.dataset.step, testament: popup.dataset.testament, things, numbers };
    }

    // Newly chosen numbers fill in one after another, away from the one that
    // was already chosen, so a range is seen to be a range.
    /**
     * @param {any} popup
     * @param {Map<string, {here: boolean, ground: string}>} before
     */
    function fill(popup, before) {
        const all = [...popup.querySelectorAll('.passage-number')];
        const anchors = all.map((el, i) => (before.get(el.dataset.number)?.here ? i : -1)).filter(i => i >= 0);
        all.forEach((el, i) => {
            const was = before.get(el.dataset.number);
            const here = el.classList.contains('is-here');
            if (!was || was.here === here) return;
            const away = here && anchors.length ? Math.min(...anchors.map(a => Math.abs(a - i))) : 0;
            const color = was.here ? getComputedStyle(popup).backgroundColor : getComputedStyle(popup).color;
            animate(el, { backgroundColor: was.ground, color: color }, {}, { duration: FADE, delay: Math.min(away * STAGGER, FARTHEST) });
        });
    }

    /**
     * @param {any} popup
     * @returns {() => void} plays the change, once the popup is redrawn
     */
    function watch(popup) {
        if (less.matches) return () => {};
        const before = look(popup);
        return () => {
            const { step, testament } = popup.dataset;
            const body = popup.querySelector('.passage-body');
            const turned = step !== before.step;
            if (turned) {
                animate(body.firstElementChild, { opacity: 0, transform: `translateX(${step === 'verse' ? 32 : -32}px)` }, {});
            } else if (testament !== before.testament && !popup.querySelector('.is-searching')) {
                const list = popup.querySelector('.passage-testament.is-shown .passage-testament__list');
                const tabs = popup.querySelector('.passage-tabs');
                if (list && tabs && getComputedStyle(tabs).display !== 'none') {
                    animate(list, { opacity: 0, transform: `translateX(${testament === 'new' ? 32 : -32}px)` }, {});
                }
            }
            popup.querySelectorAll('[data-move]').forEach((/** @type {any} */ el) => {
                if (turned && body.contains(el)) return;
                const was = before.things.get(el.dataset.move);
                if (!was) {
                    // A book opening uncovers its chapters from under its
                    // name, and moves as one with them.
                    if (el.classList.contains('passage-open')) {
                        const row = el.firstElementChild;
                        const from = before.things.get(row.dataset.move);
                        const y = from ? clamp(from.rect.top - row.getBoundingClientRect().top) : 0;
                        animate(el, { transform: `translateY(${y}px)`, clipPath: 'inset(0 0 calc(100% - 44px) 0 round 10px)' },
                            { transform: 'none', clipPath: 'inset(0 0 0 0 round 10px)' });
                    } else animate(el, { opacity: 0 }, {}, { duration: FADE });
                    return;
                }
                const now = el.getBoundingClientRect();
                const x = clamp(was.rect.left - now.left);
                const y = clamp(was.rect.top - now.top);
                // Hidden on one side of the change, so it has no old place.
                const carried = el.closest('.passage-open') && !before.things.has(el.parentElement.dataset.move);
                if (!carried && was.rect.width && now.width && (Math.abs(x) > 1 || Math.abs(y) > 1)) {
                    animate(el, { transform: `translate(${x}px, ${y}px)` }, {});
                }
                const open = el.getAttribute('aria-expanded');
                if (open !== was.open) {
                    animate(el.querySelector('.material-symbols-outlined'), { transform: `rotate(${open === 'true' ? 0 : 180}deg)` }, {});
                }
            });
            fill(popup, before.numbers);
        };
    }

    // A popup rises out of its field. A sheet comes up from the foot of the
    // screen while the page behind it dims.
    /**
     * @param {any} popup
     * @param {any} shade
     * @param {boolean} sheet
     */
    function hiddenAt(popup, shade, sheet) {
        return [[popup, sheet ? { transform: 'translateY(100%)' } : { opacity: 0, transform: 'translateY(8px)' }], [shade, { opacity: 0 }]];
    }

    /**
     * @param {any} popup
     * @param {any} shade
     * @param {boolean} sheet
     */
    function enter(popup, shade, sheet) {
        [popup, shade].forEach(el => { el.getAnimations().forEach((/** @type {any} */ a) => a.cancel()); el.hidden = false; });
        hiddenAt(popup, shade, sheet).forEach(([el, from]) => animate(el, from, {}, { duration: sheet ? 320 : 200 }));
    }

    /**
     * @param {any} popup
     * @param {any} shade
     * @param {boolean} sheet
     */
    function leave(popup, shade, sheet) {
        hiddenAt(popup, shade, sheet).forEach(([el, to]) => {
            const gone = animate(el, {}, to, { duration: sheet ? 220 : 140 });
            if (gone) gone.onfinish = () => { el.hidden = true; };
            else el.hidden = true;
        });
    }

    global.PassagePickerMotion = { watch: watch, enter: enter, leave: leave };
})(/** @type {any} */ (window));
