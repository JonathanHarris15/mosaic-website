/**
 * Online giving through Stripe, on the server (MOS-30, ADR 0087, ADR 0088,
 * ADR 0051).
 *
 * Mosaic Manager is a Stripe Connect platform. Each church's own Stripe
 * account is connected to it, with its own full dashboard, payouts and
 * bank. Every gift is a direct charge on the church's account.
 *
 *   connectStart   the Connect Stripe button (finance.full): makes the
 *                  church's account the first time, then sends the treasurer
 *                  to Stripe's own onboarding. Someone who already uses
 *                  Stripe signs in there and reuses their details.
 *   connectCheck   back from Stripe, and whenever Settings opens: what the
 *                  account is called and whether it can take payments yet.
 *   disconnect     forget the account. Portals close; past gifts stay. (A
 *                  church can also remove Mosaic Manager in its own Stripe
 *                  dashboard: the webhook hears it.)
 *   givePortal     the one closed door a signed-out giver comes through
 *                  (ADR 0051): read a portal, start a Checkout session.
 *                  firestore.rules give a signed-out caller nothing.
 *   handleWebhook  Stripe's events for every connected church, signed and
 *                  matched to the church by its account id, each processed
 *                  once: gifts, refunds, failed bank payments, payouts,
 *                  and the account changing or leaving.
 *   linkPayouts    a payout's QuickBooks deposit is linked to exactly the
 *                  gifts it carried, with no clicks. Run when a payout is
 *                  paid and after each QuickBooks sync (the deposit may
 *                  arrive later).
 *
 * Where things live:
 *   finance_private/stripe            the church's account id. No client
 *                                      reads it, finance.full included.
 *   finance_stripe_connection/status  what Settings shows: state, account
 *                                      name, can take payments, the
 *                                      "Manage my monthly gift" address.
 *   finance_portals/{id}              Payment portals (finance.full writes
 *                                      them through the rules).
 *   finance_ledger/stripe_{charge}    a gift; stripe_{refund} a refund;
 *                                      stripe_failed_{charge} a failed bank
 *                                      payment. Keyed, so an event read
 *                                      twice writes once.
 *   finance_stripe_payouts/{payout}   what a payout carried, and its deposit.
 *   finance_stripe_events/{event}     events already processed.
 *
 * Every decision about rows is GivingCore's; this file reads, writes and
 * calls. `deps` carries Firestore, fetch, the clock and Mosaic's Stripe
 * keys, so the tests run it against a fake Firestore and a fake Stripe.
 *
 * Loaded by the root unit suite (`npm test`): it must not require
 * firebase-functions.
 */

const crypto = require("crypto");
const Access = require("./shared/access-core.js");
const Funds = require("./shared/funds-core.js");
const Giver = require("./shared/giver-core.js");
const Giving = require("./shared/giving-core.js");
const {historiesFor, settingsOf} = require("./finance-givers.js");
const {readLinked, settlePatch} = require("./finance-deposits.js");
const {stripe, verifySignature} = require("./stripe-client.js");

const LEDGER = "finance_ledger";
const NOT_SET_UP = "Online giving isn't set up for this site yet.";

/**
 * @typedef {{db: *, fetch: *, now: () => Date, secretKey: string,
 *   publishableKey: string, webhookSecret: string,
 *   allowedOrigins: string[]}} StripeDeps
 */

/**
 * @param {string} code a callable error code
 * @param {string} message plain words
 * @return {Error}
 */
function refuse(code, message) {
  const err = /** @type {Error & {code?: string}} */ (new Error(message));
  err.code = code;
  return err;
}

/**
 * @param {StripeDeps} deps
 * @return {*}
 */
const privateRef = (deps) =>
  deps.db.collection("finance_private").doc("stripe");
/**
 * @param {StripeDeps} deps
 * @return {*}
 */
const statusRef = (deps) =>
  deps.db.collection("finance_stripe_connection").doc("status");

/**
 * @param {StripeDeps} deps
 * @return {*} the Stripe calls
 */
function api(deps) {
  if (!deps.secretKey) throw refuse("not-found", NOT_SET_UP);
  return stripe(deps.fetch, deps.secretKey);
}

/**
 * The caller must hold finance.full.
 * @param {StripeDeps} deps
 * @param {*} authCtx
 * @return {Promise<{uid: string, user: *}>}
 */
