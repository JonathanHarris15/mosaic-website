// Reading a stored file's bytes with the reader's own sign-in (ADR-0046).
//
// ⚠ THIS IS THE ONLY PLACE THE ADDRESS IS BUILT. Resources and Event
// Attachments each used to spell out the real Storage server by hand, so in
// emulator mode the emulator's sign-in token went to the real server, was
// refused, and every file looked forbidden. auth.js decides emulator mode and
// sets window.MosaicUseEmulators; this reads it.
//
// No getDownloadURL() here or anywhere on this path: a download URL is checked
// once, at mint time. A fetch carrying the token asks storage.rules on every
// read, so a reader who loses access loses the file.
(function (/** @type {any} */ global) {
    'use strict';

    const LIVE_ORIGIN = 'https://firebasestorage.googleapis.com';
    // Matches the storage port in firebase.json.
    const EMULATOR_ORIGIN = 'http://localhost:9199';

    /**
     * @param {string} bucket
     * @param {string} fullPath
     * @param {boolean} useEmulators
     * @return {string}
     */
    function mediaUrl(bucket, fullPath, useEmulators) {
        return (useEmulators ? EMULATOR_ORIGIN : LIVE_ORIGIN) + '/v0/b/' + bucket +
            '/o/' + encodeURIComponent(fullPath) + '?alt=media';
    }

    /**
     * Fetch a stored file as a Blob, with the signed-in reader's token.
     * @param {any} fb the firebase namespace
     * @param {string} storagePath
     * @param {{fetchFn?: Function, useEmulators?: boolean}} [options] for tests
     * @return {Promise<Blob>}
     */
    async function fetchStorageBlob(fb, storagePath, options) {
        const opts = options || {};
        const user = fb.auth().currentUser;
        if (!user) throw new Error('not signed in');
        const ref = fb.storage().ref().child(storagePath);
        const token = await user.getIdToken();
        const useEmulators = 'useEmulators' in opts
            ? !!opts.useEmulators
            : !!(global && global.MosaicUseEmulators === true);
        const fetchFn = opts.fetchFn || global.fetch.bind(global);
        const response = await fetchFn(mediaUrl(ref.bucket, ref.fullPath, useEmulators), {
            headers: { Authorization: 'Firebase ' + token },
        });
        // 403 here is the rule doing its job, not a fault.
        if (!response.ok) throw new Error('storage responded ' + response.status);
        return await response.blob();
    }

    const StorageMedia = { mediaUrl, fetchStorageBlob };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = StorageMedia;
    }
    if (global) {
        global.StorageMedia = StorageMedia;
    }
})(typeof window !== 'undefined' ? window : globalThis);
