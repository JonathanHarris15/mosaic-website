const {onCall, onRequest, HttpsError} = require("firebase-functions/v2/https");
const {
  onDocumentWritten,
  onDocumentCreated,
  onDocumentUpdated,
} = require("firebase-functions/v2/firestore");
const {onObjectFinalized} = require("firebase-functions/v2/storage");
const {onSchedule} = require("firebase-functions/v2/scheduler");
const {defineSecret, defineString} = require("firebase-functions/params");
const {log} = require("firebase-functions/logger");
const admin = require("firebase-admin");
// Written by scripts/apply-firebase-project.js. A string at load time, which
// is what the Storage trigger needs: FIREBASE_CONFIG carries no bucket during
// deploy analysis, and a missing bucket fails the whole codebase.
const firebaseProject = require("./firebase-project.json");
const {
  toE164US,
  interpretQuota,
  interpretSend,
  parseInboundReply,
  verifyTextbeltSignature,
} = require("./sms");
const pr = require("./prayer-request");
const prWrites = require("./prayer-request-writes");
const liturgyCatalog = require("./liturgy-catalog");
const liturgyTranslate = require("./liturgy-translate");
const LiturgyOrders = require("./shared/liturgy-order-core");
const answerDoor = require("./answer-link-door");
const {SITE_ORIGIN} = require("./answer-link");
const eventTell = require("./event-tell");
const eventTellFs = require("./event-tell-firestore");
const notify = require("./notification-send");
const eventAnnWording = require("./event-announcement-notification");
const {templatesForSendPath: nudgeTemplates} = require("./assignment-nudge");
const {
  templatesForSendPath: assignedTemplates,
} = require("./assignment-assigned");
const {
  noticePlacement,
  noticeRemoval,
  sweepHeldNotices,
} = require("./assignment-assigned-firestore");
const {
  templatesForSendPath: liturgyNoticeTemplates,
} = require("./liturgy-notice");
const {
  noticeLiturgyWrite,
  sweepLiturgyNotices,
} = require("./liturgy-notice-firestore");
const {takenText} = require("./trade-tell");
const {
  buildDeps: buildNudgeDeps,
  runNudgeTick,
} = require("./assignment-nudge-firestore");
const {
  templatesForSendPath: invitationTemplates,
  PURPOSE: invitationPurpose,
} = require("./trade-invitation-text");
const {buildInviteDeps} = require("./trade-invitation-firestore");
const {templatesForSendPath: tradeTellTemplates} = require("./trade-tell");
const {
  tellParties,
  sweepHeldTells,
  buildTellDeps,
} = require("./trade-tell-firestore");
const {
  tellInvitee,
  sweepHeldInvitations,
} = require("./trade-invitation-send");
const ac = require("./assignment-conversion");
const placeCore = require("./shared/place-core.js");
const si = require("./service-involvement");
const siRun = require("./service-involvement-run");
const dr = require("./directory-request");
const lu = require("./linked-user");
const linkedPerson = require("./linked-person");
const {
  ACCOUNT_RANK_FIELD,
  planPersonProjection,
  personIdsToReconcile,
} = require("./account-rank-sync");
const fp = require("./forms-public");
const appCheckDoor = require("./app-check-door");
const FormsCore = require("./shared/forms-core");
// The Firestore half of answering and taking. It takes a `db` rather than
// reaching for one, which is what lets test/emulator/ drive the transactions
// against real Firestore semantics (MS-217). The decisions inside it stay in
// assignment-answer.js and assignment-take.js, which are pure.
//
// It reaches on into functions/shared — copied from public/ by
// scripts/sync-shared-to-functions.js, see the predeploy hook in firebase.json.
// functions/ cannot require across into public/, and ADR-0030 needs the
// eligibility rules on the SERVER.
const aw = require("./assignment-writes");
// Every way a Trade moves (MS-190). Same split again: the decisions are in
// shared/trade-core.js, pure; this takes a db so the transactions can be
// exercised.
const tw = require("./trade-writes");
// What changed on a Service save, in hymn/scripture-usage terms. Pure, and
// copied from public/ the same way shared/cover-core.js is — the picker on
// the client and the trigger below have to agree on what counts as "this
// hymn just became used."
const usc = require("./shared/usage-stats-core.js");
const liturgyUsage = require("./liturgy-usage");
// The pure maths behind Service Theme similarity scoring (docs/plans/
// theme-similarity.md) — normalization, centering, calibrated uniqueness.
// Copied from public/ the same way; scoreTheme below is what actually calls
// out to Firestore and the embedding API.
const tsc = require("./shared/theme-similarity-core.js");
// The Firestore half of oos_update_liturgy (MS-262) — takes a `db` for the
// same reason as assignment-writes.js and trade-writes.js above. The
// allowlist/shape decisions stay in shared/liturgy-save-core.js, pure.
const lw = require("./liturgy-writes");
// oos_get_scripture_heatmap's read (MS-262).
const sh = require("./scripture-heatmap");
// The hymn index read, shared by the getHymnIndex callable and the MCP
// server's oos_get_hymn_history tool (MS-262).
const hi = require("./hymn-index");
// Theme similarity scoring + the Gemini embedding call, shared by the
// scoreTheme callable, onServiceThemeWritten, and the MCP server's
// oos_score_theme tool (MS-262).
const ts = require("./theme-scoring");
// The MCP server's HTTP app: the four oos_* tools behind an OAuth front
// door (MS-262, ADR-0038).
const mcpApp = require("./mcp-app");
// The tool/resource manifest behind the MCP Manager page (MS-262).
const mcpServer = require("./mcp-server");
// Guidance file writes, restores, and the shape of a version (MS-262).
const gw = require("./guidance-writes");
const guidanceCore = require("./shared/mcp-guidance-core.js");
const {
  assertCanDecide: assertCanDecideCore,
  assertWritesAsEditor: assertWritesAsEditorCore,
  assertEditsServices: assertEditsServicesCore,
  assertIsAdmin: assertIsAdminCore,
} = require("./access-assert");
const Access = require("./shared/access-core.js");
const AccountLevels = require("./shared/account-levels-core.js");
// The Admin Dashboard's Push notifications tab (MS-682). Reads the Device
// tokens the rules keep from every client and the notifications log, and
// hands back shapes that carry no whole token. Pure but for the deps built
// below, the same split as notifierDeps.
const na = require("./notification-admin");

/**
 * AccessCore canDecide for a callable. The core throws a plain Error with
 * `.code` so root `npm test` can load it without firebase-functions; this
 * maps that onto HttpsError so the client still sees the Firebase code.
 * @param {object} db Firestore
 * @param {object} authCtx request.auth
 * @return {Promise<void>}
 */
async function assertCanDecide(db, authCtx) {
  try {
    await assertCanDecideCore(db, authCtx);
  } catch (err) {
    if (err && (err.code === "unauthenticated" ||
        err.code === "permission-denied")) {
      throw new HttpsError(err.code, err.message);
    }
    throw err;
  }
}

/**
 * Map a directory-editor refusal onto HttpsError.
 * @param {object} db Firestore
 * @param {object} authCtx request.auth
 * @return {Promise<void>}
 */
async function assertWritesAsEditor(db, authCtx) {
  try {
    await assertWritesAsEditorCore(db, authCtx);
  } catch (err) {
    if (err && (err.code === "unauthenticated" ||
        err.code === "permission-denied")) {
      throw new HttpsError(err.code, err.message);
    }
    throw err;
  }
}

/**
 * User ids that currently have a device token. The token string stays here.
 * @param {Object} db Firestore instance.
 * @return {Promise<Array<string>>}
 */
async function listTokenOwnerUids(db) {
  const snap = await db.collectionGroup("push_tokens").get();
  const seen = {};
  const uids = [];
  snap.docs.forEach((doc) => {
    const parent = doc.ref.parent && doc.ref.parent.parent;
    const uid = parent && parent.id;
    if (!uid || seen[uid] || !doc.get("token")) return;
    seen[uid] = true;
    uids.push(uid);
  });
  return uids;
}

/**
 * Prepaid Textbelt API key, held as a Firebase secret. Set or rotate it with:
 *   firebase functions:secrets:set TEXTBELT_KEY
 * Functions that send or check SMS declare this in their `secrets` option.
 */
const TEXTBELT_KEY = defineSecret("TEXTBELT_KEY");

/**
 * Google Gemini API key for Service Theme embeddings (docs/plans/
 * theme-similarity.md). Set or rotate it with:
 *   firebase functions:secrets:set GEMINI_KEY
 */
const GEMINI_KEY = defineSecret("GEMINI_KEY");

/**
 * TypeSafe key for liturgy translation. Set or rotate it with:
 *   firebase functions:secrets:set TYPESAFE_API_KEY
 * An empty value still translates, by kind and position.
 */
const TYPESAFE_API_KEY = defineSecret("TYPESAFE_API_KEY");

/**
 * Public URL of the smsInbound HTTP function. Textbelt POSTs reply webhooks
 * here so test-text replies land in the sms_test_replies stack. This is the
 * stable cloudfunctions.net alias for the deployed function.
 */
const SMS_REPLY_WEBHOOK_URL = firebaseProject.smsReplyWebhookUrl;

/** Firestore collection holding inbound replies to test texts. */
const SMS_REPLIES_COLLECTION = "sms_test_replies";

/**
 * One log for every Notification, whichever channel carried it (ADR-0036).
 * A text row still carries textId so an inbound reply can find what it
 * answers; that correlation is a field, not a separate collection.
 */
const NOTIFICATIONS_COLLECTION = "notifications";

/** Config doc holding the editable templates and the automation kill switch. */
const PRAYER_CONFIG_DOC = "app_config/prayer_request_sms";

/**
 * @fileoverview Firebase Cloud Functions for the Mosaic Website.
 * This file contains the callable HTTPS functions used by the frontend.
 */

// Initialize admin at the top level
if (!admin.apps.length) {
  admin.initializeApp();
}

// The hymn index cache moved to hymn-index.js with the read it belongs to
// (MS-262), so the callable and the MCP server share one cache rather than
// warming two.

/**
 * A Callable Cloud Function that fetches the entire hymn index from Firestore.
 *
 * This function returns a simplified list of hymns with basic metadata,
 * optimized for search and display in the frontend lookup tool.
 * Results are cached in memory for 5 minutes.
 *
 * @param {Object} request - The request object.
 * @return {Promise<Array<Object>>} Hymn objects for the lookup tool.
 * @property {string} id - The Firestore document ID.
 * @property {string} hymn_name - The title of the hymn.
 * @property {number} variations Number of available versions/arrangements.
 * @property {string} music_writer - The composer of the music.
 * @property {string} lyrics_writer - The author of the lyrics.
 * @property {string|null} last_played_date - The last date the hymn was played.
 * @property {number} times_played Services that currently schedule this hymn.
 * @property {Array<string>} tags - Descriptive tags for the hymn.
 * @property {string} database_url - Relative URL to the hymn details page.
 */
exports.getHymnIndex = onCall({cors: true, region: "us-central1"}, async () => {
  // The read itself lives in hymn-index.js (MS-262) so the MCP server can
  // serve the same list from the same code. Same query, same mapping, same
  // 5-minute cache — moved, not rewritten.
  log("Function 'getHymnIndex' called.");
  return hi.getHymnIndex(admin.firestore(), log);
});

/**
 * A Callable Cloud Function that allows admins to create new users.
 */