async function mustHoldFull(deps, authCtx) {
  if (!authCtx || !authCtx.uid) throw refuse("unauthenticated", "Sign in.");
  const snap = await deps.db.collection("users").doc(authCtx.uid).get();
  const user = snap.exists ? snap.data() : {};
  if (!Access.financeFull(user)) {
    throw refuse("permission-denied",
        "Only the treasurer can connect Stripe.");
  }
  return {uid: authCtx.uid, user};
}

/**
 * @param {StripeDeps} deps
 * @param {*} origin as the page sent it
 * @return {string}
 */
function checkedOrigin(deps, origin) {
  const o = String(origin || "");
  if (deps.allowedOrigins.indexOf(o) === -1) {
    throw refuse("invalid-argument", "Open this from the church's site.");
  }
  return o;
}

/**
 * The church's connected account id, or null.
 * @param {StripeDeps} deps
 * @return {Promise<?string>}
 */
async function accountId(deps) {
  const snap = await privateRef(deps).get();
  return snap.exists && snap.data().accountId ?
    String(snap.data().accountId) : null;
}

// ── The connection ───────────────────────────────────────────────────────

/**
 * Connect Stripe: make the church's account the first time, then send the
 * treasurer to Stripe's onboarding for it. Pressed again before onboarding
 * is finished, it picks up the same account.
 * @param {StripeDeps} deps
 * @param {*} authCtx
 * @param {*} data {origin}
 * @return {Promise<{url: string}>}
 */
async function connectStart(deps, authCtx, data) {
  const {uid, user} = await mustHoldFull(deps, authCtx);
  const s = api(deps);
  const origin = checkedOrigin(deps, data && data.origin);
  let id = await accountId(deps);
  if (!id) {
    const made = await s.createAccount(String(user.email || ""));
    id = String(made.id);
    await privateRef(deps).set({
      accountId: id, createdAt: deps.now(), createdBy: uid,
    });
    await statusRef(deps).set({
      state: "onboarding", accountName: "", canTakePayments: false,
      needsInfo: true, manageUrl: null, connectedAt: deps.now(),
      connectedBy: uid,
    });
  }
  const link = await s.onboardingLink(id,
      origin + "/finance.html?stripe=again#settings",
      origin + "/finance.html?stripe=back#settings");
  return {url: String(link.url)};
}

/**
 * Read the account again and say what Settings shows. Once it can take
 * payments, its "Manage my monthly gift" page is made, once.
 * @param {StripeDeps} deps
 * @param {*} [authCtx] when a person asked
 * @return {Promise<*>} finance_stripe_connection/status as written
 */
async function connectCheck(deps, authCtx) {
  if (authCtx !== undefined) await mustHoldFull(deps, authCtx);
  const id = await accountId(deps);
  if (!id) {
    const snap = await statusRef(deps).get();
    return snap.exists ? snap.data() : {state: "none"};
  }
  const s = api(deps);
  const account = await s.account(id);
  const status = Giving.accountStatus(account);
  const before = await statusRef(deps).get();
  let manageUrl = before.exists ? before.data().manageUrl || null : null;
  if (status.canTakePayments && !manageUrl) {
    manageUrl = await s.manageUrl(id).catch((/** @type {*} */ err) => {
      console.error("stripe manage page: " + (err.message || err));
      return null;
    });
  }
  const patch = Object.assign({
    state: status.canTakePayments ? "connected" : "onboarding",
    manageUrl, checkedAt: deps.now(),
  }, status);
  await statusRef(deps).set(patch, {merge: true});
  return patch;
}

/**
 * Disconnect: forget the account. Portals close at once; past gifts stay.
 * @param {StripeDeps} deps
 * @param {*} authCtx
 * @return {Promise<{disconnected: true}>}
 */
async function disconnect(deps, authCtx) {
  const {uid} = await mustHoldFull(deps, authCtx);
  await forget(deps, {disconnectedBy: uid});
  return {disconnected: true};
}

/**
 * @param {StripeDeps} deps
 * @param {*} stamp who or what ended it
 */
async function forget(deps, stamp) {
  await privateRef(deps).delete();
  await statusRef(deps).set(Object.assign({
    state: "disconnected", canTakePayments: false, manageUrl: null,
    disconnectedAt: deps.now(),
  }, stamp), {merge: true});
}

// ── The give door ────────────────────────────────────────────────────────

/**
 * @param {StripeDeps} deps
 * @param {string} slug
 * @return {Promise<?*>} the portal with its id
 */
