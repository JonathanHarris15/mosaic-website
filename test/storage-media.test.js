// The one place a page builds the address it reads a stored file's bytes from
// (ADR-0046). In emulator mode that address has to be the local Storage
// emulator — an emulator sign-in token sent to the real server is refused,
// which made every file on every page look forbidden during local testing.

const {test} = require('node:test');
const assert = require('node:assert/strict');

const StorageMedia = require('../public/storage-media.js');

test('reads from the real Storage server normally', () => {
    assert.equal(
        StorageMedia.mediaUrl('church.firebasestorage.app', 'resources/r1/Bulletin.pdf', false),
        'https://firebasestorage.googleapis.com/v0/b/church.firebasestorage.app/o/' +
        'resources%2Fr1%2FBulletin.pdf?alt=media');
});

test('reads from the local Storage emulator in emulator mode', () => {
    assert.equal(
        StorageMedia.mediaUrl('church.firebasestorage.app', 'resources/r1/Bulletin.pdf', true),
        'http://localhost:9199/v0/b/church.firebasestorage.app/o/' +
        'resources%2Fr1%2FBulletin.pdf?alt=media');
});

test('fetches with the reader\'s own token, from wherever the page is pointed', async () => {
    /** @type {Array<{url: string, auth: string}>} */
    const seen = [];
    const fb = {
        auth: () => ({currentUser: {getIdToken: async () => 'tok'}}),
        storage: () => ({ref: () => ({child: (/** @type {string} */ p) => ({bucket: 'b', fullPath: p})})}),
    };
    const fetchFn = async (/** @type {string} */ url, /** @type {any} */ opts) => {
        seen.push({url, auth: opts.headers.Authorization});
        return {ok: true, blob: async () => 'bytes'};
    };
    const blob = await StorageMedia.fetchStorageBlob(fb, 'resources/r1/a.pdf', {fetchFn, useEmulators: true});
    assert.equal(blob, 'bytes');
    assert.deepEqual(seen, [{url: 'http://localhost:9199/v0/b/b/o/resources%2Fr1%2Fa.pdf?alt=media', auth: 'Firebase tok'}]);
});

test('a refusal from the rule is an error, not an empty file', async () => {
    const fb = {
        auth: () => ({currentUser: {getIdToken: async () => 'tok'}}),
        storage: () => ({ref: () => ({child: (/** @type {string} */ p) => ({bucket: 'b', fullPath: p})})}),
    };
    await assert.rejects(
        StorageMedia.fetchStorageBlob(fb, 'x', {fetchFn: async () => ({ok: false, status: 403})}),
        /403/);
});

test('signed out, nothing is fetched', async () => {
    const fb = {auth: () => ({currentUser: null})};
    await assert.rejects(StorageMedia.fetchStorageBlob(fb, 'x', {fetchFn: async () => assert.fail()}), /signed in/);
});
