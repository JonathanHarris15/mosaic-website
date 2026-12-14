/**
 * The Firestore half of every way a Trade moves (MS-190, MS-211).
 *
 * Five moves: invite somebody, withdraw an invitation, refuse (available at
 * both ends), offer (the reply, carrying your own Assignments), and accept,
 * which settles it. `trade-core.js` decides which are legal and whether a
 * settlement still stands; this reads, asks, and writes.
 *
 * Same split, and the same reason, as assignment-writes.js: everything takes
 * `db` rather than reaching for one, so test/emulator/ can drive the
 * transactions against real Firestore semantics. That is not a style
 * preference — MS-217 found a bug in the first hour of being able to do it.
 *
 * ⚠ ACCEPT IS THE ONE WITH TEETH. It moves two people's Assignments, two
 * occurrences' derived fields and a cover entry, and kills every competing
 * Trade — in ONE transaction. Half of that landing leaves two people believing
 * they hold the same Saturday, and the derived fields are what the security
 * rules read, so the drift is not cosmetic.
 *
 * ⚠ ELIGIBILITY IS CHECKED ON BOTH SIDES (ADR-0030). The person taking the
 * declined Assignment AND the person receiving whatever came back. Checking one
 * end would let a legal-looking swap seat somebody the Role refuses.
 *
 * ⚠ VISIBILITY IS ABSOLUTE, AND IT IS THE ONE THAT LEAKS. Taking an Assignment
 * writes you into `participantIds`, which is what grants sight of the Event. So
 * an offer may only name Assignments the OTHER party can already see, and
 * somebody may only be invited to an Assignment THEY can already see. Without
 * both, a member could hand a stranger a view of the elders' diary by offering
 * them a place in it.
 */

const AccountLevels = require("./shared/account-levels-core.js");
const tradeCore = require("./shared/trade-core.js");
const coverCore = require("./shared/cover-core.js");
const occurrences = require("./shared/events-occurrence-core.js");
const aw = require("./assignment-writes");
const place = require("./shared/place-core.js");
const {loadRoleRegistry} = require("./roles-read");

/** @typedef {import("firebase-admin/firestore").Firestore} Firestore */
/** @typedef {import("firebase-admin/firestore").Transaction} Transaction */

/**
 * Which place on which Event: what an Assignment is known by.
 * @typedef {{
 *   occurrenceId: string,
 *   roleSlug: string,
 *   slotId?: ?string,
 *   date?: string,
 * }} AssignmentRef
 */

/**
 * What `offer` is asked: a reply to a Trade, or an uninvited offer.
 * `holderId` is still sent by older callers and is never read: who holds the
 * place is always looked up.
 * @typedef {{
 *   tradeId?: string,
 *   actorId?: string,
 *   assignment?: AssignmentRef,
 *   offered?: AssignmentRef[],
 *   holderId?: string,
 *   verdicts?: *,
 *   today?: string,
 *   now?: *,
 * }} OfferSpec
 */

/**
 * What `accept` is asked: which Trade, and which Assignment on it.
 * @typedef {{
 *   tradeId?: string,
 *   actorId?: string,
 *   chosen?: *,
 *   today?: string,
 *   now?: *,
 * }} AcceptSpec
 */

const TRADES = "trades";
const OCCURRENCES = "event_occurrences";
const COVER = "cover";

const STATES = place.STATES;

const refuse = (code, message, reason) =>
  ({ok: false, code: code, message: message, reason: reason || null});

/**
 * How a trade-core reason reads to whoever is being refused, and with what
 * HttpsError code. A reason with no entry here is still refused — it simply
 * gets the general wording, which is the right way round for a fail-closed
 * default.
 */
const WORDING = {
  notYours: ["permission-denied", "That one is not yours to answer."],
  yourself: ["failed-precondition", "You cannot trade with yourself."],
  over: ["failed-precondition", "That conversation has already ended."],
  datePassed: ["failed-precondition", "That date has already passed."],
  capReached: ["failed-precondition",
    "You have already asked three people. Wait, or withdraw one."],
  alreadyAsked: ["failed-precondition", "You have already asked them."],
  notVisible: ["failed-precondition", "They are not able to see that one."],
  notEligible: ["failed-precondition",
    "That swap would put somebody in a place the Role does not allow."],
  nothingOffered: ["invalid-argument",
    "Offer something of your own, or simply take it from the cover list."],
  notOffered: ["failed-precondition", "That one was not offered."],
  coveredMoved: ["aborted", "Somebody has already sorted that one out."],
  coveredTaken: ["aborted", "They have taken that one back."],
  offeredMoved: ["aborted", "That one is no longer theirs to give."],
  unknownAction: ["invalid-argument", "That is not something you can do."],
  tooMany: ["invalid-argument", "Offer five dates at most."],
};

/**
 * Turn a trade-core reason into a refusal a surface can render.
 * @param {string} reason the machine reason
 * @return {object} the refusal
 */
function refusalFor(reason) {
  const said = WORDING[reason] ||
    ["failed-precondition", "That is not something you can do."];
  return refuse(said[0], said[1], reason);
}

/**
 * Contention, told plainly — the same bargain assignment-writes.js strikes, and
 * for the same reason. Losing a race is an answer, not a fault.
 * @param {Object} db the Firestore handle
 * @param {function} body the transaction
 * @param {string} message what to tell somebody who lost it
 * @return {Promise<Object>} the result, or a refusal
 */
function runOrLose(db, body, message) {
  return db.runTransaction(body).catch((e) => {
    const text = String((e && e.details) || (e && e.message) || "");
    const contention = (e && e.code === 10) ||
      text.indexOf("Transaction is invalid or closed") !== -1 ||
      text.indexOf("Too much contention") !== -1;
    if (!contention) throw e;
    return refuse("aborted", message);
  });
}