async function portalBySlug(deps, slug) {
  if (!/^[a-z0-9-]{1,50}$/.test(slug)) return null;
  const snap = await deps.db.collection("finance_portals")
      .where("slug", "==", slug).get();
  // Two portals on one link (Settings refuses it, a stray write could
  // not): serve neither rather than guess which the giver meant.
  if (snap.docs.length !== 1) return null;
  const doc = snap.docs[0];
  return Object.assign({id: doc.id}, doc.data());
}

/**
 * @param {StripeDeps} deps
 * @return {Promise<Array<*>>} stored funds
 */
async function fundsOf(deps) {
  const snap = await deps.db.collection("finance_funds").get();
  return snap.docs.map((/** @type {*} */ d) =>
    Object.assign({id: d.id}, d.data()));
}

/**
 * The signed-in caller's own details, to fill the form in.
 * @param {StripeDeps} deps
 * @param {*} authCtx
 * @return {Promise<?{personId: string, name: string, email: string,
 *   address: string}>}
 */
async function signedInGiver(deps, authCtx) {
  if (!authCtx || !authCtx.uid) return null;
  const user = await deps.db.collection("users").doc(authCtx.uid).get();
  const personId = user.exists ? user.data().personId : null;
  if (typeof personId !== "string" || !personId) return null;
  const person = await deps.db.collection("people").doc(personId).get();
  if (!person.exists) return null;
  const p = person.data() || {};
  // The person must point back at this account (CONTEXT.md, users <-> people).
  if (p.userId && p.userId !== authCtx.uid) return null;
  return {
    personId, name: String(p.name || ""), email: String(p.email || ""),
    address: String(p.address || ""),
  };
}

/**
 * A portal as a visitor sees it, and the connection behind it.
 * @param {StripeDeps} deps
 * @param {string} slug
 * @return {Promise<{portal: ?*, view: *, account: ?string, status: *}>}
 */
async function portalAndView(deps, slug) {
  const [portal, funds, statusSnap, account, main] = await Promise.all([
    portalBySlug(deps, slug), fundsOf(deps), statusRef(deps).get(),
    accountId(deps),
    deps.db.collection("finance_settings").doc("main").get(),
  ]);
  const status = statusSnap.exists ? statusSnap.data() : {};
  const connection = account && status.state === "connected" ? {
    canTakePayments: !!status.canTakePayments,
    churchName: main.exists ? main.data().churchName || "" : "",
  } : null;
  const view = Giving.publicPortal(portal, funds, connection,
      Funds.GENERAL_NAME);
  return {portal, view, account, status};
}

/**
 * The public give door. `read` shows a portal; `checkout` starts paying.
 * @param {StripeDeps} deps
 * @param {*} authCtx request.auth: absent for a signed-out giver
 * @param {*} data {action, slug, origin?, gift?}
 * @return {Promise<*>}
 */
async function givePortal(deps, authCtx, data) {
  const d = data || {};
  const slug = String(d.slug || "");
  const {portal, view, account, status} = await portalAndView(deps, slug);
  if (d.action === "read") {
    return Object.assign({}, view, {
      manageUrl: view.open ? status.manageUrl || null : null,
      you: view.open ? await signedInGiver(deps, authCtx) : null,
    });
  }
  if (d.action !== "checkout") {
    throw refuse("invalid-argument", "Unknown giving action.");
  }
  if (!view.open || !portal || !account) {
    throw refuse("failed-precondition", view.why ||
      "This giving page isn't taking gifts right now.");
  }
  const origin = checkedOrigin(deps, d.origin);
  const fundIds = view.funds.map((/** @type {*} */ f) => f.id);
  const gift = cleanGift(d.gift);
  const errors = Giving.giftErrors(gift, fundIds);
  if (errors.length) {
    throw refuse("invalid-argument", Giving.errorWords(errors[0]));
  }
  const fundId = Giving.giftFund(gift, fundIds);
  const fund = view.funds.find((/** @type {*} */ f) => f.id === fundId);
  const you = await signedInGiver(deps, authCtx);
  const params = Giving.checkoutParams(gift,
      {id: portal.id, fundIds}, {
        returnUrl: origin + "/give/" + encodeURIComponent(slug) +
          "?session={CHECKOUT_SESSION_ID}",
        fundName: fund ? fund.name : Funds.GENERAL_NAME,
        personId: you ? you.personId : null,
      });
  const session = await api(deps).createCheckout(account, params);
  return {
    clientSecret: String(session.client_secret),
    publishableKey: deps.publishableKey,
    accountId: account,
  };
}

