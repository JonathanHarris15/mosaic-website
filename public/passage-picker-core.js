// Passage picker — what each press does to a reference.
//
// The picker is three questions in order: which book, which chapter, which
// verse. This module holds where somebody is in them and what the field reads
// after every press. It draws nothing (public/passage-picker.js does) and
// reads references through ScriptureReference, so the field, the picker and a
// printed page can never disagree about what was meant.
//
// A press never throws away something it was not aimed at. Words that are not
// a passage stay in the field beside the passages around them.
//
// Loaded as a classic <script> after scripture-reference-core.js. Also
// module.exports for Node tests.
(function (global) {
    'use strict';

    const Reference = (typeof module !== 'undefined' && module.exports)
        ? require('./scripture-reference-core.js')
        : /** @type {any} */ (global).ScriptureReference;

    /** @typedef {import('./scripture-reference-core.js').PassageRef} PassageRef */
    /** @typedef {import('./scripture-reference-core.js').ReferencePart} ReferencePart */

    /**
     * `at` is the part being picked; one past the end means a new one.
     * `saved` is true until the first verse press on a passage that was
     * already there, so correcting 29 to 30 does not make it 29-30.
     * `reaching` is on while the next verse press is the end of a range.
     * @typedef {{parts: ReferencePart[], at: number, step: 'book'|'verse',
     *   openBook: string, chapter: number, like: string[],
     *   saved: boolean, reaching: boolean}} PickerState
     */

    /** @param {PickerState} state */
    function current(state) {
        const part = state.parts[state.at];
        return (part && part.ref) || null;
    }

    /**
     * @param {string} text what the field reads
     * @returns {PickerState}
     */
    function start(text) {
        const typed = String(text || '');
        const parts = Reference.parse(typed).parts;
        const another = /[;,&]\s*$/.test(typed);
        return aimAt(parts, another ? parts.length : Math.max(0, parts.length - 1));
    }

    /**
     * @param {ReferencePart[]} parts
     * @param {number} at
     * @returns {PickerState}
     */
    function aimAt(parts, at) {
        const part = parts[at];
        if (part && part.ref) {
            return {
                parts, at, step: 'verse', openBook: part.ref.book, chapter: part.ref.endChapter,
                like: [], saved: true, reaching: false,
            };
        }
        // Letters with no number yet are somebody partway through a book.
        const name = part && /^(\d\s*)?[a-z.\s]+$/i.test(part.text) ? part.text : '';
        const like = name ? Reference.booksLike(name) : [];
        const before = parts.slice(0, at).reverse().find(p => p.ref);
        const book = like.length === 1 ? like[0] : (!part && before && before.ref ? before.ref.book : '');
        return { parts, at, step: 'book', openBook: book, chapter: 0, like, saved: false, reaching: false };
    }

    /**
     * What the field reads now.
     * @param {PickerState} state
     */
    function valueOf(state) {
        let text = '';
        /** @type {PassageRef[]} */
        let run = [];
        const settle = () => {
            if (run.length) text += (text ? '; ' : '') + Reference.format(run);
            run = [];
        };
        state.parts.forEach(part => {
            if (part.ref) { run.push(part.ref); return; }
            settle();
            const word = /^(and|&)$/i.test(part.mark);
            text += (text ? (word ? ` ${part.mark} ` : `${part.mark || ';'} `) : '') + part.text;
        });
        settle();
        return text;
    }

    /**
     * @param {PickerState} state
     * @param {PassageRef} ref
     * @returns {ReferencePart[]}
     */
    function withRef(state, ref) {
        const parts = state.parts.slice();
        parts[state.at] = { text: '', mark: ';', ref: ref, why: '' };
        return parts;
    }

    /**
     * @param {string} book
     * @param {number} chapter
     * @param {number|null} [from]
     * @param {number|null} [to]
     * @returns {PassageRef}
     */
    function passage(book, chapter, from = null, to = from) {
        return { book, startChapter: chapter, startVerse: from, endChapter: chapter, endVerse: to };
    }

    /**
     * Opens a book's chapters, or closes them. The field does not change: a
     * book on its own is not a passage.
     * @param {PickerState} state
     * @param {string} book
     * @returns {PickerState}
     */
    function pressBook(state, book) {
        const open = state.openBook === book ? '' : book;
        const next = { ...state, openBook: open, reaching: false };
        return open && Reference.chaptersIn(book) === 1 ? pressChapter(next, 1) : next;
    }

    /**
     * The whole chapter, until a verse narrows it.
     * @param {PickerState} state
     * @param {number} chapter
     * @returns {PickerState}
     */
    function pressChapter(state, chapter) {
        const parts = withRef(state, passage(state.openBook, chapter));
        return { ...state, parts, chapter, step: 'verse', like: [], saved: false, reaching: false };
    }

    /** @param {PassageRef} ref */
    function isOneVerse(ref) {
        return ref.startVerse !== null && ref.startChapter === ref.endChapter && ref.startVerse === ref.endVerse;
    }

    /**
     * @param {PickerState} state
     * @param {number} verse
     * @returns {PickerState}
     */
    function pressVerse(state, verse) {
        const ref = current(state);
        if (!ref) return state;
        const chapter = state.chapter;
        let next = passage(ref.book, chapter, verse);
        if (state.reaching) {
            next = { ...ref, endChapter: chapter, endVerse: verse };
            delete next.endPart;
        } else if (!state.saved && ref.startVerse !== null && isOneVerse(ref)) {
            next = ref.startVerse === verse ? passage(ref.book, chapter)
                : passage(ref.book, chapter, Math.min(ref.startVerse, verse), Math.max(ref.startVerse, verse));
        }
        return { ...state, parts: withRef(state, next), saved: false, reaching: false };
    }

    /** @param {PickerState} state */
    function wholeChapter(state) {
        const ref = current(state);
        if (!ref) return state;
        const parts = withRef(state, passage(ref.book, ref.startChapter));
        return { ...state, parts, chapter: ref.startChapter, saved: false, reaching: false };
    }

    // The next verse press ends the range, in the chapter after this one.
    /** @param {PickerState} state */
    function reachOn(state) {
        const ref = current(state);
        if (!ref || !canReachOn(state)) return state;
        return { ...state, chapter: ref.endChapter + 1, reaching: true };
    }

    /** @param {PickerState} state */
    function canReachOn(state) {
        const ref = current(state);
        return !!ref && ref.startVerse !== null && !state.reaching
            && ref.endChapter < Reference.chaptersIn(ref.book);
    }

    /** @param {PickerState} state */
    function addAnother(state) {
        return aimAt(state.parts, state.parts.length);
    }

    /**
     * @param {PickerState} state
     * @param {number} index
     */
    function edit(state, index) {
        return aimAt(state.parts, index);
    }

    /**
     * @param {PickerState} state
     * @param {number} index
     */
    function remove(state, index) {
        const parts = state.parts.filter((_, i) => i !== index);
        return aimAt(parts, Math.max(0, parts.length - 1));
    }

    /**
     * @param {PickerState} state
     * @param {'book'|'verse'} step
     * @returns {PickerState}
     */
    function goTo(state, step) {
        const ref = current(state);
        if (step === 'verse' && !ref) return state;
        return {
            ...state, step: step, reaching: false,
            openBook: ref ? ref.book : state.openBook, chapter: ref ? ref.endChapter : 0,
        };
    }

    /**
     * @param {PassageRef} ref
     * @param {string} book
     * @param {number} chapter
     * @param {number} verse
     */
    function covers(ref, book, chapter, verse) {
        if (ref.book !== book || chapter < ref.startChapter || chapter > ref.endChapter) return false;
        const afterStart = chapter > ref.startChapter || verse >= (ref.startVerse || 1);
        const beforeEnd = chapter < ref.endChapter || ref.endVerse === null || verse <= ref.endVerse;
        return afterStart && beforeEnd;
    }

    /**
     * Whether a verse of the chapter on show is in the passage being picked,
     * in another passage of the same reference, or in none.
     * @param {PickerState} state
     * @param {number} verse
     * @returns {'here'|'elsewhere'|''}
     */
    function verseIs(state, verse) {
        const ref = current(state);
        if (!ref) return '';
        if (covers(ref, ref.book, state.chapter, verse)) return 'here';
        return state.parts.some(p => p.ref && covers(p.ref, ref.book, state.chapter, verse)) ? 'elsewhere' : '';
    }

    /**
     * Whether any passage touches a book, or one chapter of it.
     * @param {PickerState} state
     * @param {string} book
     * @param {number} [chapter]
     */
    function touches(state, book, chapter) {
        return state.parts.some(p => p.ref && p.ref.book === book
            && (chapter === undefined || (chapter >= p.ref.startChapter && chapter <= p.ref.endChapter)));
    }

    const PassagePickerCore = {
        start, valueOf, current, isOneVerse, pressBook, pressChapter, pressVerse, wholeChapter,
        reachOn, canReachOn, addAnother, edit, remove, goTo, verseIs, touches,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = PassagePickerCore;
    }
    if (global) {
        global.PassagePickerCore = PassagePickerCore;
    }
})(typeof window !== 'undefined' ? window : null);