// ── Reading the world ───────────────────────────────────────────────────────

/**
 * One Assignment as it actually stands: who holds it and in what state.
 * @param {Object} tx the transaction
 * @param {Object} db the Firestore handle
 * @param {Object} ref the Assignment reference
 * @return {Promise<?Object>} {personId, state} or null if it has gone
 */
async function readAssignment(tx, db, ref) {
  const occRef = db.collection(OCCURRENCES).doc(ref.occurrenceId);
  // ⚠ THE OCCURRENCE ITSELF, NOT JUST THE ROSTER. `outForCover` is a question
  // about the Event's RUNG as much as its roster, and rebuilding the derived
  // fields without it would stamp every Event as coverable.
  const [occSnap, rosterSnap] = await Promise.all([
    tx.get(occRef),
    tx.get(occRef.collection("roster")),
  ]);
  if (!occSnap.exists) return null;

  const rows = rosterSnap.docs.map((d) => d.data());
  // A one-off is told apart by its own id (PlaceCore.samePlace).
  const held = rows.find((a) => place.samePlace(a, ref));
  if (!held) return null;
  return {
    personId: held.personId,
    state: held.state || STATES.PENDING,
    row: held,
    roster: rows,
    occurrence: Object.assign({id: occSnap.id}, occSnap.data()),
  };
}

/**
 * The permission level of somebody who is not the caller. Needed because
 * visibility is judged for BOTH parties, and only one of them is on the phone.
 * @param {Object} db the Firestore handle
 * @param {string} personId whose rank
 * @return {Promise<?string>} their rank, or null
 */
async function rankOf(db, personId) {
  if (!personId) return null;
  const snap = await db.collection("users")
      .where("personId", "==", personId).limit(1).get();
  if (snap.empty) return null;
  const user = snap.docs[0].data();
  return AccountLevels.accessRank(user);
}

/**
 * May this Person even SEE this Event? Asked before anything else, because
 * somebody refused at the rung must learn nothing about what is behind it —
 * not the Role, not the date, not that it exists.
 * @param {Object} db the Firestore handle
 * @param {string} personId who is looking
 * @param {string} occurrenceId what at
 * @return {Promise<boolean>} whether they may see it
 */
async function canSee(db, personId, occurrenceId) {
  const snap = await db.collection(OCCURRENCES).doc(occurrenceId).get();
  if (!snap.exists) return false;
  const occurrence = Object.assign({id: snap.id}, snap.data());
  const rank = await rankOf(db, personId);
  return occurrences.canSee(rank, occurrence, personId);
}

/**
 * The facts inviteEligibility wants, gathered from this Event and this Person.
 *
 * ⚠ SAME HELPER THE PICKER CALLS (MS-529). Rank comes off their Linked User;
 * no Linked User means they only pass on a public Event or as a participant.
 *
 * @param {Object} occurrence the Event as stored
 * @param {string} personId who would be invited
 * @param {?string} rank their Linked User's permission level, or null
 * @return {Object} {eventIsPublic, linkedUserCanSee, isParticipant}
 */
function inviteFacts(occurrence, personId, rank) {
  return {
    eventIsPublic: occurrences.visibilityOf(occurrence) === "public",
    linkedUserCanSee: !!(rank &&
      occurrences.canSee(rank, occurrence, personId)),
    isParticipant: ((occurrence && occurrence.participantIds) || [])
        .indexOf(personId) !== -1,
  };
}

/**
 * Whether this Person may be seated in this place, by the Role's own rules.
 *
 * ⚠ A MISSING VERDICT IS A REFUSAL, never a default yes. An eligibility check
 * that silently passes when its wiring breaks is worse than one that was never
 * written, because it looks like it worked.
 *
 * `rulesOnly` skips the rung, for a caller that has already judged sight
 * its own way — inviting somebody with no account (CoverCore.rulesVerdictFor).
 *
 * `leaving` is what this Person gives up in the same swap. Their own rows
 * there are dropped first: Sarah trading her Coffee for Bob's Kids on one
 * morning ends holding one place, not two, and must not be judged as if she
 * kept both.
 *
 * @param {Firestore} db the Firestore handle
 * @param {string} personId who
 * @param {AssignmentRef} ref the Assignment they would take
 * @param {Array<*>} roster the Event's roster as freshly read
 * @param {Object} [opts] how much to ask, and what they give up
 * @param {boolean} [opts.rulesOnly] skip the rung
 * @param {Array<AssignmentRef>} [opts.leaving] places they give up
 * @return {Promise<{permitted: boolean, reason: ?string, warning: ?string}>}
 *   cover-core's verdict
 */
async function verdictFor(db, personId, ref, roster, opts) {
  const occSnap = await db.collection(OCCURRENCES).doc(ref.occurrenceId).get();
  if (!occSnap.exists) {
    return {permitted: false, reason: "notVisible", warning: null};
  }
  const occurrence = Object.assign({id: occSnap.id}, occSnap.data());
  const leaving = (opts && opts.leaving) || [];
  /** @type {Array<*>} */
  const rows = roster || [];
  const staying = rows.filter((a) => !(a.personId === personId &&
    leaving.some((l) => place.samePlace(a, l))));
  const rank = await rankOf(db, personId);
  /** @type {*} */
  const context = await aw.takeContext(
      db, personId, ref.roleSlug, ref.date || "", occurrence.seriesId, staying);
  const slot = (context.roleDef && (context.roleDef.slots || [])
      .find((sl) => sl.id === (ref.slotId || null))) || null;

  const judge = (opts && opts.rulesOnly) ?
    coverCore.rulesVerdictFor : coverCore.verdictFor;
  return judge({
    rank: rank,
    person: context.person,
    occurrence: occurrence,
    roleSlug: ref.roleSlug,
    roleDef: context.roleDef,
    slot: slot,
    context: {
      people: context.person ? [context.person] : [],
      knownPeople: context.knownPeople,
      relationships: context.relationships,
      groups: context.groups,
      awayPersonIds: context.awayPersonIds,
      // The person leaving is still on the roster at this point, and the place
      // they are leaving is the one being taken — so their own row is dropped
      // rather than counting as a clash with themselves.
      assigned: staying
          .filter((a) => a.roleSlug === ref.roleSlug &&
            (a.slotId || null) !== (ref.slotId || null))
          .map((a) => ({slotId: a.slotId, personId: a.personId})),
      assignedElsewhere: context.heldElsewhere(
          staying, ref.roleSlug, occurrence),
      // The Event's rules about a PAIR of Roles (MS-221). Settling a Trade
      // must be refused by the same rule that refuses the editor's picker, or
      // the rule is a front door with the back door left open.
      crossRoleRules: context.crossRoleRules,
      // Who does not serve at all (ADR 0086) — the picker never offers them,
      // and this is what stops a swap that names them anyway.
      nonServing: context.nonServing,
    },
  });
}