/**
 * Only what a gift is made of; nothing else from the request is used.
 * @param {*} g
 * @return {*} GivingCore.GiftInput
 */
function cleanGift(g) {
  const x = g || {};
  return {
    amountCents: Number(x.amountCents),
    fundId: x.fundId ? String(x.fundId) : undefined,
    frequency: String(x.frequency || ""),
    method: String(x.method || ""),
    coverFee: x.coverFee === true,
    name: String(x.name || "").trim(),
    email: String(x.email || "").trim(),
    address: String(x.address || "").trim(),
  };
}

// ── The webhook ──────────────────────────────────────────────────────────

/**
 * One event from Stripe, as the webhook received it.
 * @param {StripeDeps} deps
 * @param {Buffer|string} rawBody exactly as it arrived
 * @param {string} signature the Stripe-Signature header
 * @return {Promise<{status: number, result: string}>}
 */
async function handleWebhook(deps, rawBody, signature) {
  if (!deps.webhookSecret) return {status: 503, result: "not set up"};
  const now = deps.now();
  if (!verifySignature(rawBody, signature, deps.webhookSecret,
      Math.floor(now.getTime() / 1000))) {
    return {status: 400, result: "bad signature"};
  }
  /** @type {*} */
  let event;
  try {
    event = JSON.parse(Buffer.isBuffer(rawBody) ?
      rawBody.toString("utf8") : String(rawBody));
  } catch (e) {
    return {status: 400, result: "not json"};
  }
  const id = String(event.id || "");
  if (!/^evt_[A-Za-z0-9]+$/.test(id)) return {status: 400, result: "no id"};
  const doneRef = deps.db.collection("finance_stripe_events").doc(id);
  if ((await doneRef.get()).exists) return {status: 200, result: "repeat"};

  const account = await accountId(deps);
  // Every church's events come to one endpoint: only this church's count.
  if (!account || event.account !== account) {
    return {status: 200, result: "not ours"};
  }
  const result = await processEvent(deps, account, event);
  // Marked after the work, so a failure is retried by Stripe; the work is
  // keyed by Stripe's ids, so a retry never writes twice.
  await doneRef.set({type: String(event.type), at: deps.now()});
  return {status: 200, result};
}

/**
 * @param {StripeDeps} deps
 * @param {string} account
 * @param {*} event
 * @return {Promise<string>} what happened
 */
async function processEvent(deps, account, event) {
  const obj = (event.data && event.data.object) || {};
  switch (event.type) {
    case "account.updated":
      await connectCheck(deps);
      return "account checked";
    case "account.application.deauthorized":
      await forget(deps, {disconnectedBy: "stripe"});
      return "disconnected";
    case "charge.pending":
    case "charge.succeeded":
    case "charge.updated":
      return upsertGift(deps, account, String(obj.id));
    case "charge.failed":
      return bankPaymentFailed(deps, account, String(obj.id));
    case "charge.refunded":
      return refunds(deps, account, String(obj.id));
    case "payout.paid":
      return recordPayout(deps, account, String(obj.id));
    default:
      return "ignored";
  }
}

/**
 * The giver a gift is from: found by GiverCore.matchGiver, or made. A new
 * giver's id is fixed by its email, so two events for the same new giver
 * at once make one giver, not two.
 * @param {StripeDeps} deps
 * @param {Record<string, string>} meta the gift's details
 * @return {Promise<*>} the giver with its id
 */