exports.createUser = onCall({
  cors: true, region: "us-central1",
}, async (request) => {
  // 1. Check if the caller is an admin
  if (!request.auth) {
    throw new Error("The function must be called while authenticated.");
  }

  const callerUid = request.auth.uid;
  const db = admin.firestore();
  const callerDoc = await db.collection("users").doc(callerUid).get();

  if (!callerDoc.exists ||
      !Access.accessesAdminDashboard(callerDoc.data())) {
    throw new Error("Only admins can create new users.");
  }

  const {email, password, accountLevelId} = request.data;

  if (!email || !password || !accountLevelId) {
    throw new Error(
        "Missing required fields: email, password, or account level.");
  }

  const levelSnap = await db.collection("account_levels")
      .doc(accountLevelId).get();
  const knownBuiltin = AccountLevels.presetKeyFromAccountLevelId(
      accountLevelId);
  if (!levelSnap.exists && !knownBuiltin) {
    throw new Error("Unknown account level.");
  }
  const levelData = levelSnap.exists ? levelSnap.data() : {
    presetKey: knownBuiltin,
    custom: false,
  };
  const write = AccountLevels.userWriteFromLevel(accountLevelId, levelData);

  try {
    // 2. Create the user in Firebase Auth
    const userRecord = await admin.auth().createUser({
      email: email,
      password: password,
    });

    // 3. Store the account level and its permissions map. role and
    // permissionLevel are not written.
    //
    // The password is NOT stored here (MS-241). It went to Firebase Auth in
    // step 2, which hashes it; a readable second copy existed only so an admin
    // could read somebody their password when they were locked out, and the
    // reset link on the login page does that job now without anyone reading
    // anything.
    await db.collection("users").doc(userRecord.uid).set({
      email: email,
      accountLevelId: write.accountLevelId,
      permissions: write.permissions,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    log(`Successfully created new user: ${userRecord.uid}`);
    return {uid: userRecord.uid};
  } catch (error) {
    log(`Error creating user: ${error.message}`);
    throw new Error(error.message);
  }
});

/**
 * A Callable Cloud Function that allows admins to delete users.
 */
/**
 * Tears down a login: the Auth account, the users doc, and the Person link.
 *
 * The Person record itself SURVIVES. A Person is the church's membership
 * record, not the user's property — deleting it would take the directory
 * entry, the family structure and the elders' shepherding notes with it.
 * Losing a login must never cost the church its records. Members who want
 * the record itself removed are pointed at the church office (see
 * public/privacy.html).
 *
 * Clearing people.userId matters: the link is bidirectional
 * (users.personId <-> people.userId, see CONTEXT.md), so skipping it would
 * leave the Person pointing at a uid that no longer exists, and the next
 * admin to link that Person would be fighting a ghost.
 *
 * @param {string} uid The uid of the login being torn down.
 * @return {Promise<void>}
 */
async function tearDownLogin(uid) {
  const db = admin.firestore();
  const del = admin.firestore.FieldValue.delete();

  const linked = await db.collection("people")
      .where("userId", "==", uid).get();

  const batch = db.batch();
  linked.forEach((person) => batch.update(person.ref, {
    userId: del,
    [ACCOUNT_RANK_FIELD]: del,
  }));
  batch.delete(db.collection("users").doc(uid));
  await batch.commit();

  await admin.auth().deleteUser(uid);
  log(`Tore down login ${uid}; unlinked ${linked.size} person record(s)`);
}

exports.deleteUser = onCall({
  cors: true, region: "us-central1",
}, async (request) => {
  if (!request.auth) {
    throw new Error("The function must be called while authenticated.");
  }

  const callerUid = request.auth.uid;
  const db = admin.firestore();
  const callerDoc = await db.collection("users").doc(callerUid).get();

  if (!callerDoc.exists ||
      !Access.accessesAdminDashboard(callerDoc.data())) {
    throw new Error("Only admins can delete users.");
  }

  const {uid} = request.data;
  if (!uid) {
    throw new Error("Missing user UID.");
  }

  if (uid === callerUid) {
    throw new Error("Admins cannot delete themselves.");
  }

  try {
    await tearDownLogin(uid);
    return {success: true};
  } catch (error) {
    log(`Error deleting user: ${error.message}`);
    throw new Error(error.message);
  }
});

/**
 * Lets a signed-in member delete their OWN login. Required by both app stores:
 * an app with accounts must offer in-app account deletion.
 *
 * Distinct from deleteUser above, which is an admin acting on someone else and
 * deliberately refuses self-deletion. Here the caller IS the subject, so there
 * is no role check — anyone may leave. The one guard is numerical: the last
 * remaining admin cannot delete themselves, because that would strand the
 * church with no one who can administer it and no way back in.
 */
exports.deleteOwnAccount = onCall({
  cors: true, region: "us-central1",
}, async (request) => {
  if (!request.auth) {
    throw new HttpsError(
        "unauthenticated",
        "You must be signed in to delete your account.");
  }

  const uid = request.auth.uid;
  const db = admin.firestore();
  const userDoc = await db.collection("users").doc(uid).get();
  const self = userDoc.exists ? userDoc.data() : null;

  if (self && Access.accessesAdminDashboard(self)) {
    // Admin-ness is the map (or a builtin account level), not a stored
    // permissionLevel string, so it cannot be asked as one query.
    const users = await db.collection("users").get();
    let admins = 0;
    users.forEach((doc) => {
      if (Access.accessesAdminDashboard(doc.data())) admins += 1;
    });
    if (admins <= 1) {
      throw new HttpsError(
          "failed-precondition",
          "You are the only administrator. Make someone else an " +
          "administrator before deleting your account, or the church " +
          "will be locked out.",
      );
    }
  }

  try {
    await tearDownLogin(uid);
    return {success: true};
  } catch (error) {
    log(`Error deleting own account ${uid}: ${error.message}`);
    throw new HttpsError("internal", error.message);
  }
});

/**
 * A Callable Cloud Function that allows admins to update any user's password.
 */
exports.updateUserPasswordAdmin = onCall({
  cors: true, region: "us-central1",
}, async (request) => {
  if (!request.auth) {
    throw new Error("The function must be called while authenticated.");
  }

  const callerUid = request.auth.uid;
  const db = admin.firestore();
  const callerDoc = await db.collection("users").doc(callerUid).get();

  if (!callerDoc.exists ||
      !Access.accessesAdminDashboard(callerDoc.data())) {
    throw new Error("Only admins can update user passwords.");
  }

  const {uid, newPassword} = request.data;
  if (!uid || !newPassword) {
    throw new Error("Missing required fields: uid or newPassword.");
  }

  try {
    // Firebase Auth is the only party that holds a password, hashed. Nothing is
    // written to Firestore alongside it (MS-241) — an admin may SET somebody's
    // password, and can no longer read one.
    await admin.auth().updateUser(uid, {
      password: newPassword,
    });

    log(`Successfully updated password for user: ${uid}`);
    return {success: true};
  } catch (error) {
    log(`Error updating user password: ${error.message}`);
    throw new Error(error.message);
  }
});

/*
 * CHANGING YOUR OWN PASSWORD HAS NO CLOUD FUNCTION, ON PURPOSE (MS-241).
 *
 * There used to be an `updateUserPasswordSelf` here. It checked your current
 * password like this:
 *
 *     if (userData.password !== oldPassword) throw ...
 *
 * — a string comparison against a plaintext copy of your password kept in your
 * `users` document. Its own doc comment said the quiet part: "since we store it
 * in Firestore, we can verify it here too." That comparison was the only thing
 * in the whole app that genuinely needed the stored copy, and therefore
 * the only thing standing between us and deleting it.
 *
 * The browser now re-authenticates against Firebase Auth and calls
 * updatePassword itself (see the change-password form in public/profile.js), so
 * the server has no reason to know the plaintext and no longer does. A member
 * who cannot remember their current password uses the reset link on the login
 * page instead, which did not exist when this function was written.
 *
 * Admins keep updateUserPasswordAdmin above: setting somebody's password is a
 * privileged act that has to happen server-side, and it never needed to read
 * one.
 */

/* ------------------------------------------------------------------
 * Directory Requests (ADR-0025, ADR-0027)
 * ------------------------------------------------------------------ */

/** Where a Directory Request lives. Ids are namespaced `${uid}_...`. */
const DIRECTORY_REQUESTS_COLLECTION = "directory_requests";

/**
 * Resolves a Directory Request: anything a person asks the church to change
 * about their own directory record. Four kinds share this one queue —
 * link_match, link_new, name_fix and family.
 *
 * This is a callable rather than a Firestore rule because every kind writes
 * somewhere the requester cannot reach and the approver often cannot either.
 * Linking writes users/{uid}.personId, and `users` is admin-only for a good
 * reason: a rule loose enough to let an editor link an account would also let
 * them change permission levels. A name fix and a Family change write to
 * `people` and `families` on behalf of someone who may be a plain member.
 *
 * Approving is one atomic batch — apply the change, close the request. Anything
 * less and a half-approved request leaves the record and the queue disagreeing.
 *
 * `personId` in the payload is the approver's OVERRIDE, and applies only to
 * link requests: an editor reading "add me to the directory" who recognises the
 * person as someone already on file approves onto that record instead, which is
 * the one-click answer to the duplicate-record problem.
 */
exports.resolveDirectoryRequest = onCall({
  cors: true, region: "us-central1",
}, async (request) => {
  if (!request.auth) {
    throw new HttpsError(
        "unauthenticated", "Sign in to resolve directory requests.");
  }

  const db = admin.firestore();
  const callerUid = request.auth.uid;
  const callerDoc = await db.collection("users").doc(callerUid).get();
  const caller = callerDoc.exists ? callerDoc.data() : {};

  if (!dr.canResolve(caller)) {
    throw new HttpsError(
        "permission-denied",
        "Only editors, elders and admins can resolve directory requests.");
  }

  const data = request.data || {};
  const {requestId, decision, personId: overridePersonId, reason} = data;
  if (!requestId) {
    throw new HttpsError("invalid-argument", "Missing the request id.");
  }
  if (!["approve", "decline"].includes(decision)) {
    throw new HttpsError(
        "invalid-argument", "Decision must be 'approve' or 'decline'.");
  }

  const requestRef =
    db.collection(DIRECTORY_REQUESTS_COLLECTION).doc(requestId);
  const requestSnap = await requestRef.get();
  if (!requestSnap.exists) {
    throw new HttpsError("not-found", "That request no longer exists.");
  }
  const req = requestSnap.data();

  const now = admin.firestore.FieldValue.serverTimestamp();
  const resolution = {
    resolvedAt: now,
    resolvedBy: callerUid,
    resolvedByEmail: (callerDoc.data() || {}).email || null,
  };

  if (decision === "decline") {
    if (req.status !== dr.STATUS.PENDING) {
      throw new HttpsError(
          "failed-precondition", "This request has already been resolved.");
    }
    await requestRef.update(Object.assign({
      status: dr.STATUS.DECLINED,
      declineReason: (reason || "").trim() || null,
    }, resolution));
    log(`Directory request ${requestId} declined by ${callerUid}`);
    return {status: dr.STATUS.DECLINED};
  }

  const userRef = db.collection("users").doc(req.uid);
  const userSnap = await userRef.get();
  if (!userSnap.exists) {
    throw new HttpsError(
        "failed-precondition", "That account no longer exists.");
  }
  const requesterPersonId = userSnap.data().personId || null;

  // Everything a plan turns on is read fresh here, never taken from the request
  // as filed — a request can sit in the queue for days while an admin links the
  // account by hand, a Person is merged away, or somebody gets married.
  const ctx = {requesterPersonId: requesterPersonId};

  if (req.kind === dr.KIND.FAMILY) {
    const familiesSnap = await db.collection("families").get();
    ctx.families = familiesSnap.docs.map(
        (d) => Object.assign({id: d.id}, d.data()));
    const involved = {};
    for (const id of [req.personId, (req.family || {}).otherId]) {
      if (!id) continue;
      const snap = await db.collection("people").doc(id).get();
      involved[id] = snap.exists ? Object.assign({id: id}, snap.data()) : null;
    }
    ctx.personById = (id) => involved[id] || null;
  } else {
    const targetId = overridePersonId ||
      (req.kind === dr.KIND.LINK_NEW ? null : req.personId);
    ctx.overridePersonId = overridePersonId || null;
    if (targetId) {
      const targetSnap = await db.collection("people").doc(targetId).get();
      ctx.target = {
        exists: targetSnap.exists,
        userId: targetSnap.exists ? (targetSnap.data().userId || null) : null,
        name: targetSnap.exists ? (targetSnap.data().name || null) : null,
        nameParts: targetSnap.exists ?
          (targetSnap.data().nameParts || null) : null,
      };
    } else {
      ctx.target = null;
    }
  }

  const plan = dr.planApproval(req, ctx);
  if (plan.action === "refuse") {
    throw new HttpsError("failed-precondition", plan.reason);
  }

  const batch = db.batch();
  const closed = Object.assign({
    status: dr.STATUS.APPROVED,
    declineReason: null,
  }, resolution);

  if (plan.action === "create" || plan.action === "link") {
    let personId = plan.personId;
    if (plan.action === "create") {
      const personRef = db.collection("people").doc();
      personId = personRef.id;
      const fields = dr.newPersonFields(req.proposed);
      batch.set(personRef, Object.assign(fields, {
        userId: req.uid,
        createdAt: now,
        updatedAt: now,
      }));
      // Register the starting Membership Tag so it appears in the Tags Manager,
      // the same way the Elder Tag projection registers its own tag.
      for (const tag of dr.INITIAL_STAGE_TAGS) {
        batch.set(
            db.collection("people_tags").doc(tag), {name: tag}, {merge: true});
      }
    } else {
      batch.update(
          db.collection("people").doc(personId),
          {userId: req.uid, updatedAt: now});
    }
    batch.update(userRef, {personId: personId});
    closed.personId = personId;
  } else if (plan.action === "rename") {
    // The Person's name, and the parts when the ask had them. A one-string
    // ask clears any older split. A Household is not renamed.
    const personPatch = {
      name: plan.name,
      updatedAt: now,
      nameParts: plan.nameParts || admin.firestore.FieldValue.delete(),
    };
    batch.update(db.collection("people").doc(plan.personId), personPatch);
  } else if (plan.action === "family") {
    const familyRef = plan.familyAction === "create" ?
      db.collection("families").doc() :
      db.collection("families").doc(plan.familyId);
    if (plan.familyAction === "create") {
      batch.set(familyRef, Object.assign({childIds: []}, plan.changes, {
        createdAt: now,
        updatedAt: now,
      }));
    } else {
      batch.update(familyRef,
          Object.assign({}, plan.changes, {updatedAt: now}));
    }
  }

  batch.update(requestRef, closed);
  await batch.commit();
  log(`Directory request ${requestId} (${req.kind}) approved by ` +
      `${callerUid} → ${plan.action}`);
  return {status: dr.STATUS.APPROVED, action: plan.action};
});

/**
 * Deletes a directory photo's blob once the Person stops pointing at it
 * (ADR-0029) — a replacement, a removal, or the Person being deleted outright.
 *
 * This lives on the server rather than in the browser that did the replacing,
 * for two reasons. Storage rules cannot read Firestore, so a rule that let
 * clients delete under people_photos/ would let ANY signed-in account delete
 * ANYONE's photo. And a browser closed between the upload and the tidy-up would
 * leak the old file for good.
 *
 * Best-effort by design: the blob may already be gone, and a failure to remove
 * bytes must never look like a failure to change the photo, which has already
 * happened by the time this runs.
 */
exports.cleanUpReplacedPhoto = onDocumentWritten(
    {document: "people/{personId}", region: "us-central1"},
    async (event) => {
      const before = event.data && event.data.before &&
          event.data.before.exists ?
        event.data.before.data() : null;
      const after = event.data && event.data.after && event.data.after.exists ?
        event.data.after.data() : null;

      const oldPath = before && before.photoPath;
      if (!oldPath) return; // Nothing was stored — nothing to tidy.
      const newPath = after && after.photoPath;
      if (oldPath === newPath) return; // Still in use.

      try {
        await admin.storage().bucket().file(oldPath).delete();
        log(`Removed replaced photo ${oldPath}`);
      } catch (e) {
        // Already gone, or never landed. Either way the Person is correct.
        log(`Could not remove photo ${oldPath}: ${e.message}`);
      }
    },
);

/**
 * Deletes an Event Attachment's blob once its Firestore record is gone
 * (MS-287) — the same division of labour as cleanUpReplacedPhoto (ADR-0029):
 * Storage rules cannot tell an editor apart from any other signed-in account,
 * so a rule that let clients delete under event_attachments/ would let ANY
 * signed-in account delete ANY Event's files. This trigger, running with
 * admin privileges, is what actually removes the bytes.
 *
 * Unlike a Directory Photo there is no "replace in place" here — an editor
 * removing a file deletes its one document outright, so this only ever fires
 * on delete (`after` does not exist). Best-effort by design: the record is
 * already gone by the time this runs, so a failure to remove bytes must never
 * look like a failure to remove the attachment.
 */
/**
 * Strips the download token Cloud Storage mints for an Event Attachment.
 *
 * Storage stamps every uploaded object with a `firebaseStorageDownloadTokens`
 * value, and that token is a URL which serves the file to ANYONE who holds it:
 * signed out, from any browser, forever, without storage.rules being consulted
 * at all. For a Directory Photo that is merely untidy. For an Event Attachment
 * it is the whole boundary MS-287 promised — an elder-only floor plan is one
 * forwarded link away from being public, and the link cannot be recalled.
 *
 * So the token is removed the moment the object lands. Nothing in the app asks
 * for one (calendar-event.js downloads over an authenticated request instead,
 * ADR-0046); this is the guard for the paths that do not go through the app at
 * all — a file dropped in from the Firebase console, or a future caller that
 * forgets. Setting the key to null is how the Storage client deletes it.
 */
// The bucket is named rather than inferred: FIREBASE_CONFIG carries no
// storageBucket during deploy analysis, and onObjectFinalized throws at load
// without one — which fails the whole codebase, not just this function.
exports.sealEventAttachment = onObjectFinalized(
    {region: "us-central1", bucket: firebaseProject.storageBucket},
    async (event) => {
      const object = event.data || {};
      const name = object.name;
      if (!name || !name.startsWith("event_attachments/")) return;

      const tokens = object.metadata &&
        object.metadata.firebaseStorageDownloadTokens;
      if (!tokens) return; // Nothing was minted — nothing to take away.

      try {
        await admin.storage().bucket(object.bucket).file(name).setMetadata({
          metadata: {firebaseStorageDownloadTokens: null},
        });
        log(`Sealed event attachment ${name}`);
      } catch (e) {
        // Worth shouting about: a token left in place is a public file.
        log(`Could not seal attachment ${name}: ${e.message}`);
      }
    },
);

// Deleting a Response takes its uploads with it.
//
// Server-side, on the record's deletion, because a client never deletes blobs
// anywhere in this app — the record is the truth and the bytes follow it. This
// also catches the delete-a-whole-form path, which removes responses in a batch
// and never touches Storage itself.
exports.cleanUpFormUploads = onDocumentWritten(
    {
      document: "form_responses/{responseId}",
      region: "us-central1",
    },
    async (event) => {
      const after = event.data && event.data.after && event.data.after.exists ?
        event.data.after.data() : null;
      if (after) return; // Created or updated, not deleted.

      const before = event.data && event.data.before &&
          event.data.before.exists ?
        event.data.before.data() : null;
      const answers = (before && before.answers) || {};

      const paths = Object.keys(answers)
          .map((qid) => answers[qid] && answers[qid].storagePath)
          .filter((path) => typeof path === "string" && path.length);
      if (!paths.length) return;

      const results = await Promise.allSettled(paths.map((path) =>
        admin.storage().bucket().file(path).delete()));
      results.forEach((r, i) => {
        if (r.status === "rejected") {
          log(`Could not remove form upload ${paths[i]}: ${r.reason}`);
        } else {
          log(`Removed form upload ${paths[i]}`);
        }
      });
    },
);

exports.cleanUpDeletedAttachment = onDocumentWritten(
    {
      document: "event_occurrences/{occurrenceId}/attachments/{attachmentId}",
      region: "us-central1",
    },
    async (event) => {
      const before = event.data && event.data.before &&
          event.data.before.exists ?
        event.data.before.data() : null;
      const after = event.data && event.data.after && event.data.after.exists ?
        event.data.after.data() : null;
      if (after) return; // Created or updated, not deleted — nothing to tidy.

      const oldPath = before && before.storagePath;
      if (!oldPath) return; // Nothing was ever stored against this record.

      try {
        await admin.storage().bucket().file(oldPath).delete();
        log(`Removed deleted attachment ${oldPath}`);
      } catch (e) {
        // Already gone, or never landed. Either way the record is correct.
        log(`Could not remove attachment ${oldPath}: ${e.message}`);
      }
    },
);

/**
 * Breaks a Linked User: clears users/{uid}.personId and people/{id}.userId.
 *
 * A callable rather than a rule because the `users` collection is admin-only —
 * a rule loose enough to let an editor clear a personId would also let them
 * change permission levels — and the person who spots that an account is
 * connected to the wrong record is an editor or elder looking at the directory,
 * not an admin.
 *
 * Both sides go in one batch. Clearing only one leaves an account pointing at a
 * Person that no longer points back, which is invisible and which the next
 * editor to connect that account would be fighting.
 *
 * Deliberately does NOT touch the Person's membership, tags or shepherding
 * records: this corrects an account connection, it does not say somebody
 * stopped being a member. The Elder Tag and Account Rank clear themselves,
 * because the reciprocal triggers reconcile them from the (now absent)
 * link. The people write also drops `accountRank` so a missing users doc
 * (no trigger) cannot leave a stale projection.
 */
exports.unlinkDirectoryPerson = onCall({
  cors: true, region: "us-central1",
}, async (request) => {
  if (!request.auth) {
    throw new HttpsError(
        "unauthenticated", "Sign in to disconnect an account.");
  }

  const db = admin.firestore();
  const callerUid = request.auth.uid;
  const callerDoc = await db.collection("users").doc(callerUid).get();
  const caller = callerDoc.exists ? callerDoc.data() : {};

  if (!lu.canUnlink(caller)) {
    throw new HttpsError(
        "permission-denied",
        "Only editors, elders and admins can disconnect an account.");
  }

  const {personId} = request.data || {};
  if (!personId) {
    throw new HttpsError(
        "invalid-argument", "Missing the directory record id.");
  }

  const personRef = db.collection("people").doc(personId);
  const personSnap = await personRef.get();
  const plan = lu.planUnlink(
      personSnap.exists ? personSnap.data() : null);

  if (plan.action === "refuse") {
    throw new HttpsError("failed-precondition", plan.reason);
  }

  const del = admin.firestore.FieldValue.delete();
  const batch = db.batch();
  batch.update(personRef, {
    userId: del,
    [ACCOUNT_RANK_FIELD]: del,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  // The account may already be gone (a login deleted without the reciprocal
  // clear). Its absence is not a reason to leave the Person half-linked, so the
  // users write is conditional and the people write is not.
  const userSnap = await db.collection("users").doc(plan.uid).get();
  if (userSnap.exists) {
    batch.update(db.collection("users").doc(plan.uid), {personId: del});
  }

  await batch.commit();
  log(`Unlinked person ${personId} from account ${plan.uid} by ${callerUid}`);
  return {success: true};
});

/**
 * A member takes an Assignment off the cover list (MS-20, ADR-0030).
 *
 * ⚠ ELIGIBILITY IS DECIDED HERE, ON THE SERVER. ADR-0021 made the Role's rules
 * advisory — they warn an editor and never refuse, because the editor authored
 * them and overruling yourself is your own business. A member is not that
 * person and nobody reviews what they pick, so for them the same rules are a
 * wall. A wall enforced only by the screen is not a wall.
 *
 * `cover-core` is the module that answers it, and it is the SAME FILE the
 * browser runs, copied into functions/shared by the predeploy hook. Restating
 * it here by hand would put the one divergence nobody would notice in the one
 * place it would matter most.
 *
 * ⚠ THE PLACE CHANGES HANDS AS A DELETE PLUS A CREATE. A roster row's id
 * carries the personId, so the old row is a different document from the new
 * one and would otherwise simply remain.
 *
 * Nothing is reserved while somebody reads the cover list. Two people can press
 * Take in the same second; the transaction re-reads and `planTake` decides, so
 * the loser is told plainly rather than overwriting whoever got there first.
 */
exports.takeAssignment = onCall(
    {cors: true, region: "us-central1", secrets: [TEXTBELT_KEY]},
    async (request) => {
      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Sign in to take a place.");
      }

      const db = admin.firestore();
      // The Person is the one linked BOTH ways (MS-811), never whatever
      // users/{uid}.personId happens to say.
      const {user, personId} =
        await linkedPerson.callerOf(db, request.auth.uid);

      const {occurrenceId, roleSlug, slotId, oneOffId} = request.data || {};
      if (!occurrenceId || !roleSlug) {
        throw new HttpsError(
            "invalid-argument", "Missing the place being taken.");
      }

      const result = await aw.take(db, {
        personId: personId,
        rank: AccountLevels.accessRank(user),
        occurrenceId: occurrenceId,
        roleSlug: roleSlug,
        slotId: slotId || null,
        // Which one-off job (MS-818): every one-off shares a slug and has
        // no slot, so without it a take could land on the wrong one.
        oneOffId: typeof oneOffId === "string" ? oneOffId : null,
        today: ac.churchToday(new Date()),
        now: admin.firestore.Timestamp.now(),
      });

      if (!result.ok) {
        throw new HttpsError(result.code, result.message);
      }

      log(`takeAssignment: ${personId} took ${roleSlug} on ` +
          `${occurrenceId}` +
          (result.warning ? ` (warned: ${result.warning})` : ""));

      // The decliner hears who took it. Best effort: the take has landed
      // whatever happens to the text.
      /** @type {*} */
      const took = result;
      if (took.previousHolderId && took.previousHolderId !== personId) {
        try {
          /** @type {*} */
          const deps = notifierDeps(db);
          const taker = await deps.loadPerson(personId);
          await notify.tellPerson(deps, {
            personId: took.previousHolderId,
            purpose: "cover_taken",
            wording: "taken",
            url: `${SITE_ORIGIN}/commitments.html`,
            expectReply: false,
            serviceDate: took.date || null,
            values: {
              message: takenText(
                  (taker && (taker.fullName || taker.firstName)) || "",
                  {
                    roleName: took.roleName,
                    assignment: {date: took.date, roleSlug: roleSlug},
                  }),
            },
          });
        } catch (err) {
          log(`takeAssignment: telling ${took.previousHolderId} ` +
              `failed: ${err}`);
        }
      }
      return {success: true, warning: result.warning || null};
    },
);

/**
 * Judge the cover list for the member reading it (MS-20, ADR-0030 as amended).
 *
 * The page sends the ids of the places it was shown; this answers, for each,
 * whether the caller may take it and who is asking. Judged here because a
 * Role's rules can turn on who else is on the team, and a member may not read
 * anybody else's roster row — so the page alone would offer places that Take
 * then refuses. Reads only; Take still re-judges inside its own transaction.
 */
exports.judgeCoverList = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Sign in to see the list.");
      }
      const db = admin.firestore();
      // The Person linked BOTH ways (MS-811), as Take reads it.
      const {user, personId} =
        await linkedPerson.callerOf(db, request.auth.uid);
      const {coverIds} = request.data || {};
      if (!Array.isArray(coverIds)) {
        throw new HttpsError("invalid-argument", "Missing the list.");
      }
      const verdicts = await aw.judgeCover(db, {
        personId: personId,
        rank: AccountLevels.accessRank(user),
        coverIds: coverIds,
      });
      return {verdicts: verdicts};
    },
);

/**
 * A member confirms or declines their own Assignment (MS-20).
 *
 * ⚠ WHY THIS EXISTS AT ALL. A member cannot make this change from the browser.
 * It touches two documents at once — their row in the occurrence's `roster`
 * subcollection, and the occurrence's own derived fields — and that occurrence
 * is
 * editor-only to write for good reason: opening it to members would let one
 * restamp `visibility` or `participantIds`, which is what the whole five-rung
 * ladder rests on. So the caller's own `personId` is checked against the
 * Assignment they claim, and the writes go out under the Admin SDK.
 *
 * ⚠ THE THREE WRITES ARE ONE TRANSACTION. The roster row, the occurrence's
 * derived fields, and the cover entry move together or not at all. Split up,
 * the derived fields drift from the roster they describe — which is the failure
 * events-store.js already warns about, and it drifts the very list the security
 * rules read.
 *
 * Every decision is in `assignment-answer.js`, which is pure and tested without
 * an emulator. This reads, asks, and writes.
 */
exports.answerAssignment = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
            "unauthenticated", "Sign in to answer for yourself.");
      }

      const db = admin.firestore();
      const {personId} = await linkedPerson.callerOf(db, request.auth.uid);

      const {occurrenceId, roleSlug, slotId, oneOffId, state, quiet} =
        request.data || {};
      if (!occurrenceId || !roleSlug) {
        throw new HttpsError(
            "invalid-argument", "Missing the place being answered.");
      }

      const result = await aw.answer(db, {
        personId: personId,
        occurrenceId: occurrenceId,
        roleSlug: roleSlug,
        slotId: slotId || null,
        oneOffId: typeof oneOffId === "string" ? oneOffId : null,
        state: state,
        quiet: quiet,
        today: ac.churchToday(new Date()),
        now: admin.firestore.Timestamp.now(),
      });

      if (!result.ok) {
        throw new HttpsError(result.code, result.message);
      }

      log(`answerAssignment: ${personId} set ${roleSlug} on ` +
          `${occurrenceId} to ${result.assignment.state} ` +
          `(cover: ${result.cover.action})`);
      return {
        success: true,
        state: result.assignment.state,
        onCoverList: result.cover.action === "set",
      };
    },
);

/**
 * A place named by a caller, in PlaceCore's one shape: a one-off job keeps its
 * own id (every one-off shares a slug and has no slot), anything else drops
 * one it should not have sent.
 * @param {*} occurrenceId the occurrence
 * @param {*} roleSlug the Role
 * @param {*} slotId the slot
 * @param {*} oneOffId the one-off job
 * @return {Object} the reference
 */
function placeRef(occurrenceId, roleSlug, slotId, oneOffId) {
  return Object.assign(
      placeCore.placeOf({occurrenceId, roleSlug, slotId, oneOffId}),
      {occurrenceId});
}

/**
 * Trades (MS-190). Five moves, one record.
 *
 * ⚠ EVERY TRANSITION COMES THROUGH HERE. `firestore.rules` refuses a client
 * write of a Trade outright — editors included — so the state machine cannot be
 * walked round with a browser console. "The screen only offers the legal
 * buttons" is not a wall.
 *
 * ⚠ THE CALLER IS TRUSTED FOR IDS AND NOTHING ELSE. Dates, Event names and Role
 * names are all resolved from Firestore inside `trade-writes`. The date is the
 * only clock in this feature, and a caller who could send their own would be
 * able to trade a Saturday that has already happened.
 *
 * @param {Object} request the callable request
 * @param {function} run given a db and the caller's own details, does the move
 * @return {Promise<Object>} what the move returned
 */
async function tradeMove(request, run) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Sign in to arrange a swap.");
  }

  const db = admin.firestore();
  const {personId} = await linkedPerson.callerOf(db, request.auth.uid);
  if (!personId) {
    throw new HttpsError(
        "permission-denied",
        "Your account is not linked to your name in the directory yet. " +
        "Ask an editor to link it, then try again.");
  }

  const result = await run(db, {
    actorId: personId,
    today: ac.churchToday(new Date()),
    now: admin.firestore.Timestamp.now(),
  });

  if (!result.ok) throw new HttpsError(result.code, result.message);
  return result;
}

exports.inviteToTrade = onCall(
    {cors: true, region: "us-central1", secrets: [TEXTBELT_KEY]},
    async (request) => {
      const {occurrenceId, roleSlug, slotId, oneOffId, counterpartyId} =
        request.data || {};
      if (!occurrenceId || !roleSlug || !counterpartyId) {
        throw new HttpsError("invalid-argument", "Missing who, or what.");
      }

      const result = await tradeMove(request, (db, base) => tw.invite(
          db, Object.assign({
            assignment: placeRef(occurrenceId, roleSlug, slotId, oneOffId),
            counterpartyId: counterpartyId,
          }, base)));

      log(`inviteToTrade: ${counterpartyId} asked about ${roleSlug} ` +
          `on ${occurrenceId}`);

      // Somebody with no account is texted an Answer link (MS-249). A text
      // that does not go must never undo the invitation.
      try {
        await tellInvitee(inviteDeps(admin.firestore()), result.tradeId);
      } catch (err) {
        log(`inviteToTrade: text to ${counterpartyId} failed: ${err}`);
      }
      return {success: true, tradeId: result.tradeId, state: result.state};
    },
);

exports.withdrawTrade = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      const {tradeId} = request.data || {};
      if (!tradeId) throw new HttpsError("invalid-argument", "Missing which.");

      const result = await tradeMove(request, (db, base) =>
        tw.withdraw(db, Object.assign({tradeId}, base)));
      return {success: true, state: result.state};
    },
);

exports.refuseTrade = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      const {tradeId} = request.data || {};
      if (!tradeId) throw new HttpsError("invalid-argument", "Missing which.");

      const result = await tradeMove(request, (db, base) =>
        tw.refuse(db, Object.assign({tradeId}, base)));
      return {success: true, state: result.state};
    },
);

/**
 * The reply, or an uninvited offer. `tradeId` says which: with one it
 * answers an invitation, without one it opens a fresh offer.
 *
 * An empty `offered` on a reply SETTLES it — they were asked, so the
 * answer is the agreement. An empty one with no tradeId is refused: taking
 * something nobody offered you is the Take button on the cover list.
 */
