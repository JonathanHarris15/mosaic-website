/**
 * @fileoverview The "you're on the booklet" and "you're no longer" texts
 * for a Sunday's liturgical Roles (MS-829). Pure: which Service writes put
 * somebody on a liturgical Role or take them off one, the wait before a
 * change is told, the claim a sweep takes before it sends, whether a
 * change is still true when it goes, and the words. No Firestore, no send,
 * no clock of its own.
 *
 * A liturgical Role is not an Assignment (ADR-0018 §2): it is a field on
 * `services/{date}`, so nobody confirms or declines it and it is never
 * nudged (ADR-0019). These texts only tell.
 *
 * ⚠ THE ORDER OF SERVICE SAVES EVERY PICK. Choosing the wrong helper and
 * fixing it is two writes a few seconds apart. So nothing is told at once:
 * a change waits HOLD_MS, a change undone inside the wait cancels the one
 * waiting (a put-on undone is never told as a taken-off), and what is left
 * is checked against a fresh read of the Service before it goes.
 *
 * ⚠ CLAIMED BEFORE IT IS SENT. A sweep moves the changes it is about to
 * send out of `pending` into `sending` first. Two sweeps cannot both send
 * them, and an undo arriving mid-send finds nothing waiting to cancel — so
 * it is kept as a real change, and the person who was just told they are
 * on is then told they are off.
 *
 * ⚠ A MOVE IS NOT A TAKING OFF. Somebody moved from Preacher to Service
 * Leader is told they are Service Leader, and nothing about Preacher: a
 * taken-off is dropped when the same message puts them on another Role
 * that date. Losing one of two Roles, with nothing new, is still told.
 */

const Occ = require("./shared/events-occurrence-core.js");
const Roles = require("./shared/roles-core.js");
const {longDate, joinWithAnd} = require("./assignment-nudge");

const PURPOSE = "liturgy_role";
const ON_WORDING = "liturgy_on";
const OFF_WORDING = "liturgy_off";

/** How long a change waits before it is told. */
const HOLD_MS = 15 * 60 * 1000;

/**
 * A Person's changes wait for their newest to finish its HOLD_MS, so a
 * sitting at the Order of Service is one message — but once their oldest
 * has waited this long, everything past its own HOLD_MS goes.
 *
 * Worst case, with the sweep every 10 minutes: a change becomes sendable
 * at 20 minutes at the latest (15 if the sitting ends within 5), and the
 * next sweep can be up to 10 minutes after that — about 30 minutes.
 */
const LONGEST_WAIT_MS = 20 * 60 * 1000;

/**
 * A claim older than this belongs to a run that died mid-send: the next
 * sweep puts its changes back to wait and takes them over.
 */
const CLAIM_STALE_MS = 10 * 60 * 1000;

/** A change whose send throws this many times is given up, and logged. */
const MAX_ATTEMPTS = 3;

/** How many trigger event ids a notice record remembers. */
const SEEN_EVENTS = 20;

/** Which way a liturgical change went: put on, or taken off. */
const DIRECTION = Object.freeze({ON: "on", OFF: "off"});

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
 * `at` is when it was written, in milliseconds; `attempts` counts sends
 * that threw.
 * @typedef {{
 *   date: string,
 *   roleSlug: string,
 *   kind: string,
 *   at: number,
 *   attempts?: number,
 * }} Waiting
 */

/**
 * A Person's notice record: changes waiting, changes a sweep has claimed
 * and is sending, since when, and the trigger events already counted.
 * @typedef {{
 *   pending?: Array<Waiting>,
 *   sending?: Array<Waiting>,
 *   sendingSince?: ?number,
 *   seenEvents?: Array<string>,
 * }} Notice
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
function roleKeys(service, catalog) {
  return new Set(Occ.liturgicalPlaces(service || {}, catalog || null)
      .map((p) => `${p.personId}|${p.roleSlug}`));
}

/**
 * Who this Service write put on a liturgical Role, and who it took off
 * one. A move between Roles is both; `stillTrue` drops the taken-off half.
 * @param {?Object<string, *>} before the Service before, or null
 * @param {?Object<string, *>} after the Service after, or null
 * @param {*=} catalog
 * @return {Array<Change>}
 */
