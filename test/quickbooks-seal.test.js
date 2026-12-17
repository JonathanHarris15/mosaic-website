'use strict';

// MOS-28. Intuit's security requirements: QuickBooks tokens and the company
// id are stored AES-encrypted, the key kept apart (QUICKBOOKS_TOKEN_KEY).

const {test} = require('node:test');
const assert = require('node:assert/strict');
const Seal = require('../functions/quickbooks-seal.js');

const KEY = Buffer.alloc(32, 3).toString('base64');
const OTHER = Buffer.alloc(32, 4).toString('base64');

test('a sealed token opens to itself and never shows in the clear', () => {
    const sealed = String(Seal.seal(KEY, 'AB11-refresh-token'));
    assert.match(sealed, /^v1:/);
    assert.ok(!sealed.includes('AB11-refresh-token'));
    assert.equal(Seal.open(KEY, sealed), 'AB11-refresh-token');
    assert.notEqual(Seal.seal(KEY, 'AB11-refresh-token'), sealed, 'a fresh IV every time');
});

test('nothing stays nothing', () => {
    assert.equal(Seal.seal(KEY, null), null);
    assert.equal(Seal.open(KEY, null), null);
});

test('another key, a changed value, or a value stored in the clear will not open', () => {
    const sealed = String(Seal.seal(KEY, 'token'));
    assert.throws(() => Seal.open(OTHER, sealed));
    const raw = Buffer.from(sealed.slice(3), 'base64');
    raw[raw.length - 1] ^= 1;
    assert.throws(() => Seal.open(KEY, 'v1:' + raw.toString('base64')));
    assert.throws(() => Seal.open(KEY, 'token'), /unlocked/);
});

test('a key that is not 32 bytes is refused', () => {
    assert.throws(() => Seal.seal('short', 'token'), /32 bytes/);
});

test('the company mark is one-way and stable', () => {
    assert.equal(Seal.companyMark('9130350000000001'), Seal.companyMark('9130350000000001'));
    assert.notEqual(Seal.companyMark('9130350000000001'), Seal.companyMark('9130350000000002'));
    assert.ok(!Seal.companyMark('9130350000000001').includes('9130350000000001'));
});
