/**
 * The QuickBooks connection (MOS-28, ADR 0087, ADR 0088).
 *
 * A church connects its own QuickBooks Online from Finance → Settings:
 *
 *   start      the Connect button: a one-time state, and Intuit's sign-in
 *              address to send the treasurer to.
 *   finish     Intuit sends the treasurer back to /finance/connect/quickbooks
 *              with a code. That address is a function, not a page
 *              (quickbooksReturn): it answers with a redirect, never HTML,
 *              so the code can't leak in a Referer header (Intuit's
 *              security requirements). The one-time state ties the answer
 *              to whoever pressed Connect, and `finance.full` is checked
 *              for them again.
 *   sync       Refresh and the nightly run: QuickBooks' posted spending and
 *              bank deposits become Ledger rows, one per QuickBooks line,
 *              keyed so a re-run never duplicates.
 *   writeBack  a person moved a QuickBooks charge to another Budget line:
 *              QuickBooks gets the matching account. A deposit explained by
 *              its checks and cash (MOS-29) gets one line per Budget line;
 *              unlinked, it gets the lines it had back.
 *   disconnect revoke at Intuit, forget the tokens, keep the rows.
 *
 * Where things live:
 *   finance_private/quickbooks          the company id and tokens, each
 *                                        locked with QUICKBOOKS_TOKEN_KEY
 *                                        (quickbooks-seal.js). No client
 *                                        reads it, finance.full included.
 *   finance_private/qbstate_{state}     a sign-in in flight, 15 minutes.
 *   finance_settings/quickbooks         what Settings shows: connected or
 *                                        not, company name, last sync,
 *                                        posted through. The company is a
 *                                        one-way mark, never its id.
 *   finance_ledger/qb_{Entity}_{Id}_{Line}  the rows.
 *
 * Intuit's refresh tokens roll and must be used one at a time (a second
 * refresh with the same token can get the connection revoked), so refreshes
 * and syncs each hold a short lease on the private document.
 *
 * Every decision about rows is QuickBooksCore's; this file reads, writes and
 * calls. `deps` carries Firestore, fetch, the clock and Mosaic's Intuit app,
 * so the tests run it against the Firestore emulator and a fake QuickBooks.
 * Timestamps are Dates, never FieldValue, for the same reason.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const crypto = require("crypto");
const Access = require("./shared/access-core.js");
const Budget = require("./shared/budget-core.js");
const Q = require("./shared/quickbooks-core.js");
const {afterSync, recordPick} = require("./categorize.js");
const Funds = require("./shared/funds-core.js");
const {matchScheduled} = require("./scheduled-match.js");
const {linkPayouts} = require("./stripe-giving.js");
const {readLinked, settlePatch} = require("./finance-deposits.js");
const {CHURCH_TIMEZONE} = require("./notification-core");
const {
  authorizeUrl, exchangeCode, refresh, revoke, api,
} = require("./quickbooks-client.js");
const {seal, open, companyMark} = require("./quickbooks-seal.js");

const STATE_MINUTES = 15;
const SYNC_LEASE_MS = 9 * 60 * 1000;
const REFRESH_LEASE_MS = 30 * 1000;
const EARLY_REFRESH_MS = 2 * 60 * 1000;
const BATCH = 400;

/**
 * @typedef {{db: *, fetch: *, now: () => Date, app: ?{clientId: string,
 *   clientSecret: string}, apiBase: string, allowedOrigins: string[],
 *   tokenKey: string, wait: (ms: number) => Promise<void>,
 *   jevKey?: string}} QbDeps
 */

/**
 * @param {string} code unauthenticated | permission-denied |
 *   invalid-argument | failed-precondition | unavailable | not-found
 * @param {string} message plain words for the treasurer
 * @return {Error}
 */
function refuse(code, message) {
  const err = /** @type {Error & {code?: string}} */ (new Error(message));
  err.code = code;
  return err;
}

/**
 * @param {QbDeps} deps
 * @return {*}
 */
function privateRef(deps) {
  return deps.db.collection("finance_private").doc("quickbooks");
}

/**
 * @param {QbDeps} deps
 * @return {*}
 */
