const { test } = require('node:test');
const assert = require('node:assert');

const Passage = require('../public/scripture-passage.js');

const RAW = [
    'John 3:16–17',
    '',
    '[16] For God so loved the world. [17] For God did not send his Son.',
    '',
    '(ESV)',
].join('\n');

test('a scripture slot is a citation field, and a person slot is not', () => {
    assert.equal(Passage.isScriptureField('sermon'), true);
    assert.equal(Passage.isScriptureField('scriptureReading'), true);
    assert.equal(Passage.isScriptureField('prayerMale'), false);
});

test('the default passage is styled, without verse numbers, with its citation', () => {
    const p = Passage.normalize(null);
    assert.equal(p.style, 'styled');
    assert.equal(p.numbers, false);
    assert.equal(p.citation, true);
    assert.equal(p.headings, false);
    assert.equal(p.footnotes, false);
});

test('the query asks the API for the switches the wire chose, and keeps the short copyright unless told not to', () => {
    const q = new URLSearchParams(Passage.query('John 3:16', {
        style: 'plain', numbers: true, headings: true, footnotes: false, citation: false,
    }));
    assert.equal(q.get('q'), 'John 3:16');
    assert.equal(q.get('include-verse-numbers'), 'true');
    assert.equal(q.get('include-headings'), 'true');
    assert.equal(q.get('include-passage-references'), 'false');
    assert.equal(q.get('include-footnotes'), 'false');
    assert.equal(q.get('include-short-copyright'), 'true');
    const cover = new URLSearchParams(Passage.query('John 3:16', {
        style: 'plain', numbers: false, citation: false, copyright: false,
    }));
    assert.equal(cover.get('include-short-copyright'), 'false');
    assert.notEqual(
        Passage.cacheKey('John 3:16', { style: 'plain', copyright: false }),
        Passage.cacheKey('John 3:16', { style: 'plain' }),
    );
});

test('plain is one run, and styled keeps lines without taking the publisher\'s markup', () => {
    const plain = Passage.format(RAW, { style: 'plain', numbers: false, citation: true });
    assert.equal(plain.html, '');
    assert.equal(plain.text.includes('\n'), false);
    assert.equal(plain.text.includes('[16]'), false);
    assert.match(plain.text, /For God so loved the world/);

    const styled = Passage.format(RAW, { style: 'styled', numbers: true, citation: true });
    assert.match(styled.html, /m-scripture__line/);
    assert.match(styled.html, /<sup class="m-scripture__n">16<\/sup>/);
    assert.equal(styled.html.includes('<script'), false);
    assert.match(styled.text, /John 3:16/);
});

test('two presentations of one reference do not share a cache key', () => {
    const a = Passage.cacheKey('John 3:16', { style: 'styled', numbers: false });
    const b = Passage.cacheKey('John 3:16', { style: 'plain', numbers: true });
    assert.notEqual(a, b);
});

test('a reference with two passages is asked for in full, so no number is guessed', () => {
    const q = (/** @type {string} */ text) => new URLSearchParams(Passage.query(text, {})).get('q');
    assert.equal(q('Proverbs 14:29; 15:5'), 'Proverbs 14:29; Proverbs 15:5');
    // Left as typed, the service answers with all of Matthew 21 to 23.
    assert.equal(q('Matthew 16:13-17; 21-23'), 'Matthew 16:13-17; Matthew 16:21-23');
    assert.equal(q('Our own words'), 'Our own words');
});

const TWO = [
    'Proverbs 14:29\n\n    [29] Whoever is slow to anger has great understanding. (ESV)',
    'Proverbs 15:5\n\n    [5] A fool despises his father’s instruction. (ESV)',
];

test('every passage of a reference is kept, in order, under one copyright line', () => {
    const raw = Passage.join(TWO, 'Proverbs 14:29; 15:5');
    assert.equal(raw.split('(ESV)').length, 2);
    assert.match(raw, /\(ESV\)$/);

    const styled = Passage.format(raw, { style: 'styled', numbers: true });
    assert.match(styled.html, /Proverbs 14:29.*slow to anger.*m-scripture__gap.*Proverbs 15:5.*A fool/);

    const plain = Passage.format(raw, { style: 'plain' });
    assert.match(plain.text, /great understanding\. Proverbs 15:5 A fool/);
});

test('one passage is what the service sent', () => {
    assert.equal(Passage.join([RAW], 'John 3:16-17'), RAW);
    assert.equal(Passage.join([], 'John 3:16'), '');
});

test('a reference that could not be read keeps only its first passage', () => {
    // Genesis 19 stops at 38, so the service hears chapters 30 to 39.
    assert.equal(Passage.join(['Genesis 19:1–22 text', 'Genesis 30–39 text'], 'Genesis 19:1-22; 30-39'), 'Genesis 19:1–22 text');
});