exports.offerTrade = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      const {tradeId, occurrenceId, roleSlug, slotId, oneOffId, offered} =
        request.data || {};
      // ⚠ NO `holderId`. Who holds the place is read off the roster inside
      // `tw.offer` — the caller may not name them. The cover list now shows
      // who is asking, but a name on a screen is not an identity to trust.
      if (!tradeId && (!occurrenceId || !roleSlug)) {
        throw new HttpsError("invalid-argument", "Missing what you are after.");
      }

      const result = await tradeMove(request, (db, base) => tw.offer(
          db, Object.assign({
            tradeId: tradeId || null,
            assignment: tradeId ?
              null : placeRef(occurrenceId, roleSlug, slotId, oneOffId),
            offered: Array.isArray(offered) ? offered : [],
          }, base)));

      return {
        success: true,
        tradeId: result.tradeId,
        state: result.state,
        settled: result.state === "settled",
      };
    },
);

exports.acceptTrade = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      const {tradeId, chosen} = request.data || {};
      if (!tradeId || !chosen) {
        throw new HttpsError("invalid-argument", "Missing which one.");
      }

      const result = await tradeMove(request, (db, base) =>
        tw.accept(db, Object.assign({tradeId, chosen}, base)));

      log(`acceptTrade: ${tradeId} settled, ` +
          `${(result.dying || []).length} others ended`);
      return {
        success: true,
        state: result.state,
        telling: result.telling || [],
      };
    },
);

/**
 * Push a quiet Assignment onto the open cover list, or take an open one back
 * off it (MS-213). The escalation when nobody you asked could help.
 */
exports.setCoverReach = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      const {occurrenceId, roleSlug, slotId, oneOffId, quiet} =
        request.data || {};
      if (!occurrenceId || !roleSlug) {
        throw new HttpsError("invalid-argument", "Missing which place.");
      }

      const result = await tradeMove(request, (db, base) => tw.setReach(
          db, Object.assign({
            assignment: placeRef(occurrenceId, roleSlug, slotId, oneOffId),
            quiet: quiet === true,
          }, base)));

      return {success: true, quiet: result.quiet};
    },
);

/**
 * Clear a notice about a Trade that ended (MS-212).
 *
 * The Trade IS the notice — it carries both parties, the place, the date and
 * why it ended — so this marks it read rather than deleting anything. Per
 * person: both parties are usually being told the same news, and one of them
 * dismissing it must not dismiss the other's.
 */
exports.clearTradeNotice = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      const {tradeId} = request.data || {};
      if (!tradeId) {
        throw new HttpsError("invalid-argument", "Missing which one.");
      }

      await tradeMove(request, (db, base) =>
        tw.markSeen(db, Object.assign({tradeId}, base)));

      return {success: true};
    },
);

/**
 * An editor filling a place ends every Trade about it — and tells both people
 * (MS-212).
 *
 * ⚠ THIS HANGS OFF THE ROSTER WRITE, NOT OFF A BUTTON, and that is the whole
 * design. Auto-assign, the roster grid, a drag on the calendar and a straight
 * edit are four doors to the same act; a cleanup wired to one of them is a
 * cleanup that quietly does not run for the other three. The editor does
 * nothing special — the Trades simply notice.
 *
 * ⚠ AND IT IS DELIBERATELY BLUNT. It re-reads the place and asks whether each
 * live Trade about it can still happen, rather than trying to work out what the
 * editor meant. A settlement's own roster writes land here too and find nothing
 * to do, because the settlement already ended the same set inside its
 * transaction.
 */
exports.endTradesOnFilledPlace = onDocumentWritten(
    {
      document: "event_occurrences/{occurrenceId}/roster/{assignmentId}",
      region: "us-central1",
    },
    async (event) => {
      const snap = event.data || {};
      const before = snap.before && snap.before.exists ?
        snap.before.data() : null;
      const after = snap.after && snap.after.exists ? snap.after.data() : null;
      const row = after || before;
      if (!row || !row.roleSlug) return;

      const db = admin.firestore();

      // ⚠ THE COVER LIST IS RECONCILED ON EVERY ROSTER WRITE — a `quiet`
      // toggle included, since that moves a place on or off the list. It is
      // a derived view of the occurrence and its roster (PlaceCore), and the
      // roster can change through doors that know nothing about it: an
      // editor emptying a run of dates, a date moved with its roster, a
      // schedule shifted. It writes only what differs.
      await aw.reconcileCover(db, event.params.occurrenceId);

      // Nothing about WHO holds the place, or WHETHER it is still looking for
      // cover, has changed — a `quiet` toggle, say, which fires on every
      // reach change and must not end anybody's conversation.
      if (before && after &&
          before.personId === after.personId &&
          (before.state || null) === (after.state || null)) return;

      const result = await tw.sweepAssignment(db, {
        occurrenceId: event.params.occurrenceId,
        roleSlug: row.roleSlug,
        slotId: row.slotId || null,
        oneOffId: row.oneOffId || null,
        // Whoever this write took the place from, so a swap they offered it
        // in loses it too. A move is a delete plus a create (the row id
        // carries the personId), so the delete is where this is set.
        previousHolderId: before &&
          (!after || after.personId !== before.personId) ?
          before.personId : null,
        today: ac.churchToday(new Date()),
        now: admin.firestore.Timestamp.now(),
      });

      const closed = (result && result.closed) || [];
      if (closed.length) {
        log(`endTradesOnFilledPlace: ${event.params.occurrenceId}/` +
            `${row.roleSlug} ended ${closed.length} — ` +
            closed.map((c) => c.because).join(", "));
      }
    },
);

/**
 * "You have been assigned new service roles" the moment an editor puts
 * somebody on a place, and "An Admin has taken you off" the moment one takes
 * them off it — by whichever door. Hangs off the roster write for the
 * same reason the cover cleanup above does. One text per burst; outside the
 * church's hours it is held for the hourly job. Off with the nudge switch.
 */
exports.textNewAssignment = onDocumentWritten(
    {
      document: "event_occurrences/{occurrenceId}/roster/{assignmentId}",
      region: "us-central1",
      secrets: [TEXTBELT_KEY],
    },
    async (event) => {
      /** @type {*} */
      const snap = event.data || {};
      const before = snap.before && snap.before.exists ?
        snap.before.data() : null;
      const after = snap.after && snap.after.exists ? snap.after.data() : null;
      const db = admin.firestore();
      const change = {
        occurrenceId: event.params.occurrenceId,
        before: before,
        after: after,
      };
      const deps = assignedDeps(db);
      const placed = await noticePlacement(db, deps, change);
      if (placed === "sent") {
        log(`textNewAssignment: texted ${after && after.personId} about ` +
            `${event.params.occurrenceId}`);
      }
      const removed = await noticeRemoval(db, deps, change);
      if (removed === "sent") {
        log(`textNewAssignment: told ${before && before.personId} they ` +
            `were taken off ${event.params.occurrenceId}`);
      }
    },
);

/**
 * "You're on the booklet as Music Helper" and "You're no longer Music
 * Helper" for a Sunday's liturgical Roles (MS-829). They are fields on the
 * Service, not roster rows, so this hangs off the Service write. Nothing is
 * sent here: the Order of Service saves every pick, so each change is held
 * 15 minutes and `sendLiturgicalRoleNotices` sends what is still true. Off
 * with the nudge switch.
 */
exports.noticeLiturgicalRoles = onDocumentWritten(
    {
      document: "services/{dateKey}",
      region: "us-central1",
    },
    async (event) => {
      /** @type {*} */
      const snap = event.data || {};
      const before = snap.before && snap.before.exists ?
        snap.before.data() : null;
      const after = snap.after && snap.after.exists ? snap.after.data() : null;
      const db = admin.firestore();
      const outcome = await noticeLiturgyWrite(db, liturgyNoticeDeps(db), {
        date: event.params.dateKey,
        before: before,
        after: after,
        // Firestore can deliver an event twice; the id makes it count once.
        eventId: event.id,
      });
      if (outcome === "kept") {
        log(`noticeLiturgicalRoles: waiting on ${event.params.dateKey}`);
      }
    },
);

/**
 * Every 10 minutes, send the liturgical Role texts that have done their
 * 15-minute hold and are still true (MS-829): one message per Person. The
 * send path keeps the church's hours; outside them a change stays held.
 */
exports.sendLiturgicalRoleNotices = onSchedule(
    {
      schedule: "every 10 minutes",
      timeZone: pr.CHURCH_TIMEZONE,
      region: "us-central1",
      secrets: [TEXTBELT_KEY],
    },
    async () => {
      const db = admin.firestore();
      const told = await sweepLiturgyNotices(db, liturgyNoticeDeps(db));
      if (told) log(`sendLiturgicalRoleNotices: told ${told} person(s).`);
    },
);

/**
 * Deps for the liturgical Role texts.
 * @param {*} db Firestore instance.
 * @return {*}
 */
function liturgyNoticeDeps(db) {
  return {
    origin: SITE_ORIGIN,
    configDoc: PRAYER_CONFIG_DOC,
    today: () => pr.churchDateParts(new Date()).date,
    nowMs: () => Date.now(),
    log: log,
    tellPerson: notify.tellPerson,
    notifierDeps: notifierDeps(db),
  };
}

/**
 * Deps for the "you have been assigned" text.
 * @param {*} db Firestore instance.
 * @return {*}
 */
function assignedDeps(db) {
  return {
    origin: SITE_ORIGIN,
    configDoc: PRAYER_CONFIG_DOC,
    today: () => pr.churchDateParts(new Date()).date,
    nowMs: () => Date.now(),
    now: () => admin.firestore.Timestamp.now(),
    arrayUnion: (/** @type {Array<*>} */ ...items) =>
      admin.firestore.FieldValue.arrayUnion(...items),
    log: log,
    tellPerson: notify.tellPerson,
    notifierDeps: notifierDeps(db),
  };
}

/**
 * Keep the cover list true when the OCCURRENCE changes (PlaceCore).
 *
 * The roster trigger above reconciles when a place changes. This one does it
 * when the Event does, which nothing used to:
 *
 *   - cancelled or moved: its places are not happening, so they come off;
 *   - made more private: every entry is re-stamped with the new rung, which
 *     is the only thing the cover rule reads — a stale stamp kept a
 *     tightened Event's name and date readable by everyone at the old one;
 *   - renamed or re-dated: the entries say what the Event now says.
 *
 * It writes only /cover, never the occurrence, so it cannot wake itself.
 * Fields this function does not read changing (the derived fields an answer
 * writes, say) cost one read and write nothing.
 */
exports.reconcileCoverOnOccurrence = onDocumentWritten(
    {
      document: "event_occurrences/{occurrenceId}",
      region: "us-central1",
    },
    async (event) => {
      await aw.reconcileCover(admin.firestore(), event.params.occurrenceId);
    },
);

/**
 * Order of Service usage stats — hymns & scripture.
 *
 * Lets a picker say "used 4×, last Jul 14" instead of nothing. Reacts to
 * every services/{date} write and recounts each hymn and reading the save
 * changed from the Sundays that hold it now — see liturgy-usage.js for why
 * a recount and not a +1/-1, and why only the Sunday's own order counts.
 */
exports.updateOrderOfServiceUsageStats = onDocumentWritten(
    {
      document: "services/{dateKey}",
      region: "us-central1",
    },
    async (event) => {
      const snap = event.data || {};
      const before = snap.before && snap.before.exists ?
        snap.before.data() : null;
      const after = snap.after && snap.after.exists ?
        snap.after.data() : null;
      await liturgyUsage.recountLiturgyUsage(
          admin.firestore(), before, after);
    },
);

/**
 * A named person's cached serving-role stats — how many times, and when
 * last, they've filled each Order of Service "who" field. Recomputes the
 * WHOLE roleStats map from people/{personId}/involvement on every write to
 * that subcollection, rather than incrementing — the subcollection is small
 * per person, and a full recompute can't drift from what's actually there
 * the way an increment could if a write were ever missed or retried.
 *
 * Pastoral prayer (prayerMale/prayerFemale) is NOT here — it isn't a
 * serving role (service-involvement-core.js excludes it deliberately) and
 * is tracked by updatePastoralPrayerUsageStats below instead.
 */
exports.updateRoleUsageStats = onDocumentWritten(
    {
      document: "people/{personId}/involvement/{involvementId}",
      region: "us-central1",
    },
    async (event) => {
      const personId = event.params.personId;
      const db = admin.firestore();
      const personRef = db.collection("people").doc(personId);
      const [involvementSnap, personSnap] = await Promise.all([
        personRef.collection("involvement").get(),
        personRef.get(),
      ]);
      // A person can be deleted while their involvement subcollection
      // survives underneath them (subcollections don't cascade-delete) —
      // nothing left to cache the stats on.
      if (!personSnap.exists) return;

      const stats = {};
      involvementSnap.forEach((doc) => {
        const record = doc.data();
        const key = usc.roleStatKey(record.type,
            record.metadata && record.metadata.prayer_type);
        if (!key) return;
        const bucket = stats[key] || (stats[key] = {count: 0, lastUsed: null});
        bucket.count += 1;
        if (record.serviceDate &&
            (!bucket.lastUsed || record.serviceDate > bucket.lastUsed)) {
          bucket.lastUsed = record.serviceDate;
        }
      });

      await personRef.update({roleStats: stats});
    },
);

/**
 * A named person's cached "prayed for" count, alongside the existing
 * lastPastoralPrayerDate cache (pastoral-prayer-core.js) — that cache
 * already tracks the newest date correctly, written in the same batch as
 * the history record itself, so this only adds the count and reads the
 * date rather than recomputing it.
 */
exports.updatePastoralPrayerUsageStats = onDocumentWritten(
    {
      document: "people/{personId}/pastoral_prayer_history/{historyId}",
      region: "us-central1",
    },
    async (event) => {
      const personId = event.params.personId;
      const db = admin.firestore();
      const personRef = db.collection("people").doc(personId);

      const [historySnap, personSnap] = await Promise.all([
        personRef.collection("pastoral_prayer_history").get(),
        personRef.get(),
      ]);
      if (!personSnap.exists) return;

      const lastUsed = personSnap.data().lastPastoralPrayerDate || null;
      await personRef.update({
        pastoralPrayerStats: {count: historySnap.size, lastUsed: lastUsed},
      });
    },
);

// Service Theme similarity (docs/plans/theme-similarity.md). The scoring, the
// embedding call and the two constants that pin them live in
// theme-scoring.js (MS-262) so the MCP server scores a theme through the very
// same code this page does. Vectors from different models or dimensionalities
// are not comparable — changing either constant means re-embedding the whole
// `themes` collection first.
const {
  embedThemeText,
  THEME_EMBEDDING_MODEL,
  THEME_EMBEDDING_DIMS,
} = ts;

/**
 * How close a Service Theme an editor is typing is to one already preached,
 * and how unique it is overall. Advisory only — nothing here blocks or
 * changes a save. Editor+ only: this spends money per call.
 *
 * Scoring runs here rather than on the client because the alternative is
 * downloading every theme's vector to the browser on every page load —
 * several MB in the phone WebView, on mobile data, for a feature that only
 * needs a few hundred bytes back.
 */
exports.scoreTheme = onCall(
    {cors: true, region: "us-central1", secrets: [GEMINI_KEY]},
    async (request) => {
      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Sign in to score a theme.");
      }

      const db = admin.firestore();
      const callerSnap =
        await db.collection("users").doc(request.auth.uid).get();
      const caller = callerSnap.exists ? callerSnap.data() : {};
      if (!Access.readsAsEditor(caller)) {
        throw new HttpsError("permission-denied",
            "Editors only — scoring a theme calls a paid API.");
      }

      const text = ((request.data && request.data.text) || "").trim();
      if (!text) {
        throw new HttpsError("invalid-argument", "No theme text given.");
      }
      // The service currently being edited — excluded from the corpus below
      // so a theme reads as "compared against everyone else's history," not
      // against the very draft that's typing it. Without this, saving a
      // theme embeds it immediately (onServiceThemeWritten), and the next
      // keystroke's score would match 100% against itself.
      const excludeDate = (request.data && request.data.excludeDate) || null;

      try {
        return await ts.scoreTheme(db, {
          text,
          excludeDate,
          apiKey: GEMINI_KEY.value(),
        });
      } catch (e) {
        if (e && e.reason === "stale-corpus") {
          throw new HttpsError("failed-precondition", e.message);
        }
        throw e;
      }
    },
);

/**
 * MS-262 — merges a partial set of liturgy fields (theme, keyVerse, and the
 * hymn and scripture elements of the Sunday's own Liturgy Order — MS-715)
 * into one Sunday's
 * `services/{dateKey}` document, for the oos_update_liturgy MCP tool.
 *
 * Editor+ only, same floor as scoreTheme and every other liturgy write.
 * Explicitly refuses any field outside that allowlist — see
 * shared/liturgy-save-core.js — so a person-assignment field (Preacher,
 * Service Leader, …) can never be set through this door; that needs a
 * find-this-person tool this ticket does not build.
 */
exports.oosUpdateLiturgy = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
            "unauthenticated",
            "Sign in to update an Order of Service.");
      }

      const db = admin.firestore();
      // MS-695: the Account Level's permissions map decides
      // (services.builder.edit), not a legacy level string.
      try {
        await assertEditsServicesCore(db, request.auth);
      } catch (err) {
        if (err && (err.code === "unauthenticated" ||
            err.code === "permission-denied")) {
          throw new HttpsError(err.code, err.message);
        }
        throw err;
      }

      const dateKey = (request.data && request.data.dateKey) || "";
      const fields = (request.data && request.data.fields) || null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
        throw new HttpsError("invalid-argument", "dateKey must be YYYY-MM-DD.");
      }
      if (!fields || typeof fields !== "object" || Array.isArray(fields) ||
          !Object.keys(fields).length) {
        throw new HttpsError("invalid-argument", "No liturgy fields given.");
      }

      const result = await lw.updateLiturgy(db, {
        dateKey,
        fields,
        uid: request.auth.uid,
        serverTimestamp: admin.firestore.FieldValue.serverTimestamp(),
        deleteField: admin.firestore.FieldValue.delete(),
      });

      if (!result.ok) {
        throw new HttpsError("invalid-argument", result.message ||
            "Fields not allowed: " +
            result.rejectedFields.concat(result.invalidFields).join(", "));
      }

      return {
        updated: Object.keys(result.updated || {}),
        unchanged: result.unchanged || [],
      };
    },
);

/**
 * Carry a filled order of service onto another liturgy order, or read a
 * bulletin into one. Jev chooses which filled moment is which slot. With
 * no key the same function answers by kind and position, so a missing
 * value never blocks the switch. Editor+ only: a call can spend money.
 * In the standing deploy set — docs/ops/ms-545-functions-deploy-set.md.
 */
exports.translateLiturgy = onCall(
    {cors: true, region: "us-central1", secrets: [TYPESAFE_API_KEY]},
    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
            "unauthenticated", "Sign in to translate an order.");
      }
      const db = admin.firestore();
      const callerSnap = await db.collection("users")
          .doc(request.auth.uid).get();
      const caller = callerSnap.exists ? callerSnap.data() : {};
      if (!Access.readsAsEditor(caller)) {
        throw new HttpsError("permission-denied",
            "Editors only — translating an order can call a paid API.");
      }
      const data = request.data || {};
      if (!Array.isArray(data.sources) || !Array.isArray(data.targets)) {
        throw new HttpsError("invalid-argument",
            "sources and targets must be lists.");
      }
      if (data.sources.length > 240 || data.targets.length > 80) {
        throw new HttpsError("invalid-argument",
            "That order is too large to translate in one pass.");
      }
      return liturgyTranslate.judge(TYPESAFE_API_KEY.value() || "", data);
    },
);

/**
 * MS-262 — scripture usage across every Sunday on record, for the
 * oos_get_scripture_heatmap MCP tool. Same shape and pattern as
 * getHymnIndex; today `scripture_usage` is only read client-side, on the
 * Analytics page (public/usage-stats-store.js).
 */
exports.oosGetScriptureHeatmap = onCall(
    {cors: true, region: "us-central1"},
    async () => sh.getScriptureHeatmap(admin.firestore()),
);

/**
 * Keeps the edit history of every guidance file (MS-262).
 *
 * ⚠ A TRIGGER, NOT A LINE IN THE SAVE CODE. Guidance can be written from the
 * MCP Manager page, from the assistant through oos_update_guidance, by a
 * restore, and by whatever door gets added next. Recording the history at
 * each of those means the first one somebody forgets goes unrecorded — and a
 * history that covers some writers is worse than no history at all, because
 * it reads as a complete account while quietly omitting half the edits.
 * Hanging it off the write itself makes "every change is in the history" a
 * property of the database rather than a promise each caller keeps.
 *
 * ⚠ A DELETED FILE KEEPS ITS HISTORY. The subcollection is deliberately not
 * cleaned up: "what did that file say before somebody deleted it" is exactly
 * the question this exists to answer.
 *
 * Versions are full snapshots rather than diffs, so restoring is just
 * writing one back — no chain of patches to replay, and no way for the chain
 * to be wrong.
 */
exports.onGuidanceWritten = onDocumentWritten(
    {
      document: "mcp_guidance/{fileId}",
      region: "us-central1",
    },
    async (event) => {
      const snap = event.data || {};
      const after = snap.after && snap.after.exists ? snap.after.data() : null;
      const before = snap.before && snap.before.exists ?
        snap.before.data() : null;

      // A delete leaves the history standing; there is no new state to file.
      if (!after) return;

      // ⚠ Nothing filed when the words did not move. A save that changed no
      // content still writes the document, and versioning every write would
      // bury three real edits under two hundred identical ones.
      if (before && guidanceCore.sameContent(before, after)) return;

      await admin.firestore()
          .collection("mcp_guidance").doc(event.params.fileId)
          .collection("versions")
          .add(Object.assign(guidanceCore.snapshotOf(after), {
            savedAt: admin.firestore.FieldValue.serverTimestamp(),
            savedByUid: after.updatedByUid || null,
            savedByName: after.updatedByName || null,
            // "Jonathan, via the assistant" and "Jonathan, on the page" are
            // different events even though the same person answers for both.
            savedVia: after.updatedVia || "page",
            firstVersion: !before,
          }));
    },
);