function statusRef(deps) {
  return deps.db.collection("finance_settings").doc("quickbooks");
}

/**
 * @param {QbDeps} deps
 * @return {*}
 */
function ledger(deps) {
  return deps.db.collection("finance_ledger");
}

/**
 * The caller must hold finance.full.
 * @param {QbDeps} deps
 * @param {*} authCtx request.auth
 * @return {Promise<string>} the uid
 */
async function mustHoldFull(deps, authCtx) {
  if (!authCtx || !authCtx.uid) throw refuse("unauthenticated", "Sign in.");
  const snap = await deps.db.collection("users").doc(authCtx.uid).get();
  if (!Access.financeFull(snap.exists ? snap.data() : {})) {
    throw refuse("permission-denied",
        "Only the treasurer can connect QuickBooks.");
  }
  return authCtx.uid;
}

/**
 * YYYY-MM-DD for a Date, in the church's day.
 * @param {Date} d
 * @return {string}
 */
function churchDay(d) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: CHURCH_TIMEZONE, year: "numeric", month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/**
 * The first day of the financial year today falls in.
 * @param {QbDeps} deps
 * @return {Promise<string>}
 */
async function yearStart(deps) {
  const snap = await deps.db.collection("finance_settings").doc("main").get();
  const s = snap.exists ? snap.data() : {};
  const startMonth = Number.isInteger(s.fyStartMonth) ? s.fyStartMonth : 1;
  const year = Budget.periodOf(churchDay(deps.now()), startMonth).year;
  return Budget.fyRange(year, startMonth).start;
}

// ── Connect ──────────────────────────────────────────────────────────────

/**
 * The Connect button: where to send the treasurer to sign in to Intuit.
 * @param {QbDeps} deps
 * @param {*} authCtx
 * @param {*} data `origin`, the page's origin, and `since`,
 *   the first date to bring transactions in from
 * @return {Promise<{url: string}>}
 */
async function start(deps, authCtx, data) {
  const uid = await mustHoldFull(deps, authCtx);
  if (!deps.app || !deps.tokenKey) {
    // This deployment has no Intuit app yet (not in QUICKBOOKS_PROJECTS).
    throw refuse("not-found", "QuickBooks isn't set up for this site yet.");
  }
  const origin = String((data && data.origin) || "");
  if (deps.allowedOrigins.indexOf(origin) === -1) {
    throw refuse("invalid-argument", "Open Finance from the church's site.");
  }
  let since = data && data.since ? String(data.since) : "";
  if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) {
    throw refuse("invalid-argument", "Pick a date to bring spending in from.");
  }
  if (!since) {
    const status = await statusRef(deps).get();
    since = (status.exists && status.data().since) || await yearStart(deps);
  }
  const state = crypto.randomBytes(24).toString("base64url");
  const redirectUri = origin + "/finance/connect/quickbooks";
  await deps.db.collection("finance_private").doc("qbstate_" + state).set({
    uid, redirectUri, since,
    expiresAt: new Date(deps.now().getTime() + STATE_MINUTES * 60000),
  });
  return {url: authorizeUrl(deps.app, redirectUri, state)};
}

/**
 * Intuit sent the treasurer back: trade the code for tokens and save the
 * connection. Called by quickbooksReturn with what Intuit put on the
 * address; the person is whoever pressed Connect, found by the state.
 * @param {QbDeps} deps
 * @param {*} data `code`, `state` and `realmId` as Intuit sent them
 * @return {Promise<{companyName: string}>}
 */
