// Statement Store — the Statements tab's reads and writes (MOS-34).
//
// finance_settings/statementTemplate  the letter: body and logo {type, name}, written
//                                     here. Its old church and churchAddress are read
//                                     only as a fallback for Church details (main).
// finance_statements/{year}_{giverId} what each statement listed when made
//                                     (written by the financeStatements function)
// finance_ledger, finance_givers,
// finance_funds                       read only: a year's gifts and who gave
//
// Reads go straight to the collections, which only `finance.full` may open
// (ADR 0087). Making, zipping and the logo go through the financeStatements
// function. Files are fetched from Storage as the signed-in treasurer
// (StorageMedia.fetchStorageBlob), never as a link: a download URL would
// bypass storage.rules for ever (ADR-0046).
//
// Loaded as a classic <script> (window.StatementStore).

(function (global) {
    'use strict';

    const Core = /** @type {*} */ (global).StatementCore;

    /** @param {*} snap @return {Array<*>} */
    const docs = (snap) => snap.docs.map((/** @type {*} */ d) => Object.assign({ id: d.id }, d.data()));

    /**
     * Everything the tab draws for a calendar year.
     * @param {*} db Firestore handle
     * @param {number} year
     */
    async function loadYear(db, year) {
        const { from, to } = Core.yearRange(year);
        const [rowsSnap, giversSnap, fundsSnap, recSnap, tplSnap, mainSnap] = await Promise.all([
            db.collection('finance_ledger').where('date', '>=', from).where('date', '<=', to).get(),
            db.collection('finance_givers').get(),
            db.collection('finance_funds').get(),
            db.collection('finance_statements').where('year', '==', year).get(),
            db.collection('finance_settings').doc('statementTemplate').get(),
            db.collection('finance_settings').doc('main').get(),
        ]);
        const t = tplSnap.exists ? tplSnap.data() : {};
        const church = Core.churchDetails(mainSnap.exists ? mainSnap.data() : {}, t);
        /** @type {Record<string, string>} */
        const fundNames = { general: 'General' };
        for (const f of docs(fundsSnap)) fundNames[f.id] = f.name;
        const models = Core.statements(year, docs(giversSnap), docs(rowsSnap));
        return {
            models,
            list: Core.yearList(models, docs(recSnap)),
            fundNames,
            template: {
                body: typeof t.body === 'string' && t.body.trim() ? t.body : Core.DEFAULT_TEMPLATE.body,
                church: church.church,
                churchAddress: church.churchAddress,
                logo: t.logo || null,
                saved: tplSnap.exists && typeof t.body === 'string',
            },
        };
    }

    /**
     * @param {*} db
     * The letter's words. The church's name and address are Church details
     * in Settings, saved there.
     * @param {{body: string}} t
     * @param {?string} uid
     */
    function saveTemplate(db, t, uid) {
        return db.collection('finance_settings').doc('statementTemplate').set({
            body: t.body,
            updatedAt: /** @type {*} */ (global).firebase.firestore.FieldValue.serverTimestamp(),
            updatedBy: uid || null,
        }, { merge: true });
    }

    /**
     * @param {*} functions
     * @param {object} data
     */
    async function call(functions, data) {
        const res = await functions.httpsCallable('financeStatements')(data);
        return res.data;
    }

    /** @param {string} path @return {Promise<Blob>} the file, fetched as the signed-in reader */
    function fileBlob(path) {
        const g = /** @type {*} */ (global);
        return g.StorageMedia.fetchStorageBlob(g.firebase, path);
    }

    /** @param {Blob} blob @param {string} name */
    function save(blob, name) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
    }

    /** @param {string} base64 @param {string} type @return {Blob} */
    function blobOf(base64, type) {
        const bin = atob(base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Blob([bytes], { type });
    }

    /** @type {*} */ (global).StatementStore = { loadYear, saveTemplate, call, fileBlob, save, blobOf };
}(typeof window !== 'undefined' ? window : globalThis));
