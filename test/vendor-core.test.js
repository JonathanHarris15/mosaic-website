const { test } = require('node:test');
const assert = require('node:assert');

// MOS-36 / MOS-34 — one vendor key, shared by Scheduled payments and the
// spending categorizer, so "Adobe Inc." and "ADOBE" are the same vendor in both.
// Names are invented or public companies; no church data.

const { vendorKey } = require('../public/vendor-core.js');

test('ignores case, punctuation and spacing', () => {
    assert.strictEqual(vendorKey('9MARKS'), '9marks');
    assert.strictEqual(vendorKey('  Planning   Center  '), 'planning center');
    assert.strictEqual(vendorKey('Smith & Sons'), 'smith sons');
    assert.strictEqual(vendorKey("Joe's Coffee"), 'joes coffee');
});

test('drops company endings', () => {
    assert.strictEqual(vendorKey('Adobe Inc.'), 'adobe');
    assert.strictEqual(vendorKey('Adobe, Inc'), 'adobe');
    assert.strictEqual(vendorKey('Acme Supply Co'), 'acme supply');
    assert.strictEqual(vendorKey('Acme LLC'), 'acme');
    assert.strictEqual(vendorKey('Acme Corp.'), 'acme');
    assert.strictEqual(vendorKey('Acme Corporation'), 'acme');
    assert.strictEqual(vendorKey('Acme Ltd'), 'acme');
    assert.strictEqual(vendorKey('Acme Company, L.L.C.'), 'acme');
});

test('keeps a name that is only a company word', () => {
    assert.strictEqual(vendorKey('Co'), 'co');
});

test('an empty or missing name has no key', () => {
    assert.strictEqual(vendorKey(''), '');
    assert.strictEqual(vendorKey(null), '');
    assert.strictEqual(vendorKey(undefined), '');
});