async function finish(deps, data) {
  const code = String((data && data.code) || "");
  const state = String((data && data.state) || "");
  const realmId = String((data && data.realmId) || "");
  if (!code || !state || !realmId) {
    throw refuse("invalid-argument",
        "QuickBooks didn't send everything back. Try Connect again.");
  }
  if (!deps.app || !deps.tokenKey) {
    throw refuse("not-found", "QuickBooks isn't set up for this site yet.");
  }
  const stateRef = deps.db.collection("finance_private")
      .doc("qbstate_" + state.replace(/[^A-Za-z0-9_-]/g, ""));
  // One use only.
  const pending = await deps.db.runTransaction(async (/** @type {*} */ tx) => {
    const snap = await tx.get(stateRef);
    if (!snap.exists) return null;
    tx.delete(stateRef);
    return snap.data();
  });
  if (!pending || toMs(pending.expiresAt) < deps.now().getTime()) {
    throw refuse("failed-precondition",
        "That sign-in has run out. Press Connect again.");
  }
  // Still the treasurer: access can be taken away mid sign-in.
  const uid = await mustHoldFull(deps, {uid: pending.uid});

  const before = await statusRef(deps).get();
  const was = before.exists ? before.data() : {};
  const mark = companyMark(realmId);
  if (was.companyMark && was.companyMark !== mark) {
    const any = await ledger(deps).where("source", "==", "quickbooks")
        .limit(1).get();
    if (!any.empty) {
      throw refuse("failed-precondition",
          `This is a different QuickBooks company from ${was.companyName ||
            "the one already read"}. Sign in to that company instead.`);
    }
  }

  const tokens = await exchangeCode(deps.fetch, deps.app, code,
      pending.redirectUri);
  const client = api(deps.fetch, deps.apiBase, realmId,
      tokens.accessToken);
  const companyName = await client.companyName().catch(() => "");
  const now = deps.now();
  const sameCompany = was.companyMark === mark;
  const prior = await privateRef(deps).get();
  await privateRef(deps).set({
    realmId: seal(deps.tokenKey, realmId),
    accessToken: seal(deps.tokenKey, tokens.accessToken),
    accessExpiresAt: now.getTime() + tokens.expiresIn * 1000,
    refreshToken: seal(deps.tokenKey, tokens.refreshToken),
    refreshLeaseUntil: 0,
    syncLeaseUntil: 0,
    cursor: sameCompany && prior.exists ? prior.data().cursor || null : null,
  });
  await statusRef(deps).set({
    state: "connected",
    companyMark: mark,
    companyName,
    since: pending.since,
    connectedAt: now,
    connectedBy: uid,
    lastSyncAt: sameCompany ? was.lastSyncAt || null : null,
    lastSyncError: null,
    postedThrough: sameCompany ? was.postedThrough || null : null,
  });
  return {companyName};
}

/**
 * Disconnect: revoke at Intuit, forget the tokens, keep the rows.
 * @param {QbDeps} deps
 * @param {*} authCtx
 * @return {Promise<{disconnected: true}>}
 */
async function disconnect(deps, authCtx) {
  const uid = await mustHoldFull(deps, authCtx);
  const snap = await privateRef(deps).get();
  const conn = snap.exists ? snap.data() : null;
  if (conn && conn.refreshToken) {
    // A connection QuickBooks already ended can't be revoked twice; going
    // ahead is right either way, so a failed revoke doesn't stop it.
    await Promise.resolve()
        .then(() => revoke(deps.fetch, deps.app,
            String(open(deps.tokenKey, conn.refreshToken))))
        .catch(() => {});
  }
  await privateRef(deps).delete();
  await statusRef(deps).set({
    state: "disconnected",
    disconnectedAt: deps.now(),
    disconnectedBy: uid,
    lastSyncError: null,
  }, {merge: true});
  return {disconnected: true};
}

// ── Tokens ───────────────────────────────────────────────────────────────

/**
 * @param {*} v Date, Timestamp, or ms
 * @return {number}
 */
function toMs(v) {
  if (!v) return 0;
  if (typeof v === "number") return v;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (v instanceof Date) return v.getTime();
  return Date.parse(v) || 0;
}

/**
 * QuickBooks ended the connection (revoked, or unused for 100 days):
 * forget the tokens and show Reconnect.
 * @param {QbDeps} deps
 * @return {Promise<void>}
 */
async function markExpired(deps) {
  await privateRef(deps).set({
    accessToken: null, refreshToken: null, accessExpiresAt: 0,
    refreshLeaseUntil: 0, syncLeaseUntil: 0,
  }, {merge: true});
  await statusRef(deps).set({state: "expired", lastSyncError: null},
      {merge: true});
}