/**
 * The roster row on an Assignment, read from the roster.
 *
 * Outside a transaction on purpose: this is the prologue, and every move below
 * re-reads the roster inside its own transaction before writing. What this
 * answers is "whose place is this to trade, and is it open", which the caller
 * must not be trusted for and which the cover list does not disclose.
 *
 * @param {Firestore} db the Firestore handle
 * @param {?AssignmentRef|undefined} ref the Assignment being offered against
 * @return {Promise<?Object<string, *>>} the row, or null
 */
async function placeOf(db, ref) {
  const r = /** @type {Partial<AssignmentRef>} */ (ref || {});
  if (!r.occurrenceId || !r.roleSlug) return null;
  const rosterSnap = await db.collection(OCCURRENCES).doc(r.occurrenceId)
      .collection("roster").get();
  return rosterSnap.docs.map((d) => d.data()).find((a) =>
    a && a.personId && a.roleSlug === r.roleSlug &&
    (a.slotId || null) === (r.slotId || null)) || null;
}

/**
 * An Event's whole roster, outside a transaction — what an eligibility check
 * judges a line-up or a clash against before anything is written. Settling
 * re-reads it inside its own transaction and judges again.
 * @param {Firestore} db the Firestore handle
 * @param {string} occurrenceId which Event
 * @return {Promise<Array<Object<string, *>>>} its roster rows
 */
async function rosterOf(db, occurrenceId) {
  const snap = await db.collection(OCCURRENCES).doc(occurrenceId)
      .collection("roster").get();
  return snap.docs.map((d) => d.data());
}

/**
 * Fill in everything about an Assignment the caller must NOT be trusted
 * for.
 *
 * ⚠ THE DATE COMES OFF THE OCCURRENCE, NEVER OFF THE REQUEST. The date
 * is the only clock in this whole feature — it decides what is dead,
 * what may still be offered, and what a settlement may touch. A caller
 * who could send their own would be able to trade a Saturday that has
 * already happened.
 *
 * Same for the Role's name: `roleBySlug` is how a slug becomes a human
 * name and it lives in the browser. A caller sending one up would put
 * arbitrary text on somebody else's screen.
 *
 * @param {Object} db the Firestore handle
 * @param {Object} ref what the caller named: occurrenceId, roleSlug,
 *   slotId
 * @return {Promise<?{
 *   assignment: AssignmentRef,
 *   eventName: string,
 *   roleName: ?string,
 *   occurrence: Object<string, *>,
 * }>} the reference, the Event's name and the Role's
 */
async function describeAssignment(db, ref) {
  const r = ref || {};
  if (!r.occurrenceId || !r.roleSlug) return null;

  const [occSnap, registry] = await Promise.all([
    db.collection(OCCURRENCES).doc(r.occurrenceId).get(),
    loadRoleRegistry(db),
  ]);
  if (!occSnap.exists) return null;

  const occurrence = occSnap.data();
  const p = place.placeOf(r);
  return {
    assignment: {
      occurrenceId: r.occurrenceId,
      roleSlug: r.roleSlug,
      slotId: p.slotId,
      oneOffId: p.oneOffId,
      date: occurrence.date,
    },
    eventName: occurrence.name || occurrence.seriesName || "Event",
    roleName: registry.nameOf(r.roleSlug),
    occurrence: Object.assign({id: occSnap.id}, occurrence),
  };
}

// ── The five moves ──────────────────────────────────────────────────────────

/**
 * Ask somebody to take an Assignment you have declined.
 * @param {Object} db the Firestore handle
 * @param {Object} spec the invitation
 * @return {Promise<Object>} the Trade written, or a refusal
 */
