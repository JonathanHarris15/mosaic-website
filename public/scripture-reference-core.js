// Scripture reference — what a typed reference names, and how one is written.
//
// "Proverbs 14:29; 15:5" is one citation holding two passages. This module is
// the one reading of that text: which passages it holds, which part of it
// could not be read, and the text those passages are written back as. It
// stores nothing. The Sunday still keeps the reference as typed (ADR 0079).
//
// A bare number is where readers disagree. "Matthew 16:13-17; 21-23" is how
// this church writes two parts of one chapter; the ESV service hears chapters
// 21 to 23. So a caller about to ask for verses writes the reference out in
// full first (`format` with `explicit`) and leaves nothing to be guessed.
//
// Loaded as a classic <script> after bible-data.js. Also module.exports for
// Node tests.
(function (global) {
    'use strict';

    /**
     * One unbroken passage. No verses means the whole chapter, or chapters.
     * A part is the letter on half a verse: the b of "8b".
     * @typedef {{book: string, startChapter: number, startVerse: number|null,
     *   endChapter: number, endVerse: number|null,
     *   startPart?: string, endPart?: string}} PassageRef
     */

    /**
     * One stretch of the typed text between separators, and the separator
     * typed before it.
     * @typedef {{text: string, mark: string, ref: PassageRef|null, why: string}} ReferencePart
     */

    /** @type {Record<string, number[]>} */
    const BIBLE = (typeof module !== 'undefined' && module.exports)
        ? require('./bible-data.js')
        : /** @type {any} */ (global).BIBLE_DATA;
    const BOOKS = Object.keys(BIBLE);

    // Short forms that are not simply the start of the book's name, or that
    // are the start of more than one and mean only one of them.
    /** @type {Record<string, string>} */
    const SHORT = {
        gn: 'Genesis', ex: 'Exodus', lv: 'Leviticus', nm: 'Numbers', nb: 'Numbers', dt: 'Deuteronomy',
        jos: 'Joshua', jdg: 'Judges', jdgs: 'Judges', jgs: 'Judges', rt: 'Ruth', rth: 'Ruth',
        jb: 'Job', ps: 'Psalms', pss: 'Psalms', psm: 'Psalms', prv: 'Proverbs', pr: 'Proverbs',
        qoheleth: 'Ecclesiastes', songofsongs: 'Song of Solomon', canticles: 'Song of Solomon', sos: 'Song of Solomon',
        is: 'Isaiah', ezk: 'Ezekiel', dn: 'Daniel', jl: 'Joel', am: 'Amos', jon: 'Jonah', jnh: 'Jonah',
        hb: 'Habakkuk', zec: 'Zechariah', mal: 'Malachi',
        mt: 'Matthew', mk: 'Mark', mr: 'Mark', lk: 'Luke', jn: 'John', jhn: 'John',
        rm: 'Romans', phil: 'Philippians', php: 'Philippians', phm: 'Philemon', phlm: 'Philemon',
        jas: 'James', jm: 'James', jud: 'Jude', rv: 'Revelation', apocalypse: 'Revelation',
        '1jn': '1 John', '2jn': '2 John', '3jn': '3 John', '1pt': '1 Peter', '2pt': '2 Peter',
        '1sm': '1 Samuel', '2sm': '2 Samuel', '1kgs': '1 Kings', '2kgs': '2 Kings',
        '1thes': '1 Thessalonians', '2thes': '2 Thessalonians', '1tm': '1 Timothy', '2tm': '2 Timothy',
    };

    /** @param {string} name */
    function squash(name) {
        return name.toLowerCase()
            .replace(/^\s*(i{1,3})\s+/, (_, ones) => String(ones.length))
            .replace(/[\s.]+/g, '');
    }

    /**
     * Every book a half-typed name could be, in Bible order. An exact name or
     * a known short form answers alone, so "John" is never also "Jonah".
     * @param {string} typed
     * @returns {string[]}
     */
    function booksLike(typed) {
        const name = squash(typed || '');
        if (!name) return [];
        const exact = BOOKS.find(b => squash(b) === name) || SHORT[name];
        if (exact) return [exact];
        return BOOKS.filter(b => squash(b).startsWith(name));
    }

    /**
     * @param {string} typed
     * @returns {string|null} the one book this names, or null
     */
    function bookNamed(typed) {
        const like = booksLike(typed);
        return like.length === 1 && squash(typed).length > 1 ? like[0] : null;
    }

    /**
     * @param {string} book
     * @param {number} chapter
     */
    function versesIn(book, chapter) {
        return (BIBLE[book] || [])[chapter - 1] || 0;
    }

    /** @param {string} book */
    function chaptersIn(book) {
        return (BIBLE[book] || []).length;
    }

    // chapter, :verse, half — then a range's own chapter:, number, half.
    const NUMBERS = /^(\d+)(?:\s*[:.]\s*(\d+)([a-c])?)?(?:\s*-\s*(?:(\d+)\s*[:.]\s*)?(\d+)([a-c])?)?$/i;
    // The same for a verse whose chapter was already said: 18, 21-23, 5b-7.
    const VERSES = /^(\d+)([a-c])?(?:\s*-\s*(?:(\d+)\s*[:.]\s*)?(\d+)([a-c])?)?$/i;

    /**
     * Reads the numbers after a book, given where the last passage stopped.
     * @param {string} book
     * @param {string} text
     * @param {{afterVerse: number, chapter: number, comma: boolean}|null} last
     *   null when this part names its own book
     * @returns {PassageRef|null}
     */
    function readNumbers(book, text, last) {
        const verses = text.match(VERSES);
        if (verses) {
            const first = Number(verses[1]);
            const only = BIBLE[book].length === 1;
            // A book of one chapter has nothing else a number could be, bar
            // the chapter itself: "Jude 1".
            const inOnlyChapter = only && !(first === 1 && !verses[4]);
            const inLastChapter = !!last && last.afterVerse > 0
                && first <= versesIn(book, last.chapter)
                && (last.comma || first > last.afterVerse || !!verses[2]);
            if (inOnlyChapter || inLastChapter) {
                const chapter = inLastChapter && last ? last.chapter : 1;
                return span(book, chapter, first, verses[2],
                    verses[3] ? Number(verses[3]) : chapter,
                    verses[4] ? Number(verses[4]) : first,
                    verses[4] ? verses[5] : verses[2]);
            }
        }
        const m = text.match(NUMBERS);
        if (!m) return null;
        const chapter = Number(m[1]);
        const verse = m[2] ? Number(m[2]) : null;
        const end = m[5] ? Number(m[5]) : null;
        if (verse === null) {
            // "Genesis 1-2:3" opens at the first verse of chapter 1.
            if (m[4]) return span(book, chapter, 1, '', Number(m[4]), end, m[6]);
            return span(book, chapter, null, '', end || chapter, null, '');
        }
        if (end === null) return span(book, chapter, verse, m[3], chapter, verse, m[3]);
        return span(book, chapter, verse, m[3], m[4] ? Number(m[4]) : chapter, end, m[6]);
    }

    /**
     * @param {string} book
     * @param {number} startChapter
     * @param {number|null} startVerse
     * @param {string|undefined} startPart
     * @param {number} endChapter
     * @param {number|null} endVerse
     * @param {string|undefined} endPart
     * @returns {PassageRef}
     */
    function span(book, startChapter, startVerse, startPart, endChapter, endVerse, endPart) {
        /** @type {PassageRef} */
        const ref = { book, startChapter, startVerse, endChapter, endVerse };
        if (startPart) ref.startPart = startPart.toLowerCase();
        if (endPart) ref.endPart = endPart.toLowerCase();
        return ref;
    }

    /**
     * Why a passage that reads well cannot be opened, or '' when it can.
     * @param {PassageRef} ref
     */
    function problemWith(ref) {
        const count = BIBLE[ref.book].length;
        const chapter = [ref.startChapter, ref.endChapter].find(c => c < 1 || c > count);
        if (chapter !== undefined) {
            return `${ref.book} has ${count} ${count === 1 ? 'chapter' : 'chapters'}.`;
        }
        /** @type {Array<[number, number|null]>} */
        const ends = [[ref.startChapter, ref.startVerse], [ref.endChapter, ref.endVerse]];
        for (const [c, v] of ends) {
            const most = versesIn(ref.book, c);
            if (v !== null && (v < 1 || v > most)) return `${nameOf(ref.book)} ${c} has ${most} verses.`;
        }
        const backwards = ref.endChapter < ref.startChapter
            || (ref.endChapter === ref.startChapter && (ref.endVerse || 0) < (ref.startVerse || 0));
        return backwards ? 'The end comes before the start.' : '';
    }

    /**
     * Reads a reference. `ok` is true only when every part of it was read, so
     * a caller never acts on half of what somebody typed.
     * @param {string} text
     * @returns {{ok: boolean, refs: PassageRef[], parts: ReferencePart[]}}
     */
    function parse(text) {
        const typed = String(text || '').replace(/[‐-―−]/g, '-');
        /** @type {ReferencePart[]} */
        const parts = [];
        let book = '';
        /** @type {PassageRef|null} */
        let last = null;
        let mark = '';
        typed.split(/([;,&]|\band\b)/i).forEach((piece, i) => {
            if (i % 2) { mark = piece; return; }
            const part = piece.trim();
            if (!part) return;
            const named = part.match(/^((?:\d\s*)?[a-z][a-z.\s]*?)\s*(\d.*)?$/i);
            if (named) {
                const found = bookNamed(named[1]);
                if (!found) {
                    last = null;
                    book = '';
                    parts.push({ text: part, mark: mark, ref: null, why: booksLike(named[1]).length > 1
                        ? 'More than one book starts that way.' : 'No book by that name.' });
                    return;
                }
                book = found;
                last = null;
            }
            if (!book) {
                parts.push({ text: part, mark: mark, ref: null, why: 'Name a book first.' });
                return;
            }
            const numbers = named ? (named[2] || (BIBLE[book].length === 1 ? '1' : '')) : part;
            const ref = numbers ? readNumbers(book, numbers.trim(), last && {
                afterVerse: last.endVerse || 0, chapter: last.endChapter, comma: mark === ',',
            }) : null;
            const why = ref ? problemWith(ref) : (numbers ? 'Not a chapter and verse.' : 'Add a chapter.');
            parts.push({ text: part, mark: mark, ref: why ? null : ref, why: why });
            if (!why) last = ref;
        });
        const refs = /** @type {PassageRef[]} */ (parts.map(p => p.ref).filter(Boolean));
        return { ok: parts.length > 0 && refs.length === parts.length, refs: refs, parts: parts };
    }

    // One psalm is "Psalm 23". The book is Psalms.
    /** @param {string} book */
    function nameOf(book) {
        return book === 'Psalms' ? 'Psalm' : book;
    }

    /** @param {PassageRef} ref */
    function endOf(ref) {
        const sameChapter = ref.endChapter === ref.startChapter;
        if (ref.startVerse === null) return sameChapter ? '' : '-' + ref.endChapter;
        const end = ref.endVerse + (ref.endPart || '');
        if (!sameChapter) return '-' + ref.endChapter + ':' + end;
        return ref.endVerse === ref.startVerse ? '' : '-' + end;
    }

    /**
     * Writes passages as one reference. A second passage borrows the book and
     * chapter before it, the way a person writes it, unless `explicit`.
     * @param {PassageRef[]} refs
     * @param {{explicit?: boolean}} [options]
     * @returns {string}
     */
    function format(refs, options) {
        const explicit = !!(options && options.explicit);
        return (refs || []).map((ref, i) => {
            const before = explicit ? null : refs[i - 1];
            const verse = ref.startVerse === null ? '' : ref.startVerse + (ref.startPart || '');
            const end = endOf(ref);
            const sameBook = !!before && before.book === ref.book;
            if (before && sameBook && verse && before.endVerse !== null && before.endChapter === ref.startChapter) {
                return ', ' + verse + end;
            }
            const place = ref.startChapter + (verse ? ':' + verse : '') + end;
            // A lone chapter after a verse would read back as a verse.
            const borrows = before && sameBook && (verse || before.endVerse === null);
            return (i ? '; ' : '') + (borrows ? '' : nameOf(ref.book) + ' ') + place;
        }).join('');
    }

    /**
     * Every chapter a reference touches, with the verses it names there. This
     * is what usage is counted by. It counts the parts it can read, and looks
     * past a note after a dash: "Romans 1:21-25 – a name".
     * @param {string} text
     * @returns {Array<{book: string, chapter: number, verses: number[]}>}
     */
    function chaptersNamed(text) {
        const plain = String(text || '').replace(/\s+[‐-―-]\s+[a-z][^\d;,]*$/i, '');
        return parse(plain).refs.flatMap(ref => {
            const count = ref.endChapter - ref.startChapter + 1;
            return Array.from({ length: count }, (_, i) => {
                const chapter = ref.startChapter + i;
                const from = chapter === ref.startChapter ? ref.startVerse || 1 : 1;
                const to = (chapter === ref.endChapter && ref.endVerse) || versesIn(ref.book, chapter);
                const verses = Array.from({ length: to - from + 1 }, (__, v) => from + v);
                return { book: ref.book, chapter: chapter, verses: verses };
            });
        });
    }

    const ScriptureReference = { BOOKS, parse, format, booksLike, chaptersIn, versesIn, nameOf, chaptersNamed };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = ScriptureReference;
    }
    if (global) {
        global.ScriptureReference = ScriptureReference;
    }
})(typeof window !== 'undefined' ? window : null);