/**
 * The private document's tokens, unlocked. One that won't open (another
 * key, or stored before tokens were locked) ends the connection: the
 * treasurer sees Reconnect.
 * @param {QbDeps} deps
 * @param {*} c finance_private/quickbooks
 * @return {Promise<*>} c with realmId and both tokens in the clear
 */
async function unlocked(deps, c) {
  try {
    return Object.assign({}, c, {
      realmId: open(deps.tokenKey, c.realmId),
      accessToken: open(deps.tokenKey, c.accessToken),
      refreshToken: open(deps.tokenKey, c.refreshToken),
    });
  } catch (err) {
    await markExpired(deps);
    throw refuse("failed-precondition",
        "QuickBooks needs connecting again. Reconnect in Finance settings.");
  }
}

/**
 * A live access token, refreshing it when it is old or `force` says so.
 * Only one refresh runs at a time.
 * @param {QbDeps} deps
 * @param {boolean} [force]
 * @return {Promise<{realmId: string, accessToken: string}>}
 */
async function accessToken(deps, force) {
  const wait = deps.wait ||
      ((/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms)));
  for (let tries = 0; tries < 20; tries++) {
    const now = deps.now().getTime();
    const claim = await deps.db.runTransaction(async (/** @type {*} */ tx) => {
      const snap = await tx.get(privateRef(deps));
      const c = snap.exists ? snap.data() : null;
      if (!c || !c.refreshToken) return {gone: true};
      const fresh = c.accessExpiresAt - EARLY_REFRESH_MS > now;
      if (!force && c.accessToken && fresh) {
        return {ready: c};
      }
      if (toMs(c.refreshLeaseUntil) > now) return {busy: true};
      tx.update(privateRef(deps), {refreshLeaseUntil: now + REFRESH_LEASE_MS});
      return {mine: c};
    });
    if (claim.gone) {
      throw refuse("failed-precondition", "QuickBooks is not connected.");
    }
    if (claim.ready) {
      const ready = await unlocked(deps, claim.ready);
      return {realmId: ready.realmId, accessToken: ready.accessToken};
    }
    if (claim.busy) {
      force = false;
      await wait(1500);
      continue;
    }
    const c = await unlocked(deps, claim.mine);
    let tokens;
    try {
      tokens = await refresh(deps.fetch, deps.app, c.refreshToken);
    } catch (err) {
      if (/** @type {*} */ (err).kind === "auth") {
        await markExpired(deps);
        throw refuse("failed-precondition",
            "QuickBooks ended the connection. Reconnect in Finance settings.");
      }
      await privateRef(deps).update({refreshLeaseUntil: 0});
      throw err;
    }
    const at = deps.now().getTime();
    await privateRef(deps).update({
      accessToken: seal(deps.tokenKey, tokens.accessToken),
      accessExpiresAt: at + tokens.expiresIn * 1000,
      refreshToken: seal(deps.tokenKey, tokens.refreshToken),
      refreshLeaseUntil: 0,
    });
    return {realmId: c.realmId, accessToken: tokens.accessToken};
  }
  throw refuse("unavailable", "QuickBooks is busy. Try again in a minute.");
}

/**
 * Run `work` with a QuickBooks client; a refused token is refreshed once.
 * @param {QbDeps} deps
 * @param {Function} work given the client
 * @return {Promise<*>} what `work` returns
 */
async function withClient(deps, work) {
  let t = await accessToken(deps);
  try {
    return await work(api(deps.fetch, deps.apiBase, t.realmId,
        t.accessToken));
  } catch (err) {
    if (/** @type {*} */ (err).kind !== "auth") throw err;
  }
  t = await accessToken(deps, true);
  try {
    return await work(api(deps.fetch, deps.apiBase, t.realmId,
        t.accessToken));
  } catch (err) {
    if (/** @type {*} */ (err).kind === "auth") {
      await markExpired(deps);
      throw refuse("failed-precondition",
          "QuickBooks ended the connection. Reconnect in Finance settings.");
    }
    throw err;
  }
}

// ── Sync ─────────────────────────────────────────────────────────────────

/**
 * Take the sync lease: "mine", "busy" when another sync holds it, or
 * "expired" when there are no tokens to sync with.
 * @param {QbDeps} deps
 * @return {Promise<string>}
 */
