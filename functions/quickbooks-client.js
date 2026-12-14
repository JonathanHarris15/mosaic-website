/**
 * Talking to Intuit (MOS-28, ADR 0088).
 *
 * The thin edge between the QuickBooks sync and Intuit's servers: sign-in
 * and token calls, and the few Accounting API calls the sync makes. Every
 * call goes through the `fetch` it is handed, so the tests run the real sync
 * against a fake QuickBooks (test/fixtures/fake-quickbooks.js).
 *
 * Endpoints and limits: docs/plans/mos-28-quickbooks-api.md.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const AUTHORIZE_URL = "https://appcenter.intuit.com/connect/oauth2";
const TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
const REVOKE_URL = "https://developer.api.intuit.com/v2/oauth2/tokens/revoke";
const API_PRODUCTION = "https://quickbooks.api.intuit.com";
const API_SANDBOX = "https://sandbox-quickbooks.api.intuit.com";
const SCOPE = "com.intuit.quickbooks.accounting";
// Intuit retired every minor version below 75 in 2025.
const MINOR_VERSION = "75";
const PAGE = 1000;

/**
 * An error from Intuit, with what the sync needs to decide on it.
 * @param {string} kind auth (sign in again) | stale (re-read) | failed
 * @param {string} message
 * @param {number} status HTTP status
 * @return {Error}
 */
function intuitError(kind, message, status) {
  const err = /** @type {Error & {kind?: string, status?: number}} */ (
    new Error(message));
  err.kind = kind;
  err.status = status;
  return err;
}

/**
 * @param {{clientId: string, clientSecret: string}} app Mosaic's Intuit app
 * @return {string} the Basic header
 */
function basic(app) {
  return "Basic " + Buffer.from(app.clientId + ":" + app.clientSecret)
      .toString("base64");
}

/**
 * The address a treasurer is sent to, to sign in to Intuit.
 * @param {{clientId: string}} app
 * @param {string} redirectUri
 * @param {string} state one-time value tying the answer to this request
 * @return {string}
 */
function authorizeUrl(app, redirectUri, state) {
  const q = new URLSearchParams({
    client_id: app.clientId,
    response_type: "code",
    scope: SCOPE,
    redirect_uri: redirectUri,
    state,
  });
  return AUTHORIZE_URL + "?" + q.toString();
}

/**
 * POST a form to Intuit's token endpoint.
 * @param {*} fetchFn
 * @param {*} app
 * @param {Record<string, string>} form
 * @return {Promise<{accessToken: string, refreshToken: string,
 *   expiresIn: number}>}
 */
async function tokenCall(fetchFn, app, form) {
  const res = await fetchFn(TOKEN_URL, {
    method: "POST",
    headers: {
      "Authorization": basic(app),
      "Accept": "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(form).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (body && body.error === "invalid_grant") {
      throw intuitError("auth", "QuickBooks ended the connection.",
          res.status);
    }
    throw intuitError("failed", "QuickBooks sign-in did not answer.",
        res.status);
  }
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresIn: Number(body.expires_in) || 3600,
  };
}

/**
 * Trade the code Intuit sent back for tokens.
 * @param {*} fetchFn
 * @param {*} app
 * @param {string} code
 * @param {string} redirectUri the same one sign-in used
 * @return {Promise<*>}
 */
function exchangeCode(fetchFn, app, code, redirectUri) {
  return tokenCall(fetchFn, app, {
    grant_type: "authorization_code", code, redirect_uri: redirectUri,
  });
}

/**
 * A new access token. The refresh token that comes back replaces the old.
 * @param {*} fetchFn
 * @param {*} app
 * @param {string} refreshToken
 * @return {Promise<*>}
 */
function refresh(fetchFn, app, refreshToken) {
  return tokenCall(fetchFn, app, {
    grant_type: "refresh_token", refresh_token: refreshToken,
  });
}

/**
 * Tell Intuit to end the connection. Already-ended is not an error.
 * @param {*} fetchFn
 * @param {*} app
 * @param {string} token the refresh token
 * @return {Promise<void>}
 */