/**
 * What the MCP server actually offers, for the read-only half of the MCP
 * Manager page (MS-262).
 *
 * ⚠ IT ASKS THE REAL SERVER rather than describing it — see
 * describeCapabilities in mcp-server.js. A hand-written list on the page
 * would be wrong the first time somebody added a tool and forgot it, and a
 * screen that confidently lists the wrong capabilities is worse than no
 * screen.
 *
 * Editor+ because that is who the page is for; it exposes no church data,
 * only the shape of the server.
 */
exports.mcpCapabilities = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Sign in first.");
      }
      const db = admin.firestore();
      const callerSnap = await db.collection("users")
          .doc(request.auth.uid).get();
      const caller = callerSnap.exists ? callerSnap.data() : {};
      if (!Access.readsAsEditor(caller)) {
        throw new HttpsError("permission-denied", "Editors only.");
      }

      return mcpServer.describeCapabilities({
        db,
        // Same origin the live server is given, so the throwaway server this
        // builds is identical to the one an assistant talks to — which is
        // the whole basis of this page's claim to be truthful.
        siteUrl: MCP_ISSUER_URL.value(),
        // The manifest is the same whoever asks; this caller is only used
        // to decide which tools would be offered, and an editor sees all.
        auth: Object.assign({uid: request.auth.uid}, caller),
        geminiKey: () => "",
        fieldValues: {
          serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp(),
          deleteField: () => admin.firestore.FieldValue.delete(),
          documentId: () => admin.firestore.FieldPath.documentId(),
        },
      });
    },
);

/**
 * Put an older version of a guidance file back (MS-262).
 *
 * A callable rather than a browser write, because a restore has to land as a
 * NEW change with its own history entry, and getting that wrong from the
 * client would quietly erase the evidence of whatever went wrong. Editor+,
 * the same rung that can write guidance in the first place.
 */
exports.restoreGuidanceVersion = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Sign in first.");
      }
      const db = admin.firestore();
      const callerSnap = await db.collection("users")
          .doc(request.auth.uid).get();
      const caller = callerSnap.exists ? callerSnap.data() : {};
      if (!Access.readsAsEditor(caller)) {
        throw new HttpsError("permission-denied", "Editors only.");
      }

      const {fileId, versionId} = request.data || {};
      if (!fileId || !versionId) {
        throw new HttpsError(
            "invalid-argument", "Name the file and the version.");
      }

      const identity = await lw.resolveIdentity(db, request.auth.uid);
      const result = await gw.restoreVersion(db, {
        id: String(fileId),
        versionId: String(versionId),
        uid: request.auth.uid,
        name: (identity && identity.name) || null,
        serverTimestamp: admin.firestore.FieldValue.serverTimestamp(),
      });

      if (!result.ok) {
        throw new HttpsError("not-found",
            result.reason === "no-such-version" ?
              "That version no longer exists." :
              "That guidance file no longer exists.");
      }
      return result;
    },
);

/**
 * The Order of Service MCP server (MS-262, ADR-0038) — the door an AI
 * assistant knocks on, and the OAuth front door in front of it.
 *
 * ⚠ THE PUBLIC URL IS PART OF THE SECURITY, not just configuration. It is
 * the issuer clients pin to and the audience every pass is minted for, so a
 * mismatch between MCP_ISSUER_URL and the URL clients actually reach means
 * either nothing connects or — worse — passes are accepted that were minted
 * for somewhere else. Set it to the exact origin serving this, no trailing
 * slash, and change it only alongside the hosting rewrites.
 *
 * ⚠ THIS HAS ITS OWN HOSTING SITE, AND MUST. The OAuth discovery specs put
 * /authorize, /token, /register and /revoke at the root of whatever origin
 * hosts them — that is not a choice this code can make differently. Pointing
 * the church's main domain at this would claim all four there, so it lives
 * at mosaic-hymn-mcp.web.app instead (see the hosting block in
 * firebase.json, which rewrites those paths plus /mcp and /.well-known here).
 *
 * The app is built once per instance and reused; it holds no per-caller
 * state (the MCP server inside it is rebuilt per request — see
 * mcp-server.js).
 */
const MCP_ISSUER_URL = defineString("MCP_ISSUER_URL", {
  default: "https://mosaic-hymn-mcp.web.app",
});

// App Check on the public form door (MS-508 / MS-534). off | monitor |
// enforce. Default monitor so a functions deploy cannot brick submits;
// flipping enforce is Atlas-escalated
// (docs/ops/ms-508-app-check-break-glass.md).
const PUBLIC_FORM_APP_CHECK_MODE = defineString("PUBLIC_FORM_APP_CHECK_MODE", {
  default: "monitor",
});

// The same public config firebase-config.js serves to the church pages.
// It identifies the project to Firebase Auth. It is not a secret.
const MCP_WEB_CONFIG = firebaseProject.mcpWeb;

let mcpAppPromise = null;

exports.mcp = onRequest(
    {cors: false, region: "us-central1", secrets: [GEMINI_KEY]},
    async (req, res) => {
      if (!mcpAppPromise) {
        mcpAppPromise = mcpApp.buildApp({
          db: admin.firestore(),
          auth: admin.auth(),
          issuerUrl: MCP_ISSUER_URL.value(),
          webConfig: MCP_WEB_CONFIG,
          geminiKey: () => GEMINI_KEY.value(),
          // Where an uploaded Resource's bytes land (MS-693). The default
          // bucket, resolved here at request time rather than at load: the
          // comment at the top of this file says why a bucket read during
          // deploy analysis is a bucket that is not there yet.
          bucket: admin.storage().bucket(),
          fieldValues: {
            serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp(),
            deleteField: () => admin.firestore.FieldValue.delete(),
            // Passed in rather than reached for — see service-read.js.
            documentId: () => admin.firestore.FieldPath.documentId(),
            // MS-278. The shepherding writes need the namespaces themselves,
            // not just these two factories: an arrayUnion, and the Timestamp a
            // Follow-up Reminder's due date is stored as. Same reason as
            // above, and mcp-firestore.js says what goes wrong without it.
            FieldValue: admin.firestore.FieldValue,
            Timestamp: admin.firestore.Timestamp,
            // MS-437. A Care List cell is written at its own segmented path.
            FieldPath: admin.firestore.FieldPath,
          },
        });
      }
      const app = await mcpAppPromise;
      return app(req, res);
    },
);

/**
 * Keeps the `themes` collection current as Services are saved (docs/plans/
 * theme-similarity.md). Each distinct theme is embedded exactly once, ever
 * — repeat and edited-elsewhere-first saves just add/remove a date from
 * `usedOn`.
 */
