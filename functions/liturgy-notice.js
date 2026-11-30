/**
 * @fileoverview The "you're on the booklet" and "you're no longer" texts
 * for a Sunday's liturgical Roles (MS-829). Pure: which Service writes put
 * somebody on a liturgical Role or take them off one, the hold before a
 * change is told, whether it is still true when the hold ends, and the
 * words. No Firestore, no send, no clock of its own.
 *
 * A liturgical Role is not an Assignment (ADR-0018 §2): it is a field on
 * `services/{date}`, so nobody confirms or declines it and it is never
 * nudged (ADR-0019). These texts only tell.
 *
 * ⚠ THE ORDER OF SERVICE SAVES EVERY PICK. Choosing the wrong helper and
 * fixing it is two writes a few seconds apart. So nothing is told at once:
 * a change waits HOLD_MS, a change undone inside the hold cancels the one
 * waiting (a put-on undone is never told as a taken-off), and what is left
 * is checked against a fresh read of the Service before it goes.
 *
 * ⚠ A MOVE IS NOT A TAKING OFF. Somebody moved from Preacher to Service
 * Leader is told they are Service Leader, and nothing about Preacher: a
 * taken-off goes only to somebody who holds no liturgical Role that date.
 */

const Occ = require("./shared/events-occurrence-core.js");
const Roles = require("./shared/roles-core.js");
const {longDate} = require("./assignment-nudge");

const PURPOSE = "liturgy_role";
const ON_WORDING = "liturgy_on";
const OFF_WORDING = "liturgy_off";

/** How long a change waits before it is told. */
const HOLD_MS = 15 * 60 * 1000;

/**
 * A Person's changes wait for their newest to finish its hold, so a sitting
 * at the Order of Service is one message — but none waits longer than this.
 */
const LONGEST_WAIT_MS = 30 * 60 * 1000;

/** Which way a change went. */
const KIND = Object.freeze({ON: "on", OFF: "off"});

/**
 * One Person put on or taken off one liturgical Role.
 * @typedef {{personId: string, roleSlug: string, kind: string}} Change
 */

/**
 * One change to tell: a Role on a date, put on or taken off.
 * @typedef {{date: string, roleSlug: string, kind: string}} Told
 */

/**
 * One change waiting to be told, kept on the Person's notice record.
 * `at` is when it was written, in milliseconds.
 * @typedef {{date: string, roleSlug: string, kind: string, at: number}} Held
 */

/**
 * What the sweep read about one date: the Service now, and whether the
 * Sunday is happening.
 * @typedef {{happening: boolean, service: ?Object<string, *>}} DateRead
 */

/**
 * Every Service field a liturgical Role is read from, and the one that
 * picks the Liturgy Order (which decides whose prayers count).
 */
const ROLE_FIELDS = Occ.LITURGICAL_SERVICE_FIELDS.map((f) => f.field)
    .concat(["carriedBy", "liturgyOrderId"]);

/**
 * Whether a write could have changed who holds a liturgical Role. Most
 * saves are a hymn or a reading; they need no catalog read.
 * @param {?Object<string, *>} before
 * @param {?Object<string, *>} after
 * @return {boolean}
 */
function touchesRoles(before, after) {
  const b = before || {};
  const a = after || {};
  return ROLE_FIELDS.some((f) =>
    JSON.stringify(b[f] === undefined ? null : b[f]) !==
    JSON.stringify(a[f] === undefined ? null : a[f]));
}

/**
 * Who holds what, as "personId|roleSlug" keys. An id-less name is nobody.
 * @param {?Object<string, *>} service
 * @param {*=} catalog the church's Liturgy catalog; Standard without it
 * @return {Set<string>}
 */
function heldKeys(service, catalog) {
  return new Set(Occ.liturgicalPlaces(service || {}, catalog || null)
      .map((p) => `${p.personId}|${p.roleSlug}`));
}

/**
 * Who this Service write put on a liturgical Role, and who it took off
 * one. A move between Roles is both; `settle` drops the taken-off half.
 * @param {?Object<string, *>} before the Service before, or null
 * @param {?Object<string, *>} after the Service after, or null
 * @param {*=} catalog
 * @return {Array<Change>}
 */
function liturgyChanges(before, after, catalog) {
  const was = heldKeys(before, catalog);
  const now = heldKeys(after, catalog);
  /** @type {Array<Change>} */
  const out = [];
  /**
   * @param {string} key
   * @param {string} kind
   */
  const add = (key, kind) => {
    const [personId, roleSlug] = key.split("|");
    out.push({personId: personId, roleSlug: roleSlug, kind: kind});
  };
  now.forEach((k) => {
    if (!was.has(k)) add(k, KIND.ON);
  });
  was.forEach((k) => {
    if (!now.has(k)) add(k, KIND.OFF);
  });
  return out;
}

/**
 * A Person's waiting changes after one more. Its opposite still waiting
 * (same date, same Role) is cancelled and nothing is added: the pick was
 * undone inside the hold, so there is nothing to tell. The same change
 * already waiting keeps its first time.
 * @param {Array<Held>} pending
 * @param {Change} change
 * @param {string} date YYYY-MM-DD
 * @param {number} atMs
 * @return {Array<Held>}
 */
function withChange(pending, change, date, atMs) {
  const list = (pending || []).filter(Boolean);
  const same = (/** @type {Held} */ h) =>
    h.date === date && h.roleSlug === change.roleSlug;
  if (list.some((h) => same(h) && h.kind !== change.kind)) {
    return list.filter((h) => !(same(h) && h.kind !== change.kind));
  }
  if (list.some((h) => same(h) && h.kind === change.kind)) return list;
  return list.concat([{
    date: date,
    roleSlug: change.roleSlug,
    kind: change.kind,
    at: atMs,
  }]);
}

