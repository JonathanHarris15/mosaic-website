const { test } = require('node:test');
const assert = require('node:assert');

const Reference = require('../public/scripture-reference-core.js');

const shown = (/** @type {string} */ text) => Reference.format(Reference.parse(text).refs);
const asked = (/** @type {string} */ text) => Reference.format(Reference.parse(text).refs, { explicit: true });

test('two disconnected passages are both read, and the second borrows the book', () => {
    const read = Reference.parse('Proverbs 14:29; 15:5');
    assert.equal(read.ok, true);
    assert.deepEqual(read.refs, [
        { book: 'Proverbs', startChapter: 14, startVerse: 29, endChapter: 14, endVerse: 29 },
        { book: 'Proverbs', startChapter: 15, startVerse: 5, endChapter: 15, endVerse: 5 },
    ]);
    assert.equal(shown('Proverbs 14:29; 15:5'), 'Proverbs 14:29; 15:5');
    assert.equal(asked('Proverbs 14:29; 15:5'), 'Proverbs 14:29; Proverbs 15:5');
});

test('a bare number after a verse is a verse, whichever mark sits between them', () => {
    // How this church already writes it. The ESV service reads the first of
    // these as all of Matthew 21 to 23.
    assert.equal(asked('Matthew 16:13-17; 21-23'), 'Matthew 16:13-17; Matthew 16:21-23');
    assert.equal(asked('Galatians 6:16; 18'), 'Galatians 6:16; Galatians 6:18');
    assert.equal(asked('Hebrews 9: 11-15; 24-28'), 'Hebrews 9:11-15; Hebrews 9:24-28');
    assert.equal(shown('Romans 8:1, 5-6'), 'Romans 8:1, 5-6');
});

test('after a semicolon, a number that cannot be a later verse is a chapter', () => {
    assert.equal(asked('Psalm 23:4; 100'), 'Psalm 23:4; Psalm 100');
    assert.equal(asked('Romans 8:28; 12'), 'Romans 8:28; Romans 12');
});

test('chapters, chapter lists and ranges across chapters are read', () => {
    assert.equal(asked('Psalm 20 & 21'), 'Psalm 20; Psalm 21');
    assert.equal(asked('Ephesians 1-6'), 'Ephesians 1-6');
    assert.equal(asked('Galatians 3:21-4:7'), 'Galatians 3:21-4:7');
    assert.equal(asked('John 3:16 - 4:5'), 'John 3:16-4:5');
    assert.equal(asked('Hosea 1:10; 2:16-23'), 'Hosea 1:10; Hosea 2:16-23');
    assert.equal(asked('James 5:19-20; Matthew 5:9'), 'James 5:19-20; Matthew 5:9');
});

test('a book is known by the names people type', () => {
    /** @type {Record<string, string>} */
    const books = { 'Psalm 23': 'Psalms', 'ps 23': 'Psalms', 'prov 3:5': 'Proverbs', '1Peter 2:18-25': '1 Peter',
        'I John 1:9': '1 John', 'Jn 3:16': 'John', 'Phil 4:4': 'Philippians', 'Song of Songs 2:1': 'Song of Solomon',
        'Number 6:24-26': 'Numbers' };
    Object.keys(books).forEach(text => {
        assert.equal((Reference.parse(text).refs[0] || {}).book, books[text], text);
    });
});

test('a book of one chapter takes a verse without its chapter', () => {
    assert.equal(asked('Jude 24-25'), 'Jude 1:24-25');
});

test('half a verse stays half a verse', () => {
    assert.equal(shown('Philippians 1:12-18a'), 'Philippians 1:12-18a');
    assert.equal(shown('Ephesians 5:8b-21'), 'Ephesians 5:8b-21');
});

test('what is written reads back as the same passages', () => {
    ['Proverbs 14:29; 15:5', 'Psalm 139:1-12, 23-24', 'Romans 8; 9:1', 'Genesis 6:9-7:24, 23', 'Jude 1:3',
        'Romans 8:1, 9; 12', 'Psalm 100; 121', 'James 5:19-20; Matthew 5:9'].forEach(text => {
        const read = Reference.parse(text);
        assert.equal(read.ok, true, text);
        assert.deepEqual(Reference.parse(Reference.format(read.refs)).refs, read.refs, text);
    });
    // Written with a semicolon, chapter 12 would read back as verse 12.
    const chapter = [
        { book: 'Romans', startChapter: 8, startVerse: 1, endChapter: 8, endVerse: 1 },
        { book: 'Romans', startChapter: 12, startVerse: null, endChapter: 12, endVerse: null },
    ];
    assert.deepEqual(Reference.parse(Reference.format(chapter)).refs, chapter);
});

test('words that are not a passage are reported, never guessed at', () => {
    ['', 'Selected verses', 'Ephesians 8:13', 'Proverbs 14:99', 'Romans 1:21-25 – A Reader', 'John 3:16-2', 'J 3:16',
        'Ephesians 1:11 - Ezekiel 37:14'].forEach(text => {
        assert.equal(Reference.parse(text).ok, false, text);
    });
    const half = Reference.parse('Proverbs 14:29; 99:5');
    assert.equal(half.refs.length, 1);
    assert.equal(half.parts[1].ref, null);
    assert.match(half.parts[1].why, /31 chapters/);
    assert.match(Reference.parse('Jo').parts[0].why, /More than one book/);
});

test('there is no limit to how many passages one reference strings together', () => {
    const chapters = Array.from({ length: 31 }, (_, i) => i + 1);
    const text = 'Proverbs ' + chapters.map(c => c + ':1, 3, 5-6').join('; ') + '; John 3:16';
    const read = Reference.parse(text);
    assert.equal(read.ok, true);
    assert.equal(read.refs.length, 94);
    assert.equal(Reference.format(read.refs), text);
});

test('usage is counted by every chapter and verse a reference touches', () => {
    assert.deepEqual(Reference.chaptersNamed('Proverbs 14:29; 15:5'), [
        { book: 'Proverbs', chapter: 14, verses: [29] },
        { book: 'Proverbs', chapter: 15, verses: [5] },
    ]);
    const across = Reference.chaptersNamed('John 3:35-4:2');
    assert.deepEqual(across.map(c => [c.chapter, c.verses.length]), [[3, 2], [4, 2]]);
    assert.equal(Reference.chaptersNamed('Psalm 23')[0].verses.length, 6);
    assert.equal(Reference.chaptersNamed('Ephesians 1-6').length, 6);
    // A reader's name after the reference, and a part that is not one.
    assert.equal(Reference.chaptersNamed('Psalm 103 – A Reader')[0].book, 'Psalms');
    assert.equal(Reference.chaptersNamed('Romans 8:1; and so on').length, 1);
    assert.deepEqual(Reference.chaptersNamed('Our own words'), []);
});
