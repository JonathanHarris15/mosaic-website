// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/giver-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Giver Core — the pure model for Givers (MOS-26).
//
// A Giver is who a gift is from: a person, a couple or an organization, linked
// to zero or more People (CONTEXT.md, Giving and finance). What lives here, and
// nowhere else:
//
//   1. Member on a date. `memberOn` reads one Person's Membership Changes and
//      says whether they carried the Member tag on a given day. The server
//      gathers the changes (the Pastoral Record is elder-only); this decides.
//   2. The line a gift lands on. `lineForGift`: the member line when anyone
//      linked was a Member on the gift's date, otherwise the giver's own
//      outside line, otherwise the church's default outside line. Both
//      church lines are finance settings, never numbers baked in here,
//      because each church numbers its own lines. The answer carries a
//      reason a treasurer can read.
//   3. Finding the giver for a gift that came with only an email
//      (`matchGiver`): signed in, then a Giver's email, then a Person's
//      email, then a new Giver marked Needs a look.
//   4. What moving and merging do to gifts. A gift keeps its line; only
//      fixing WHO it is from re-files it: moving it to another giver,
//      merging givers, confirming a giver that needed a look, or changing
//      which People a giver is linked to. A Membership Change never does.
//      A line someone changed by hand (`lineByHand`) is kept, except when
//      the gift itself moves.
//
// A day is a 'YYYY-MM-DD' string in the church's time zone.
//
// Loaded as a classic <script> (window.GiverCore) and exported for Node;
// copied into functions/shared/ by scripts/sync-shared-to-functions.js.