async function giverFor(deps, meta) {
  const email = Giver.normalEmail(meta.email);
  const [giversSnap, byEmail, signedIn] = await Promise.all([
    deps.db.collection("finance_givers").get(),
    email ? deps.db.collection("people").where("email", "==", email).get() :
      Promise.resolve({docs: []}),
    meta.personId ? deps.db.collection("people").doc(meta.personId).get() :
      Promise.resolve(null),
  ]);
  const givers = giversSnap.docs.map((/** @type {*} */ d) =>
    Object.assign({id: d.id}, d.data()));
  const people = byEmail.docs.map((/** @type {*} */ d) =>
    ({id: d.id, name: d.data().name || "", email: d.data().email || ""}));
  if (signedIn && signedIn.exists) {
    people.push({id: signedIn.id, name: signedIn.data().name || "",
      email: signedIn.data().email || ""});
  }
  const match = Giver.matchGiver({
    signedInPersonId: signedIn && signedIn.exists ? signedIn.id : null,
    email, name: meta.name,
  }, givers, people);
  if (match.giverId) {
    const g = givers.find((/** @type {*} */ x) => x.id === match.giverId);
    // Two people fit the email: the giver is flagged where a person sees it.
    if (match.ambiguous && !g.needsLook) {
      await deps.db.collection("finance_givers").doc(g.id)
          .update({needsLook: true});
    }
    return Object.assign({}, g, match.ambiguous ? {needsLook: true} : {});
  }
  const made = Object.assign({}, match.create, {
    address: String(meta.address || ""),
    createdAt: deps.now(), createdBy: "stripe", mergedInto: null,
  });
  const key = crypto.createHash("sha256")
      .update(email || String(meta.name || "")).digest("hex").slice(0, 20);
  const ref = deps.db.collection("finance_givers").doc("stripe_" + key);
  const existing = await ref.get();
  if (!existing.exists) await ref.set(made);
  return Object.assign({id: ref.id}, existing.exists ? existing.data() : made);
}

/**
 * A charge on the church's account: its gift row, made or brought up to
 * date. A charge Mosaic didn't make (the church's own Stripe takes other
 * payments) is left alone.
 * @param {StripeDeps} deps
 * @param {string} account
 * @param {string} chargeId
 * @return {Promise<string>}
 */
async function upsertGift(deps, account, chargeId) {
  const charge = await api(deps).charge(account, chargeId);
  if (!Giving.giftMeta(charge)) return "not a gift";
  const ref = deps.db.collection(LEDGER).doc(Giving.giftRowId(charge.id));
  const before = await ref.get();
  if (before.exists) {
    const facts = Giving.stripeFacts(Giving.giftRow(charge, {
      day: before.data().date, giver: {id: "", name: ""},
      answer: {lineId: null, reason: ""},
    }));
    await ref.update(Object.assign(facts, {updatedAt: deps.now()}));
    return "gift updated";
  }
  if (charge.status === "failed") return "failed before it was counted";
  const meta = /** @type {Record<string, string>} */ (
    Giving.giftMeta(charge));
  const day = Funds.churchToday(new Date(charge.created * 1000));
  const giver = await giverFor(deps, meta);
  const [histories, settings] = await Promise.all([
    historiesFor(deps.db, giver.personIds || []), settingsOf(deps.db),
  ]);
  const answer = Giver.lineForGift(giver, day, histories, settings);
  const row = Giving.giftRow(charge, {day, giver, answer});
  // Two events for one charge can arrive together: the first writes it.
  await deps.db.runTransaction(async (/** @type {*} */ tx) => {
    const now = await tx.get(ref);
    if (now.exists) {
      tx.update(ref, Giving.stripeFacts(row));
    } else {
      tx.set(ref, Object.assign(row, {createdAt: deps.now()}));
    }
  });
  return "gift added";
}

/**
 * A bank payment that failed after it was counted: money back out, tied to
 * the gift, and the gift says it failed.
 * @param {StripeDeps} deps
 * @param {string} account
 * @param {string} chargeId
 * @return {Promise<string>}
 */
async function bankPaymentFailed(deps, account, chargeId) {
  const giftRef = deps.db.collection(LEDGER)
      .doc(Giving.giftRowId(chargeId));
  const gift = await giftRef.get();
  if (!gift.exists) return "never counted";
  const backRef = deps.db.collection(LEDGER)
      .doc(Giving.failedPaymentRowId(chargeId));
  if ((await backRef.get()).exists) return "already counted as failed";
  const g = gift.data();
  await backRef.set(Object.assign(Giving.reversalRow(g, {
    id: giftRef.id, day: Funds.churchToday(deps.now()),
    amountCents: g.grossCents, why: "failed",
  }), {createdAt: deps.now()}));
  await giftRef.update({
    stripe: Object.assign({}, g.stripe, {status: "failed"}),
    updatedAt: deps.now(),
  });
  return "bank payment failed";
}

/**
 * Every refund on a charge becomes a row of its own, once.
 * @param {StripeDeps} deps
 * @param {string} account
 * @param {string} chargeId
 * @return {Promise<string>}
 */