async function takeSyncLease(deps) {
  const now = deps.now().getTime();
  return deps.db.runTransaction(async (/** @type {*} */ tx) => {
    const snap = await tx.get(privateRef(deps));
    if (!snap.exists || !snap.data().refreshToken) return "expired";
    if (toMs(snap.data().syncLeaseUntil) > now) return "busy";
    tx.update(privateRef(deps), {syncLeaseUntil: now + SYNC_LEASE_MS});
    return "mine";
  });
}

/**
 * Write and delete in batches of a few hundred.
 * @param {QbDeps} deps
 * @param {Array<*>} ops {ref, op: set | update | delete, data}
 * @return {Promise<void>}
 */
async function commitAll(deps, ops) {
  for (let i = 0; i < ops.length; i += BATCH) {
    const batch = deps.db.batch();
    for (const o of ops.slice(i, i + BATCH)) {
      if (o.op === "delete") batch.delete(o.ref);
      else if (o.op === "set") batch.set(o.ref, o.data);
      else batch.update(o.ref, o.data);
    }
    await batch.commit();
  }
}

/**
 * Bring QuickBooks' posted spending and deposits into the Ledger.
 * @param {QbDeps} deps
 * @param {*} [opts] a Refresh carries the caller in `authCtx`; the nightly
 *   run carries nothing
 * @return {Promise<*>} the state, and what changed
 */
async function sync(deps, opts) {
  if (opts && opts.authCtx !== undefined) {
    await mustHoldFull(deps, opts.authCtx);
  }
  const statusSnap = await statusRef(deps).get();
  const status = statusSnap.exists ? statusSnap.data() : {};
  if (status.state !== "connected") return {state: status.state || "none"};
  const lease = await takeSyncLease(deps);
  if (lease === "expired") {
    await markExpired(deps);
    return {state: "expired"};
  }
  if (lease === "busy") return {state: "busy"};

  const startedAt = deps.now();
  try {
    const result = await withClient(deps, (/** @type {*} */ client) =>
      readAndApply(deps, client, status, startedAt));
    await privateRef(deps).update({
      cursor: startedAt.toISOString(), syncLeaseUntil: 0,
    });
    await statusRef(deps).set({
      lastSyncAt: deps.now(),
      lastSyncError: null,
      lastSyncResult: {
        added: result.added, updated: result.updated,
        removed: result.removed, needsLook: result.needsLook,
        autoFiled: result.autoFiled,
      },
      postedThrough: result.postedThrough,
    }, {merge: true});
    // MOS-36: new charges may pay Scheduled payments. The rows are in
    // already; a matching hiccup is retried by the next sync, not reported
    // as the sync failing.
    let scheduledPaid = null;
    try {
      scheduledPaid = await matchScheduled(deps.db,
          Funds.churchToday(deps.now()));
    } catch (err) {
      console.error("scheduled payments: " +
        ((/** @type {*} */ (err)).message || err));
    }
    // MOS-30: a Stripe payout's deposit may have just arrived. Same rule: a
    // hiccup waits for the next sync.
    let payoutsLinked = null;
    try {
      payoutsLinked = await linkPayouts(deps.db);
    } catch (err) {
      console.error("stripe payouts: " +
        ((/** @type {*} */ (err)).message || err));
    }
    return Object.assign({state: "connected", scheduledPaid, payoutsLinked},
        result);
  } catch (err) {
    const after = await statusRef(deps).get();
    const now = after.exists ? after.data().state : "none";
    // QuickBooks ended it, or the treasurer pressed Disconnect, mid-sync:
    // nothing failed that anyone needs to hear about.
    if (now !== "connected") return {state: now};
    await privateRef(deps).update({syncLeaseUntil: 0}).catch(() => {});
    await statusRef(deps).set({
      lastSyncError: "QuickBooks did not answer. It will try again tonight.",
      lastSyncErrorAt: deps.now(),
    }, {merge: true});
    throw err;
  }
}