(function (global) {
    'use strict';

    /** @typedef {{stage: ?string, inactive: boolean}} Membership */
    /** @typedef {{day: string, at: number, previous: Membership, next: Membership}} MembershipStep */
    /** @typedef {{name: string, current: Membership, changes: MembershipStep[]}} MembershipHistory */
    /** @typedef {{id?: string, kind: string, name: string, email?: string, address?: string, personIds: string[], outsideLineId: ?string, needsLook: boolean, mergedInto: ?string}} Giver */
    /** @typedef {{memberLineId?: ?string, outsideLineId?: ?string}} GiverSettings */
    /** @typedef {{lineId: ?string, member: boolean, reason: string}} LineAnswer */
    /** @typedef {{id: string, giverId: ?string, kind: string, date: string, lineId: ?string, lineReason?: string, lineByHand?: boolean}} GiftRow */
    /** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} BudgetLine */

    const KINDS = Object.freeze(['person', 'couple', 'organization']);

    const KIND_LABELS = Object.freeze({
        person: 'Person',
        couple: 'Couple',
        organization: 'Organization',
    });

    // The stages that carry the Member tag (CONTEXT.md, Membership Tag):
    // Moving Membership projects Member as well as its own tag.
    const MEMBER_STAGES = Object.freeze(['member', 'moving_membership']);

    const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);

    /** @param {string} day YYYY-MM-DD @return {string} "Mar 1, 2027" */
    function formatDay(day) {
        const [y, m, d] = String(day).split('-').map(Number);
        return `${MONTHS[m - 1]} ${d}, ${y}`;
    }

    /** @param {?Membership|undefined} m */
    function carriesMemberTag(m) {
        return !!m && !m.inactive && MEMBER_STAGES.indexOf(/** @type {string} */ (m.stage)) !== -1;
    }

    // ── Member on a date ────────────────────────────────────────────────────

    /**
     * Whether this Person carried the Member tag on `day`. The last change on
     * or before the day says where they stood; before their first change they
     * stood where that change started; with no change on file, their current
     * stage answers for every day.
     * @param {?MembershipHistory} history
     * @param {string} day
     * @return {boolean}
     */
    function memberOn(history, day) {
        if (!history) return false;
        const changes = (history.changes || []).slice()
            .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.at - b.at));
        if (!changes.length) return carriesMemberTag(history.current);
        /** @type {?MembershipStep} */
        let last = null;
        for (const c of changes) if (c.day <= day) last = c;
        return carriesMemberTag(last ? last.next : changes[0].previous);
    }

    // ── The line a gift lands on ────────────────────────────────────────────

    /**
     * @param {Giver} giver
     * @param {string} day the gift's date
     * @param {Record<string, MembershipHistory>} histories by Person id
     * @param {GiverSettings} settings
     * @return {LineAnswer}
     */
    function lineForGift(giver, day, histories, settings) {
        const s = settings || {};
        const outside = giver.outsideLineId || s.outsideLineId || null;
        /** @param {string} reason @return {LineAnswer} */
        const outsideGift = (reason) => (outside
            ? { lineId: outside, member: false, reason }
            : { lineId: null, member: false, reason: 'No default outside line chosen yet. Choose one on the Givers tab.' });

        if (giver.needsLook) return outsideGift('Needs a look: on the outside line until confirmed');
        const ids = giver.personIds || [];
        if (!ids.length) return outsideGift('Not linked to anyone in People');
        const member = ids.find((id) => memberOn((histories || {})[id], day));
        if (!member) return outsideGift(`No one linked was a Member on ${formatDay(day)}`);
        if (!s.memberLineId) {
            return { lineId: null, member: true, reason: 'No line for Member gifts chosen yet. Choose one on the Givers tab.' };
        }
        return { lineId: s.memberLineId, member: true, reason: `${histories[member].name} was a Member on ${formatDay(day)}` };
    }

    // ── Finding the giver ───────────────────────────────────────────────────

    /** @param {?string|undefined} email */
    function normalEmail(email) {
        return String(email || '').trim().toLowerCase();
    }

    /**
     * The giver standing at the end of a chain of merges, or null.
     * @template {{id?: string, mergedInto?: ?string}} G
     * @param {G[]} givers
     * @param {string} id
     * @return {?G}
     */
    function survivor(givers, id) {
        const byId = new Map(givers.map((g) => [g.id, g]));
        let g = byId.get(id) || null;
        const seen = new Set();
        while (g && g.mergedInto && !seen.has(g.id)) {
            seen.add(g.id);
            g = byId.get(g.mergedInto) || null;
        }
        return g;
    }

    /**
     * @param {{signedInPersonId?: ?string, email?: ?string, name?: ?string}} input
     * @param {Giver[]} givers
     * @param {Array<{id: string, name: string, email?: string}>} people
     * @return {{giverId: string, reason: string, ambiguous?: boolean, create?: undefined} | {create: Giver, reason: string, giverId?: undefined}}
     */
    function matchGiver(input, givers, people) {
        const email = normalEmail(input.email);
        const live = givers.filter((g) => !g.mergedInto);
        /** @param {string[]} personIds */
        const giverOf = (personIds) => live.filter((g) => (g.personIds || []).some((id) => personIds.indexOf(id) !== -1));
        /** @param {{id: string, name: string}} person @return {Giver} */
        const linkedTo = (person) => ({
            kind: 'person', name: person.name, email, address: '',
            personIds: [person.id], outsideLineId: null, needsLook: false, mergedInto: null,
        });

        if (input.signedInPersonId) {
            const own = giverOf([input.signedInPersonId]);
            if (own.length > 1) return { giverId: /** @type {string} */ (own[0].id), ambiguous: true, reason: 'Signed in, but on more than one giver' };
            if (own.length) return { giverId: /** @type {string} */ (own[0].id), reason: 'Signed in' };
            const person = people.find((p) => p.id === input.signedInPersonId)
                || { id: input.signedInPersonId, name: String(input.name || '').trim() };
            return { create: linkedTo(person), reason: 'Signed in; first gift' };
        }
        if (email) {
            const standing = [...new Set(givers.filter((g) => normalEmail(g.email) === email)
                .map((g) => survivor(givers, /** @type {string} */ (g.id))).filter(Boolean))];
            if (standing.length > 1) return { giverId: /** @type {string} */ (/** @type {Giver} */ (standing[0]).id), ambiguous: true, reason: 'Email is on more than one giver' };
            if (standing.length) return { giverId: /** @type {string} */ (/** @type {Giver} */ (standing[0]).id), reason: 'Email matches a giver' };

            const matches = people.filter((p) => normalEmail(p.email) === email);
            const theirs = giverOf(matches.map((p) => p.id));
            if (theirs.length > 1) return { giverId: /** @type {string} */ (theirs[0].id), ambiguous: true, reason: 'Email matches people on more than one giver' };
            if (theirs.length === 1) return { giverId: /** @type {string} */ (theirs[0].id), reason: 'Email matches someone on this giver' };
            if (matches.length === 1 && !theirs.length) return { create: linkedTo(matches[0]), reason: 'Email matches someone in People' };
        }
        return {
            create: {
                kind: 'person', name: String(input.name || '').trim() || email, email, address: '',
                personIds: [], outsideLineId: null, needsLook: true, mergedInto: null,
            },
            reason: email ? 'No giver or person has this email' : 'No email to match',
        };
    }

    // ── Moving, merging and re-filing ───────────────────────────────────────

    /**
     * The patch that re-files one gift row by the rule, or null when the row
     * is not a gift (a registration keeps the line its form points at).
     * @param {GiftRow} gift
     * @param {Giver} giver
     * @param {Record<string, MembershipHistory>} histories
     * @param {GiverSettings} settings
     */
    function refiled(gift, giver, histories, settings) {
        if (gift.kind !== 'gift') return null;
        const answer = lineForGift(giver, gift.date, histories, settings);
        return { lineId: answer.lineId, lineReason: answer.reason, lineByHand: false };
    }

    /**
     * Whether a ledger row belongs to a giver's list: a gift or a registration.
     * @param {{kind: string}} row
     */
    function isGiverRow(row) {
        return row.kind === 'gift' || row.kind === 'registration';
    }

    /**
     * Moving one gift to another giver. Its line is decided again, even if it
     * had been changed by hand: the hand change was about the old giver.
     * @param {GiftRow} gift
     * @param {Giver} to
     * @param {Record<string, MembershipHistory>} histories
     * @param {GiverSettings} settings
     */
    function planMove(gift, to, histories, settings) {
        return Object.assign({ giverId: /** @type {string} */ (to.id), who: to.name }, refiled(gift, to, histories, settings));
    }

    /**
     * A giver's own gifts re-filed after who it is changed. Gifts changed by
     * hand, and gifts whose line and reason come out the same, are left alone.
     * @param {Giver} giver
     * @param {GiftRow[]} gifts
     * @param {Record<string, MembershipHistory>} histories
     * @param {GiverSettings} settings
     * @return {Array<{id: string, patch: {lineId: ?string, lineReason: string, lineByHand: boolean}}>}
     */
    function planRefile(giver, gifts, histories, settings) {
        const out = [];
        for (const gift of gifts) {
            if (gift.giverId !== giver.id || gift.lineByHand) continue;
            const patch = refiled(gift, giver, histories, settings);
            if (!patch || (patch.lineId === gift.lineId && patch.lineReason === gift.lineReason)) continue;
            out.push({ id: gift.id, patch });
        }
        return out;
    }

    /** @param {string[]|undefined} a @param {string[]|undefined} b */
    function sameSet(a, b) {
        const x = new Set(a || []);
        const y = new Set(b || []);
        return x.size === y.size && [...x].every((v) => y.has(v));
    }

    /**
     * Whether saving `after` over `before` changes who the giver is, and so
     * re-files its gifts: confirming a giver that needed a look, or changing
     * its People. Name, email, address and its outside line never do.
     * @param {Giver} before
     * @param {Giver} after
     */
    function refilesOnSave(before, after) {
        return !!before.needsLook !== !!after.needsLook || !sameSet(before.personIds, after.personIds);
    }

    /**
     * Merging `from` into `into`. Every gift of `from` moves and is re-filed
     * by its own date. `into` keeps its name and kind, gains `from`'s People
     * and any contact detail it lacks; if that adds People, its own gifts are
     * re-filed too. `from` stays, pointing at `into`, so a later email
     * match still finds the survivor.
     * @param {Giver} from
     * @param {Giver} into
     * @param {GiftRow[]} gifts the rows of both givers
     * @param {Record<string, MembershipHistory>} histories
     * @param {GiverSettings} settings
     */
    function planMerge(from, into, gifts, histories, settings) {
        if (from.id === into.id) throw new Error('A giver cannot be merged into itself.');
        if (from.mergedInto || into.mergedInto) throw new Error('That giver is already merged into another.');
        const personIds = (into.personIds || []).slice();
        for (const id of from.personIds || []) if (personIds.indexOf(id) === -1) personIds.push(id);
        const after = Object.assign({}, into, { personIds });
        /** @type {Array<{id: string, patch: object}>} */
        const moved = gifts.filter((g) => g.giverId === from.id && isGiverRow(g))
            .map((g) => ({ id: g.id, patch: planMove(g, after, histories, settings) }));
        const own = sameSet(into.personIds, personIds) ? [] : planRefile(after, gifts, histories, settings);
        return {
            from: { mergedInto: /** @type {string} */ (into.id) },
            into: { personIds, email: into.email || from.email || '', address: into.address || from.address || '' },
            gifts: moved.concat(own),
        };
    }

    // ── Saving a giver ──────────────────────────────────────────────────────

    const ERROR_WORDS = Object.freeze({
        name: 'A giver needs a name, the way it should read on a statement.',
        kind: 'A giver is a person, a couple or an organization.',
        email: 'That email address does not look right.',
        people: 'The same person is linked twice, or someone linked is no longer in People.',
        line: 'A gift can only land on a revenue line with nothing under it.',
    });

    /** @param {string} code */
    function errorWords(code) {
        return /** @type {Record<string, string>} */ (ERROR_WORDS)[code] || 'This giver could not be saved.';
    }

    /**
     * @param {Giver} giver
     * @param {BudgetLine[]} lines
     * @return {string[]} error codes, empty when it may be saved
     */
    function validateGiver(giver, lines) {
        const errors = [];
        if (!String(giver.name || '').trim()) errors.push('name');
        if (KINDS.indexOf(giver.kind) === -1) errors.push('kind');
        const email = normalEmail(giver.email);
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('email');
        const ids = giver.personIds || [];
        if (new Set(ids).size !== ids.length) errors.push('people');
        if (giver.outsideLineId && !isGiftLine(lines, giver.outsideLineId)) errors.push('line');
        return errors;
    }

    /**
     * Whether a gift may land on this line: an active revenue line with
     * nothing under it.
     * @param {BudgetLine[]} lines
     * @param {?string} id
     */
    function isGiftLine(lines, id) {
        const line = lines.find((l) => l.id === id);
        return !!line && line.kind === 'revenue' && !line.retired && !lines.some((l) => l.parentId === line.id);
    }

    /**
     * The lines a gift may land on, by number: what the line pickers offer.
     * @param {BudgetLine[]} lines
     * @return {BudgetLine[]}
     */
    function giftLines(lines) {
        return lines.filter((l) => isGiftLine(lines, l.id)).sort((a, b) => a.number - b.number);
    }

    // ── The list ────────────────────────────────────────────────────────────

    /**
     * The Givers list: merged givers hidden, sorted by name, narrowed by a
     * search over name, email and linked People's names, and to those that
     * need a look when asked.
     * @template {Giver} G
     * @param {G[]} givers
     * @param {string} query
     * @param {boolean} needsLookOnly
     * @param {Record<string, {name: string}>} peopleById
     * @return {G[]}
     */
    function listGivers(givers, query, needsLookOnly, peopleById) {
        const q = String(query || '').trim().toLowerCase();
        return givers
            .filter((g) => !g.mergedInto && (!needsLookOnly || g.needsLook))
            .filter((g) => {
                if (!q) return true;
                const names = (g.personIds || []).map((id) => (peopleById[id] || { name: '' }).name);
                return [g.name, g.email || ''].concat(names).some((s) => String(s).toLowerCase().indexOf(q) !== -1);
            })
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    const GiverCore = {
        KINDS, KIND_LABELS, MEMBER_STAGES,
        formatDay, memberOn, lineForGift,
        normalEmail, survivor, matchGiver,
        isGiverRow, planMove, planRefile, refilesOnSave, planMerge,
        validateGiver, errorWords, isGiftLine, giftLines, listGivers,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = GiverCore;
    }
    if (global) {
        /** @type {any} */ (global).GiverCore = GiverCore;
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : null));
