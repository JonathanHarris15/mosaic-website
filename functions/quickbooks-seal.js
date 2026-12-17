/**
 * Locking QuickBooks tokens before they are stored (MOS-28, ADR 0088).
 *
 * Intuit's security requirements: "Encrypt and store the refresh token and
 * realmID", with AES, the key kept apart from the data. The key is the
 * QUICKBOOKS_TOKEN_KEY secret, 32 random bytes in base64, one per
 * deployment. AES-256-GCM, so a changed or swapped value fails to open
 * instead of opening to something else.
 *
 * A sealed value reads `v1:` + base64(iv · tag · ciphertext).
 */

const crypto = require("crypto");

const PREFIX = "v1:";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * @param {string} key base64 of 32 bytes
 * @return {Buffer}
 */
function keyBytes(key) {
  const bytes = Buffer.from(String(key || "").trim(), "base64");
  if (bytes.length !== 32) {
    throw new Error("QUICKBOOKS_TOKEN_KEY must be 32 bytes in base64.");
  }
  return bytes;
}

/**
 * Lock a value. Nothing stays nothing.
 * @param {string} key
 * @param {?string} plain
 * @return {?string}
 */
function seal(key, plain) {
  if (plain === null || plain === undefined) return null;
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyBytes(key), iv);
  const body = Buffer.concat([cipher.update(String(plain), "utf8"),
    cipher.final()]);
  return PREFIX +
      Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

/**
 * Unlock a value `seal` locked. Throws if it was changed or locked with
 * another key.
 * @param {string} key
 * @param {?string} sealed
 * @return {?string}
 */
function open(key, sealed) {
  if (sealed === null || sealed === undefined) return null;
  const text = String(sealed);
  if (!text.startsWith(PREFIX)) {
    throw new Error("A QuickBooks token was stored unlocked.");
  }
  const raw = Buffer.from(text.slice(PREFIX.length), "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyBytes(key),
      raw.subarray(0, IV_BYTES));
  decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
    decipher.final()]).toString("utf8");
}

/**
 * A one-way stand-in for a QuickBooks company id, so the Settings record
 * can tell "the same company" without holding the id itself.
 * @param {string} realmId
 * @return {string}
 */
function companyMark(realmId) {
  return crypto.createHash("sha256").update("qb-realm:" + realmId)
      .digest("hex");
}

module.exports = {seal, open, companyMark};