function liturgyChanges(before, after, catalog) {
  const was = roleKeys(before, catalog);
  const now = roleKeys(after, catalog);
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
    if (!was.has(k)) add(k, DIRECTION.ON);
  });
  was.forEach((k) => {
    if (!now.has(k)) add(k, DIRECTION.OFF);
  });
  return out;
}

/**
 * The waiting list with one more change in it. Its opposite still waiting
 * (same date, same Role) is cancelled and nothing is added: the pick was
 * undone before anybody was told. The same change already waiting keeps
 * its first time. A change a sweep has claimed is not in `pending`, so an
 * undo of it is kept as a real change.
 * @param {Array<Waiting>} pending
 * @param {Waiting} entry
 * @return {Array<Waiting>}
 */
function withWaiting(pending, entry) {
  const list = (pending || []).filter(Boolean);
  const same = (/** @type {Waiting} */ w) =>
    w.date === entry.date && w.roleSlug === entry.roleSlug;
  if (list.some((w) => same(w) && w.kind !== entry.kind)) {
    return list.filter((w) => !(same(w) && w.kind !== entry.kind));
  }
  if (list.some((w) => same(w) && w.kind === entry.kind)) return list;
  return list.concat([entry]);
}

/**
 * A Person's waiting changes after one more from a Service write.
 * @param {Array<Waiting>} pending
 * @param {Change} change
 * @param {string} date YYYY-MM-DD
 * @param {number} atMs
 * @return {Array<Waiting>}
 */
function withChange(pending, change, date, atMs) {
  return withWaiting(pending, {
    date: date,
    roleSlug: change.roleSlug,
    kind: change.kind,
    at: atMs,
  });
}

/**
 * Claimed changes put back to wait, each cancelling against an undo that
 * arrived meanwhile — never told, so neither is told.
 * @param {Array<Waiting>} pending
 * @param {Array<Waiting>} entries
 * @return {Array<Waiting>}
 */
function putBack(pending, entries) {
  return (entries || []).reduce((p, w) => withWaiting(p, w), pending || []);
}

/**
 * The changes to tell now. Every one has done its HOLD_MS; and either all
 * of the Person's changes have, or the oldest has waited LONGEST_WAIT_MS.
 * @param {Array<Waiting>} pending
 * @param {number} nowMs
 * @return {Array<Waiting>}
 */
function dueEntries(pending, nowMs) {
  const list = (pending || []).filter(Boolean);
  const ripe = list.filter((w) => nowMs - Number(w.at) >= HOLD_MS);
  if (!ripe.length) return [];
  if (ripe.length === list.length) return ripe;
  const oldest = Math.min(...ripe.map((w) => Number(w.at)));
  return nowMs - oldest >= LONGEST_WAIT_MS ? ripe : [];
}

/**
 * The claim a sweep takes on a Person's record before it sends: the due
 * changes move from `pending` to `sending`. A live claim by another sweep
 * is left alone; a stale one goes back to wait first.
 * @param {?Notice} notice
 * @param {number} nowMs
 * @return {{due: Array<Waiting>, fields: ?Object<string, *>}} the changes
 *   claimed, and what to write (null: nothing)
 */
function claimFor(notice, nowMs) {
  const n = notice || {};
  let pending = (n.pending || []).filter(Boolean);
  const sending = (n.sending || []).filter(Boolean);
  let changed = false;
  if (sending.length) {
    if (nowMs - Number(n.sendingSince || 0) < CLAIM_STALE_MS) {
      return {due: [], fields: null};
    }
    pending = putBack(pending, sending);
    changed = true;
  }
  const due = dueEntries(pending, nowMs);
  if (!due.length) {
    return {
      due: [],
      fields: changed ? {
        pending: pending,
        sending: [],
        sendingSince: null,
        hasPending: pending.length > 0,
      } : null,
    };
  }
  const rest = pending.filter((w) => due.indexOf(w) === -1);
  return {
    due: due,
    fields: {
      pending: rest,
      sending: due,
      sendingSince: nowMs,
      hasPending: true,
    },
  };
}