async function refunds(deps, account, chargeId) {
  const giftRef = deps.db.collection(LEDGER)
      .doc(Giving.giftRowId(chargeId));
  let gift = await giftRef.get();
  // Stripe doesn't promise order: the refund can come before the gift.
  if (!gift.exists &&
      await upsertGift(deps, account, chargeId) === "gift added") {
    gift = await giftRef.get();
  }
  if (!gift.exists) return "never counted";
  const charge = await api(deps).charge(account, chargeId);
  const list = (charge.refunds && charge.refunds.data) || [];
  let added = 0;
  for (const r of list) {
    if (r.status === "failed" || r.status === "canceled") continue;
    const ref = deps.db.collection(LEDGER).doc(Giving.refundRowId(r.id));
    if ((await ref.get()).exists) continue;
    await ref.set(Object.assign(Giving.reversalRow(gift.data(), {
      id: giftRef.id, day: Funds.churchToday(new Date(r.created * 1000)),
      amountCents: r.amount, why: "refund", refundId: r.id,
    }), {createdAt: deps.now()}));
    added++;
  }
  return `${added} refund(s)`;
}

/**
 * A payout reached the church's bank: remember what it carried, then try
 * to link it to its QuickBooks deposit.
 * @param {StripeDeps} deps
 * @param {string} account
 * @param {string} payoutId
 * @return {Promise<string>}
 */
async function recordPayout(deps, account, payoutId) {
  const s = api(deps);
  const [payout, txns] = await Promise.all([
    s.payout(account, payoutId), s.payoutTransactions(account, payoutId),
  ]);
  const {rowIds, otherCents} = Giving.payoutRows(txns);
  const ref = deps.db.collection("finance_stripe_payouts").doc(payoutId);
  const before = await ref.get();
  await ref.set({
    amountCents: payout.amount,
    arrivalDay: Funds.churchToday(new Date(payout.arrival_date * 1000)),
    rowIds, otherCents,
    depositId: before.exists ? before.data().depositId || null : null,
    recordedAt: deps.now(),
  });
  const linked = await linkPayouts(deps.db);
  return linked ? "payout linked" : "payout waiting for its deposit";
}

/**
 * Link every payout still waiting to the QuickBooks deposit it became, as
 * a person's Link would: the gifts carry the deposit's id, and the deposit
 * is settled. A payout that fits no deposit, or two, waits.
 * @param {*} db Firestore
 * @return {Promise<number>} how many were linked
 */
async function linkPayouts(db) {
  const waiting = (await db.collection("finance_stripe_payouts")
      .where("depositId", "==", null).get()).docs;
  if (!waiting.length) return 0;
  const deposits = (await db.collection(LEDGER)
      .where("kind", "==", "deposit").get()).docs
      .map((/** @type {*} */ d) => Object.assign({id: d.id}, d.data()))
      .filter((/** @type {*} */ d) => d.source === "quickbooks" &&
        !(d.quickbooks && d.quickbooks.deleted));
  let linked = 0;
  for (const p of waiting) {
    const payout = p.data();
    const depositId = Giving.payoutDeposit(payout, deposits);
    if (!depositId) continue;
    const ok = await db.runTransaction(async (/** @type {*} */ tx) => {
      const depRef = db.collection(LEDGER).doc(depositId);
      const dep = await tx.get(depRef);
      if (!dep.exists) return false;
      const deposit = Object.assign({id: dep.id}, dep.data());
      const already = await readLinked(db, tx, depositId);
      if (already.length) return false;
      const rows = [];
      for (const id of payout.rowIds || []) {
        const snap = await tx.get(db.collection(LEDGER).doc(id));
        if (snap.exists && !snap.data().depositId) {
          rows.push(Object.assign({id: snap.id}, snap.data()));
        }
      }
      for (const r of rows) {
        tx.update(db.collection(LEDGER).doc(r.id), {depositId});
      }
      tx.update(depRef, settlePatch(deposit,
          rows.map((r) => Object.assign({}, r, {depositId})), "stripe"));
      tx.update(p.ref, {depositId});
      return true;
    });
    if (ok) {
      linked++;
      // The deposit is taken now; the next payout looks at the rest.
      const i = deposits.findIndex(
          (/** @type {*} */ d) => d.id === depositId);
      if (i !== -1) {
        deposits[i] = Object.assign({}, deposits[i], {giftCount: 1});
      }
    }
  }
  return linked;
}

module.exports = {
  connectStart, connectCheck, disconnect, givePortal, handleWebhook,
  linkPayouts,
};