exports.onServiceThemeWritten = onDocumentWritten(
    {
      document: "services/{dateKey}",
      region: "us-central1",
      secrets: [GEMINI_KEY],
    },
    async (event) => {
      const dateKey = event.params.dateKey;
      const snap = event.data || {};
      const before = snap.before && snap.before.exists ?
        snap.before.data() : null;
      const after = snap.after && snap.after.exists ?
        snap.after.data() : null;

      const oldText = before ? before.theme : null;
      const newText = after ? after.theme : null;
      if ((oldText || "") === (newText || "")) return;

      const db = admin.firestore();
      const oldKey = tsc.themeKey(oldText);
      const newKey = tsc.themeKey(newText);

      if (oldKey && oldKey !== newKey) {
        const oldRef = db.collection("themes").doc(oldKey);
        const oldSnap = await oldRef.get();
        if (oldSnap.exists) {
          const remaining = (oldSnap.data().usedOn || [])
              .filter((d) => d !== dateKey);
          if (remaining.length) {
            await oldRef.update({
              usedOn: admin.firestore.FieldValue.arrayRemove(dateKey),
            });
          } else {
            // Nothing uses this theme anymore — drop it from the corpus
            // rather than leave an empty-usedOn doc that still turns up
            // as a similarity match for something nobody's preached.
            await oldRef.delete();
          }
        }
      }

      if (!newKey) return;

      const newRef = db.collection("themes").doc(newKey);
      const newSnap = await newRef.get();

      if (newSnap.exists) {
        await newRef.update({
          usedOn: admin.firestore.FieldValue.arrayUnion(dateKey),
        });
        return;
      }

      const displayText = tsc.normalizeThemeText(newText);
      const vector = await embedThemeText(displayText, GEMINI_KEY.value());
      await newRef.set({
        text: displayText,
        vector: vector,
        model: THEME_EMBEDDING_MODEL,
        dims: THEME_EMBEDDING_DIMS,
        usedOn: [dateKey],
        embeddedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    },
);

/**
 * Member-status synchronisation between user accounts and directory people.
 *
 * A user account (`users/{uid}`) can be linked to a directory person
 * (`people/{personId}`) via reciprocal `personId` / `userId` fields. When the
 * link exists, "member" status is kept in sync in an ADD-ONLY fashion:
 *
 *   • A user whose permission level is member-or-higher advances their person
 *     along the Membership Track to the `member` stage — which projects the
 *     "Member" tag as a consequence (ADR-0012, ADR-0026). It does NOT write the
 *     tag directly; that is what used to leave a Person whose stage said
 *     Visitor and whose tags said Member.
 *   • A person carrying the "Member" tag promotes their user from viewer to
 *     member — but never demotes a user who already holds a higher level.
 *
 * Removing the level or the tag never strips the other side; that is cleared
 * manually. Both triggers read the target before writing and skip the write
 * when no change is needed, which keeps the two triggers from looping into
 * each other.
 */
const {
  MEMBER_PERMISSION_LEVEL,
  isMemberOrHigher,
  hasMemberTag,
  shouldAdvanceToMember,
  memberAdvanceUpdate,
  buildMemberAdvanceRecord,
  shouldPromoteToMember,
} = require("./member-sync");

const membershipTrack = require("./membership-track");
const {
  applyAttendanceRuleSafe,
} = require("./attendance-rule-writes");

const {
  ELDER_TAG,
  isElderPermissionLevel,
  hasElderTag,
} = require("./elder-sync");

/**
 * Direction A: a user's permission level advances the linked person along the
 * Membership Track to `member`.
 *
 * ⚠ RENAMED from `syncRoleToMemberTag` (ADR-0026). The old function must be
 * DELETED on deploy — if both survive, the old one keeps stapling the Member
 * tag onto Persons behind this one's back, which is the exact bug this fixes.
 */
exports.syncPermissionLevelToMembershipStage = onDocumentWritten(
    {document: "users/{uid}", region: "us-central1"},
    async (event) => {
      const after = event.data && event.data.after && event.data.after.exists ?
        event.data.after.data() : null;
      if (!after) return; // Deleted — add-only, nothing to mirror.

      const personId = after.personId;
      if (!personId) return; // Not linked to a person.
      const level = AccountLevels.accessRank(after);
      if (!isMemberOrHigher(level)) return; // Viewer/unknown: skip the read.

      const db = admin.firestore();
      const personRef = db.collection("people").doc(personId);
      const personSnap = await personRef.get();
      if (!personSnap.exists) return;

      const person = personSnap.data();
      const previous = person.membership || {};
      // Already a member, already left, or marked inactive — all of which are
      // decisions a permission level does not get to undo. Refusing also skips
      // the write once in sync, so the reciprocal trigger never loops.
      if (!shouldAdvanceToMember(level, previous)) return;

      const now = admin.firestore.FieldValue.serverTimestamp();
      const update = memberAdvanceUpdate(person.tags);
      update.updatedAt = now;

      // The stage move and its Pastoral Record entry are one batch: ADR-0005
      // requires the denormalized field and the history to move together, and a
      // stage that moved with nothing in the record credits the change to
      // nobody.
      const batch = db.batch();
      batch.update(personRef, update);
      batch.set(
          personRef.collection("shepherding_activity").doc(),
          Object.assign(
              buildMemberAdvanceRecord(previous, level), {createdAt: now}));

      // Register the projected tags so they show in the Tags Manager.
      for (const tag of membershipTrack.membershipTagsFor(
          {stage: membershipTrack.MEMBER_STAGE})) {
        batch.set(
            db.collection("people_tags").doc(tag), {name: tag}, {merge: true});
      }

      await batch.commit();
      log(`Advanced person ${personId} from ` +
          `'${previous.stage || "no stage"}' to ` +
          `'${membershipTrack.MEMBER_STAGE}' (linked user is ${level}).`);
    },
);

/**
 * Direction B: a person's "member" tag promotes the linked user to member.
 */
exports.syncMemberTagToRole = onDocumentWritten(
    {document: "people/{personId}", region: "us-central1"},
    async (event) => {
      const after = event.data && event.data.after && event.data.after.exists ?
        event.data.after.data() : null;
      if (!after) return; // Deleted — add-only, nothing to mirror.

      const userId = after.userId;
      if (!userId) return; // Not linked to a user.
      const tags = after.tags || [];
      // No member tag (any casing): never promote, never demote.
      if (!hasMemberTag(tags)) return;

      const db = admin.firestore();
      const userRef = db.collection("users").doc(userId);
      const userSnap = await userRef.get();
      if (!userSnap.exists) return;

      // Transaction so a Pastoral Assistant assignment that lands while this
      // trigger is in flight is not overwritten with "member". The retry
      // re-reads the user doc.
      const promotedFrom = await db.runTransaction(async (tx) => {
        const snap = await tx.get(userRef);
        if (!snap.exists) return null;
        const data = snap.data();
        // Already member+ — never demote, and skip write to avoid a loop.
        // The account level and the permissions map are the rank, so a
        // Pastoral Assistant is not "promoted" to member.
        if (!shouldPromoteToMember(data)) return null;
        const write = AccountLevels.userWriteFromLevel(
            AccountLevels.accountLevelIdForPreset("member"),
            {presetKey: "member", custom: false},
        );
        tx.update(userRef, write);
        return AccountLevels.accessRank(data);
      });
      if (!promotedFrom) return;
      log(`Promoted user ${userId} from '${promotedFrom}' to ` +
          `'${MEMBER_PERMISSION_LEVEL}' ` +
          `(linked person has the member tag).`);
    },
);

/**
 * Attendance rule (MS-425, ADR-0066): a Visitor marked present at the
 * Kiosk becomes Regular Attender when they have 4 distinct visit days in
 * two calendar months. Create only — a re-mark overwrites the same
 * record, and a delete never moves anyone. Errors are logged, never
 * rethrown: the Attendance write has already committed.
 */
exports.onAttendanceCreated = onDocumentCreated(
    {
      document: "event_occurrences/{occurrenceId}/attendance/{personId}",
      region: "us-central1",
    },
    async (event) => {
      const personId = event.params && event.params.personId;
      if (!personId) return;
      await applyAttendanceRuleSafe(admin.firestore(), {
        personId,
        today: ac.churchToday(new Date()),
        now: admin.firestore.FieldValue.serverTimestamp(),
      }, log);
    },
);

/**
 * Elder-Tag projection (ADR-0013, MS-92): the `elder` User role projects an
 * immutable "Elder" tag onto the linked directory Person. Unlike the
 * member sync (add-only), the Elder Tag is a Projected Tag kept in EXACT
 * sync — added when a linked user is an elder, removed when they stop
 * being one or are unlinked.
 *
 * The tag on a Person is a function of THAT Person's current linked user,
 * so we reconcile from the person's live `userId` rather than trusting
 * the event delta: one `reconcileElderTag(personId)` recomputes the
 * correct state and only writes on a change (which also stops the
 * trigger looping). Both the newly-linked person and any person the user
 * was UNLINKED from get reconciled.
 *
 * One-directional: the Elder Tag is never hand-applied, so there is no
 * person-tag → user-role counterpart (contrast syncMemberTagToRole).
 * @param {Object} db Firestore instance.
 * @param {string} personId Directory person id to reconcile.
 */
async function reconcileElderTag(db, personId) {
  const personRef = db.collection("people").doc(personId);
  const personSnap = await personRef.get();
  if (!personSnap.exists) return;
  const person = personSnap.data();
  const tags = person.tags || [];

  // Elder-ness comes from the person's CURRENT linked user's role.
  let elder = false;
  if (person.userId) {
    const userSnap = await db.collection("users").doc(person.userId).get();
    elder = userSnap.exists && isElderPermissionLevel(
        AccountLevels.accessRank(userSnap.data()));
  }

  const has = hasElderTag(tags);
  // Already correct — skip write to avoid a trigger loop.
  if (elder === has) return;

  if (elder) {
    // Register the tag so it shows in the Tags Manager (like the member tag).
    await db.collection("people_tags").doc(ELDER_TAG)
        .set({name: ELDER_TAG}, {merge: true});
    await personRef.update({
      tags: admin.firestore.FieldValue.arrayUnion(ELDER_TAG),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    log(`Tagged person ${personId} as '${ELDER_TAG}' ` +
        `(linked user is an elder).`);
  } else {
    await personRef.update({
      tags: admin.firestore.FieldValue.arrayRemove(ELDER_TAG),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    log(`Removed '${ELDER_TAG}' from person ${personId} ` +
        `(linked user no longer an elder).`);
  }
}

exports.syncElderRoleToTag = onDocumentWritten(
    {document: "users/{uid}", region: "us-central1"},
    async (event) => {
      const before = event.data && event.data.before &&
          event.data.before.exists ?
        event.data.before.data() : null;
      const after = event.data && event.data.after && event.data.after.exists ?
        event.data.after.data() : null;

      const beforePersonId = before && before.personId;
      const afterPersonId = after && after.personId;
      // Never linked — nothing to project.
      if (!beforePersonId && !afterPersonId) return;

      const db = admin.firestore();

      // Reconcile the person the user is linked to now (apply or remove).
      if (afterPersonId) await reconcileElderTag(db, afterPersonId);

      // If the link moved or was cleared (unlink / relink / user deleted), the
      // previously-linked person may still carry a stale Elder tag —
      // reconcile it too (its userId was cleared reciprocally, so it
      // resolves to non-elder).
      if (beforePersonId && beforePersonId !== afterPersonId) {
        await reconcileElderTag(db, beforePersonId);
      }
    },
);

/**
 * Account Rank projection (MS-554 / MS-539 / MS-557). Invite-relevant
 * Permission Level of a Person's Linked User, denormalized onto
 * `people.accountRank` so the Trade picker can judge Event visibility
 * without reading other `users` docs (own-only). Matches server
 * `rankOf`: the rank derived from the saved permissions map, or from a
 * builtin accountLevelId when no map is saved.
 *
 * Trigger: `users/{uid}` write — link, unlink, permission change, or
 * delete. Reconciles from the Person's live `userId`. Exact sync:
 * written on link / level change, cleared on unlink. Skip-write when
 * already correct, so the people-onWrite member sync does not loop.
 *
 * Existing links need `scripts/backfill-account-rank.js` once; this
 * trigger only sees future users writes.
 * @param {Object} db Firestore instance.
 * @param {string} personId Directory person id to reconcile.
 */
async function reconcileAccountRank(db, personId) {
  const personRef = db.collection("people").doc(personId);
  const personSnap = await personRef.get();
  if (!personSnap.exists) return;
  const person = personSnap.data();

  let user = null;
  if (person.userId) {
    const userSnap = await db.collection("users").doc(person.userId).get();
    user = userSnap.exists ? userSnap.data() : null;
  }

  const plan = planPersonProjection(person, user);
  if (!plan.needsWrite) return;

  await personRef.update({
    [ACCOUNT_RANK_FIELD]: plan.next,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  log(`Projected ${ACCOUNT_RANK_FIELD}=${plan.next || "null"} ` +
      `onto person ${personId}.`);
}

exports.syncAccountRankToPerson = onDocumentWritten(
    {document: "users/{uid}", region: "us-central1"},
    async (event) => {
      const before = event.data && event.data.before &&
          event.data.before.exists ?
        event.data.before.data() : null;
      const after = event.data && event.data.after &&
          event.data.after.exists ?
        event.data.after.data() : null;

      const ids = personIdsToReconcile(before, after);
      if (ids.length === 0) return;

      const db = admin.firestore();
      for (const personId of ids) {
        await reconcileAccountRank(db, personId);
      }
    },
);

/* ------------------------------------------------------------------ *
 * SMS admin tools (Textbelt) — backing the Admin Dashboard.
 * ------------------------------------------------------------------ */

/**
 * Throws unless the authenticated caller is an admin/super_admin. The
 * Admin Dashboard is admin-only, but callable functions are reachable
 * directly, so its tools re-check the role server-side rather than
 * trusting the UI gate.
 *
 * The question itself lives in access-assert.js, where the root unit suite
 * can ask it without firebase-functions; this maps its refusal onto
 * HttpsError so the browser still sees the Firebase code.
 *
 * @param {Object} db Firestore instance.
 * @param {Object} authCtx request.auth
 * @param {string} [what] what the caller was reaching for
 * @return {Promise<void>}
 */
async function assertAdmin(db, authCtx, what) {
  try {
    await assertIsAdminCore(db, authCtx, what);
  } catch (err) {
    if (err && (err.code === "unauthenticated" ||
        err.code === "permission-denied")) {
      throw new HttpsError(err.code, err.message);
    }
    throw err;
  }
}

/**
 * Sends one SMS via Textbelt and returns the shaped result. Prayer-request
 * and test sends share this so reply routing and signature verification
 * behave identically. Outbound texts that expect a reply attach the reply
 * webhook.
 * @param {Object} args to, body, and optional withReplyWebhook.
 * @return {Promise<Object>} the shaped Textbelt send result.
 */
async function sendViaTextbelt({to, body, withReplyWebhook = true}) {
  const payload = {phone: to, message: body, key: TEXTBELT_KEY.value()};
  if (withReplyWebhook) payload.replyWebhookUrl = SMS_REPLY_WEBHOOK_URL;
  const resp = await fetch("https://textbelt.com/text", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(payload),
  });
  return interpretSend(await resp.json());
}

/**
 * Records an outbound text in the message log so an inbound reply's
 * textId can be resolved back to its purpose/person/service.
 * @param {Object} db Firestore instance.
 * @param {Object} entry to, body, textId, purpose, and optional ids.
 * @return {Promise<void>}
 */
async function recordOutbound(db, entry) {
  if (!entry.textId) return;
  await db.collection(NOTIFICATIONS_COLLECTION).add({
    direction: "outbound",
    channel: "text",
    accepted: true,
    to: entry.to,
    body: entry.body,
    textId: String(entry.textId),
    purpose: entry.purpose,
    personId: entry.personId || null,
    serviceDate: entry.serviceDate || null,
    kind: entry.kind || null,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}

/**
 * Loads the prayer-request config: the resolved message templates (saved
 * values over built-in defaults) and whether automatic sending is enabled.
 * @param {Object} db Firestore instance.
 * @return {Promise<Object<string, *>>} templates and autoSendEnabled.
 */
async function loadPrayerConfig(db) {
  const snap = await db.doc(PRAYER_CONFIG_DOC).get();
  const data = snap.exists ? snap.data() : {};
  return {
    templates: pr.resolveTemplates(data),
    push: pr.resolvePushWording(data),
    autoSendEnabled: !!data.autoSendEnabled,
    includeAnswerLinkInSms: pr.prayerSmsIncludeAnswerLink(data),
    includeReplyWebhookInSms: pr.prayerSmsIncludeReplyWebhook(data),
    raw: data,
  };
}

/**
 * Device tokens for a linked User. Empty when there is no account.
 * @param {Object} db Firestore instance.
 * @param {?string} uid
 * @return {Promise<Array<{id: string, token: string}>>}
 */
async function loadDeviceTokens(db, uid) {
  if (!uid) return [];
  const snap = await db.collection("users").doc(uid)
      .collection("push_tokens").get();
  return snap.docs
      .map((doc) => ({id: doc.id, token: doc.data().token}))
      .filter((row) => row.token);
}

/**
 * The "taken from the cover list" text: its sentence is built by the
 * caller (trade-tell.js takenText), so the template only carries it.
 */
const takenTemplates = {
  text: {taken: "{message}"},
  textFallback: {taken: "{message}"},
  push: {taken: {title: "Your place was taken", body: "{message}"}},
  pushFallback: {taken: {title: "Your place was taken", body: "{message}"}},
};

/**
 * Dependencies the send path needs. The path decides the route; this only
 * fetches and delivers.
 * @param {Object} db Firestore instance.
 * @return {Object}
 */
function notifierDeps(db) {
  return {
    now: () => new Date(),
    loadPerson: async (personId) => {
      const snap = await db.collection("people").doc(personId).get();
      if (!snap.exists) return {uid: null, phone: "", firstName: ""};
      const data = snap.data();
      return {
        uid: data.userId || null,
        phone: toE164US(data.contact && data.contact.phone),
        firstName: pr.firstNameOf(data.name),
        fullName: typeof data.name === "string" ? data.name.trim() : "",
      };
    },
    loadTokens: (uid) => loadDeviceTokens(db, uid),
    // Push stays off until an admin turns it on (texts only until the app
    // launches). Off, every Notification goes by text.
    pushAllowed: async () =>
      (await loadPrayerConfig(db)).raw.pushEnabled === true,
    loadTemplates: async () => {
      const loaded = await loadPrayerConfig(db);
      const includeLink = loaded.includeAnswerLinkInSms;
      // Each purpose keys its own wording kind, so they sit side by side.
      const purposes = [
        eventAnnWording.templatesForSendPath(loaded.raw),
        nudgeTemplates(loaded.raw),
        assignedTemplates(),
        liturgyNoticeTemplates(),
        takenTemplates,
        invitationTemplates(loaded.raw),
        tradeTellTemplates(),
      ];
      /**
       * @param {string} part text, textFallback, push or pushFallback
       * @param {Object<string, *>} prayer the prayer wording for that part
       * @return {Object<string, *>}
       */
      const merged = (part, prayer) => Object.assign({}, prayer,
          ...purposes.map((p) => p[part]));
      return {
        text: merged("text",
            pr.preparePrayerSmsTextTemplates(loaded.templates, includeLink)),
        textFallback: merged("textFallback", pr.preparePrayerSmsTextTemplates(
            pr.DEFAULT_PRAYER_MESSAGES, includeLink)),
        push: merged("push", loaded.push),
        pushFallback: merged("pushFallback", pr.DEFAULT_PUSH_WORDING),
      };
    },
    sendPush: async ({token, title, body, url}) => {
      const message = {token, notification: {title, body}};
      if (url) message.data = {url: String(url)};
      try {
        await admin.messaging().send(message);
        return {accepted: true};
      } catch (err) {
        return {accepted: false, error: err};
      }
    },
    sendText: async ({to, body, expectReply}) => {
      const result = await sendViaTextbelt({
        to, body, withReplyWebhook: expectReply !== false,
      });
      return {
        accepted: !!result.success,
        textId: result.textId,
        quotaRemaining: result.quotaRemaining,
        error: result.error,
      };
    },
    deleteToken: async (uid, tokenId) => {
      if (!uid || !tokenId) return;
      await db.collection("users").doc(uid)
          .collection("push_tokens").doc(tokenId).delete();
    },
    writeLog: async (row) => {
      await db.collection(NOTIFICATIONS_COLLECTION).add(Object.assign({}, row, {
        direction: "outbound",
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      }));
    },
  };
}

/**
 * Tell one Person something. Callers pass who, what, and where it leads.
 * @param {Object} db Firestore instance.
 * @param {Object} request the send path's request
 * @return {Promise<Object>}
 */
function tell(db, request) {
  return notify.tellPerson(notifierDeps(db), request);
}

/* ------------------------------------------------------------------ *
 * Push notifications tab (MS-682) — the Admin Dashboard's view of the
 * send path. The decisions live in notification-admin.js; this is the
 * Firestore half, built the same way notifierDeps is, and it borrows
 * that one's provider call and log writer so a self-test push goes out
 * by exactly the code a real send goes out by.
 * ------------------------------------------------------------------ */

/**
 * One log row as notification-admin.js wants it: the data, a Date, and a
 * cursor the browser can hold. A Firestore Timestamp does not survive the
 * callable boundary; seconds-and-nanos does.
 * @param {Object} doc a QueryDocumentSnapshot
 * @return {Object}
 */
function shapeNotificationRow(doc) {
  const data = doc.data() || {};
  const stamp = data.createdAt;
  const at = stamp && typeof stamp.toDate === "function" ?
    stamp.toDate() : null;
  return Object.assign({}, data, {
    id: doc.id,
    createdAt: at,
    cursor: stamp && typeof stamp.seconds === "number" ? {
      seconds: stamp.seconds,
      nanoseconds: typeof stamp.nanoseconds === "number" ?
        stamp.nanoseconds : 0,
    } : null,
  });
}

/**
 * Every Device token in the church, with the uid that holds it. The token
 * string exists only inside this process; notification-admin.js masks it
 * before anything is returned.
 * @param {Object} db Firestore instance.
 * @return {Promise<Array<Object>>}
 */
async function listAllDeviceTokens(db) {
  const snap = await db.collectionGroup("push_tokens").get();
  return snap.docs.map((doc) => {
    const parent = doc.ref.parent && doc.ref.parent.parent;
    const data = doc.data() || {};
    const seen = data.updatedAt;
    return {
      uid: parent ? parent.id : "",
      id: doc.id,
      token: data.token || "",
      platform: data.platform || "unknown",
      updatedAt: seen && typeof seen.toDate === "function" ?
        seen.toDate() : null,
    };
  });
}

/**
 * Who each uid is, in the words an admin reads: the linked Person's name
 * when there is one, and the account's email either way.
 * @param {Object} db Firestore instance.
 * @param {Array<string>} uids
 * @return {Promise<Array<Object>>}
 */
async function loadTokenOwners(db, uids) {
  const wanted = (uids || []).filter((uid) => !!uid);
  if (!wanted.length) return [];

  const owners = new Map();
  wanted.forEach((uid) => owners.set(uid, {uid, personId: null, name: "",
    email: ""}));

  // `in` takes thirty at a time, and a church of any size fits in a
  // handful of round trips.
  for (let i = 0; i < wanted.length; i += 30) {
    const chunk = wanted.slice(i, i + 30);
    const snap = await db.collection("people")
        .where("userId", "in", chunk).get();
    snap.docs.forEach((doc) => {
      const data = doc.data() || {};
      const owner = owners.get(data.userId);
      if (!owner || owner.personId) return;
      owner.personId = doc.id;
      owner.name = data.name || "";
    });
  }

  const userSnaps = await db.getAll(
      ...wanted.map((uid) => db.collection("users").doc(uid)));
  userSnaps.forEach((snap) => {
    const owner = owners.get(snap.id);
    if (owner && snap.exists) owner.email = (snap.data() || {}).email || "";
  });

  return wanted.map((uid) => owners.get(uid));
}

/**
 * Firestore for the Push notifications tab.
 * @param {Object} db Firestore instance.
 * @return {Object}
 */
function notificationAdminDeps(db) {
  const notifier = notifierDeps(db);
  const logRef = () => db.collection(NOTIFICATIONS_COLLECTION);

  return {
    now: () => new Date(),

    readLogSince: async (since, limit) => {
      const snap = await logRef()
          .where("createdAt", ">=", admin.firestore.Timestamp.fromDate(since))
          .orderBy("createdAt", "desc")
          .limit(limit)
          .get();
      return snap.docs.map(shapeNotificationRow);
    },

    readLogPage: async ({limit, before}) => {
      let query = logRef().orderBy("createdAt", "desc");
      if (before) {
        query = query.startAfter(new admin.firestore.Timestamp(
            before.seconds, before.nanoseconds));
      }
      const snap = await query.limit(limit).get();
      return snap.docs.map(shapeNotificationRow);
    },

    namesFor: async (ids) => {
      const out = {};
      if (!ids || !ids.length) return out;
      const snaps = await db.getAll(
          ...ids.map((id) => db.collection("people").doc(id)));
      snaps.forEach((snap) => {
        if (snap.exists) out[snap.id] = (snap.data() || {}).name || "";
      });
      return out;
    },

    listTokens: () => listAllDeviceTokens(db),

    loadOwners: (uids) => loadTokenOwners(db, uids),

    ownerOf: async (uid) => {
      const owners = await loadTokenOwners(db, [uid]);
      return owners[0] || null;
    },

    tokensFor: (uid) => loadDeviceTokens(db, uid),

    getToken: async (uid, tokenId) => {
      const snap = await db.collection("users").doc(uid)
          .collection("push_tokens").doc(tokenId).get();
      if (!snap.exists) return null;
      return Object.assign({id: snap.id}, snap.data());
    },

    deleteToken: notifier.deleteToken,
    sendPush: notifier.sendPush,
    writeLog: notifier.writeLog,
  };
}

/**
 * notification-admin.js throws plain Errors carrying an HttpsError code, so
 * the root unit suite can load it without firebase-functions. Map them.
 * @param {Error} err
 * @return {Error} an HttpsError when the code is one
 */
function asHttpsError(err) {
  const known = [
    "unauthenticated", "permission-denied", "invalid-argument",
    "failed-precondition", "not-found",
  ];
  if (err && known.indexOf(err.code) !== -1) {
    return new HttpsError(err.code, err.message);
  }
  return err;
}

/**
 * Everything the Push notifications tab needs before an admin touches a
 * control: the picture of the send path drawn from notification-core's own
 * constants, the registry of what the church sends with its recent counts,
 * and the device list itself. Admin-gated.
 *
 * The devices are in here rather than behind a second callable because both
 * halves want the same two reads — every Device token, and thirty days of
 * the log. This is also the ONLY way a masked Device token reaches a
 * browser: `users/{uid}/push_tokens` stays owner-only in the rules
 * (ADR-0036), and this reads it with the Admin SDK.
 */
exports.notificationOverview = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      const db = admin.firestore();
      await assertAdmin(db, request.auth, "the Push notifications tab");
      try {
        return await na.overview(notificationAdminDeps(db));
      } catch (err) {
        throw asHttpsError(err);
      }
    },
);

/**
 * One page of the outbound log, newest first, filtered and paged. Admin-
 * gated. The rules already let an admin read `notifications`; this exists so
 * the page reads one shape — status, church-local time, recipient name —
 * rather than re-deriving it in the browser.
 */
exports.notificationHistory = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      const db = admin.firestore();
      await assertAdmin(db, request.auth, "the Notification log");
      try {
        return await na.history(notificationAdminDeps(db), request.data || {});
      } catch (err) {
        throw asHttpsError(err);
      }
    },
);

/**
 * Take one device off a User. Admin-gated, and the same delete signing out
 * performs — the next launch with permission writes a fresh token. Refused
 * unless the call carries `confirm: true`: the page's second press has to be
 * a fact on the wire, because a callable is reachable without the page.
 */
exports.notificationRevokeToken = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      const db = admin.firestore();
      await assertAdmin(db, request.auth, "revoking a device");
      const data = request.data || {};
      try {
        const result = await na.revokeToken(notificationAdminDeps(db), {
          confirm: data.confirm,
          uid: data.uid,
          tokenId: data.tokenId,
        });
        log(`notificationRevokeToken: ${request.auth.uid} revoked ` +
          `${result.tokenId} on ${result.uid} (${result.masked}).`);
        return result;
      } catch (err) {
        throw asHttpsError(err);
      }
    },
);

/**
 * Push to the signed-in admin's own devices, and nobody else's.
 *
 * ⚠ THE PAYLOAD NAMES NOBODY. The address is `request.auth.uid` and nothing
 * else; the one thing taken off `request.data` is the confirmation, which
 * cannot aim anything. A uid, a personId, a token or a wording on the
 * payload is ignored rather than honoured. There is no bulk send on this
 * page and this is not one — the worst it can do is buzz the phone of the
 * person who pressed it.
 */
exports.notificationTestPush = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      const db = admin.firestore();
      await assertAdmin(db, request.auth, "the test push");
      try {
        const result = await na.testPushToSelf(notificationAdminDeps(db), {
          callerUid: request.auth.uid,
          confirm: (request.data || {}).confirm,
        });
        log(`notificationTestPush: ${request.auth.uid} tried ` +
          `${result.attempted} device(s), ${result.accepted} accepted, ` +
          `${result.removed.length} dead token(s) removed.`);
        return result;
      } catch (err) {
        throw asHttpsError(err);
      }
    },
);

/**
 * Reports whether a Textbelt key is configured and how many texts remain.
 * Admin-gated. Returns {configured, quotaRemaining, error}.
 */
exports.smsCheckQuota = onCall(
    {cors: true, region: "us-central1", secrets: [TEXTBELT_KEY]},
    async (request) => {
      await assertAdmin(admin.firestore(), request.auth);

      const key = TEXTBELT_KEY.value();
      if (!key) return interpretQuota(null, false);

      try {
        const resp = await fetch(`https://textbelt.com/quota/${key}`);
        const json = await resp.json();
        const result = interpretQuota(json, true);
        log(`smsCheckQuota: configured, ` +
            `quotaRemaining=${result.quotaRemaining}.`);
        return result;
      } catch (err) {
        log(`smsCheckQuota: Textbelt request failed: ${err.message}`);
        throw new HttpsError(
            "unavailable", "Could not reach Textbelt to check quota.");
      }
    },
);

/**
 * Sends a one-off test SMS so admins can verify outbound delivery (and, if a
 * reply webhook is wired later, two-way messaging). Admin-gated; spends one
 * credit per send. Accepts {phone, message?} and returns the send result.
 */
exports.smsSendTest = onCall(
    {cors: true, region: "us-central1", secrets: [TEXTBELT_KEY]},
    async (request) => {
      await assertAdmin(admin.firestore(), request.auth);

      const key = TEXTBELT_KEY.value();
      if (!key) {
        throw new HttpsError(
            "failed-precondition",
            "No Textbelt key is configured. Set TEXTBELT_KEY first.");
      }

      const to = toE164US(request.data && request.data.phone);
      if (!to) {
        throw new HttpsError(
            "invalid-argument", "Enter a valid US phone number.");
      }

      const message = (request.data && request.data.message || "").trim() ||
        "Mosaic Church SMS test — outbound texting works.";

      try {
        const result = await sendViaTextbelt({to, body: message});
        if (result.success) {
          // Log as a 'test' send so a reply routes to the test stack, not the
          // prayer-request flow.
          await recordOutbound(admin.firestore(), {
            to, body: message, textId: result.textId, purpose: "test",
          });
        }
        log(`smsSendTest: to=${to} success=${result.success} ` +
          `textId=${result.textId} quotaRemaining=${result.quotaRemaining}.`);
        return result;
      } catch (err) {
        log(`smsSendTest: Textbelt request failed: ${err.message}`);
        throw new HttpsError(
            "unavailable", "Could not reach Textbelt to send the test.");
      }
    },
);

/**
 * Public webhook Textbelt POSTs to when someone replies to a text we sent. The
 * reply's textId is looked up in the outbound log: a 'prayer_request' reply
 * fills that Sunday's Prayer Request (and is thanked); anything else (a test
 * send, or an unrecognized id) lands in the sms_test_replies stack the Admin
 * Dashboard shows. Always returns 200 (besides auth) so Textbelt does
 * not retry.
 *
 * Forged POSTs are rejected by verifying Textbelt's HMAC-SHA256 signature
 * over the raw body using the API key as the secret, so only Textbelt can
 * write here.
 */
exports.smsInbound = onRequest(
    {cors: false, region: "us-central1", secrets: [TEXTBELT_KEY]},
    async (req, res) => {
      const ok = verifyTextbeltSignature({
        apiKey: TEXTBELT_KEY.value(),
        timestamp: req.get("X-textbelt-timestamp"),
        signature: req.get("X-textbelt-signature"),
        rawBody: req.rawBody ? req.rawBody.toString("utf8") : "",
        nowMs: Date.now(),
      });
      if (!ok) {
        log("smsInbound: rejected POST with missing/invalid signature.");
        res.status(401).send("unauthorized");
        return;
      }

      const reply = parseInboundReply(req.body);
      if (!reply) {
        res.status(200).send("ignored");
        return;
      }

      const db = admin.firestore();
      try {
        // Resolve what this reply was a reply to.
        const originSnap = await db.collection(NOTIFICATIONS_COLLECTION)
            .where("textId", "==", reply.textId)
            .where("direction", "==", "outbound")
            .limit(1)
            .get();
        const origin = originSnap.empty ? null : originSnap.docs[0].data();

        if (origin && origin.purpose === "prayer_request" &&
            origin.personId && origin.serviceDate) {
          await applyPrayerRequestReply(db, {
            personId: origin.personId,
            serviceDate: origin.serviceDate,
            replyText: reply.text,
          });
          log(`smsInbound: prayer reply from ${reply.fromNumber} → ` +
            `person ${origin.personId} (service ${origin.serviceDate}).`);
        } else {
          // Test send or unrecognized — keep it in the admin test stack.
          await db.collection(SMS_REPLIES_COLLECTION).add({
            ...reply,
            receivedAt: admin.firestore.FieldValue.serverTimestamp(),
          });
          log(`smsInbound: stored test/unmatched reply from ` +
            `${reply.fromNumber} (textId=${reply.textId}).`);
        }
        res.status(200).send("ok");
      } catch (err) {
        log(`smsInbound: failed to handle reply: ${err.message}`);
        res.status(200).send("error-logged");
      }
    },
);

/**
 * Applies a pastoral-prayer subject's texted reply. The newest reply
 * replaces a form answer or an earlier reply and updates the generated
 * Shepherding Note in place. An elder-typed request is left alone. The
 * thank-you goes out whenever the reply is stored, including a replacement.
 * No date cutoff.
 * @param {Object} db Firestore instance.
 * @param {Object} args personId, serviceDate, and replyText.
 * @return {Promise<void>}
 */
async function applyPrayerRequestReply(db, {personId, serviceDate, replyText}) {
  const text = (replyText || "").trim();
  if (!serviceDate || !text) return;

  const applied = await prWrites.applyReply(db, {
    personId, serviceDate, replyText: text,
    now: admin.firestore.FieldValue.serverTimestamp(),
  });
  if (!applied.filled) return;

  const personSnap = await db.collection("people").doc(personId).get();
  const personName = personSnap.exists ? (personSnap.data().name || "") : "";

  // Thank the subject. Best-effort: a failed thank-you must not fail the reply.
  try {
    const phone = personSnap.exists && personSnap.data().contact &&
      personSnap.data().contact.phone;
    const to = toE164US(phone);
    if (to) {
      const {templates} = await loadPrayerConfig(db);
      const subject = await subjectWording(db, serviceDate, personId);
      if (subject && subject.response) {
        templates.thankyou = subject.response;
      }
      const body = pr.renderPrayerRequestMessage(
          "thankyou", pr.firstNameOf(personName), templates);
      const result = await sendViaTextbelt({to, body, withReplyWebhook: false});
      if (result.success) {
        await recordOutbound(db, {
          to, body, textId: result.textId,
          purpose: "prayer_request_thankyou", personId, serviceDate,
        });
      }
    }
  } catch (e) {
    log(`Thank-you send failed for ${personId}: ${e.message}`);
  }
  log(`Filled prayer request for ${personId} (service ${serviceDate}).`);
}

/**
 * Loads a subject's person record and that Sunday's prayer-request state.
 * @param {Object} db Firestore instance.
 * @param {string} personId
 * @param {string} serviceDate
 * @return {Promise<Object>} personSnap, reqSnap, and reqRef.
 */
async function loadSubjectState(db, personId, serviceDate) {
  const reqRef = db.collection("people").doc(personId)
      .collection("prayer_requests").doc(serviceDate);
  const personRef = db.collection("people").doc(personId);
  const [personSnap, reqSnap] = await Promise.all([
    personRef.get(), reqRef.get(),
  ]);
  return {personSnap, reqSnap, reqRef};
}

/**
 * Sends a resolved prayer-request ask (initial or reminder) through the
 * send path, and records the send-state on the request when it was accepted.
 * The path picks the route. A reminder escalates to the other one.
 * @param {Object} db Firestore instance.
 * @param {Object} args serviceDate, personId, kind, snaps, manual, url.
 * @return {Promise<Object>} success, kind, and any text id.
 */
async function dispatchPrayerAsk(db, args) {
  const {serviceDate, personId, kind, personSnap, reqRef} = args;
  const intent = pr.prayerNotifyRequest(kind);
  if (!intent) return {success: false, error: "Nothing to send."};

  const cfg = await loadPrayerConfig(db);
  const includeLinkInSms = typeof args.includeAnswerLinkInSms === "boolean" ?
    args.includeAnswerLinkInSms : cfg.includeAnswerLinkInSms;
  const includeReplyWebhook = typeof args.includeReplyWebhookInSms ===
      "boolean" ?
    args.includeReplyWebhookInSms : cfg.includeReplyWebhookInSms;

  const minted = await answerDoor.mintAnswerLink(db, {
    purpose: "prayer_request",
    personId,
    thing: serviceDate,
    now: new Date(),
  });

  const result = await tell(db, {
    personId,
    purpose: intent.purpose,
    wording: intent.wording,
    escalate: intent.escalate,
    manual: !!args.manual,
    serviceDate,
    previousChannel: args.previousChannel || null,
    url: includeLinkInSms ? minted.url : null,
    values: {name: pr.firstNameOf(personSnap.data().name)},
    expectReply: includeReplyWebhook,
    message: pr.messageWithLink(args.message, includeLinkInSms),
  });
  if (!result.accepted) {
    const detail = result.providerError ?
      String(result.providerError) : "";
    return {
      success: false,
      unreachable: !!result.unreachable,
      providerError: detail || null,
      error: result.unreachable ?
        "This person cannot be reached — no phone number and no app." :
        (detail || "Send failed."),
    };
  }

  if (result.channel === "text" && result.textId) {
    await recordOutbound(db, {
      to: result.to || toE164US(personSnap.data().contact &&
          personSnap.data().contact.phone),
      body: result.textBody || "",
      textId: result.textId,
      purpose: "prayer_request",
      personId,
      serviceDate,
    });
  }

  const today = pr.churchDateParts(new Date()).date;
  const sentChannel = result.channel === "push" || result.channel === "text" ?
    result.channel : null;
  const update = {serviceDate, sentChannel};
  if (Number.isFinite(args.day)) {
    const sentDays = Array.isArray(args.sentDays) ?
      args.sentDays.slice() : [];
    if (sentDays.indexOf(args.day) === -1) sentDays.push(args.day);
    update.sentDays = sentDays;
  }
  if (kind === "initial") update.initialSentDate = today;
  else {
    update.reminderSent = true;
    update.reminderSentDate = today;
  }
  await reqRef.set(update, {merge: true});
  return {
    success: true,
    kind,
    textId: result.textId || null,
    quotaRemaining: result.quotaRemaining == null ?
      null : result.quotaRemaining,
  };
}

/**
 * Evaluates one pastoral-prayer subject for the scheduler and sends the
 * initial or reminder when due.
 * @param {Object} db Firestore instance.
 * @param {Object} args serviceDate, personId, today, localHour, templates.
 * @return {Promise<void>}
 */
async function processPrayerSubject(db, args) {
  const {serviceDate, personId, today, localHour} = args;
  const {personSnap, reqSnap, reqRef} =
      await loadSubjectState(db, personId, serviceDate);
  if (!personSnap.exists) return;

  const person = personSnap.data();
  const req = reqSnap.exists ? reqSnap.data() : {};
  const to = toE164US(person.contact && person.contact.phone);
  const tokens = await loadDeviceTokens(db, person.userId);

  const plan = pr.prayerAskPlan({
    daysUntilService: pr.daysUntil(serviceDate, today),
    localHour,
    hasPhone: !!to,
    hasDeviceToken: tokens.length > 0,
    requestFilled: !!(req.prayerRequest || "").trim(),
    initialSentDate: req.initialSentDate || null,
    reminderSent: !!req.reminderSent,
    reminderSentDate: req.reminderSentDate || null,
    lastSendAttemptDate: req.lastSendAttemptDate || null,
    sentDays: req.sentDays || [],
    today,
    noticeDays: args.noticeDays,
    noticeList: args.noticeList,
    reminderDays: pr.reminderDaysFor(args.noticeDays),
  });
  if (plan.action === "none") return;

  const result = await dispatchPrayerAsk(db, {
    serviceDate, personId, kind: plan.action, day: plan.day,
    personSnap, reqRef,
    previousChannel: req.sentChannel || null,
    sentDays: req.sentDays || [],
    message: args.message || "",
  });
  if (!result.success) {
    log(`Prayer-request ${plan.action} send failed for ${personId}: ` +
        `${result.error}`);
    if (!args.manual) {
      await reqRef.set(
          {serviceDate, lastSendAttemptDate: today}, {merge: true});
    }
  } else {
    log(`Sent prayer-request ${plan.action} to ${personId} ` +
        `(service ${serviceDate}).`);
  }
}

/**
 * Who a Sunday asks, and whether its order has turned asking on.
 * A failed order read asks nobody until the catalog can be read again.
 * @param {Object} db Firestore instance.
 * @param {Object} service the service document
 * @param {Object} liturgy
 * @param {Object|false|null} catalog loaded orders, false after a failed
 *   read, or null to load them here
 * @return {Promise<{subjects: Array, notifies: boolean}>}
 */
async function prayerPlanForService(db, service, liturgy, catalog) {
  if (catalog === false) {
    return pr.prayerNoticePlan({liturgy, elements: []});
  }
  let orders = catalog;
  if (!orders) {
    try {
      orders = await liturgyCatalog.loadLiturgyCatalog(db);
    } catch (err) {
      log("Liturgy orders could not be read; no prayer subjects until " +
          "they can. " + err);
      return pr.prayerNoticePlan({liturgy, elements: []});
    }
  }
  const order = LiturgyOrders.orderFor(service || {}, orders);
  return pr.prayerNoticePlan({liturgy, elements: order.elements});
}

/**
 * The prayer's message and response for one person on a Sunday.
 * Blank when the order cannot be read.
 * @param {Object} db Firestore instance.
 * @param {string} serviceDate
 * @param {string} personId
 * @return {Promise<?Object>}
 */
async function subjectWording(db, serviceDate, personId) {
  try {
    const svcSnap = await db.collection("services").doc(serviceDate).get();
    const service = svcSnap.exists ? (svcSnap.data() || {}) : {};
    const plan = await prayerPlanForService(
        db, service, service.liturgy || {}, null);
    return (plan.subjects || []).find((s) => s.id === personId) || null;
  } catch (err) {
    log("Prayer wording could not be read. " + err);
    return null;
  }
}

/**
 * Hourly sender for told event announcements (MS-623). Each due person goes
 * through the one send path, which picks push or text.
 */
exports.sendEventAnnouncementTells = onSchedule(
    {
      schedule: "every 60 minutes",
      timeZone: pr.CHURCH_TIMEZONE,
      region: "us-central1",
      secrets: [TEXTBELT_KEY],
    },
    async () => {
      const db = admin.firestore();
      const deps = eventTellFs.buildDeps(db, notify.tellPerson);
      deps.notifierDeps = notifierDeps(db);
      const result = await eventTell.runEventTellTick(deps);
      if (result.ran && result.sent) {
        log(`sendEventAnnouncementTells: sent ${result.sent} notification(s).`);
      }
    },
);

/**
 * What texting a Trade invitee needs (MS-249). The send goes through the one
 * send path, which picks a text for somebody with no account.
 * @param {FirebaseFirestore.Firestore} db
 * @return {*}
 */
function inviteDeps(db) {
  return buildInviteDeps(db, {
    churchNow: () => pr.churchDateParts(new Date()),
    now: () => admin.firestore.Timestamp.now(),
    log: log,
    tellPerson: notify.tellPerson,
    notifierDeps: notifierDeps(db),
    deleteField: () => admin.firestore.FieldValue.delete(),
    mintLink: async (args) => {
      const minted = await answerDoor.mintAnswerLink(db, {
        purpose: invitationPurpose,
        personId: args.personId,
        thing: args.tradeId,
        endDate: args.endDate,
        now: new Date(),
      });
      return minted.url;
    },
  });
}

/**
 * What telling a Trade's parties needs (MS-824).
 * @param {FirebaseFirestore.Firestore} db
 * @return {*}
 */
function tellDeps(db) {
  return buildTellDeps(db, {
    churchNow: () => pr.churchDateParts(new Date()),
    now: () => admin.firestore.Timestamp.now(),
    origin: SITE_ORIGIN,
    log: log,
    tellPerson: notify.tellPerson,
    notifierDeps: notifierDeps(db),
  });
}

/**
 * Tell a Trade's parties what a write owes them (MS-824): the invitee when
 * invited, the holder when an offer waits, and whoever did not end it when
 * it ends. Only people with a Linked User; the send path picks push or
 * text, and keeps the church's hours.
 */
exports.tellTradeParties = onDocumentWritten(
    {
      document: "trades/{tradeId}",
      region: "us-central1",
      secrets: [TEXTBELT_KEY],
    },
    async (event) => {
      const data = event.data;
      const before = data && data.before && data.before.exists ?
        data.before.data() : null;
      const after = data && data.after && data.after.exists ?
        data.after.data() : null;
      await tellParties(tellDeps(admin.firestore()), {
        tradeId: event.params.tradeId,
        before: before,
        after: after,
      });
    },
);

/**
 * Hourly sweep for Trade messages held overnight (MS-824). Sends each once
 * the church's hours open, if the Trade has not moved since.
 */
exports.sendHeldTradeTells = onSchedule(
    {
      schedule: "every 60 minutes",
      timeZone: pr.CHURCH_TIMEZONE,
      region: "us-central1",
      secrets: [TEXTBELT_KEY],
    },
    async () => {
      const sent = await sweepHeldTells(tellDeps(admin.firestore()));
      if (sent) log(`sendHeldTradeTells: told ${sent} person(s).`);
    },
);

/**
 * Hourly sweep for Trade invitation texts held overnight (MS-249). Sends
 * each once the church's 8am-8pm window opens, if the Trade is still
 * waiting on that person and its date has not passed.
 */
exports.sendHeldTradeInvitations = onSchedule(
    {
      schedule: "every 60 minutes",
      timeZone: pr.CHURCH_TIMEZONE,
      region: "us-central1",
      secrets: [TEXTBELT_KEY],
    },
    async () => {
      const sent = await sweepHeldInvitations(inviteDeps(admin.firestore()));
      if (sent) log(`sendHeldTradeInvitations: texted ${sent} invitee(s).`);
    },
);

/**
 * Hourly assignment texts (MS-248, reworked): a nudge every other day from
 * 6 days out to somebody who has not confirmed or been covered, and a
 * reminder the morning before to somebody who has confirmed. Off until an
 * admin turns `nudgeEnabled` on. The rules live in
 * assignment-nudge.js; every send goes through the one send path, which
 * keeps the church's 8am–8pm window.
 */
exports.sendAssignmentNudges = onSchedule(
    {
      schedule: "every 60 minutes",
      timeZone: pr.CHURCH_TIMEZONE,
      region: "us-central1",
      secrets: [TEXTBELT_KEY],
    },
    async () => {
      const db = admin.firestore();
      const deps = buildNudgeDeps(db, {
        configDoc: PRAYER_CONFIG_DOC,
        today: () => pr.churchDateParts(new Date()).date,
        origin: SITE_ORIGIN,
        tellPerson: notify.tellPerson,
        notifierDeps: notifierDeps(db),
        log: log,
        serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp(),
      });
      const result = await runNudgeTick(deps);
      if (result.ran && result.sent) {
        log(`sendAssignmentNudges: sent ${result.sent} message(s).`);
      }
      // "You have been assigned" texts held overnight go out with the
      // first run inside the church's hours.
      const held = await sweepHeldNotices(db, assignedDeps(db));
      if (held) log(`sendAssignmentNudges: sent ${held} held text(s).`);
    },
);

/**
 * Hourly scheduled sender for pastoral-prayer Prayer Request texts.
 * A prayer on the Liturgy Order tells its people the number of days that
 * prayer sets, even when the older admin switch is off. A Sunday whose
 * order has no such prayer still follows the automatic-sending switch.
 */
exports.sendPrayerRequestTexts = onSchedule(
    {
      schedule: "every 60 minutes",
      timeZone: pr.CHURCH_TIMEZONE,
      region: "us-central1",
      secrets: [TEXTBELT_KEY],
    },
    async () => {
      const db = admin.firestore();
      if (!TEXTBELT_KEY.value()) {
        log("sendPrayerRequestTexts: TEXTBELT_KEY is not configured; " +
            "skipping this tick.");
        return;
      }
      const {templates, autoSendEnabled} = await loadPrayerConfig(db);

      const {date: today, hour: localHour} = pr.churchDateParts(new Date());
      if (localHour < pr.WINDOW_OPEN_HOUR ||
          localHour >= pr.WINDOW_CLOSE_HOUR) {
        return;
      }

      const snap = await db.collection("services")
          .where(admin.firestore.FieldPath.documentId(), ">=", today)
          .get();

      let catalog = null;
      try {
        catalog = await liturgyCatalog.loadLiturgyCatalog(db);
      } catch (err) {
        log("sendPrayerRequestTexts: liturgy orders could not be read. " + err);
        catalog = false;
      }

      for (const doc of snap.docs) {
        const serviceDate = doc.id;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) continue;
        const service = doc.data() || {};
        const liturgy = service.liturgy || {};
        const plan = await prayerPlanForService(db, service, liturgy, catalog);
        if (!plan.notifies && !autoSendEnabled) continue;
        const horizon = plan.subjects.reduce(
            (max, subject) => Math.max(max, subject.noticeDays || 0), 0);
        if (pr.daysUntil(serviceDate, today) > horizon) continue;

        for (const subject of plan.subjects) {
          if (!(subject.noticeDays > 0)) continue;
          await processPrayerSubject(db, {
            serviceDate,
            personId: subject.id,
            today,
            localHour,
            templates,
            noticeDays: subject.noticeDays,
            noticeList: subject.noticeList,
            message: subject.message || "",
          });
        }
      }
    },
);