/**
 * Read what changed, and lay it over the Ledger.
 * @param {QbDeps} deps
 * @param {*} client
 * @param {*} status finance_settings/quickbooks
 * @param {Date} startedAt
 * @return {Promise<{added: number, updated: number, removed: number,
 *   needsLook: number, autoFiled: number, postedThrough: ?string}>}
 */
async function readAndApply(deps, client, status, startedAt) {
  const since = status.since || await yearStart(deps);
  const priv = (await privateRef(deps).get()).data();
  let plan = Q.syncPlan(priv.cursor || null, since, startedAt);

  /** @type {?Record<string, Array<*>>} */
  let txns = null;
  if (plan.mode === "changes") {
    txns = await client.changes(Q.ENTITIES, plan.changedSince);
    if (!txns) plan = {mode: "full", since};
  }
  if (!txns) {
    txns = {};
    for (const e of Q.ENTITIES) {
      txns[e] = await client.queryAll(e, `TxnDate >= '${since}'`);
    }
  }

  const [accounts, linesSnap, stored] = await Promise.all([
    client.queryAll("Account"),
    deps.db.collection("finance_lines").get(),
    ledger(deps).where("source", "==", "quickbooks").get(),
  ]);
  const ctx = {
    accounts: Q.accountIndex(accounts),
    lines: linesSnap.docs.map((/** @type {*} */ d) =>
      Object.assign({id: d.id}, d.data())),
  };

  /** @type {Map<string, *>} */
  const rows = new Map();
  /** @type {Map<string, string[]>} */
  const byTxn = new Map();
  for (const d of stored.docs) {
    const r = d.data();
    rows.set(d.id, r);
    const ids = byTxn.get(r.qbTxn) || [];
    ids.push(d.id);
    byTxn.set(r.qbTxn, ids);
  }

  /** @type {Map<string, Array<*>>} what each transaction is now */
  const current = new Map();
  for (const e of Q.ENTITIES) {
    for (const t of txns[e] || []) {
      const key = `${e}:${t.Id}`;
      const inRange = t.status !== "Deleted" && String(t.TxnDate) >= since;
      current.set(key, inRange ? Q.rowsFor(e, t, ctx) : []);
    }
  }
  if (plan.mode === "full") {
    // A full read sees every transaction in range: one it didn't see, dated
    // in range, was deleted while nobody was looking.
    for (const [key, ids] of byTxn) {
      if (current.has(key)) continue;
      const inRange = ids.some((id) => String(rows.get(id).date) >= since);
      if (inRange) current.set(key, []);
    }
  }

  const stamp = deps.now();
  /** @type {Array<*>} */
  const ops = [];
  let added = 0;
  let updated = 0;
  let removed = 0;
  /** @type {string[]} deposits whose amount changed in QuickBooks */
  const resettle = [];
  for (const [key, incoming] of current) {
    const txnPlan = Q.planTxn(byTxn.get(key) || [], incoming);
    for (const w of txnPlan.upsert) {
      const existing = rows.get(w.id) || null;
      const merged = Q.mergeRow(existing, w.row);
      rows.set(w.id, merged.row);
      if (!merged.changed) continue;
      if (existing && existing.kind === "deposit" &&
          existing.grossCents !== merged.row.grossCents) {
        resettle.push(w.id);
      }
      if (existing) {
        updated++;
        /** @type {Record<string, *>} */
        const patch = {updatedAt: stamp};
        for (const f of Object.keys(merged.row)) {
          if (JSON.stringify(merged.row[f]) !== JSON.stringify(existing[f])) {
            patch[f] = merged.row[f];
          }
        }
        ops.push({ref: ledger(deps).doc(w.id), op: "update", data: patch});
      } else {
        added++;
        ops.push({ref: ledger(deps).doc(w.id), op: "set",
          data: Object.assign({}, merged.row,
              {createdAt: stamp, updatedAt: stamp})});
      }
    }
    for (const id of txnPlan.remove) {
      const existing = rows.get(id);
      let flag = null;
      if (existing && existing.kind === "deposit") {
        const gifts = await ledger(deps).where("depositId", "==", id)
            .limit(1).get();
        flag = Q.deletedDeposit(existing, !gifts.empty);
      }
      if (flag) {
        rows.set(id, Object.assign({}, existing, flag));
        ops.push({ref: ledger(deps).doc(id), op: "update",
          data: Object.assign({updatedAt: stamp}, flag)});
      } else {
        rows.delete(id);
        removed++;
        ops.push({ref: ledger(deps).doc(id), op: "delete"});
      }
    }
  }
  // Rows this read didn't touch still follow today's Budget lines: one that
  // needed a look is placed once its line exists, and so on.
  for (const [id, row] of rows) {
    if (current.has(row.qbTxn)) continue;
    const placed = Q.placeAgain(row, ctx.lines);
    if (!placed) continue;
    rows.set(id, Object.assign({}, row, placed));
    updated++;
    ops.push({ref: ledger(deps).doc(id), op: "update",
      data: Object.assign({updatedAt: stamp}, placed)});
  }
  await commitAll(deps, ops);
  // A deposit whose amount changed in QuickBooks is Explained again only if
  // its gifts still add up to it (MOS-29).
  for (const id of resettle) {
    await deps.db.runTransaction(async (/** @type {*} */ tx) => {
      const snap = await tx.get(ledger(deps).doc(id));
      if (!snap.exists) return;
      const linked = await readLinked(deps.db, tx, id);
      tx.update(snap.ref, settlePatch(Object.assign({id}, snap.data()),
          linked, "quickbooks"));
    });
  }

  // The categorizer files what it can of what still needs a look (MOS-32).
  // Its trouble never fails a sync: the rows simply wait for a person.
  let autoFiled = 0;
  try {
    autoFiled = (await afterSync(deps, rows, ctx.lines)).filed;
  } catch (err) {
    warnCategorize(err);
  }

  const spending = [...rows.values()].filter((r) => r.kind === "spending");
  return {
    added, updated, removed, autoFiled,
    needsLook: spending.filter((r) => r.needsLook).length,
    postedThrough: Q.postedThrough(spending.map((r) => r.date),
        churchDay(startedAt)),
  };
}