async function invite(db, spec) {
  const s = spec || {};
  const said = await describeAssignment(db, s.assignment);
  if (!said) return refuse("not-found", "That Event has gone.");
  const ref = said.assignment;

  // ⚠ THE RUNG, FIRST AND ABSOLUTELY. Inviting somebody to a place they cannot
  // see would tell them it exists, which is the whole thing the rung protects.
  // Asked of the same helper the picker uses (MS-529), so the two cannot drift.
  const rank = await rankOf(db, s.counterpartyId);
  const verdict = tradeCore.inviteEligibility(Object.assign({
    inviteeId: s.counterpartyId,
    holderId: s.actorId,
  }, inviteFacts(said.occurrence, s.counterpartyId, rank)));
  if (!verdict.ok) return refusalFor(verdict.reason);

  // ⚠ THE ROLE'S OWN RULES, BEFORE ANYBODY IS ASKED (ADR-0030). Settling
  // refuses somebody the Role does not allow, so asking them first only sends
  // a question whose every answer is "no" — and tells nobody why until the
  // end. Sight was judged just above, so this asks the rules alone. The
  // picker greys the same people out; this is the wall behind it.
  const allowed = await verdictFor(db, s.counterpartyId, ref,
      await rosterOf(db, ref.occurrenceId), {rulesOnly: true});
  if (allowed.permitted !== true) {
    return refuse("failed-precondition",
        "The Role does not allow them to take this one.",
        allowed.reason || tradeCore.REASONS.NOT_ELIGIBLE);
  }

  return runOrLose(db, async (tx) => {
    const held = await readAssignment(tx, db, ref);
    if (!held || held.personId !== s.actorId) {
      return refusalFor(tradeCore.REASONS.NOT_YOURS);
    }
    if (held.state !== STATES.DECLINED) {
      return refuse("failed-precondition",
          "Decline it first — then you can ask somebody.");
    }

    const siblings = await liveOn(tx, db, ref, s.today);
    const plan = tradeCore.planTransition({
      action: tradeCore.ACTIONS.INVITE,
      actorId: s.actorId,
      assignment: ref,
      holderId: s.actorId,
      counterpartyId: s.counterpartyId,
      siblings: siblings,
      today: s.today,
    });
    if (!plan.ok) return refusalFor(plan.reason);

    const doc = db.collection(TRADES).doc();
    tx.set(doc, {
      origin: plan.origin,
      state: plan.to,
      assignment: ref,
      eventName: said.eventName,
      roleName: said.roleName,
      holderId: s.actorId,
      counterpartyId: s.counterpartyId,
      partyIds: [s.actorId, s.counterpartyId],
      offered: [],
      chosen: null,
      openedAt: s.now || null,
      settledAt: null,
      closedBy: null,
      closedBecause: null,
      // Who has read this once it ends. Per person, because one party
      // dismissing a notice must not dismiss the other party's.
      seenBy: [],
    });

    return {ok: true, tradeId: doc.id, state: plan.to};
  }, "Somebody was changing that at the same moment. Try again.");
}

/**
 * Every live Trade on one Assignment — what the cap counts, and what dies when
 * one settles. Read inside the transaction, so a fourth invitation racing a
 * third loses rather than sneaking past the cap.
 * @param {Object} tx the transaction
 * @param {Object} db the Firestore handle
 * @param {Object} ref the Assignment
 * @param {string} today the church's today
 * @return {Promise<Array<Object>>} the live Trades
 */
async function liveOn(tx, db, ref, today) {
  const snap = await tx.get(db.collection(TRADES)
      .where("assignment.occurrenceId", "==", ref.occurrenceId));
  const all = snap.docs.map((d) => Object.assign({id: d.id}, d.data()));
  return tradeCore.liveOnes(all, today)
      .filter((t) => tradeCore.sameAssignment(t.assignment, ref));
}

/**
 * Take back an invitation you sent, or an offer you made.
 * @param {Object} db the Firestore handle
 * @param {Object} spec which one
 * @return {Promise<Object>} the outcome
 */
function withdraw(db, spec) {
  return step(db, spec, tradeCore.ACTIONS.WITHDRAW);
}

/**
 * Say no — available to the invited person, and to the holder facing an offer.
 * @param {Object} db the Firestore handle
 * @param {Object} spec which one
 * @return {Promise<Object>} the outcome
 */
function refuseTrade(db, spec) {
  return step(db, spec, tradeCore.ACTIONS.REFUSE);
}

/**
 * The moves that only rewrite the Trade itself.
 * @param {Object} db the Firestore handle
 * @param {Object} spec which one
 * @param {string} action the move
 * @return {Promise<Object>} the outcome
 */
function step(db, spec, action) {
  const s = spec || {};
  return runOrLose(db, async (tx) => {
    const ref = db.collection(TRADES).doc(s.tradeId);
    const snap = await tx.get(ref);
    if (!snap.exists) {
      return refuse("not-found", "That one has gone.");
    }
    const trade = Object.assign({id: snap.id}, snap.data());

    const plan = tradeCore.planTransition({
      trade: trade, action: action, actorId: s.actorId, today: s.today,
    });
    if (!plan.ok) return refusalFor(plan.reason);

    // An offer taken back from a reply: the ask stands, nothing has ended.
    const to = /** @type {*} */ (plan).to;
    if (to === tradeCore.STATES.INVITED) {
      tx.update(ref, {state: to, offered: [], offeredAt: null});
      return {ok: true, tradeId: trade.id, state: to};
    }

    // ⚠ WHO ENDED IT IS RECORDED, and it is not bookkeeping (MS-212). It is
    // what stops the app telling somebody their own news back: the person who
    // tapped Refuse gets no notice about a refusal, and the person on the other
    // end does.
    tx.update(ref, {
      state: plan.to,
      closedAt: s.now || null,
      closedBy: s.actorId || null,
      closedBecause: null,
    });
    return {ok: true, tradeId: trade.id, state: plan.to};
  }, "Somebody was changing that at the same moment. Try again.");
}

/**
 * Put your own Assignments up — either replying to an invitation, or offering
 * uninvited against something on the cover list.
 *
 * ⚠ AN EMPTY REPLY TO AN INVITATION SETTLES IT. They were asked, so their
 * answer IS the agreement; there is nobody left to accept it. An empty
 * UNINVITED offer is refused instead, because taking something nobody offered
 * you is the cover list's Take button and that is one tap.
 *
 * @param {Firestore} db the Firestore handle
 * @param {OfferSpec} spec the offer
 * @return {Promise<*>} the outcome
 */
