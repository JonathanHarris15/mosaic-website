const {describe, test, before} = require("node:test");
const assert = require("node:assert/strict");

const H = require("./harness.js");
const Levels = require("../../public/account-levels-core.js");

// MOS-23 (ADR 0087): finance data is behind a closed door. Any top-level
// collection named finance_* and everything under it is read and written
// with finance.full and nothing else. These go through the REAL rules: a
// signed-in browser is played over the emulator's REST door with an unsigned
// ID token (the emulator accepts `alg: none`), so a refusal comes back 403.
// The admin SDK only seeds; it bypasses rules and proves nothing here.
//
// Collection names are made up on purpose: the door must hold for a
// collection no later ticket has written a rule for yet.

const suite = H.skipReason
  ? (/** @type {string} */ name, /** @type {Function} */ _fn) => test(name, {skip: H.skipReason}, () => {})
  : describe;

const b64 = (/** @type {object} */ o) => Buffer.from(JSON.stringify(o)).toString("base64url");

/** @param {string} uid */
function idToken(uid) {
  const now = Math.floor(Date.now() / 1000);
  return b64({alg: "none", typ: "JWT"}) + "." + b64({
    iss: `https://securetoken.google.com/${H.PROJECT_ID}`,
    aud: H.PROJECT_ID,
    iat: now, exp: now + 3600, auth_time: now,
    sub: uid, user_id: uid,
    firebase: {sign_in_provider: "password", identities: {}},
  }) + ".";
}

/** @param {string} docPath */
function docUrl(docPath) {
  return `http://${H.HOST}/v1/projects/${H.PROJECT_ID}` +
    `/databases/(default)/documents/${docPath}`;
}

/** @param {?string} uid */
function headersFor(uid) {
  /** @type {Record<string, string>} */
  const headers = {"Content-Type": "application/json"};
  if (uid) headers.Authorization = "Bearer " + idToken(uid);
  return headers;
}

/**
 * Write one doc as `uid` (null = signed out); the HTTP status.
 * @param {?string} uid
 * @param {string} docPath
 */
async function writeAs(uid, docPath) {
  const res = await fetch(docUrl(docPath), {
    method: "PATCH", headers: headersFor(uid),
    body: JSON.stringify({fields: {note: {stringValue: "mos-23"}}}),
  });
  await res.text();
  return res.status;
}

/**
 * Read one doc as `uid`; the HTTP status.
 * @param {?string} uid
 * @param {string} docPath
 */
async function readAs(uid, docPath) {
  const res = await fetch(docUrl(docPath), {headers: headersFor(uid)});
  await res.text();
  return res.status;
}

const MEMBER = Levels.buildPresetPermissions(Levels.PRESET_MEMBER);

// Preston's shape: a custom level saved from Admin → Accounts, Member plus
// finance.full.
/** @param {Record<string, boolean>} extra */
function memberWith(extra) {
  return Levels.userWriteFromLevel("level_custom_treasurer", {
    custom: true, presetKey: "member",
    permissions: Object.assign({}, MEMBER, extra),
  });
}

const saved = (/** @type {string} */ preset) => Levels.userWriteFromLevel(
    Levels.accountLevelIdForPreset(preset));
const idOnly = (/** @type {string} */ preset) => ({
  accountLevelId: Levels.accountLevelIdForPreset(preset),
});

const ALLOWED = {
  treasurer: memberWith({"finance.full": true}),
  superAdmin: saved(Levels.PRESET_SUPER_ADMIN),
  superAdminIdOnly: idOnly(Levels.PRESET_SUPER_ADMIN),
};

const REFUSED = {
  elder: saved(Levels.PRESET_ELDER),
  pastoralAssistant: saved(Levels.PRESET_PASTORAL_ASSISTANT),
  admin: saved(Levels.PRESET_ADMIN),
  adminIdOnly: idOnly(Levels.PRESET_ADMIN),
  editor: saved(Levels.PRESET_EDITOR),
  member: saved(Levels.PRESET_MEMBER),
  viewer: saved(Levels.PRESET_VIEWER),
  kiosk: saved(Levels.PRESET_KIOSK),
  reportsOnly: memberWith({"finance.reports": true}),
  // ADR 0084: the ladder grants nothing.
  ladderSuperAdmin: {permissionLevel: "super_admin", role: "super_admin"},
  // A saved map is the whole answer, even on the super admin level id.
  superAdminRevoked: {
    accountLevelId: "level_super_admin",
    permissions: Object.assign({}, MEMBER, {"finance.full": false}),
  },
};

const PATHS = [
  ["a top-level finance doc", "finance_mos23_probe/doc-1"],
  ["a doc under a finance doc", "finance_mos23_probe/doc-1/rows/row-1"],
  ["another finance collection", "finance_settings_probe/main"],
];

suite("MOS-23: finance_* is finance.full only", () => {
  before(async () => {
    const db = /** @type {any} */ (H.connect());
    await H.wipe();
    const users = Object.assign({}, ALLOWED, REFUSED);
    await Promise.all(Object.entries(users).map(([uid, data]) =>
      db.collection("users").doc(uid).set(data)));
    for (const [, p] of PATHS) await db.doc(p).set({seed: true});
  });

  for (const [label, docPath] of PATHS) {
    describe(label, () => {
      for (const uid of Object.keys(ALLOWED)) {
        test(`${uid} may read and write`, async () => {
          assert.equal(await readAs(uid, docPath), 200);
          assert.equal(await writeAs(uid, docPath), 200);
        });
      }
      for (const uid of Object.keys(REFUSED)) {
        test(`${uid} may not read or write`, async () => {
          assert.equal(await readAs(uid, docPath), 403);
          assert.equal(await writeAs(uid, docPath), 403);
        });
      }
      test("signed out may not read or write", async () => {
        assert.equal(await readAs(null, docPath), 403);
        assert.equal(await writeAs(null, docPath), 403);
      });
    });
  }

  // MOS-28 (ADR 0088): a church's QuickBooks tokens. Not even finance.full.
  test("no client reads or writes finance_private", async () => {
    const db = /** @type {any} */ (H.connect());
    await db.doc("finance_private/quickbooks").set({refreshToken: "secret"});
    const everyone = [...Object.keys(ALLOWED), ...Object.keys(REFUSED)];
    for (const uid of everyone) {
      assert.equal(await readAs(uid, "finance_private/quickbooks"), 403, uid);
      assert.equal(await writeAs(uid, "finance_private/quickbooks"), 403, uid);
    }
    assert.equal(await readAs(null, "finance_private/quickbooks"), 403);
  });

  test("finance.full opens nothing outside finance_*", async () => {
    assert.equal(await writeAs("treasurer", "financial_notes_probe/x"), 403);
    assert.equal(await writeAs("treasurer", "not_finance_probe/x"), 403);
  });
});