/**
 * The categorizer's trouble is logged, never passed on: a sync or a
 * write-back goes ahead without it.
 * @param {*} err
 */
function warnCategorize(err) {
  console.warn("categorize: " + ((err && err.message) || err));
}

// ── Write-back ───────────────────────────────────────────────────────────

/**
 * Send a person's Budget line for one row to QuickBooks, and say on the row
 * whether it was saved.
 * @param {QbDeps} deps
 * @param {string} rowId
 * @return {Promise<*>} {state: saved | failed, message}
 */
async function writeBack(deps, rowId) {
  const ref = ledger(deps).doc(rowId);
  const snap = await ref.get();
  if (!snap.exists) return {state: "gone"};
  const row = snap.data();
  /** @type {*} */
  let outcome;
  try {
    const lineSnap = await deps.db.collection("finance_lines")
        .doc(String(row.lineId)).get();
    if (!lineSnap.exists) {
      throw refuse("failed-precondition", "That budget line is gone.");
    }
    const number = lineSnap.data().number;
    const qb = row.quickbooks || {};
    await withClient(deps, async (/** @type {*} */ client) => {
      const accounts = Q.accountIndex(await client.queryAll("Account"));
      for (let attempt = 0; ; attempt++) {
        const entity = await client.read(qb.entity, qb.id);
        const body = Q.writeBackBody(entity, qb.lineId, accounts, number);
        try {
          await client.update(qb.entity, body);
          return;
        } catch (err) {
          if (/** @type {*} */ (err).kind !== "stale" || attempt > 0) {
            throw err;
          }
        }
      }
    });
    outcome = {state: "saved"};
  } catch (err) {
    outcome = {state: "failed",
      message: /** @type {*} */ (err).message ||
        "QuickBooks did not answer."};
  }
  // The line it was for: a person's later pick is not "saved" by this one.
  await ref.update({
    writeBack: Object.assign({at: deps.now(), lineId: row.lineId}, outcome),
  });
  return outcome;
}

