// A fake QuickBooks Online, served through a `fetch` (MOS-28).
//
// Plays Intuit's sign-in, token, revoke and Accounting API answers closely
// enough that the real sync and write-back run against it: refresh tokens
// roll and an old one is refused with invalid_grant, an access token lapses
// after an hour of the fake clock, CDC answers what changed since a time
// (deleted ones as status "Deleted"), and an update with a stale SyncToken is
// refused with error 5010. Every company in it is made up.

'use strict';

const F = require('./quickbooks-company.js');

/**
 * @param {{now: () => Date}} clock
 * @return {*} the fake: `fetch`, the company, and knobs for the tests
 */
function fakeQuickBooks(clock) {
    const realmId = '9130350000000001';
    let serial = 0;
    const fresh = (/** @type {string} */ p) => `${p}-${++serial}`;

    /** @type {Record<string, Map<string, *>>} entity -> id -> txn */
    const books = {Purchase: new Map(), Bill: new Map(), JournalEntry: new Map(), Deposit: new Map()};
    const accounts = F.ACCOUNTS.map((a) => Object.assign({}, a));

    /** @param {string} type @param {*} txn */
    function put(type, txn) {
        const copy = JSON.parse(JSON.stringify(txn));
        copy.MetaData = {LastUpdatedTime: clock.now().toISOString()};
        books[type].set(String(copy.Id), copy);
        return copy;
    }
    /** @param {string} type @param {string} id */
    function remove(type, id) {
        books[type].set(String(id), {Id: String(id), status: 'Deleted',
            MetaData: {LastUpdatedTime: clock.now().toISOString()}});
    }

    const auth = {
        codes: new Set(['good-code']),
        refreshToken: '',
        accessToken: '',
        accessExpires: 0,
        revoked: false,
        refreshes: 0,
        revokes: 0,
    };

    /** @type {Array<{method: string, url: string, body?: *}>} */
    const calls = [];
    /** Make the next N API calls fail as if QuickBooks were down. */
    let outage = 0;

    /** @param {number} status @param {*} body */
    function reply(status, body) {
        return {ok: status >= 200 && status < 300, status, json: async () => body};
    }

    function issue() {
        auth.accessToken = fresh('access');
        auth.refreshToken = fresh('refresh');
        auth.accessExpires = clock.now().getTime() + 3600 * 1000;
        return {access_token: auth.accessToken, refresh_token: auth.refreshToken,
            expires_in: 3600, x_refresh_token_expires_in: 8640000, token_type: 'bearer'};
    }

    /** @param {string} q */
    function runQuery(q) {
        const m = /^select \* from (\w+)(?: where TxnDate >= '([\d-]+)')? startposition (\d+) maxresults (\d+)$/i.exec(q);
        if (!m) throw new Error('fake QuickBooks cannot read: ' + q);
        const [, entity, from, start, max] = m;
        let all = entity === 'Account' ? accounts : [...books[entity].values()].filter((t) => t.status !== 'Deleted');
        if (from) all = all.filter((t) => t.TxnDate >= from);
        const page = all.slice(Number(start) - 1, Number(start) - 1 + Number(max));
        return {QueryResponse: {[entity]: page, startPosition: Number(start), maxResults: page.length}};
    }

    /** @param {string} url @param {*} [init] */
    async function fetchFn(url, init) {
        const method = (init && init.method) || 'GET';
        const body = init && init.body;
        calls.push({method, url, body});
        const u = new URL(url);

        if (url.startsWith('https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer')) {
            const form = new URLSearchParams(body);
            if (form.get('grant_type') === 'authorization_code') {
                if (!auth.codes.has(form.get('code') || '')) return reply(400, {error: 'invalid_grant'});
                auth.codes.delete(form.get('code') || '');
                auth.revoked = false;
                return reply(200, issue());
            }
            auth.refreshes++;
            if (auth.revoked || form.get('refresh_token') !== auth.refreshToken) {
                return reply(400, {error: 'invalid_grant'});
            }
            return reply(200, issue());
        }
        if (url.startsWith('https://developer.api.intuit.com/v2/oauth2/tokens/revoke')) {
            auth.revokes++;
            auth.revoked = true;
            return reply(200, {});
        }

        const api = /^\/v3\/company\/(\d+)(\/.*)$/.exec(u.pathname);
        if (!api) return reply(404, {});
        if (outage > 0) { outage--; return reply(503, {Fault: {Error: [{Message: 'Service unavailable'}]}}); }
        const bearer = String((init && init.headers && init.headers.Authorization) || '');
        if (auth.revoked || bearer !== 'Bearer ' + auth.accessToken
            || clock.now().getTime() > auth.accessExpires) {
            return reply(401, {Fault: {Error: [{Message: 'AuthenticationFailed'}], type: 'AUTHENTICATION'}});
        }
        if (api[1] !== realmId) return reply(403, {});
        const path = api[2];

        if (path.startsWith('/companyinfo/')) {
            return reply(200, {CompanyInfo: {CompanyName: 'Grace Fellowship (sample)'}});
        }
        if (path === '/query') return reply(200, runQuery(u.searchParams.get('query') || ''));
        if (path === '/cdc') {
            const since = Date.parse(u.searchParams.get('changedSince') || '');
            const entities = (u.searchParams.get('entities') || '').split(',');
            const QueryResponse = entities.map((e) => {
                const changed = [...books[e].values()]
                    .filter((t) => Date.parse(t.MetaData.LastUpdatedTime) >= since);
                return changed.length ? {[e]: changed, startPosition: 1, maxResults: changed.length} : {};
            });
            return reply(200, {CDCResponse: [{QueryResponse}], time: clock.now().toISOString()});
        }
        const TYPES = /** @type {Record<string, string>} */ ({purchase: 'Purchase', bill: 'Bill', deposit: 'Deposit'});
        const read = /^\/(purchase|bill|deposit)\/(\w+)$/.exec(path);
        if (read && method === 'GET') {
            const type = TYPES[read[1]];
            const t = books[type].get(read[2]);
            return t ? reply(200, {[type]: t}) : reply(400, {Fault: {Error: [{Message: 'Object Not Found', code: '610'}]}});
        }
        const write = /^\/(purchase|bill|deposit)$/.exec(path);
        if (write && method === 'POST') {
            const type = TYPES[write[1]];
            const sent = JSON.parse(body);
            const cur = books[type].get(String(sent.Id));
            if (!cur) return reply(400, {Fault: {Error: [{Message: 'Object Not Found', code: '610'}]}});
            if (String(sent.SyncToken) !== String(cur.SyncToken)) {
                return reply(400, {Fault: {Error: [{Message: 'Stale Object Error', code: '5010'}]}});
            }
            sent.SyncToken = String(Number(cur.SyncToken) + 1);
            return reply(200, {[type]: put(type, sent)});
        }
        return reply(404, {});
    }

    return {
        realmId,
        fetch: fetchFn,
        auth,
        calls,
        accounts,
        books,
        put,
        remove,
        /** QuickBooks is down for the next `n` API calls. */
        failNext(/** @type {number} */ n) { outage = n; },
        /** The church removes Mosaic Manager from QuickBooks' side. */
        revokeFromQuickBooks() { auth.revoked = true; },
        /** A person edits a transaction in QuickBooks (another session). */
        editInQuickBooks(/** @type {string} */ type, /** @type {string} */ id, /** @type {(t: *) => void} */ change) {
            const t = JSON.parse(JSON.stringify(books[type].get(id)));
            change(t);
            t.SyncToken = String(Number(t.SyncToken) + 1);
            put(type, t);
        },
    };
}

module.exports = {fakeQuickBooks};