/**
 * Turns plans into history: once an Event's date has passed, every Confirmed
 * assignment on it becomes an Involvement record (MS-151, ADR-0018 §1).
 *
 * An Assignment is the plan and is mutable. An Involvement is the fact that
 * somebody served. Before this, assigning wrote a serve record immediately —
 * including for a Sunday six weeks away — so the serve log already counted
 * serving that had not happened.
 *
 *   Confirmed → written.
 *   Declined  → never, ever.
 *   Pending   → not written, and NOT discarded: it stays an open
 *               question on the past Event for an editor to answer. An
 *               unanswered question stays unanswered permanently and
 *               never counts as serving.
 *
 * Idempotent by construction — the Involvement id is derived from the
 * occurrence, the Role, the slot and the person, so a second run
 * overwrites the same document instead of writing a duplicate.
 *
 * Runs daily, just after midnight church-local, so "the date has passed" is
 * evaluated where the church is rather than where the server is.
 */
exports.convertConfirmedAssignments = onSchedule(
    {
      schedule: "every day 00:30",
      timeZone: ac.CHURCH_TIMEZONE,
      region: "us-central1",
    },
    async () => {
      const db = admin.firestore();
      const {today, from, to} = ac.conversionWindow(new Date());

      // Strictly past dates only. An Event happening TODAY has not
      // happened yet, and converting it would be the very bug this job
      // exists to fix.
      const snap = await db.collection("event_occurrences")
          .where("date", ">=", from)
          .where("date", "<=", to)
          .get();

      let written = 0;
      let open = 0;

      for (const doc of snap.docs) {
        const occurrence = Object.assign({id: doc.id}, doc.data());
        if (!ac.hasPassed(occurrence.date, today)) continue;

        // The roster lives in a subcollection, not on the document — Firestore
        // cannot hide a field from a reader, so that is where the assignments
        // are. The admin SDK reads it regardless of the rules.
        const roster = await doc.ref.collection("roster").get();
        if (roster.empty) continue;

        occurrence.assignments = roster.docs.map((r) => r.data());
        const {serves, questions} = ac.conversion(occurrence);
        open += questions.length;
        if (!serves.length) continue;

        const batch = db.batch();
        serves.forEach((record) => {
          const ref = db.collection("people").doc(record.personId)
              .collection("involvement").doc(record.involvementId);
          batch.set(ref, {
            serviceDate: record.serviceDate,
            type: record.type,
            seriesId: record.seriesId,
            metadata: record.metadata || null,
            convertedAt: admin.firestore.FieldValue.serverTimestamp(),
          }, {merge: true});
        });
        await batch.commit();
        written += serves.length;
      }

      log(`convertConfirmedAssignments: wrote ${written} serve record(s); ` +
          `${open} assignment(s) left as open questions.`);
    },
);

/**
 * The same job for a Sunday's LITURGICAL Roles (MS-160, ADR-0018 §1–2).
 *
 * Kept separate from convertConfirmedAssignments deliberately. Liturgy is not
 * Assignments — it is denormalised fields on `services/{date}` that the printed
 * booklet reads — so it is read differently, it converts unconditionally (there
 * is no state to confirm; being on the booklet is the commitment), and it
 * raises no open questions. Folding it into the other job would mean one
 * function whose name is true of half of what it does, and a failure in either
 * half stopping the other.
 *
 * Only Services carrying `involvementDeferred` are converted. Every Sunday
 * saved before this shipped already has its records, written the old way under
 * an auto-generated id — converting those again would add a second record
 * beside each one rather than overwrite it. The flag is the Service saying its
 * records are still owed, and it is cleared in the same write that pays them.
 */
exports.convertServiceInvolvement = onSchedule(
    {
      schedule: "every day 00:30",
      timeZone: ac.CHURCH_TIMEZONE,
      region: "us-central1",
    },
    async () => {
      const db = admin.firestore();
      const today = ac.churchToday(new Date());

      const snap = await db.collection("services")
          .where(si.DEFERRED_FLAG, "==", true)
          .get();

      // The document id IS the date. A Sunday still ahead keeps its flag and
      // is picked up on the night it finally passes. One Sunday that fails is
      // logged and left flagged; the rest still convert (MS-815).
      const {written, converted, failed} = await siRun.payAll(
          db, snap.docs, today, admin.firestore.FieldValue, log);
      if (failed.length) {
        log(`convertServiceInvolvement: ${failed.length} Service(s) failed ` +
            "and stay flagged for tomorrow.");
      }

      log(`convertServiceInvolvement: wrote ${written} serve record(s) ` +
          `across ${converted} Service(s).`);
    },
);

/**
 * Which linked Users have a live device token. Editors use this to derive
 * "cannot be reached" without reading another person's token. Returns ids
 * only.
 */
exports.notificationReachability = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      const db = admin.firestore();
      await assertWritesAsEditor(db, request.auth);
      const uids = await listTokenOwnerUids(db);
      return {uids};
    },
);

/**
 * Manual "Send Prayer Request Now" — the Service Builder button.
 * canDecide-gated (MS-594): elders, super admins, and a Pastoral
 * Assistant. Bypasses the timing/quiet-hours guards (a human is choosing
 * to send now) but keeps the reachability and already-filled guards.
 * Sends initial then reminder, re-sending the reminder on repeat calls.
 * The send path picks push or text. The Answer link is minted here, the
 * same as the scheduler (MS-247 / MS-513).
 */
exports.sendPrayerRequestNow = onCall(
    {cors: true, region: "us-central1", secrets: [TEXTBELT_KEY]},
    async (request) => {
      const db = admin.firestore();
      await assertCanDecide(db, request.auth);

      const serviceDate = request.data && request.data.serviceDate;
      const personId = request.data && request.data.personId;
      if (!serviceDate || !personId) {
        throw new HttpsError("invalid-argument",
            "serviceDate and personId are required.");
      }

      const {personSnap, reqSnap, reqRef} =
          await loadSubjectState(db, personId, serviceDate);
      if (!personSnap.exists) {
        throw new HttpsError("not-found", "That person was not found.");
      }
      const person = personSnap.data();
      const req = reqSnap.exists ? reqSnap.data() : {};
      const to = toE164US(person.contact && person.contact.phone);
      const tokens = await loadDeviceTokens(db, person.userId);
      const filled = !!(req.prayerRequest || "").trim();

      const kind = pr.manualPrayerRequestKind({
        hasPhone: !!to,
        hasDeviceToken: tokens.length > 0,
        requestFilled: filled,
        initialSentDate: req.initialSentDate || null,
        reminderSent: !!req.reminderSent,
      });
      if (kind === "none") {
        throw new HttpsError("failed-precondition", filled ?
          "This prayer request is already filled." :
          "This person cannot be reached — no phone number and no app.");
      }

      const subject = await subjectWording(db, serviceDate, personId);
      const result = await dispatchPrayerAsk(db, {
        serviceDate,
        personId,
        kind,
        personSnap,
        reqRef,
        manual: true,
        previousChannel: req.sentChannel || null,
        message: subject && subject.message || "",
      });
      if (!result.success) {
        throw new HttpsError(
            result.unreachable ? "failed-precondition" : "unavailable",
            result.error || "Send failed.");
      }
      log(`Manual prayer-request ${kind} sent to ${personId} ` +
          `(${serviceDate}).`);
      return {success: true, kind, textId: result.textId,
        quotaRemaining: result.quotaRemaining};
    },
);

/**
 * Elder digest. When every designated pastoral-prayer subject for a service has
 * a filled Prayer Request — and the fill that completed the set came by text
 * reply — text everyone with the "Elder" tag a summary (who, the date, each
 * request). A set completed manually (an elder already in the system) sends
 * nothing. Fires at most once per service via a deterministic marker doc.
 *
 * This trigger catches both fill paths because both write the same
 * prayer_requests doc — the texted reply (applyPrayerRequestReply) and the
 * manual save (the Service Builder client). It is independent of the automatic-
 * send kill switch, which governs only the outbound request texts.
 */
