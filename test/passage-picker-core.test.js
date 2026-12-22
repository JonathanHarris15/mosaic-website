const { test } = require('node:test');
const assert = require('node:assert');

const Picker = require('../public/passage-picker-core.js');

// Presses, one after another, on a picker opened over `text`.
function after(/** @type {string} */ text, /** @type {Array<[string, any?]>} */ ...presses) {
    return presses.reduce((s, [what, value]) => /** @type {any} */ (Picker)[what](s, value), Picker.start(text));
}
const value = (/** @type {any} */ s) => Picker.valueOf(s);

test('book, chapter, verse fills the field from the first real choice', () => {
    const book = after('', ['pressBook', 'Proverbs']);
    assert.equal(value(book), '');
    assert.equal(book.openBook, 'Proverbs');
    const chapter = Picker.pressChapter(book, 14);
    assert.equal(value(chapter), 'Proverbs 14');
    assert.equal(chapter.step, 'verse');
    assert.equal(value(Picker.pressVerse(chapter, 29)), 'Proverbs 14:29');
});

test('a second verse makes a range, either way round, and a third starts over', () => {
    const range = after('', ['pressBook', 'Proverbs'], ['pressChapter', 14], ['pressVerse', 29], ['pressVerse', 26]);
    assert.equal(value(range), 'Proverbs 14:26-29');
    assert.equal(value(Picker.pressVerse(range, 5)), 'Proverbs 14:5');
});

test('pressing the only verse again goes back to the whole chapter', () => {
    assert.equal(value(after('', ['pressBook', 'John'], ['pressChapter', 3], ['pressVerse', 16], ['pressVerse', 16])), 'John 3');
});

test('the first press on a saved passage corrects it instead of stretching it', () => {
    const fixed = after('Proverbs 14:29', ['pressVerse', 30]);
    assert.equal(value(fixed), 'Proverbs 14:30');
    assert.equal(value(Picker.pressVerse(fixed, 32)), 'Proverbs 14:30-32');
});

test('as many separate passages as somebody wants', () => {
    let s = after('Proverbs 14:29');
    for (let chapter = 15; chapter <= 31; chapter++) {
        s = Picker.pressVerse(Picker.pressChapter(Picker.addAnother(s), chapter), 5);
    }
    assert.equal(s.parts.length, 18);
    assert.match(value(s), /^Proverbs 14:29; 15:5; 16:5; .*; 31:5$/);
    const john = after(value(s), ['addAnother'], ['pressBook', 'John'], ['pressChapter', 3], ['pressVerse', 16]);
    assert.match(value(john), /31:5; John 3:16$/);
});

test('another passage opens on the book just used', () => {
    const s = after('Proverbs 14:29', ['addAnother']);
    assert.equal(s.step, 'book');
    assert.equal(s.openBook, 'Proverbs');
    assert.equal(value(s), 'Proverbs 14:29');
});

test('a range can end in the next chapter', () => {
    const s = after('John 3:16', ['reachOn'], ['pressVerse', 5]);
    assert.equal(value(s), 'John 3:16-4:5');
});

test('an earlier passage can be changed or taken out, and the rest stay', () => {
    const text = 'Proverbs 14:29; 15:5; John 3:16';
    assert.equal(value(after(text, ['edit', 1], ['pressVerse', 7])), 'Proverbs 14:29; 15:7; John 3:16');
    assert.equal(value(after(text, ['remove', 0])), 'Proverbs 15:5; John 3:16');
    assert.equal(value(after('John 3:16', ['remove', 0])), '');
});

test('words that could not be read are kept beside a new pick', () => {
    const s = after('Selected proverbs; John 3:16', ['pressVerse', 17]);
    assert.equal(value(s), 'Selected proverbs; John 3:17');
    assert.equal(value(after('A reading of our own')), 'A reading of our own');
});

test('a half-typed book is what the next pick replaces', () => {
    const s = after('Proverbs 14:29; jo');
    assert.deepEqual(s.like, ['Joshua', 'Job', 'Joel', 'Jonah', 'John']);
    assert.equal(value(after('Proverbs 14:29; jo', ['pressBook', 'John'], ['pressChapter', 3])), 'Proverbs 14:29; John 3');
});

test('typing a book narrows to it and opens its chapters; a trailing mark starts another', () => {
    assert.equal(after('prov').openBook, 'Proverbs');
    assert.equal(after('prov').step, 'book');
    assert.equal(after('prov 14').step, 'verse');
    const next = after('Proverbs 14:29; ');
    assert.equal(next.at, 1);
    assert.equal(value(Picker.pressChapter(next, 15)), 'Proverbs 14:29; Proverbs 15');
});

test('a book of one chapter goes straight to its verses', () => {
    const s = after('', ['pressBook', 'Jude']);
    assert.equal(s.step, 'verse');
    assert.equal(value(Picker.pressVerse(s, 24)), 'Jude 1:24');
});

test('half a verse is kept until that passage is changed', () => {
    assert.equal(value(after('Ephesians 5:8b-21; 6:1', ['pressVerse', 2])), 'Ephesians 5:8b-21; 6:2');
});

test('what each verse is: in this passage, in another one, or neither', () => {
    const s = after('Proverbs 14:1-3; 14:29');
    assert.equal(Picker.verseIs(s, 29), 'here');
    assert.equal(Picker.verseIs(s, 2), 'elsewhere');
    assert.equal(Picker.verseIs(s, 10), '');
});