async function offer(db, spec) {
  const s = spec || {};

  // Read the Trade first, because a reply and an uninvited offer need
  // different things checked and only the document says which this is.
  let trade = null;
  if (s.tradeId) {
    const snap = await db.collection(TRADES).doc(s.tradeId).get();
    if (!snap.exists) return refuse("not-found", "That one has gone.");
    trade = Object.assign({id: snap.id}, snap.data());
  }

  // Before any read it would cost (MS-816).
  if ((s.offered || []).length > tradeCore.MAX_OFFERED) {
    return refusalFor(tradeCore.REASONS.TOO_MANY);
  }

  // ⚠ EVERY REFERENCE IS RE-RESOLVED FROM FIRESTORE. A reply reuses the one
  // already on the Trade; an uninvited offer names an Assignment the caller
  // chose, and every date they put up is filled in here rather than taken from
  // the request. The date decides what is dead.
  let said = null;
  if (!trade) {
    said = await describeAssignment(db, s.assignment);
    if (!said) return refuse("not-found", "That Event has gone.");
  }
  const ref = trade ? trade.assignment : said.assignment;

  // ⚠ SIGHT FIRST, THEN ANYTHING ABOUT WHO IS ON IT (MS-816).
  //
  // The offerer must be able to see what they are offering against. This
  // check used to come after the holder was looked up, so an answer for an
  // Event you cannot see still told you whether somebody held the place.
  const offererSees = await canSee(db, s.actorId, ref.occurrenceId);
  if (!offererSees) {
    return refuse("permission-denied", "That one is not open to you.",
        "notVisible");
  }

  // ⚠ WHO HOLDS THE PLACE IS READ, NEVER TAKEN FROM THE CALLER.
  //
  // A reply reads it off the Trade. An uninvited offer used to trust a
  // `holderId` the client sent — which was both a way to file an offer against
  // somebody who has nothing to do with the place, and the reason this door
  // did not exist at all: the cover list DELIBERATELY does not name who
  // declined (see cover-store.js), so the one screen an uninvited offer starts
  // from has no holder to send. Reading it here is what lets the list stay
  // quiet about the decliner and still be offered against.
  //
  // And only a place that IS on the cover list (MS-816): declined, and not
  // quietly. Anything else gets the same answer whether it is held, empty or
  // quiet, so the answer says nothing about who is on it.
  let holderId = trade ? trade.holderId : null;
  if (!trade) {
    const row = await placeOf(db, s.assignment);
    const open = row && row.state === tradeCore.DECLINED && !row.quiet;
    if (!open) {
      return refuse("failed-precondition",
          "That place is not open for cover.", "notOpen");
    }
    holderId = row.personId;
  }

  // Everything put up must be the offerer's own (MS-816). Settling checks
  // again, but an offer of somebody else's Saturday should never be filed.
  const offered = [];
  for (const put of s.offered || []) {
    const told = await describeAssignment(db, put);
    if (!told) return refuse("not-found", "One of those dates has gone.");
    const mine = await placeOf(db, told.assignment);
    if (!mine || mine.personId !== s.actorId) {
      return refuse("failed-precondition",
          "You can only offer dates you are on.", "notHeld");
    }
    offered.push(told.assignment);
  }

  // ⚠ THE HOLDER must be able to see every Assignment put up, because
  // accepting one writes them into its `participantIds` — which is precisely
  // how sight of an Event is granted. Offering somebody a place in the elders'
  // diary would otherwise hand them the diary.
  for (const put of offered) {
    const holderSees = await canSee(db, holderId, put.occurrenceId);
    if (!holderSees) {
      return refuse("failed-precondition",
          "They are not able to see one of the dates you offered.",
          "notVisible");
    }
  }

  // ⚠ THE ROLE'S OWN RULES, BOTH WAYS, BEFORE THE OFFER IS FILED (ADR-0030).
  // Settling refuses either move the Role does not allow; an offer that can
  // only end in that refusal should never reach the other person. The
  // offerer would take the place asked about, the holder whatever comes back.
  // The offerer gives up ONE of what they offered, and which is the holder's
  // choice — so none of it counts against them here. Settling judges again
  // with the one actually chosen.
  const yours = await verdictFor(db, s.actorId, ref,
      await rosterOf(db, ref.occurrenceId), {leaving: offered});
  if (yours.permitted !== true) {
    return refuse("failed-precondition",
        "The Role does not allow you to take this one.",
        yours.reason || tradeCore.REASONS.NOT_ELIGIBLE);
  }
  for (const put of offered) {
    const theirs = await verdictFor(db, holderId, put,
        await rosterOf(db, put.occurrenceId),
        {rulesOnly: true, leaving: [ref]});
    if (theirs.permitted !== true) {
      return refuse("failed-precondition",
          "One of the dates you offered is in a Role they cannot take.",
          theirs.reason || tradeCore.REASONS.NOT_ELIGIBLE);
    }
  }

  return runOrLose(db, async (tx) => {
    const plan = trade ?
      tradeCore.planTransition({
        trade: trade, action: tradeCore.ACTIONS.OFFER,
        actorId: s.actorId, offered: offered, today: s.today,
      }) :
      tradeCore.planTransition({
        action: tradeCore.ACTIONS.OFFER, actorId: s.actorId,
        assignment: ref, holderId: holderId, counterpartyId: s.actorId,
        offered: offered, today: s.today,
      });
    if (!plan.ok) return refusalFor(plan.reason);

    // Their reply was "yes, I'll just take it". Nothing is left to accept.
    if (plan.settles) {
      return settle(tx, db, {
        trade: trade, chosen: null, today: s.today, now: s.now,
        actorId: s.actorId, verdicts: s.verdicts,
      });
    }

    if (trade) {
      tx.update(db.collection(TRADES).doc(trade.id), {
        state: plan.to, offered: offered, offeredAt: s.now || null,
      });
      return {ok: true, tradeId: trade.id, state: plan.to};
    }

    const doc = db.collection(TRADES).doc();
    tx.set(doc, {
      origin: plan.origin,
      state: plan.to,
      assignment: ref,
      eventName: said.eventName,
      roleName: said.roleName,
      holderId: holderId,
      counterpartyId: s.actorId,
      partyIds: [holderId, s.actorId],
      offered: offered,
      chosen: null,
      openedAt: s.now || null,
      settledAt: null,
      closedBy: null,
      closedBecause: null,
      seenBy: [],
    });
    return {ok: true, tradeId: doc.id, state: plan.to};
  }, "Somebody was changing that at the same moment. Try again.");
}