async function revoke(fetchFn, app, token) {
  const res = await fetchFn(REVOKE_URL, {
    method: "POST",
    headers: {
      "Authorization": basic(app),
      "Accept": "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({token}),
  });
  if (!res.ok && res.status !== 400) {
    throw intuitError("failed", "QuickBooks did not answer.", res.status);
  }
}

/**
 * One company's Accounting API, signed with an access token.
 * @param {*} fetchFn
 * @param {string} apiBase API_PRODUCTION or API_SANDBOX
 * @param {string} realmId the company
 * @param {string} accessToken
 * @return {*} the calls
 */
function api(fetchFn, apiBase, realmId, accessToken) {
  const root = `${apiBase}/v3/company/${encodeURIComponent(realmId)}`;

  /**
   * @param {string} path under the company
   * @param {*} [init]
   * @return {Promise<*>}
   */
  async function call(path, init) {
    const sep = path.indexOf("?") === -1 ? "?" : "&";
    const res = await fetchFn(root + path + sep +
        "minorversion=" + MINOR_VERSION, Object.assign({
      headers: Object.assign({
        "Authorization": "Bearer " + accessToken,
        "Accept": "application/json",
      }, init && init.body ? {"Content-Type": "application/json"} : {}),
    }, init || {}));
    const body = await res.json().catch(() => ({}));
    if (res.ok) return body;
    if (res.status === 401 || res.status === 403) {
      throw intuitError("auth", "QuickBooks refused the sign-in.",
          res.status);
    }
    const errors = (body && body.Fault && body.Fault.Error) || [];
    if (errors.some((/** @type {*} */ e) => String(e.code) === "5010")) {
      throw intuitError("stale", "Changed in QuickBooks meanwhile.",
          res.status);
    }
    const said = errors[0] && (errors[0].Detail || errors[0].Message);
    throw intuitError("failed",
        said ? `QuickBooks said: ${said}` : "QuickBooks did not answer.",
        res.status);
  }

  /**
   * Every row a query returns, a page at a time.
   * @param {string} entity
   * @param {string} [where] without the WHERE
   * @return {Promise<Array<*>>}
   */
  async function queryAll(entity, where) {
    /** @type {Array<*>} */
    const all = [];
    for (let start = 1; ; start += PAGE) {
      const q = `select * from ${entity}` + (where ? ` where ${where}` : "") +
          ` startposition ${start} maxresults ${PAGE}`;
      const body = await call("/query?query=" + encodeURIComponent(q));
      const rows = (body.QueryResponse && body.QueryResponse[entity]) || [];
      all.push(...rows);
      if (rows.length < PAGE) return all;
    }
  }

  return {
    queryAll,

    /** @return {Promise<string>} the company's name */
    async companyName() {
      const body = await call(`/companyinfo/${encodeURIComponent(realmId)}`);
      return String((body.CompanyInfo && body.CompanyInfo.CompanyName) || "");
    },

    /**
     * Everything changed since a time, by entity; null when QuickBooks
     * capped the answer and a full read is needed instead.
     * @param {string[]} entities
     * @param {string} changedSince ISO time
     * @return {Promise<?Record<string, Array<*>>>}
     */
    async changes(entities, changedSince) {
      const body = await call("/cdc?entities=" + entities.join(",") +
          "&changedSince=" + encodeURIComponent(changedSince));
      /** @type {Record<string, Array<*>>} */
      const out = {};
      for (const e of entities) out[e] = [];
      const cdc = (body.CDCResponse && body.CDCResponse[0]) || {};
      for (const qr of cdc.QueryResponse || []) {
        for (const e of entities) {
          if (!Array.isArray(qr[e])) continue;
          if (qr[e].length >= PAGE ||
              Number(qr.totalCount || 0) > qr[e].length) {
            return null;
          }
          out[e].push(...qr[e]);
        }
      }
      return out;
    },

    /**
     * @param {string} entity Purchase | Bill | Deposit
     * @param {string} id
     * @return {Promise<*>}
     */
    async read(entity, id) {
      const body = await call(`/${entity.toLowerCase()}/` +
          encodeURIComponent(id));
      return body[entity];
    },

    /**
     * Send a whole transaction back (QuickBooks' full update).
     * @param {string} entity
     * @param {*} entityBody with Id and SyncToken
     * @return {Promise<*>}
     */
    async update(entity, entityBody) {
      const body = await call(`/${entity.toLowerCase()}`, {
        method: "POST", body: JSON.stringify(entityBody),
      });
      return body[entity];
    },
  };
}

module.exports = {
  API_PRODUCTION, API_SANDBOX, authorizeUrl, exchangeCode, refresh, revoke,
  api,
};