/**
 * Send an explained deposit's split by budget line to QuickBooks, or put
 * back the lines it had once it is no longer explained (MOS-29), and say on
 * the row whether it was saved. The lines it had are kept on the row the
 * first time it is split, and dropped once they are put back.
 * @param {QbDeps} deps
 * @param {string} rowId
 * @return {Promise<*>} {state: saved | failed | kept, message}, {state:
 *   gone} when the row is gone, or null when there is nothing to put back
 */
async function writeBackDeposit(deps, rowId) {
  const ref = ledger(deps).doc(rowId);
  const snap = await ref.get();
  if (!snap.exists) return {state: "gone"};
  const row = snap.data();
  const split = row.split || null;
  if (!split && !row.qbOriginalLines) return null;
  /** @type {*} */
  let outcome;
  /** @type {?Array<*>} */
  let original = row.qbOriginalLines || null;
  try {
    /** @type {Record<string, number>} */
    const numbers = {};
    for (const s of split || []) {
      const lineSnap = await deps.db.collection("finance_lines")
          .doc(String(s.lineId)).get();
      if (!lineSnap.exists) {
        throw refuse("failed-precondition", "A budget line in it is gone.");
      }
      numbers[s.lineId] = lineSnap.data().number;
    }
    const qb = row.quickbooks || {};
    await withClient(deps, async (/** @type {*} */ client) => {
      const accounts = Q.accountIndex(await client.queryAll("Account"));
      for (let attempt = 0; ; attempt++) {
        const entity = await client.read("Deposit", qb.id);
        if (split && !original) original = entity.Line || [];
        const body = split ?
          Q.depositSplitBody(entity, split, accounts, numbers) :
          Q.depositRestoreBody(entity, /** @type {Array<*>} */ (original));
        try {
          await client.update("Deposit", body);
          return;
        } catch (err) {
          if (/** @type {*} */ (err).kind !== "stale" || attempt > 0) {
            throw err;
          }
        }
      }
    });
    outcome = {state: "saved"};
  } catch (err) {
    // Lines QuickBooks keeps for good are said, not offered a Retry.
    const kept = /** @type {*} */ (err).code === "quickbooks-kept";
    outcome = {state: kept ? "kept" : "failed",
      message: /** @type {*} */ (err).message ||
        "QuickBooks did not answer."};
  }
  const saved = outcome.state === "saved";
  await ref.update({
    // The split it was for: a later change is not "saved" by this one.
    writeBack: Object.assign({at: deps.now(), split}, outcome),
    qbOriginalLines: split ? original : (saved ? null : original),
  });
  return outcome;
}

/**
 * The Ledger trigger's half: a person's pick joins its vendor's history
 * (MOS-32), a deposit's split by line is written back (MOS-29), and a line
 * chosen here for a QuickBooks charge is written back.
 * @param {QbDeps} deps
 * @param {string} rowId
 * @param {*} before
 * @param {*} after
 * @return {Promise<*>}
 */
async function onLedgerChange(deps, rowId, before, after) {
  if (Q.needsDepositWriteBack(before, after)) {
    return writeBackDeposit(deps, rowId);
  }
  await recordPick(deps, rowId, before, after).catch(warnCategorize);
  if (!Q.needsWriteBack(before, after)) return null;
  return writeBack(deps, rowId);
}

/**
 * The Retry button on a row QuickBooks didn't take.
 * @param {QbDeps} deps
 * @param {*} authCtx
 * @param {*} data `rowId`
 * @return {Promise<*>} {state: saved | failed, message}
 */
async function retry(deps, authCtx, data) {
  await mustHoldFull(deps, authCtx);
  const rowId = String((data && data.rowId) || "");
  const snap = rowId ? await ledger(deps).doc(rowId).get() : null;
  const row = snap && snap.exists ? snap.data() : null;
  if (row && row.source === "quickbooks" && row.kind === "deposit" &&
      (row.split || row.qbOriginalLines)) {
    return writeBackDeposit(deps, rowId);
  }
  if (!row || row.source !== "quickbooks" || !Q.lineChosenHere(row)) {
    throw refuse("invalid-argument", "That row has nothing to save.");
  }
  return writeBack(deps, rowId);
}

module.exports = {start, finish, disconnect, sync, onLedgerChange, retry};
