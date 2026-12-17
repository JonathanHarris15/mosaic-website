/**
 * Talking to Stripe (MOS-30, ADR 0088).
 *
 * The thin edge between online giving and Stripe's API: the few calls Mosaic
 * Manager makes, and checking that a webhook really came from Stripe. Every
 * call goes through the `fetch` it is handed, so the tests run the real
 * giving code against a fake Stripe. No Stripe library: the calls are plain
 * form posts, and one less dependency is one less thing to keep current.
 *
 * Every call that touches a church's money names the church's own account
 * (the Stripe-Account header): a direct charge, so the money, fees,
 * disputes and receipts are the church's and never pass through Mosaic's
 * account.
 *
 * The API version is pinned. Stripe's objects change shape between
 * versions (2025's moved a charge's invoice elsewhere); the webhook only
 * trusts an event's type and object id, and reads the object again here,
 * in the version this file was written against.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const crypto = require("crypto");

const API = "https://api.stripe.com";
const API_VERSION = "2024-06-20";
// Stripe signs a webhook with the time it sent it; older is a replay.
const TOLERANCE_SECONDS = 300;

/**
 * An error from Stripe, with what the caller needs to decide on it.
 * @param {string} kind auth | missing | failed
 * @param {string} message
 * @param {number} status HTTP status
 * @return {Error}
 */
function stripeError(kind, message, status) {
  const err = /** @type {Error & {kind?: string, status?: number}} */ (
    new Error(message));
  err.kind = kind;
  err.status = status;
  return err;
}

/**
 * Stripe's form encoding: nested objects and arrays as a[b][0][c]=v.
 * @param {*} value
 * @param {string} prefix
 * @param {Array<[string, string]>} out
 * @return {Array<[string, string]>}
 */
function flatten(value, prefix, out) {
  if (value === undefined || value === null) return out;
  if (Array.isArray(value)) {
    value.forEach((v, i) => flatten(v, `${prefix}[${i}]`, out));
  } else if (typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      flatten(v, prefix ? `${prefix}[${k}]` : k, out);
    }
  } else {
    out.push([prefix, String(value)]);
  }
  return out;
}

/**
 * @param {*} params
 * @return {string} the form body or query
 */
function encode(params) {
  return new URLSearchParams(flatten(params || {}, "", [])).toString();
}

/**
 * One call to Stripe.
 * @param {*} fetch
 * @param {string} key Mosaic's platform secret key
 * @param {string} method GET | POST
 * @param {string} path like /v1/charges/ch_1
 * @param {*} [params]
 * @param {?string} [account] the church's account id
 * @return {Promise<*>} Stripe's answer
 */
async function call(fetch, key, method, path, params, account) {
  const body = encode(params);
  /** @type {Record<string, string>} */
  const headers = {
    "Authorization": "Bearer " + key,
    "Stripe-Version": API_VERSION,
  };
  if (account) headers["Stripe-Account"] = account;
  let url = API + path;
  /** @type {*} */
  const init = {method, headers};
  if (method === "GET") {
    if (body) url += "?" + body;
  } else {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    init.body = body;
  }
  const res = await fetch(url, init);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (json && json.error && json.error.message) ||
      `Stripe answered ${res.status}`;
    const kind = res.status === 401 || res.status === 403 ? "auth" :
      res.status === 404 ? "missing" : "failed";
    throw stripeError(kind, message, res.status);
  }
  return json;
}

/**
 * Mosaic Manager's view of Stripe, for one deployment.
 * @param {*} fetch
 * @param {string} key the platform's secret key
 * @return {*} the calls
 */