/**
 * The changes to tell now. Every one has done its hold; and either all of
 * the Person's changes have, or the oldest has waited LONGEST_WAIT_MS.
 * @param {Array<Held>} pending
 * @param {number} nowMs
 * @return {Array<Held>}
 */
function dueEntries(pending, nowMs) {
  const list = (pending || []).filter(Boolean);
  const ripe = list.filter((h) => nowMs - Number(h.at) >= HOLD_MS);
  if (!ripe.length) return [];
  if (ripe.length === list.length) return ripe;
  const oldest = Math.min(...ripe.map((h) => Number(h.at)));
  return nowMs - oldest >= LONGEST_WAIT_MS ? ripe : [];
}

/**
 * Split due changes into those still true on a fresh read, which are sent,
 * and the rest, which are dropped. A put-on is true while they hold that
 * Role; a taken-off while they hold no liturgical Role that date. A past
 * date, a Sunday not happening, or a date not read is never true.
 * @param {string} personId
 * @param {Array<Held>} due
 * @param {Object<string, DateRead>} byDate
 * @param {string} today church-local YYYY-MM-DD
 * @param {*=} catalog
 * @return {{send: Array<Held>, drop: Array<Held>}}
 */
function settle(personId, due, byDate, today, catalog) {
  /** @type {Array<Held>} */
  const send = [];
  /** @type {Array<Held>} */
  const drop = [];
  (due || []).forEach((h) => {
    const read = byDate && byDate[h.date];
    if (!read || !read.happening || h.date < today) {
      drop.push(h);
      return;
    }
    const places = Occ.liturgicalPlaces(read.service || {}, catalog || null)
        .filter((p) => p.personId === personId);
    const stillTrue = h.kind === KIND.ON ?
      places.some((p) => p.roleSlug === h.roleSlug) :
      places.length === 0;
    (stillTrue ? send : drop).push(h);
  });
  return {send: send, drop: drop};
}

/**
 * "A", "A and B", "A, B and C".
 * @param {Array<string>} items
 * @return {string}
 */
function joinWithAnd(items) {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Names the five code-defined liturgical Roles. */
const ROLE_NAMES = Roles.registry([]);

/**
 * "Prayer and Service Leader on Sunday, December 6 and Preacher on
 * Sunday, December 13": the Roles grouped by date, dates in order.
 * @param {Array<Told>} entries all of one kind
 * @return {string}
 */
function placesPhrase(entries) {
  /** @type {Map<string, Array<string>>} */
  const byDate = new Map();
  entries.slice()
      .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0))
      .forEach((h) => {
        const names = byDate.get(h.date) || [];
        const name = ROLE_NAMES.nameOf(h.roleSlug) || h.roleSlug;
        if (names.indexOf(name) === -1) names.push(name);
        byDate.set(h.date, names);
      });
  return joinWithAnd(Array.from(byDate.entries()).map(([date, names]) =>
    `${joinWithAnd(names)} on ${longDate(date)}`));
}

/**
 * The one message for everything a Person is told this sweep. With any
 * put-on it carries the link to Commitments; a taken-off alone needs
 * nothing done.
 * @param {Array<Told>} entries
 * @return {?{wording: string, message: string}}
 */
function noticeWords(entries) {
  const list = (entries || []).filter(Boolean);
  const on = list.filter((h) => h.kind === KIND.ON);
  const off = list.filter((h) => h.kind === KIND.OFF);
  /** @type {Array<string>} */
  const parts = [];
  if (on.length) parts.push(`You're on the booklet as ${placesPhrase(on)}.`);
  if (off.length) {
    parts.push(`You're no longer ${placesPhrase(off)}. No action needed.`);
  }
  if (!parts.length) return null;
  return {
    wording: on.length ? ON_WORDING : OFF_WORDING,
    message: parts.join(" "),
  };
}

/**
 * What the send path is asked. Who, what and where — never push or text.
 * Null when there is nothing to say.
 * @param {string} personId
 * @param {Array<Told>} entries
 * @param {string} origin the site Commitments lives on
 * @return {?Object<string, *>}
 */
function notifyRequest(personId, entries, origin) {
  const words = noticeWords(entries);
  if (!words) return null;
  const first = entries.map((h) => h.date).sort()[0] || null;
  return {
    personId: personId,
    purpose: PURPOSE,
    wording: words.wording,
    url: `${origin}/commitments.html`,
    serviceDate: first,
    expectReply: false,
    values: {message: words.message},
  };
}

/**
 * The words in the shape the send path loads. Fixed.
 * @return {Object<string, *>}
 */
function templatesForSendPath() {
  const onText = "{message} See your commitments: {link}";
  const onPush = {title: "On the booklet", body: "{message}"};
  const offPush = {title: "Off the booklet", body: "{message}"};
  return {
    text: {[ON_WORDING]: onText, [OFF_WORDING]: "{message}"},
    textFallback: {[ON_WORDING]: onText, [OFF_WORDING]: "{message}"},
    push: {[ON_WORDING]: onPush, [OFF_WORDING]: offPush},
    pushFallback: {[ON_WORDING]: onPush, [OFF_WORDING]: offPush},
  };
}

module.exports = {
  HOLD_MS,
  touchesRoles,
  liturgyChanges,
  withChange,
  dueEntries,
  settle,
  noticeWords,
  notifyRequest,
  templatesForSendPath,
};