/**
 * After the send: the claim is let go. Sent (or found untrue): the changes
 * are done. Outside the church's hours: they go back to wait. A send that
 * threw: they go back with one more attempt, until MAX_ATTEMPTS. Null when
 * the claim is no longer this sweep's — another took it over.
 * @param {?Notice} notice the record as it is now
 * @param {number} claimedAt the `sendingSince` this sweep wrote
 * @param {string} outcome "sent", "window" or "failed"
 * @param {Array<Waiting>} due what this sweep claimed
 * @return {?{fields: Object<string, *>, gaveUp: Array<Waiting>}}
 */
function finishFor(notice, claimedAt, outcome, due) {
  const n = notice || {};
  if (Number(n.sendingSince) !== Number(claimedAt)) return null;
  let pending = (n.pending || []).filter(Boolean);
  /** @type {Array<Waiting>} */
  let gaveUp = [];
  if (outcome === "window") pending = putBack(pending, due);
  if (outcome === "failed") {
    const tried = (due || []).map((w) =>
      Object.assign({}, w, {attempts: (Number(w.attempts) || 0) + 1}));
    gaveUp = tried.filter((w) => w.attempts >= MAX_ATTEMPTS);
    pending = putBack(pending,
        tried.filter((w) => w.attempts < MAX_ATTEMPTS));
  }
  return {
    fields: {
      pending: pending,
      sending: [],
      sendingSince: null,
      hasPending: pending.length > 0,
    },
    gaveUp: gaveUp,
  };
}

/**
 * Whether a trigger event is new to this record, and the ids to keep.
 * Firestore can deliver one event twice; counted twice, an undone pick's
 * taken-off would be held again and told.
 * @param {?Array<string>} seen
 * @param {?string} eventId
 * @return {{fresh: boolean, seen: Array<string>}}
 */
function recordEvent(seen, eventId) {
  const list = (seen || []).filter(Boolean);
  if (!eventId) return {fresh: true, seen: list};
  if (list.indexOf(eventId) !== -1) return {fresh: false, seen: list};
  return {fresh: true, seen: list.concat([eventId]).slice(-SEEN_EVENTS)};
}

/**
 * Split due changes into those still true on a fresh read, which are sent,
 * and the rest, which are dropped. A put-on is true while they hold that
 * Role. A taken-off is true while they do not, unless a true put-on for the
 * same date goes in the same message — a move. A past date, a Sunday not
 * happening, or a date not read is never true.
 * @param {string} personId
 * @param {Array<Waiting>} due
 * @param {Object<string, DateRead>} byDate
 * @param {string} today church-local YYYY-MM-DD
 * @param {*=} catalog
 * @return {{send: Array<Waiting>, drop: Array<Waiting>}}
 */
function stillTrue(personId, due, byDate, today, catalog) {
  /**
   * @param {Waiting} w
   * @return {?Array<string>} the Roles they hold that date, or null when
   *   the date cannot be told about
   */
  const rolesOn = (w) => {
    const read = byDate && byDate[w.date];
    if (!read || !read.happening || w.date < today) return null;
    return Occ.liturgicalPlaces(read.service || {}, catalog || null)
        .filter((p) => p.personId === personId)
        .map((p) => p.roleSlug);
  };
  const list = (due || []).filter(Boolean);
  const ons = list.filter((w) => {
    const roles = w.kind === DIRECTION.ON ? rolesOn(w) : null;
    return !!roles && roles.indexOf(w.roleSlug) !== -1;
  });
  const offs = list.filter((w) => {
    const roles = w.kind === DIRECTION.OFF ? rolesOn(w) : null;
    return !!roles && roles.indexOf(w.roleSlug) === -1 &&
      !ons.some((on) => on.date === w.date);
  });
  const send = list.filter((w) => ons.indexOf(w) !== -1 ||
    offs.indexOf(w) !== -1);
  return {send: send, drop: list.filter((w) => send.indexOf(w) === -1)};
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
  const on = list.filter((h) => h.kind === DIRECTION.ON);
  const off = list.filter((h) => h.kind === DIRECTION.OFF);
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
  claimFor,
  finishFor,
  recordEvent,
  stillTrue,
  noticeWords,
  notifyRequest,
  templatesForSendPath,
};