/**
 * Take one of the Assignments offered, which settles the whole thing.
 * @param {*} db the Firestore handle (the emulator suite also passes one
 *   wrapped to fail at commit)
 * @param {AcceptSpec} spec which one, and which Assignment
 * @return {Promise<Object>} the outcome
 */
async function accept(db, spec) {
  const s = spec || {};
  const snap = await db.collection(TRADES).doc(s.tradeId).get();
  if (!snap.exists) return refuse("not-found", "That one has gone.");
  const trade = Object.assign({id: snap.id}, snap.data());

  // The chosen one is matched against what is ON the Trade, so the caller's
  // own date is never consulted — planTransition returns the stored reference.
  const plan = tradeCore.planTransition({
    trade: trade, action: tradeCore.ACTIONS.ACCEPT,
    actorId: s.actorId, chosen: s.chosen, today: s.today,
  });
  if (!plan.ok) return refusalFor(plan.reason);

  // ⚠ THE TRADE IS READ AGAIN INSIDE THE TRANSACTION (MS-813). The read
  // above only answers fast for the ordinary refusals. Sarah can withdraw in
  // the moment between that read and this transaction, and settling from the
  // copy read before she did moved her Coffee anyway. The plan that counts is
  // the one made from the Trade as the transaction sees it.
  return runOrLose(db, async (/** @type {Transaction} */ tx) => {
    const fresh = await tx.get(db.collection(TRADES).doc(s.tradeId));
    if (!fresh.exists) return refuse("not-found", "That one has gone.");
    const current = Object.assign({id: fresh.id}, fresh.data());
    const again = /** @type {{ok: boolean, reason: string, chosen: *}} */ (
      tradeCore.planTransition({
        trade: current, action: tradeCore.ACTIONS.ACCEPT,
        actorId: s.actorId, chosen: s.chosen, today: s.today,
      }));
    if (!again.ok) return refusalFor(again.reason);
    return settle(tx, db, {
      trade: current, chosen: again.chosen, today: s.today, now: s.now,
      actorId: s.actorId,
    });
  }, "Somebody has already sorted that one out.");
}

/**
 * The settlement itself, inside somebody else's transaction.
 *
 * ⚠ EVERYTHING HERE LANDS TOGETHER OR NOT AT ALL: two roster rows deleted and
 * two created, two occurrences' derived fields, the cover entry, the Trade, and
 * every competing Trade that dies with it.
 *
 * @param {Object} tx the open transaction
 * @param {Object} db the Firestore handle
 * @param {Object} s the settlement
 * @return {Promise<Object>} the outcome
 */
async function settle(tx, db, s) {
  const trade = s.trade;
  const chosen = s.chosen || null;

  // Re-read every Assignment involved. Nothing was reserved while the offer
  // sat, so this is the only moment anybody knows whether it still stands.
  const read = {};
  const covered = await readAssignment(tx, db, trade.assignment);
  read[tradeCore.assignmentKey(trade.assignment)] = covered;
  let back = null;
  if (chosen) {
    back = await readAssignment(tx, db, chosen);
    read[tradeCore.assignmentKey(chosen)] = back;
  }

  // ⚠ BOTH PARTIES, NOT JUST THE HOLDER. Sarah is giving up her Coffee here,
  // and she may well have offered that same Coffee to Ray in a conversation Bob
  // is not in — `partyIds` on that one is [Ray, Sarah] and contains no Bob at
  // all. Asking only about the holder left it live, pointing at a Saturday that
  // had just changed hands, and Ray found out by having his acceptance refused.
  const siblings = await tx.get(db.collection(TRADES)
      .where("partyIds", "array-contains-any",
          [trade.holderId, trade.counterpartyId]));
  const nearby = siblings.docs.map((d) => Object.assign({id: d.id}, d.data()));

  const verdict = tradeCore.arbitrate({
    trade: trade, chosen: chosen, read: read,
    siblings: nearby, today: s.today,
  });
  if (!verdict.ok) return refusalFor(verdict.reason);

  // ⚠ ELIGIBILITY, ON BOTH SIDES. Read outside the transaction's contended set
  // — none of it is what the race is about — but refused inside it, so a
  // settlement that would seat somebody the Role refuses writes nothing.
  for (const move of verdict.moves) {
    const roster = tradeCore.sameAssignment(move.assignment, trade.assignment) ?
      (covered && covered.roster) : (back && back.roster);
    const allowed = await verdictFor(db, move.to, move.assignment, roster, {
      leaving: verdict.moves.filter((m) => m.from === move.to)
          .map((m) => m.assignment),
    });
    if (allowed.permitted !== true) {
      return refuse("failed-precondition",
          "That swap would put somebody in a place the Role does not allow.",
          allowed.reason);
    }
  }

  // Both arrive Confirmed. Neither person is asked to agree to something they
  // just negotiated for.
  verdict.moves.forEach((move) => {
    const source = tradeCore.sameAssignment(move.assignment, trade.assignment) ?
      covered : back;
    const rosterCol = db.collection(OCCURRENCES)
        .doc(move.assignment.occurrenceId).collection("roster");

    // ⚠ DELETE PLUS CREATE. The row's id carries the personId, so an update
    // would leave both people standing in one slot.
    const moved = Object.assign({}, source.row, {
      personId: move.to,
      state: STATES.CONFIRMED,
      stateSetBy: move.to,
      stateSetAt: s.now || null,
    });
    tx.delete(rosterCol.doc(rosterIdFor(source.row)));
    tx.set(rosterCol.doc(rosterIdFor(moved)), moved);

    const after = source.roster.map((a) => (a === source.row ? moved : a));
    const occRef = db.collection(OCCURRENCES).doc(move.assignment.occurrenceId);
    tx.update(occRef, place.derivedFields(source.occurrence, after));

    tx.delete(db.collection(COVER).doc(coverId(move.assignment)));
  });

  tx.update(db.collection(TRADES).doc(trade.id), {
    state: tradeCore.STATES.SETTLED,
    chosen: chosen,
    settledAt: s.now || null,
    closedAt: s.now || null,
    closedBy: s.actorId || null,
    closedBecause: null,
  });

  // Settling cleans up LOUDLY. An offer that simply stops being answered
  // teaches somebody not to make the next one.
  //
  // ⚠ `closedBy` IS THE SETTLER, WHO IS USUALLY IN NEITHER OF THESE. That is
  // the point: everybody in a Trade that died here learns why, and the one
  // person who already knows — because they are the one who did it — does not
  // get told about their own act.
  verdict.dying.forEach((other) => {
    tx.update(db.collection(TRADES).doc(other.id), {
      state: tradeCore.STATES.WITHDRAWN,
      closedAt: s.now || null,
      closedBy: s.actorId || null,
      closedBecause: tradeCore.CAUSES.SETTLED,
    });
  });

  return {
    ok: true,
    tradeId: trade.id,
    state: tradeCore.STATES.SETTLED,
    moves: verdict.moves,
    dying: verdict.dying.map((t) => t.id),
    telling: verdict.telling,
  };
}