exports.notifyEldersOnPrayerComplete = onDocumentWritten(
    {
      document: "people/{personId}/prayer_requests/{serviceDate}",
      region: "us-central1",
      secrets: [TEXTBELT_KEY],
    },
    async (event) => {
      const after = event.data && event.data.after && event.data.after.exists ?
        event.data.after.data() : null;
      if (!after) return; // Deleted — nothing to do.
      // Only a fill (non-empty request) can complete the set.
      if (!(after.prayerRequest || "").trim()) return;

      const {personId, serviceDate} = event.params;
      const before = event.data.before && event.data.before.exists ?
        event.data.before.data() : null;
      const db = admin.firestore();

      // Designated subjects for this service, grouped by the prayer that
      // opted into Elder Digest (or the older male/female pair).
      const svcSnap = await db.collection("services").doc(serviceDate).get();
      if (!svcSnap.exists) return;
      const service = svcSnap.data() || {};
      const liturgy = service.liturgy || {};
      let catalog = null;
      try {
        catalog = await liturgyCatalog.loadLiturgyCatalog(db);
      } catch (err) {
        log("Elder digest: liturgy orders could not be read. " + err);
        catalog = false;
      }
      let elements = [];
      if (catalog && catalog !== false) {
        elements = LiturgyOrders.orderFor(service, catalog).elements || [];
      }
      const groups = pr.elderDigestGroups({liturgy, elements});
      const touched = groups.filter((g) =>
        g.subjects.some((s) => s.id === personId));
      if (!touched.length) return;

      const {templates} = await loadPrayerConfig(db);

      // Recipients: everyone with the "Elder" tag and a phone, deduped.
      const eldersSnap = await db.collection("people")
          .where("tags", "array-contains", "Elder").get();
      const seen = new Set();
      const recipients = [];
      for (const doc of eldersSnap.docs) {
        const to = toE164US(doc.data().contact && doc.data().contact.phone);
        if (!to || seen.has(to)) continue;
        seen.add(to);
        recipients.push({personId: doc.id, to});
      }

      for (const group of touched) {
        const subjects = group.subjects;
        const reqSnaps = await Promise.all(subjects.map((s) =>
          db.collection("people").doc(s.id)
              .collection("prayer_requests").doc(serviceDate).get()));
        const filledText = (i) => {
          if (subjects[i].id === personId) {
            return (after.prayerRequest || "").trim();
          }
          const snap = reqSnaps[i];
          return ((snap.exists && snap.data().prayerRequest) || "").trim();
        };

        const subjectStates = subjects.map((s, i) => (
          {filled: !!filledText(i)}
        ));
        const wasCompleteBefore = subjects.every((s, i) =>
          s.id === personId ?
            !!(before && (before.prayerRequest || "").trim()) :
            !!filledText(i));

        if (!pr.elderDigestDecision({
          subjectStates,
          changedSource: after.prayerRequestSource || null,
          wasCompleteBefore,
        })) {
          continue;
        }

        // Idempotency lock per prayer (or the legacy pair).
        const markerRef = db.collection(NOTIFICATIONS_COLLECTION)
            .doc(`elder_digest_${serviceDate}_${group.id}`);
        try {
          await markerRef.create({
            direction: "outbound",
            channel: "text",
            purpose: "elder_digest",
            serviceDate,
            prayerElementId: group.id,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
          });
        } catch (e) {
          log(`Elder digest already handled for ${serviceDate} ` +
              `(${group.id}); skipping.`);
          continue;
        }

        if (recipients.length === 0) {
          log(`Elder digest ${serviceDate}: no Elder-tagged recipients ` +
              `with a phone.`);
          continue;
        }

        const subjectLines = subjects.map((s, i) => ({
          name: s.name || "", request: filledText(i),
        }));
        const body = pr.renderElderDigest(templates.elderDigest, {
          serviceDate, subjects: subjectLines,
        });

        for (const r of recipients) {
          try {
            const result = await sendViaTextbelt({
              to: r.to, body, withReplyWebhook: false,
            });
            if (result.success) {
              await recordOutbound(db, {
                to: r.to, body, textId: result.textId,
                purpose: "elder_digest", personId: r.personId, serviceDate,
              });
            } else {
              log(`Elder digest send failed for ${r.to}: ${result.error}`);
            }
          } catch (e) {
            log(`Elder digest send error for ${r.to}: ${e.message}`);
          }
        }
      }
      log(`Elder digest sent for ${serviceDate} to ` +
          `${recipients.length} elder(s).`);
    },
);


/**
 * Caller address for the unknown-token throttle. Hashed before storage.
 * @param {Object} request callable request
 * @return {string}
 */
function callerAddressOf(request) {
  const raw = request && request.rawRequest;
  if (!raw) return "";
  const headers = raw.headers || {};
  const forwarded = headers["x-forwarded-for"] || headers["X-Forwarded-For"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return typeof raw.ip === "string" ? raw.ip : "";
}

/**
 * The one door an Answer link is opened and answered through (MS-247,
 * ADR-0067). Same v2 onCall shape as publicForm. App Check is not required.
 *
 * Person and thing come off the link document. A Linked User may call
 * with no token for their own open items.
 */
exports.answerLink = onCall(
    {cors: true, region: "us-central1", enforceAppCheck: false,
      invoker: "public"},
    async (request) => {
      const db = admin.firestore();
      const data = request.data || {};
      let personId = null;
      if (request.auth) {
        personId = (await linkedPerson.callerOf(db, request.auth.uid))
            .personId;
      }
      return answerDoor.handleAnswerLink(db, {
        op: data.op,
        token: data.token,
        answer: data.answer,
        thing: data.thing,
        now: new Date(),
        callerAddress: callerAddressOf(request),
        personId,
      });
    },
);

/**
 * The one door a form is opened and answered through (MS-360, ADR-0051).
 *
 * ⚠ THIS IS THE ONLY WAY IN, AND THAT IS DELIBERATE. `firestore.rules` grants
 * a signed-out caller nothing at all on `forms`, `form_responses` or
 * `form_ledger` — the public path is not a hole in that file. Marking public
 * forms world-readable there would have been the obvious build and is the exact
 * shape of MS-197 (the directory shipped open because a rule said
 * `request.auth != null` where `isSignedIn()` was meant), and it would make
 * every public form enumerable besides.
 *
 * ⚠ ONE CALLABLE, TWO OPERATIONS, ON PURPOSE. Fetching the questions and
 * submitting the answers are the same security boundary asked twice. Split into
 * two exports they become two places to configure App Check, two places to rate
 * limit, and two places for "is this form open" to drift apart — and the pair
 * that drifted would be *may I read this* against *may I write this*.
 *
 * ⚠ EVERY REFUSAL RETURNS 200 WITH `{ok: false}`. Throwing would let a caller
 * tell a missing form from an unpublished one from a members-only one by status
 * code alone, which turns a 128-bit id into something worth guessing at. A
 * refusal is data here, and the shapes are uniform.
 *
 * ⚠ App Check is MONITORED by default, not platform-enforced. The stale
 * line here used to say ENFORCED while `enforceAppCheck: false` — that lie
 * is why MS-508 exists as much as the open door does. Mode is
 * PUBLIC_FORM_APP_CHECK_MODE (off | monitor | enforce). Platform
 * `enforceAppCheck` stays false so monitor can log missing tokens instead of
 * 401-ing before the handler. Enforce is in-process (app-check-door.js) and
 * is flipped via the param, Atlas-escalated — see
 * docs/ops/ms-508-app-check-break-glass.md. MS-364's rate limit is
 * complementary, not a replacement.
 *
 * Every judgement is in forms-public.js and forms-core.js, both pure and tested
 * without an emulator. This reads, asks, and writes.
 */
// Deleting a Form Template, and the answers it gathered (MS-406).
//
// ⚠ WHY THIS IS NOT A BATCH IN THE BROWSER. It was, and it could not work:
// `form_responses` is `allow write: if false` for every client, because answers
// are written server-side where the validation lives — and delete is a write.
// So the page asked "delete this form and all 14 answers it has gathered?", was
// told yes, and then failed. A form that had ever been answered could not be
// deleted at all.
//
// It also clears the ballot ledger, which no client may even read (ADR-0052).
// A stale ledger row was harmless, but a door that can tidy it is better than
// one that cannot.
exports.deleteFormTemplate = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      const db = admin.firestore();
      const {formId} = request.data || {};
      if (typeof formId !== "string" || !FormsCore.looksLikeFormId(formId)) {
        return {ok: false, message: "There is no form here."};
      }
      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Sign in first.");
      }

      const userSnap = await db.collection("users").doc(request.auth.uid).get();
      const user = userSnap.exists ? userSnap.data() : {};
      if (!Access.readsAsEditor(user)) {
        return {ok: false, message: "Only an editor can delete a form."};
      }

      const formRef = db.collection("forms").doc(formId);
      const formSnap = await formRef.get();
      if (!formSnap.exists) {
        return {ok: false, message: "There is no form here."};
      }
      const form = formSnap.data();

      // A form shut to elders is deleted by an elder and nobody else (MS-404).
      // The rules say so for the record; this door has to say so too, because
      // it writes past them.
      if (FormsCore.isElderOnly(form) && !Access.readsAsElder(user)) {
        return {ok: false, message: "There is no form here."};
      }

      // In pages, so a form with thousands of answers does not try to become
      // one batch. Deleting a response fires cleanUpFormUploads, which takes
      // the bytes that came with it.
      let answers = 0;
      for (;;) {
        const page = await db.collection("form_responses")
            .where("formId", "==", formId).limit(300).get();
        if (page.empty) break;
        const batch = db.batch();
        page.forEach((doc) => batch.delete(doc.ref));
        await batch.commit();
        answers += page.size;
        if (page.size < 300) break;
      }

      // The ledger is keyed `{formId}_{personId}`, so its rows are found by
      // prefix rather than by a field.
      const ledger = await db.collection("form_ledger")
          .orderBy(admin.firestore.FieldPath.documentId())
          .startAt(`${formId}_`).endAt(`${formId}_`).get();
      if (!ledger.empty) {
        const batch = db.batch();
        ledger.forEach((doc) => batch.delete(doc.ref));
        await batch.commit();
      }

      await formRef.delete();
      log(`deleteFormTemplate: ${formId} and ${answers} answer(s)`);
      return {ok: true, answers: answers};
    },
);

exports.publicForm = onCall(
    // ⚠ PLATFORM enforceAppCheck STAYS FALSE, ON PURPOSE. Firebase's option
    // rejects before this handler, which makes monitor impossible and made
    // the last enforce flip a multi-day outage. The answering page still
    // collects tokens whenever `mode` in public/app-check-config.js is
    // monitor or enforce (test/app-check-agreement.test.js). The door
    // itself is app-check-door.js, keyed on PUBLIC_FORM_APP_CHECK_MODE.
    {cors: true, region: "us-central1", enforceAppCheck: false,
      invoker: "public"},
    async (request) => {
      const db = admin.firestore();
      // `files` is question id → {name, contentType, size, dataBase64}. It
      // arrives with the submission rather than through a second call, so a
      // file and the answer it belongs to are accepted or refused together.
      const {op, formId, answers, files} = request.data || {};

      // App Check (MS-508). Runs before the form is read so a bare caller
      // under enforce never learns whether an id exists. Monitor logs and
      // continues. Off is silent.
      const appCheck = appCheckDoor.verdict(
          PUBLIC_FORM_APP_CHECK_MODE.value(), request.app);
      if (appCheck.log) {
        log("publicForm app-check", appCheckDoor.metricPayload(appCheck, {
          op: typeof op === "string" ? op : null,
          formId: typeof formId === "string" ? formId : null,
        }));
      }
      if (appCheck.reject) {
        throw new HttpsError(
            "unauthenticated",
            "This request did not come from Mosaic's site or app.");
      }

      // Shape-check the id before it reaches a read. A form's id is 128 bits of
      // base58 and nothing else ever addresses one.
      if (typeof formId !== "string" || !FormsCore.looksLikeFormId(formId)) {
        return {
          ok: false, code: "not-found", message: "There is no form here.",
        };
      }
      if (op !== "fetch" && op !== "submit" && op !== "addPerson") {
        throw new HttpsError("invalid-argument", "Unknown operation.");
      }

      // Who is asking. Signed out is the ordinary case here, not the edge one.
      let rank = null;
      let personId = null;
      if (request.auth) {
        const caller = await linkedPerson.callerOf(db, request.auth.uid);
        rank = AccountLevels.accessRank(caller.user);
        personId = caller.personId;
      }
      const caller = {signedIn: !!request.auth, rank: rank};
      const today = ac.churchToday(new Date());

      const formSnap = await db.collection("forms").doc(formId).get();
      const form = formSnap.exists ? formSnap.data() : null;

      if (op === "fetch") {
        const served = fp.whatToServe(form, caller, today);
        if (!served.ok) return served;

        // A Directory Person picker needs people to offer, and this page has no
        // Firestore to find them with (ADR-0051). So the list comes through
        // this door with the questions, already narrowed by each question's
        // scope — the people a scope excludes are never sent at all, so a
        // tag's membership cannot be read out of the response.
        //
        // Only reached on a form at `member` or above: the model refuses a
        // picker on a public one (MS-388), and whatToServe has already checked
        // the caller against the rung above.
        const wantsPeople = FormsCore.askedQuestions(form)
            .some((/** @type {{type: string}} */ q) => q.type === "person");
        if (wantsPeople) {
          const peopleSnap = await db.collection("people")
              .orderBy("name", "asc").get();
          const directory = peopleSnap.docs.map((doc) =>
            FormsCore.directoryPerson(doc.id, doc.data() || {}));
          served.people = fp.pickerChoices(form, directory);
        }
        // Whether to draw the "add them to the directory" row. The page is
        // told; the addPerson op below is what actually decides.
        served.mayAddPeople = fp.mayAddPeople(form, caller);
        return served;
      }

      // ── addPerson (MS-403) ───────────────────────────────────────────────
      //
      // Somebody typed a name the directory does not hold, and is an editor,
      // so they may add them without leaving the form. This page has no
      // Firestore (ADR-0051), so the write comes through here like everything
      // else it does — and the rank is read from `users` above, never taken
      // from what the page claims about itself.
      if (op === "addPerson") {
        const servable = fp.whatToServe(form, caller, today);
        if (!servable.ok) return servable;
        if (!fp.mayAddPeople(form, caller)) {
          return {
            ok: false,
            code: "permission-denied",
            message: "Only an editor can add somebody to the directory.",
          };
        }
        const proposal = fp.personProposal(request.data && request.data.person);
        if (!proposal.ok) return proposal;

        // The shape the People manager writes, so a Person added from a form
        // is not a second kind of Person.
        const now = admin.firestore.FieldValue.serverTimestamp();
        const ref = await db.collection("people").add({
          name: proposal.person.name,
          totalInvolvements: 0,
          contact: proposal.person.contact,
          birthday: proposal.person.birthday,
          sex: proposal.person.sex,
          lastPastoralPrayerDate: null,
          tags: [],
          createdAt: now,
          updatedAt: now,
        });
        // Only an id and a name, the same shape `pickerChoices` sends. The
        // answer that follows is an ordinary pick.
        return {
          ok: true,
          person: {id: ref.id, name: proposal.person.name},
        };
      }

      // ── submit ───────────────────────────────────────────────────────────
      //
      // One Response Each is keyed on the ledger, whose document id is
      // deterministic — `{formId}_{personId}` — so asking "have they answered"
      // is a single get rather than a query, and two simultaneous submissions
      // cannot mint two entries.
      const oneEach = !!(form && form.oneEach === true &&
        FormsCore.needsAccount(form.rung));
      const ledgerId = personId ? `${formId}_${personId}` : null;

      let alreadyAnswered = null;
      if (oneEach && ledgerId) {
        const seen = await db.collection("form_ledger").doc(ledgerId).get();
        if (seen.exists) alreadyAnswered = ledgerId;
      }

      // The name only when the form records one. Reading a Person for a form
      // that promised anonymity would be a read nobody asked for.
      let personName = null;
      if (form && form.attribution === true && personId) {
        const personSnap = await db.collection("people").doc(personId).get();
        if (personSnap.exists) personName = personSnap.data().name || null;
      }

      const verdict = fp.judgeSubmission(form, {
        formId: formId,
        answers: answers,
        files: files,
        signedIn: !!request.auth,
        rank: rank,
        personId: personId,
        personName: personName,
        alreadyAnswered: alreadyAnswered,
      }, today);

      if (!verdict.ok) return verdict;

      // ⚠ THE ANSWER AND THE LEDGER ENTRY GO IN ONE BATCH. Half a write here
      // means either a vote nobody is recorded as having cast, or somebody
      // recorded as having voted with no vote — and on a ballot neither can be
      // reconciled afterwards, because reconciling them is the join that is
      // forbidden.
      const batch = db.batch();

      // Replacing an earlier answer, which only ever happens on an ATTRIBUTED
      // one-each form — a ballot refuses this in judgeSubmission, because
      // finding somebody's own anonymous answer needs the forbidden join.
      if (verdict.replaces) {
        const mine = await db.collection("form_responses")
            .where("formId", "==", formId)
            .where("personId", "==", personId)
            .limit(1).get();
        mine.forEach((doc) => batch.delete(doc.ref));
      }

      const responseRef = db.collection("form_responses").doc();

      // ── The uploads ───────────────────────────────────────────────────────
      //
      // ⚠ THE FUNCTION WRITES THESE, NOT THE BROWSER, AND THAT IS THE WHOLE
      // DESIGN. storage.rules requires an account for everything down to the
      // catch-all, and somebody answering a public form has none. There is no
      // rule that could let them upload without opening the bucket, so the
      // bytes come here and go out under admin credentials — the same closed
      // door ADR-0051 already put every other public write behind.
      //
      // The id is minted first so the path can carry it. Written before the
      // batch, because a Response pointing at bytes that failed to save is
      // worse than bytes with no Response: the first is a broken record
      // somebody trusts, the second is unreachable rubbish.
      const storedFiles = {};
      const writtenPaths = [];
      for (const qid of Object.keys(files || {})) {
        const file = files[qid];
        const path = fp.uploadPath(
            formId, responseRef.id, qid, file.name,
            FormsCore.isElderOnly(form));
        const buffer = Buffer.from(file.dataBase64, "base64");
        await admin.storage().bucket().file(path).save(buffer, {
          contentType: file.contentType || "application/octet-stream",
          resumable: false,
          // ⚠ NO DOWNLOAD TOKEN. Storage mints one on upload unless told
          // otherwise, and getDownloadURL hands out a link that bypasses every
          // rule and never expires (ADR-0046). An upload nobody can link to is
          // the point; the Responses tab fetches these as the signed-in reader.
          metadata: {metadata: {firebaseStorageDownloadTokens: ""}},
        });
        writtenPaths.push(path);
        storedFiles[qid] = FormsCore.buildUploadAnswer({
          name: file.name,
          contentType: file.contentType || null,
          size: Number(file.size) || buffer.length,
          storagePath: path,
        });
      }

      batch.set(responseRef, Object.assign({}, verdict.response, {
        // The files join the answers here rather than in the model, because
        // only this side knows where the bytes actually landed.
        answers: Object.assign({}, verdict.response.answers, storedFiles),
        // ⚠ THE FORM'S "elders only" RIDES ON THE ANSWER (MS-404). A security
        // rule cannot afford to read the form once per answer — the same
        // reason Event visibility is stamped onto every occurrence (ADR-0018
        // §5) — so firestore.rules reads the flag straight off the row. Always
        // written, false included: a query that has to say `elderOnly == false`
        // cannot match a document where the field is absent.
        elderOnly: FormsCore.isElderOnly(form),
        submittedAt: admin.firestore.FieldValue.serverTimestamp(),
      }));

      if (verdict.ledger && ledgerId) {
        batch.set(db.collection("form_ledger").doc(ledgerId), verdict.ledger);
      }

      try {
        await batch.commit();
      } catch (e) {
        // The bytes are already in the bucket and now nothing points at them.
        // Tidy up rather than leaving a file nobody can reach and nobody knows
        // about — a best-effort delete, because failing to clean up must not
        // turn one failure into two.
        await Promise.allSettled(writtenPaths.map((path) =>
          admin.storage().bucket().file(path).delete()));
        throw e;
      }

      // ⚠ NOTHING ABOUT THE TALLY COMES BACK. Whoever just answered gets a
      // thank-you and no more: showing the running split changes what later
      // people answer, and on a public form it would hand every answer to
      // whoever holds a forwarded link.
      log(`publicForm: answer recorded for ${formId}` +
        (oneEach ? " (one each)" : "") +
        (verdict.replaces ? " (replaced)" : ""));

      // The afterword — "what happens next" — is the ONE thing that comes back
      // with the thank-you, and it is prose the author wrote in advance rather
      // than anything about this answer or the ones around it.
      return {
        ok: true,
        afterword: (form && form.afterword) || "",
        replaced: !!verdict.replaces,
      };
    },
);

/**
 * Every write to a Task, from the browser (MS-79).
 *
 * ⚠ ONE DOOR, NOT SEVEN. The Tasks page and the assistant's `shep_*_task` tools
 * change the same records, and the rules about them — a date is required, an
 * assignee must be an Elder, ticking one month of a repeat writes that month
 * alone, stopping a repeat keeps what was already done — are worth having in
 * exactly one place. `task-writes.js` is that place; this is the browser's way
 * in. A page writing Firestore directly would be a second implementation of
 * every one of those rules, and the two would drift the first time one changed.
 *
 * It dispatches on `op` rather than exporting a callable each, because the
 * argument checking, the elder gate and the Author resolution are identical for
 * all of them and a callable each is seven places to forget one.
 *
 * The elder gate is the same one the MCP tools use, from mcp-actor.js, so a
 * person refused in the app is refused in conversation for the same reason and
 * with the same sentence.
 */
exports.shepherdingTask = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      if (!request.auth) {
        throw new HttpsError("unauthenticated", "Sign in to change a task.");
      }

      const db = admin.firestore();
      const Tasks = require("./task-writes.js");
      const Actor = require("./mcp-actor.js");
      const Firestore = require("./mcp-firestore.js");

      // The write modules take their Firestore sentinels rather than reaching
      // for firebase-admin, because functions/ carries its own copy and a
      // sentinel from the wrong one cannot be serialised. See mcp-firestore.js.
      Firestore.bind({
        FieldValue: admin.firestore.FieldValue,
        Timestamp: admin.firestore.Timestamp,
      });

      const userSnap = await db.collection("users").doc(request.auth.uid).get();
      const user = userSnap.exists ? userSnap.data() : {};
      if (!Actor.writesTheRecord(user)) {
        throw new HttpsError(
            "permission-denied", Actor.refusalFor(user));
      }

      const {op} = request.data || {};
      const args = Object.assign({}, request.data || {});
      delete args.op;

      const ops = {
        create: Tasks.createTask,
        edit: Tasks.editTask,
        move: Tasks.moveTask,
        complete: Tasks.completeTask,
        reopen: Tasks.reopenTask,
        skip: Tasks.skipOccurrence,
        delete: Tasks.deleteTask,
      };
      if (!ops[op]) {
        throw new HttpsError(
            "invalid-argument", `"${op}" is not a task operation.`);
      }

      try {
        // Every write records who made it, so nothing lands untraceably.
        const actor = await Actor.requireActor(db, request.auth.uid);
        return await ops[op](db, Object.assign(args, {actor}));
      } catch (e) {
        // A refusal from the write module is a sentence written for a person to
        // read, so it is passed through rather than replaced with a code.
        throw new HttpsError(
            e && e.code === "shepherding-refused" ?
              "failed-precondition" : "internal",
            (e && e.message) || "That did not work.");
      }
    },
);

// MOS-24, ADR 0087. Finance totals for a caller holding `finance.reports`:
// the budget tree and its sums, never a giver's name. Every finance_*
// collection is closed to them, so this is their only way in.
const {financeTotals: financeTotalsCore} = require("./finance-totals");

exports.financeTotals = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      try {
        return await financeTotalsCore(
            admin.firestore(), request.auth, request.data || {});
      } catch (err) {
        if (err && ["unauthenticated", "permission-denied",
          "invalid-argument"].includes(err.code)) {
          throw new HttpsError(err.code, err.message);
        }
        throw err;
      }
    },
);

// MOS-36, ADR 0087. Scheduled payments for a caller holding
// `finance.reports`: who, how much, which line, when, and each date's paid or
// skipped mark. No pay link, note or Ledger row.
const {financeScheduled: financeScheduledCore} =
  require("./finance-scheduled");

