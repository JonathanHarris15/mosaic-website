// A fake Firestore over a flat map of document paths, enough for the finance
// callables' unit tests (MOS-26, MOS-27, MOS-29): doc get/set (with
// merge)/update/delete, collection get, where('==' | '>=' | '<=' | '!=')
// get, transactions and batches. A transaction is retried, as Firestore's is, when a document it
// read (or the answer to a query it ran) changed before it committed, so two
// callers racing for the same row can be tested. Every write is kept in
// `writes` as [kind, path], so a test can say nothing was written. Not a
// test file: it has no tests of its own.

const OPS = {
    '==': (/** @type {*} */ a, /** @type {*} */ b) => a === b,
    '!=': (/** @type {*} */ a, /** @type {*} */ b) => a !== b,
    '>=': (/** @type {*} */ a, /** @type {*} */ b) => a >= b,
    '<=': (/** @type {*} */ a, /** @type {*} */ b) => a <= b,
};

/**
 * @param {Record<string, *>} docs path -> data. A field named createdAt keeps
 *   its object as given (a stamp with toMillis/toDate); everything else is copied.
 */
function fakeDb(docs) {
    const store = new Map(Object.entries(docs).map(([k, v]) => [k, JSON.parse(JSON.stringify(v))]));
    for (const [k, v] of Object.entries(docs)) if (v && v.createdAt) store.get(k).createdAt = v.createdAt;
    let n = 0;
    /** @type {Array<[string, string]>} */
    const writes = [];
    /** @type {Map<string, number>} path -> how many times it was written */
    const versions = new Map();

    /** @param {string} kind @param {string} path @param {*} [data] */
    function apply(kind, path, data) {
        writes.push([kind, path]);
        versions.set(path, (versions.get(path) || 0) + 1);
        if (kind === 'delete') store.delete(path);
        else store.set(path, kind === 'set' ? Object.assign({}, data) : Object.assign({}, store.get(path), data));
    }
    /** @param {string} path */
    function docRef(path) {
        return {
            id: path.split('/').pop(),
            path,
            get: async () => snap(path),
            peek: () => path + '@' + (versions.get(path) || 0),
            set: async (/** @type {*} */ data, /** @type {*} */ opts) => apply(opts && opts.merge ? 'update' : 'set', path, data),
            update: async (/** @type {*} */ data) => {
                if (!store.has(path)) throw Object.assign(new Error('No document to update'), { code: 5 });
                apply('update', path, data);
            },
            delete: async () => apply('delete', path),
            /** @param {string} name */
            collection: (name) => colRef(path + '/' + name),
        };
    }
    /** @param {string} path */
    function snap(path) {
        const data = store.get(path);
        return { id: path.split('/').pop(), ref: docRef(path), exists: data !== undefined, data: () => data, get: (/** @type {string} */ f) => data && data[f] };
    }
    /** @param {string} path @param {Array<[string, string, *]>} filters */
    function query(path, filters) {
        const matching = () => {
            const depth = path.split('/').length + 1;
            return [...store.keys()]
                .filter((k) => k.startsWith(path + '/') && k.split('/').length === depth)
                .filter((k) => filters.every(([f, op, v]) => /** @type {*} */ (OPS)[op](store.get(k)[f], v)));
        };
        return {
            where: (/** @type {string} */ f, /** @type {string} */ op, /** @type {*} */ v) => {
                if (!(op in OPS)) throw new Error('fake-firestore: no ' + op);
                return query(path, filters.concat([[f, op, v]]));
            },
            peek: () => matching().map((k) => k + '@' + (versions.get(k) || 0)).join('|'),
            get: async () => {
                const docsHere = matching().map(snap);
                return { docs: docsHere, size: docsHere.length, empty: !docsHere.length, forEach: (/** @type {Function} */ fn) => docsHere.forEach((d) => fn(d)) };
            },
        };
    }
    /** @param {string} path */
    function colRef(path) {
        return Object.assign(query(path, []), {
            doc: (/** @type {string} */ id) => docRef(path + '/' + (id || ('auto' + (++n)))),
        });
    }
    function recorder() {
        /** @type {Array<[string, string, *]>} */
        const ops = [];
        return {
            ops,
            set: (/** @type {*} */ ref, /** @type {*} */ data) => { ops.push(['set', ref.path, data]); },
            update: (/** @type {*} */ ref, /** @type {*} */ data) => { ops.push(['update', ref.path, data]); },
            delete: (/** @type {*} */ ref) => { ops.push(['delete', ref.path, null]); },
        };
    }
    return {
        store,
        writes,
        collection: colRef,
        /** @param {Function} fn */
        async runTransaction(fn) {
            for (let attempt = 0; attempt < 5; attempt++) {
                /** @type {Array<() => string>} what was read, as it reads now */
                const reads = [];
                /** @type {string[]} what it read then */
                const seen = [];
                const tx = Object.assign(recorder(), {
                    get: async (/** @type {*} */ x) => {
                        const got = await x.get();
                        reads.push(x.peek);
                        seen.push(x.peek());
                        return got;
                    },
                });
                const out = await fn(tx);
                // Checked and applied with no await between, as one commit.
                if (reads.some((peek, i) => peek() !== seen[i])) continue;
                for (const [kind, path, data] of tx.ops) apply(kind, path, data);
                return out;
            }
            throw Object.assign(new Error('fake-firestore: transaction kept conflicting'), { code: 10 });
        },
        batch() {
            const b = recorder();
            return Object.assign(b, { commit: async () => { for (const [kind, path, data] of b.ops) apply(kind, path, data); } });
        },
    };
}

/** A stamp that answers toMillis/toDate like a Firestore Timestamp. @param {string} iso */
function stamp(iso) {
    const d = new Date(iso);
    return { toMillis: () => d.getTime(), toDate: () => d };
}

module.exports = { fakeDb, stamp };