const rosterIdFor = place.rosterIdFor;

/**
 * The cover document id for a Trade's reference (PlaceCore.coverIdFor).
 * @param {Object} ref the Assignment reference
 * @return {string} the cover document id
 */
function coverId(ref) {
  return place.coverIdFor(ref.occurrenceId, ref);
}

/**
 * Push a quiet Assignment onto the open cover list, or pull an open one back
 * off it (MS-213).
 *
 * ⚠ THIS IS THE ESCALATION, and it is the reason quiet is safe to offer at all.
 * Somebody who declines quietly, asks the three people they know, and is
 * refused by all three has somewhere to go. Without it, choosing quiet would be
 * choosing a dead end.
 *
 * Going the other way — open back to quiet — is refused while somebody has an
 * uninvited offer live against it. They answered an advertisement in good
 * faith; withdrawing the advertisement out from under them would leave their
 * offer pointing at something they can no longer see.
 *
 * @param {Object} db the Firestore handle
 * @param {Object} spec which Assignment, and which way
 * @return {Promise<Object>} the outcome
 */
async function setReach(db, spec) {
  const s = spec || {};
  const said = await describeAssignment(db, s.assignment);
  if (!said) return refuse("not-found", "That Event has gone.");
  const ref = said.assignment;

  return runOrLose(db, async (tx) => {
    const held = await readAssignment(tx, db, ref);
    if (!held || held.personId !== s.actorId) {
      return refusalFor(tradeCore.REASONS.NOT_YOURS);
    }
    if (held.state !== STATES.DECLINED) {
      return refuse("failed-precondition",
          "Only a place you have declined can go looking for somebody.");
    }

    // The rung is the church's rule and the member does not get a vote on it.
    // A participant-rung Event can reach nobody who is not already in it, so
    // "open" there would advertise to an empty room.
    if (!s.quiet && !occurrences.canBeCovered(held.occurrence)) {
      return refuse("failed-precondition",
          "This one cannot go on the open list — only people you ask " +
          "directly can see it.");
    }

    if (s.quiet) {
      const nearby = await liveOn(tx, db, ref, s.today);
      const answered = nearby.some((t) =>
        t.origin === tradeCore.ORIGINS.OFFER);
      if (answered) {
        return refuse("failed-precondition",
            "Somebody has already offered to swap for this one. " +
            "Answer them first.");
      }
    }

    const rosterCol = db.collection(OCCURRENCES)
        .doc(ref.occurrenceId).collection("roster");
    tx.update(rosterCol.doc(rosterIdFor(held.row)), {quiet: s.quiet === true});

    const coverRef = db.collection(COVER).doc(coverId(ref));
    if (s.quiet) {
      tx.delete(coverRef);
    } else {
      tx.set(coverRef,
          place.coverEntryFor(held.occurrence, held.row, said.roleName));
    }

    return {ok: true, quiet: s.quiet === true};
  }, "Somebody was changing that at the same moment. Try again.");
}

// ── Cleanup from outside the conversation (MS-212) ──────────────────────────

/**
 * Why a live Trade about this place can no longer happen — or null if it still
 * can. Three quite different things, and a reader deserves to be told which,
 * because each leaves them with a different thought about what to do next.
 * @param {?Object} held the Assignment as it now stands, or null if it has gone
 * @param {Object} trade the live Trade about it
 * @return {?string} one of tradeCore.CAUSES, or null to leave it alone
 */
function causeFor(held, trade) {
  if (!held) return tradeCore.CAUSES.GONE;
  if (held.personId !== trade.holderId) return tradeCore.CAUSES.FILLED;
  if (held.state !== STATES.DECLINED) return tradeCore.CAUSES.KEPT;
  return null;
}