exports.financeScheduled = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      try {
        return await financeScheduledCore(admin.firestore(), request.auth);
      } catch (caught) {
        const err = /** @type {*} */ (caught);
        if (err && ["unauthenticated", "permission-denied"]
            .includes(err.code)) {
          throw new HttpsError(err.code, err.message);
        }
        throw err;
      }
    },
);

// MOS-28, ADR 0088. Each church connects its own QuickBooks from Finance →
// Settings. Only Mosaic's Intuit app (one for the product, not per church)
// is set by a developer, once per deployment:
//   firebase functions:secrets:set INTUIT_CLIENT_ID
//   firebase functions:secrets:set INTUIT_CLIENT_SECRET
//   firebase functions:secrets:set QUICKBOOKS_TOKEN_KEY  (32 random bytes,
//     base64: what stored tokens are locked with, quickbooks-seal.js)
// The ghost project holds the app's sandbox keys and talks to Intuit's
// sandbox; every other deployment talks to production QuickBooks.
//
// QuickBooks is OFF except on the projects named here, the ones whose Intuit
// secrets are set. firebase deploy loads every function in this file, even
// with --only, and stops on any defineSecret that has no value; so the
// secrets are only declared where they exist. The gate is the project id
// because that is all the deploy shows this file when it reads which
// secrets to attach: it passes GCLOUD_PROJECT and FIREBASE_CONFIG, never
// the functions dotenv (firebase-tools prepare.js). A dotenv switch
// (QUICKBOOKS=on, Dec 2026) attached no secrets at all. Off, the functions
// still load and say "QuickBooks isn't set up for this site yet".
const QUICKBOOKS_PROJECTS = ["mosaic-hymn-database"];
const QUICKBOOKS_ON =
  QUICKBOOKS_PROJECTS.includes(process.env.GCLOUD_PROJECT || "");
const INTUIT_CLIENT_ID = QUICKBOOKS_ON ?
  defineSecret("INTUIT_CLIENT_ID") : null;
const INTUIT_CLIENT_SECRET = QUICKBOOKS_ON ?
  defineSecret("INTUIT_CLIENT_SECRET") : null;
const QUICKBOOKS_TOKEN_KEY = QUICKBOOKS_ON ?
  defineSecret("QUICKBOOKS_TOKEN_KEY") : null;
const {
  start: quickbooksStartCore,
  finish: quickbooksFinishCore,
  disconnect: quickbooksDisconnectCore,
  sync: quickbooksSyncCore,
  retry: quickbooksRetryCore,
  onLedgerChange: quickbooksOnLedgerChange,
} = require("./quickbooks-sync");
const {API_PRODUCTION, API_SANDBOX} = require("./quickbooks-client");
// TYPESAFE_API_KEY: the spending categorizer asks Jev after each sync
// (MOS-32). Without it, charges simply wait in Needs a look.
const QB_SECRETS = INTUIT_CLIENT_ID && INTUIT_CLIENT_SECRET &&
  QUICKBOOKS_TOKEN_KEY ? [INTUIT_CLIENT_ID, INTUIT_CLIENT_SECRET,
    QUICKBOOKS_TOKEN_KEY, TYPESAFE_API_KEY] : [];
// A first full read can take minutes. The sync's lease is as long as this, so
// a run that is cut off holds Refresh up for nine minutes at most.
const QB_TIMEOUT_SECONDS = 540;

/**
 * The church's own domains, by project: the address people actually type.
 * Firebase Hosting serves the site there as well as on web.app.
 */
const CUSTOM_DOMAINS = /** @type {Record<string, string[]>} */ ({
  "mosaic-hymn-database": [
    "https://mosaicmanagercstx.com",
    "https://www.mosaicmanagercstx.com",
  ],
});

/**
 * The addresses this deployment's site is served from. A sign-in or payment
 * page elsewhere sends the person back to one of these, and only these.
 * @return {string[]}
 */
function siteOrigins() {
  const project = process.env.GCLOUD_PROJECT || firebaseProject.projectId;
  const origins = [
    `https://${project}.web.app`,
    `https://${project}.firebaseapp.com`,
    ...(CUSTOM_DOMAINS[project] || []),
  ];
  if (process.env.FUNCTIONS_EMULATOR === "true") {
    origins.push("http://localhost:5005", "http://127.0.0.1:5005");
  }
  return origins;
}

/**
 * The QuickBooks sync's world: this project's Firestore, Intuit, the clock.
 * @return {*} QbDeps (functions/quickbooks-sync.js)
 */
function quickbooksDeps() {
  const project = process.env.GCLOUD_PROJECT || firebaseProject.projectId;
  const emulated = process.env.FUNCTIONS_EMULATOR === "true";
  const sandbox = emulated || project === "mosaic-manager-ghost";
  return {
    db: admin.firestore(),
    fetch: (/** @type {*} */ url, /** @type {*} */ init) => fetch(url, init),
    now: () => new Date(),
    app: INTUIT_CLIENT_ID && INTUIT_CLIENT_SECRET ? {
      clientId: INTUIT_CLIENT_ID.value(),
      clientSecret: INTUIT_CLIENT_SECRET.value(),
    } : null,
    apiBase: sandbox ? API_SANDBOX : API_PRODUCTION,
    allowedOrigins: siteOrigins(),
    tokenKey: QUICKBOOKS_TOKEN_KEY ? QUICKBOOKS_TOKEN_KEY.value() : "",
    jevKey: TYPESAFE_API_KEY.value() || "",
  };
}

/**
 * A QuickBooks callable: refusals pass through in plain words.
 * @param {Function} body given the request
 * @return {*} the callable
 */
function quickbooksCallable(body) {
  return onCall(
      {cors: true, region: "us-central1", secrets: QB_SECRETS,
        timeoutSeconds: QB_TIMEOUT_SECONDS},
      async (request) => {
        try {
          return await body(request);
        } catch (e) {
          const err = /** @type {*} */ (e);
          const codes = ["unauthenticated", "permission-denied",
            "invalid-argument", "failed-precondition", "unavailable",
            "not-found"];
          if (err && codes.includes(err.code)) {
            throw new HttpsError(err.code, err.message);
          }
          // Anything else may be Firestore's or Intuit's words: logged, and
          // the treasurer gets plain ones.
          log("quickbooks: " + ((err && err.message) || err));
          throw new HttpsError("internal",
              "QuickBooks did not answer. Try again in a minute.");
        }
      },
  );
}

exports.quickbooksStart = quickbooksCallable((/** @type {*} */ request) =>
  quickbooksStartCore(quickbooksDeps(), request.auth, request.data || {}));

// Intuit's sign-in comes back here (firebase.json rewrites
// /finance/connect/quickbooks to it). Intuit's security requirements: an
// address that receives a code must answer with a 302, never HTML, so the
// code can't leak in a Referer header. Every outcome goes back to
// Finance → Settings, which says what happened.
exports.quickbooksReturn = onRequest(
    {region: "us-central1", secrets: QB_SECRETS, timeoutSeconds: 60},
    async (req, res) => {
      res.set("Cache-Control", "no-store, no-cache");
      // Relative, so it lands on the site the treasurer came from.
      const back = (/** @type {string} */ query) => {
        res.redirect(302, "/finance.html" + (query ? "?" + query : "") +
          "#settings");
      };
      if (req.method !== "GET") {
        res.status(405).set("Allow", "GET").end();
        return;
      }
      const q = /** @type {*} */ (req.query || {});
      if (q.error) return back("quickbooks=cancelled");
      // Opened from QuickBooks' own app list: nothing to finish.
      if (!q.code) return back("");
      try {
        await quickbooksFinishCore(quickbooksDeps(), {
          code: q.code, state: q.state, realmId: q.realmId,
        });
        return back("quickbooks=connected");
      } catch (e) {
        const err = /** @type {*} */ (e);
        const ours = err && ["unauthenticated", "permission-denied",
          "invalid-argument", "failed-precondition", "unavailable",
          "not-found"].includes(err.code);
        // Anything else may be Firestore's or Intuit's words: logged, and
        // the treasurer gets plain ones.
        if (!ours) log("quickbooks return: " + ((err && err.message) || err));
        return back("quickbooks=failed&why=" + encodeURIComponent(ours ?
          err.message : "QuickBooks did not answer. Try Connect again."));
      }
    },
);

exports.quickbooksDisconnect = quickbooksCallable((/** @type {*} */ request) =>
  quickbooksDisconnectCore(quickbooksDeps(), request.auth));

// The Refresh button.
exports.quickbooksSync = quickbooksCallable((/** @type {*} */ request) =>
  quickbooksSyncCore(quickbooksDeps(), {authCtx: request.auth || null}));

// The Retry button on a row QuickBooks didn't take.
exports.quickbooksRetry = quickbooksCallable((/** @type {*} */ request) =>
  quickbooksRetryCore(quickbooksDeps(), request.auth, request.data || {}));

// Nightly, so the Ledger is current without anyone pressing Refresh. A church
// that isn't connected, or whose connection QuickBooks ended, is skipped.
exports.quickbooksNightly = onSchedule(
    {
      schedule: "every day 03:00",
      timeZone: pr.CHURCH_TIMEZONE,
      region: "us-central1",
      secrets: QB_SECRETS,
      timeoutSeconds: QB_TIMEOUT_SECONDS,
    },
    async () => {
      const result = await quickbooksSyncCore(quickbooksDeps(), {});
      log(`quickbooksNightly: ${JSON.stringify(result)}`);
    },
);

// A person or the spending categorizer moved a QuickBooks charge to another
// Budget line: QuickBooks gets the matching account, and a person's pick
// joins its vendor's history (MOS-32). A sync placing a charge by its
// account never comes back here (QuickBooksCore.needsWriteBack).
exports.quickbooksWriteBack = onDocumentUpdated(
    {
      document: "finance_ledger/{rowId}",
      region: "us-central1",
      secrets: QB_SECRETS,
    },
    async (event) => {
      const before = event.data && event.data.before.data();
      const after = event.data && event.data.after.data();
      await quickbooksOnLedgerChange(quickbooksDeps(), event.params.rowId,
          before || null, after || null);
    },
);

// MOS-30, ADR 0087, ADR 0088. Online giving through Stripe Connect. Mosaic
// Manager is the platform; each church connects its own Stripe account from
// Finance → Settings, and every gift is charged on the church's account.
// To turn it on for a project:
//   firebase functions:secrets:set STRIPE_SECRET_KEY      (the platform's
//     secret key: sk_test_ on the ghost, sk_live_ on the church project)
//   firebase functions:secrets:set STRIPE_WEBHOOK_SECRET  (whsec_ of the
//     endpoint /api/stripe-webhook, listening to connected accounts)
// then add the project and its publishable key (pk_, not a secret: every
// giver's browser sees it) to STRIPE_PUBLISHABLE_KEYS below.
// The endpoint listens to events from connected accounts, and needs exactly:
//   account.updated, account.application.deauthorized, charge.pending,
//   charge.succeeded, charge.updated, charge.failed, charge.refunded,
//   payout.paid
// A gift is read from its charge, never from the Checkout session or the
// invoice, so a monthly gift's every charge is one row (charge.invoice needs
// API version 2024-06-20 or earlier: stripe-client.js pins it).
//
// Stripe is OFF except on the projects named here, gated on the project id
// for the same reason as QuickBooks above: the deploy shows this file only
// GCLOUD_PROJECT when it reads which secrets to attach, and stops on a
// secret with no value. Off, the functions still load and say "Online
// giving isn't set up for this site yet."
const STRIPE_PUBLISHABLE_KEYS = /** @type {Record<string, string>} */ ({
  // eslint-disable-next-line max-len
  "mosaic-hymn-database": "pk_test_51UnmRnCYOueKPj1Tavd8KYzMdIP4NnX6iDTzyFRgbP4OfRuijjeNw45Dfvj3LZnDxpuS1V5qXq0oD97As726itt200JVVm9UtZ",
});
const STRIPE_PUBLISHABLE_KEY =
  STRIPE_PUBLISHABLE_KEYS[process.env.GCLOUD_PROJECT || ""] || "";
const STRIPE_SECRET_KEY = STRIPE_PUBLISHABLE_KEY ?
  defineSecret("STRIPE_SECRET_KEY") : null;
const STRIPE_WEBHOOK_SECRET = STRIPE_PUBLISHABLE_KEY ?
  defineSecret("STRIPE_WEBHOOK_SECRET") : null;
const STRIPE_SECRETS = STRIPE_SECRET_KEY && STRIPE_WEBHOOK_SECRET ?
  [STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET] : [];
const {
  connectStart: stripeConnectStartCore,
  connectCheck: stripeConnectCheckCore,
  disconnect: stripeDisconnectCore,
  givePortal: givePortalCore,
  handleWebhook: stripeWebhookCore,
} = require("./stripe-giving");

/**
 * Online giving's world: this project's Firestore, Stripe, the clock.
 * @return {*} StripeDeps (functions/stripe-giving.js)
 */
function stripeDeps() {
  return {
    db: admin.firestore(),
    fetch: (/** @type {*} */ url, /** @type {*} */ init) => fetch(url, init),
    now: () => new Date(),
    secretKey: STRIPE_SECRET_KEY ? STRIPE_SECRET_KEY.value() : "",
    publishableKey: STRIPE_PUBLISHABLE_KEY,
    webhookSecret: STRIPE_WEBHOOK_SECRET ? STRIPE_WEBHOOK_SECRET.value() : "",
    allowedOrigins: siteOrigins(),
  };
}

/**
 * A Stripe callable: refusals pass through in plain words.
 * @param {*} options onCall options besides the shared ones
 * @param {Function} body given the request
 * @return {*} the callable
 */
function stripeCallable(options, body) {
  return onCall(
      Object.assign({cors: true, region: "us-central1",
        secrets: STRIPE_SECRETS}, options),
      async (request) => {
        try {
          return await body(request);
        } catch (e) {
          const err = /** @type {*} */ (e);
          const codes = ["unauthenticated", "permission-denied",
            "invalid-argument", "failed-precondition", "unavailable",
            "not-found"];
          if (err && codes.includes(err.code)) {
            throw new HttpsError(err.code, err.message);
          }
          // Anything else may be Firestore's or Stripe's words: logged, and
          // the person gets plain ones.
          log("stripe: " + ((err && err.message) || err));
          throw new HttpsError("internal",
              "Stripe did not answer. Try again in a minute.");
        }
      },
  );
}

// The Connect Stripe button: Stripe's onboarding address to open.
exports.stripeConnectStart = stripeCallable({}, (/** @type {*} */ r) =>
  stripeConnectStartCore(stripeDeps(), r.auth || null, r.data || {}));

// Back from Stripe, and whenever Settings opens.
exports.stripeConnectCheck = stripeCallable({}, (/** @type {*} */ r) =>
  stripeConnectCheckCore(stripeDeps(), r.auth || null));

exports.stripeDisconnect = stripeCallable({}, (/** @type {*} */ r) =>
  stripeDisconnectCore(stripeDeps(), r.auth || null));

// The give page's one door (ADR 0051). Signed out is the ordinary caller.
// App Check is checked the way publicForm checks it, and for the same
// reason the platform option stays false.
exports.givePortal = stripeCallable(
    {enforceAppCheck: false, invoker: "public"},
    async (/** @type {*} */ request) => {
      const appCheck = /** @type {*} */ (appCheckDoor.verdict(
          PUBLIC_FORM_APP_CHECK_MODE.value(), request.app));
      if (appCheck.log) {
        const d = request.data || {};
        log("givePortal app-check", Object.assign(
            appCheckDoor.metricPayload(appCheck, {
              op: typeof d.action === "string" ? d.action : null,
            }), {door: "givePortal"}));
      }
      if (appCheck.reject) {
        throw new HttpsError("unauthenticated",
            "This request did not come from Mosaic's site or app.");
      }
      return givePortalCore(stripeDeps(), request.auth || null,
          request.data || {});
    });

// Stripe's events for every connected church (firebase.json rewrites
// /api/stripe-webhook here). The signature is checked over the body exactly
// as it arrived, so it is read from rawBody, never the parsed JSON.
exports.stripeWebhook = onRequest(
    {region: "us-central1", secrets: STRIPE_SECRETS, timeoutSeconds: 120},
    async (req, res) => {
      if (req.method !== "POST") {
        res.status(405).set("Allow", "POST").end();
        return;
      }
      try {
        const out = await stripeWebhookCore(stripeDeps(), req.rawBody,
            req.get("stripe-signature") || "");
        if (out.status !== 200) log("stripeWebhook: " + out.result);
        res.status(out.status).json({result: out.result});
      } catch (e) {
        // Stripe sends it again, with backoff, for up to three days.
        log("stripeWebhook failed: " + (/** @type {*} */ (e).message || e));
        res.status(500).json({result: "try again"});
      }
    },
);

// MOS-26, ADR 0087. Givers: save, merge, move a gift. Each decides a gift's
// line from Membership Changes, which only the server may read for a
// treasurer who is not an elder.
const {financeGiver: financeGiverCore} = require("./finance-givers");

exports.financeGiver = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      try {
        return await financeGiverCore(
            admin.firestore(), request.auth, request.data || {});
      } catch (err) {
        const e = /** @type {*} */ (err);
        if (e && ["unauthenticated", "permission-denied", "invalid-argument",
          "not-found", "failed-precondition"].includes(e.code)) {
          throw new HttpsError(e.code, e.message);
        }
        throw err;
      }
    },
);

// MOS-27, ADR 0087. Checks & cash: add, fix, delete, and change a row's line
// or fund. Every write to finance_ledger comes through here (rules refuse
// clients), because a check's line depends on Membership Changes.
const {financeEntry: financeEntryCore} = require("./finance-ledger");

exports.financeEntry = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      try {
        return await financeEntryCore(
            admin.firestore(), request.auth, request.data || {});
      } catch (err) {
        const e = /** @type {*} */ (err);
        if (e && ["unauthenticated", "permission-denied", "invalid-argument",
          "not-found", "failed-precondition"].includes(e.code)) {
          throw new HttpsError(e.code, e.message);
        }
        throw err;
      }
    },
);

// MOS-34, ADR 0087. Year-end statements: preview one, make a year's PDFs,
// zip them, set the letter's logo. finance.full only. The PDFs are kept under
// finance/ in Storage, which storage.rules open to finance.full alone; the
// Admin SDK writes them with no download token, so the only way to a file is
// a signed-in download that the rules check.
const {financeStatements: financeStatementsCore} =
  require("./finance-statements");

/**
 * Storage for the statements, behind the small interface the module takes.
 * @return {*} Files (functions/finance-statements.js)
 */
function statementFiles() {
  const bucket = admin.storage().bucket(firebaseProject.storageBucket);
  return {
    save: (/** @type {string} */ path, /** @type {*} */ bytes,
        /** @type {string} */ contentType) =>
      bucket.file(path).save(Buffer.from(bytes),
          {contentType, resumable: false}),
    read: async (/** @type {string} */ path) => {
      const file = bucket.file(path);
      const [exists] = await file.exists();
      if (!exists) return null;
      const [bytes] = await file.download();
      return bytes;
    },
    remove: (/** @type {string} */ path) =>
      bucket.file(path).delete({ignoreNotFound: true}).then(() => undefined),
  };
}

exports.financeStatements = onCall(
    {cors: true, region: "us-central1", timeoutSeconds: 300,
      memory: "1GiB"},
    async (request) => {
      try {
        return await financeStatementsCore(
            {db: admin.firestore(), files: statementFiles()},
            request.auth, request.data || {});
      } catch (err) {
        const e = /** @type {*} */ (err);
        if (e && ["unauthenticated", "permission-denied", "invalid-argument",
          "not-found", "failed-precondition"].includes(e.code)) {
          throw new HttpsError(e.code, e.message);
        }
        throw err;
      }
    },
);

// MOS-33, ADR 0087. The quarterly report: staff (finance.reports and up)
// build it live for any range; the treasurer publishes a frozen copy, which
// members read through publishedReports. finance_published_reports is
// written only here (rules refuse clients), so a copy never changes.
const {
  financeReport: financeReportCore,
  publishedReports: publishedReportsCore,
} = require("./finance-report");

/**
 * Turn a refusal from a finance door into an HttpsError.
 * @param {*} err the error thrown
 * @return {*} an HttpsError for a refusal, the error itself otherwise
 */
function financeRefusal(err) {
  if (err && ["unauthenticated", "permission-denied", "invalid-argument",
    "not-found"].includes(err.code)) {
    return new HttpsError(err.code, err.message);
  }
  return err;
}

exports.financeReport = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      try {
        return await financeReportCore(
            admin.firestore(), request.auth, request.data || {});
      } catch (err) {
        throw financeRefusal(err);
      }
    },
);

exports.publishedReports = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      try {
        return await publishedReportsCore(
            admin.firestore(), request.auth, request.data || {});
      } catch (err) {
        throw financeRefusal(err);
      }
    },
);

// ADR 0089. The church's budget as members read it: published ones only, and
// of those only the lines opened to members.
const {publishedBudgets: publishedBudgetsCore} = require("./finance-budgets");

exports.publishedBudgets = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      try {
        return await publishedBudgetsCore(
            admin.firestore(), request.auth, request.data || {});
      } catch (err) {
        throw financeRefusal(err);
      }
    },
);

// MOS-29, ADR 0087. Deposit matching: link checks and cash to a Bank
// deposit, unlink them, add an Adjustment. Each settles the deposit in the
// same transaction, so an item can't land on two deposits.
const {financeLinkDeposit: financeLinkDepositCore} =
  require("./finance-deposits");

exports.financeLinkDeposit = onCall(
    {cors: true, region: "us-central1"},
    async (request) => {
      try {
        return await financeLinkDepositCore(
            admin.firestore(), request.auth, request.data || {});
      } catch (err) {
        const e = /** @type {*} */ (err);
        if (e && ["unauthenticated", "permission-denied", "invalid-argument",
          "not-found", "failed-precondition"].includes(e.code)) {
          throw new HttpsError(e.code, e.message);
        }
        throw err;
      }
    },
);

// MOS-25. Each morning, write the repeating transfers between Funds that
// fell due (finance_repeating_transfers → finance_transfers). Ids are
// repeatingId_date, so a second run writes nothing new.
const {writeDueTransfers} = require("./fund-transfers");

exports.writeRepeatingTransfers = onSchedule(
    {
      schedule: "every day 05:00",
      timeZone: pr.CHURCH_TIMEZONE,
      region: "us-central1",
    },
    async () => {
      const db = admin.firestore();
      const today = pr.churchDateParts(new Date()).date;
      const n = await writeDueTransfers(db, today);
      if (n) log(`writeRepeatingTransfers: wrote ${n} transfer(s).`);
    },
);