function stripe(fetch, key) {
  /**
   * @param {string} method
   * @param {string} path
   * @param {*} [params]
   * @param {?string} [account]
   * @return {Promise<*>}
   */
  const go = (method, path, params, account) =>
    call(fetch, key, method, path, params, account);
  return {
    /**
     * A new Stripe account for a church: its own full Stripe dashboard;
     * Stripe collects what it needs, bills the church its fees and carries
     * the losses. An existing Stripe user signs in during onboarding and
     * reuses their details.
     * @param {string} email who is connecting
     * @return {Promise<*>}
     */
    createAccount: (email) => go("POST", "/v1/accounts", {
      email: email || undefined,
      controller: {
        stripe_dashboard: {type: "full"},
        fees: {payer: "account"},
        losses: {payments: "stripe"},
        requirement_collection: "stripe",
      },
    }),
    /**
     * Stripe's own onboarding page for an account.
     * @param {string} account
     * @param {string} refreshUrl
     * @param {string} returnUrl
     * @return {Promise<{url: string}>}
     */
    onboardingLink: (account, refreshUrl, returnUrl) =>
      go("POST", "/v1/account_links", {
        account, refresh_url: refreshUrl, return_url: returnUrl,
        type: "account_onboarding",
      }),
    /**
     * @param {string} account
     * @return {Promise<*>}
     */
    account: (account) => go("GET", "/v1/accounts/" + account),
    /**
     * @param {string} account
     * @param {*} params GivingCore.checkoutParams
     * @return {Promise<{id: string, client_secret: string}>}
     */
    createCheckout: (account, params) =>
      go("POST", "/v1/checkout/sessions", params, account),
    /**
     * A charge with what the Ledger needs beside it.
     * @param {string} account
     * @param {string} id
     * @return {Promise<*>}
     */
    charge: (account, id) => go("GET", "/v1/charges/" + id, {
      expand: ["balance_transaction", "payment_intent",
        "invoice.subscription", "refunds"],
    }, account),
    /**
     * @param {string} account
     * @param {string} id
     * @return {Promise<*>}
     */
    payout: (account, id) => go("GET", "/v1/payouts/" + id, {}, account),
    /**
     * Every balance transaction a payout carried.
     * @param {string} account
     * @param {string} payoutId
     * @return {Promise<Array<*>>}
     */
    payoutTransactions: async (account, payoutId) => {
      /** @type {Array<*>} */
      const all = [];
      /** @type {?string} */
      let after = null;
      for (let page = 0; page < 50; page++) {
        const res = await go("GET", "/v1/balance_transactions", {
          payout: payoutId, limit: 100, starting_after: after || undefined,
          expand: ["data.source"],
        }, account);
        all.push(...(res.data || []));
        if (!res.has_more || !res.data.length) break;
        after = res.data[res.data.length - 1].id;
      }
      return all;
    },
    /**
     * The church's "Manage my monthly gift" page: Stripe's customer portal
     * with its login page on, which emails a giver a one-time link. Made
     * once on the church's account and found again after.
     * @param {string} account
     * @return {Promise<?string>} the login page's address
     */
    manageUrl: async (account) => {
      const list = await go("GET", "/v1/billing_portal/configurations",
          {limit: 20, active: true}, account);
      const found = (list.data || []).find((/** @type {*} */ c) =>
        c.login_page && c.login_page.enabled && c.login_page.url);
      if (found) return found.login_page.url;
      const made = await go("POST", "/v1/billing_portal/configurations", {
        features: {
          subscription_cancel: {enabled: true, mode: "immediately"},
          payment_method_update: {enabled: true},
          invoice_history: {enabled: true},
        },
        login_page: {enabled: true},
      }, account);
      return (made.login_page && made.login_page.url) || null;
    },
  };
}

/**
 * Did this webhook come from Stripe? The signature header carries the time
 * it was sent and one or more signatures of `time.body`.
 * @param {Buffer|string} rawBody exactly as it arrived
 * @param {string} header Stripe-Signature
 * @param {string} secret the endpoint's signing secret
 * @param {number} nowSeconds
 * @return {boolean}
 */
function verifySignature(rawBody, header, secret, nowSeconds) {
  if (!header || !secret) return false;
  /** @type {string[]} */
  const sigs = [];
  let t = NaN;
  for (const part of String(header).split(",")) {
    const [k, v] = part.split("=");
    if (k === "t") t = Number(v);
    if (k === "v1" && v) sigs.push(v);
  }
  if (!Number.isFinite(t) || !sigs.length) return false;
  if (Math.abs(nowSeconds - t) > TOLERANCE_SECONDS) return false;
  const expected = crypto.createHmac("sha256", secret)
      .update(`${t}.${Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") :
        rawBody}`).digest();
  return sigs.some((s) => {
    const got = Buffer.from(s, "hex");
    return got.length === expected.length &&
      crypto.timingSafeEqual(got, expected);
  });
}

/**
 * A signature header as Stripe would send it. For tests and the emulator.
 * @param {string} rawBody
 * @param {string} secret
 * @param {number} t seconds
 * @return {string}
 */
function signFor(rawBody, secret, t) {
  const v1 = crypto.createHmac("sha256", secret).update(`${t}.${rawBody}`)
      .digest("hex");
  return `t=${t},v1=${v1}`;
}

module.exports = {
  API, API_VERSION, stripe, encode, verifySignature, signFor,
};