/**
 * End every live Trade about an Assignment that has stopped looking for cover.
 *
 * ⚠ THIS IS THE EDITOR'S BACKSTOP, AND THE EDITOR DOES NOTHING SPECIAL. Filling
 * a place already overwrites the roster row; the Trades simply have to notice.
 * Which is why this hangs off the roster write rather than off a button —
 * auto-assign, the roster grid, a drag on the calendar and a straight edit are
 * four doors to the same act, and a cleanup wired to one of them is a cleanup
 * that quietly does not run for the other three.
 *
 * ⚠ `closedBy` IS NULL, on purpose. Nobody in the conversation ended this, so
 * everybody in it hears about it — including whoever was holding the place.
 *
 * ⚠ AND THE OTHER SIDE: WHAT WAS PUT UP. When the place leaves somebody
 * (`previousHolderId`), every live Trade in which THEY offered it loses it —
 * taken off the cover list, swapped elsewhere, or moved by an editor. A Trade
 * left offering nothing ends, told as OFFER_GONE. Left alone, the holder found
 * out only by having their acceptance refused. Found through `partyIds`, which
 * every Trade already carries, so no other field is needed.
 *
 * @param {*} db the Firestore handle
 * @param {*} spec which Assignment, who held it before this write (if
 *   it changed hands), and the church's today
 * @return {Promise<*>} what was closed and why, and what only lost a date
 */
function sweepAssignment(db, spec) {
  const s = spec || {};
  const ref = Object.assign(place.placeOf(s), {occurrenceId: s.occurrenceId});

  return runOrLose(db, async (tx) => {
    const held = await readAssignment(tx, db, ref);
    // The date is still the only clock: `liveOn` drops anything already past,
    // so a Saturday that has gone needs no cleanup and no scheduled job.
    const nearby = await liveOn(tx, db, ref, s.today);
    const offering = await offeredBy(tx, db, ref, s.previousHolderId, s.today);

    const closed = [];
    nearby.forEach((trade) => {
      const because = causeFor(held, trade);
      if (!because) return;
      tx.update(db.collection(TRADES).doc(trade.id), {
        state: tradeCore.STATES.WITHDRAWN,
        closedAt: s.now || null,
        closedBy: null,
        closedBecause: because,
      });
      closed.push({id: trade.id, because: because});
    });

    // Still theirs after all — an undo, or two writes racing. Nothing is lost.
    const stillTheirs = held && held.personId === s.previousHolderId;
    /** @type {Array<string>} */
    const trimmed = [];
    if (!stillTheirs) {
      offering.forEach((trade) => {
        const lost = tradeCore.loseOffered(trade, ref);
        if (!lost) return;
        const doc = db.collection(TRADES).doc(trade.id);
        if (lost.ends) {
          tx.update(doc, {
            state: tradeCore.STATES.WITHDRAWN,
            offered: lost.offered,
            closedAt: s.now || null,
            closedBy: null,
            closedBecause: tradeCore.CAUSES.OFFER_GONE,
          });
          closed.push({id: trade.id, because: tradeCore.CAUSES.OFFER_GONE});
        } else {
          tx.update(doc, {offered: lost.offered});
          trimmed.push(trade.id);
        }
      });
    }

    return {ok: true, closed: closed, trimmed: trimmed};
  }, "Somebody was changing that at the same moment. Try again.");
}

/**
 * Every live offer in which this person put up this Assignment.
 * @param {*} tx the transaction
 * @param {*} db the Firestore handle
 * @param {*} ref the Assignment
 * @param {?string} personId who held it before, or null if nobody gave it up
 * @param {string} today the church's today
 * @return {Promise<Array<*>>} the Trades
 */
async function offeredBy(tx, db, ref, personId, today) {
  if (!personId) return [];
  const snap = await tx.get(db.collection(TRADES)
      .where("partyIds", "array-contains", personId));
  const all = snap.docs.map(
      (/** @type {*} */ d) => Object.assign({id: d.id}, d.data()));
  return tradeCore.liveOnes(all, today)
      .filter((/** @type {*} */ t) => t.state === tradeCore.STATES.OFFERED &&
        t.counterpartyId === personId &&
        (t.offered || []).some(
            (/** @type {*} */ a) => tradeCore.sameAssignment(a, ref)));
}

/**
 * Mark an ended Trade as read by one of its two parties.
 *
 * ⚠ PER PERSON, NOT PER TRADE. Both parties are usually being told the same
 * news, and one of them dismissing it must not dismiss the other's.
 *
 * ⚠ AND ONLY ONCE IT HAS ENDED. Clearing a live one would let somebody silence
 * a notice before the thing it is about has happened — they would then never be
 * told, which is precisely the failure this whole sub-task exists to close.
 *
 * @param {Object} db the Firestore handle
 * @param {Object} spec which Trade, and who has read it
 * @return {Promise<Object>} the outcome
 */
function markSeen(db, spec) {
  const s = spec || {};
  return runOrLose(db, async (tx) => {
    const ref = db.collection(TRADES).doc(s.tradeId);
    const snap = await tx.get(ref);
    if (!snap.exists) return refuse("not-found", "That one has gone.");
    const trade = Object.assign({id: snap.id}, snap.data());

    if (trade.holderId !== s.actorId && trade.counterpartyId !== s.actorId) {
      return refusalFor(tradeCore.REASONS.NOT_YOURS);
    }
    if (!tradeCore.isDead(trade, s.today)) {
      return refuse("failed-precondition",
          "That one is still going — answer it rather than clearing it.");
    }

    const seen = (trade.seenBy || []).slice();
    if (seen.indexOf(s.actorId) === -1) seen.push(s.actorId);
    tx.update(ref, {seenBy: seen});

    return {ok: true, tradeId: trade.id};
  }, "Somebody was changing that at the same moment. Try again.");
}

module.exports = {
  TRADES,
  setReach,
  sweepAssignment,
  markSeen,
  invite,
  withdraw,
  refuse: refuseTrade,
  offer,
  accept,
  rankOf,
  canSee,
};
