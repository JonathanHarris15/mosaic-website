// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/trades-view.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// One Trade, as a row somebody can read and act on (MS-190, MS-216).
//
// `trade-core` says what is legal; this says what it LOOKS like from where you
// are standing. Every screen renders what this returns and decides nothing.
//
// ⚠ THE SAME DOCUMENT READS DIFFERENTLY FROM EACH END, and getting that wrong
// is the whole difficulty of the page. "You asked Sarah" and "Bob asked you"
// are one Trade in one state. So the row is always built FOR somebody, and the
// first thing it works out is whether the next move is theirs.
//
// ⚠ THE SPLIT IS WHOSE MOVE IT IS, NOT WHO STARTED IT. Who opened a
// conversation is a fact about the past and tells a reader nothing about what to
// do now. An invitation you received and an offer you received both need an
// answer from you today, and they belong together — even though one of them you
// began and the other you did not.

(function (global) {
    'use strict';

    const Core = (typeof require !== 'undefined')
        ? require('./trade-core.js')
        : /** @type {*} */ (global).TradeCore;

    const Roles = (typeof require !== 'undefined')
        ? require('./roles-core.js')
        : /** @type {*} */ (global).RolesCore;

    const Occurrences = (typeof require !== 'undefined')
        ? require('./events-occurrence-core.js')
        : /** @type {*} */ (global).EventsOccurrenceCore;

    // What somebody may do to this Trade from where they stand. Advisory: the
    // callable checks it all again, and the server's answer is the wall.
    /**
     * @param {*} trade
     * @param {string} personId
     * @return {*}
     */
    function actionsFor(trade, personId) {
        const none = {
            offer: false, refuse: false, accept: false, withdraw: false,
        };
        if (!trade || !personId) return none;
        if (Core.waitingOn(trade) === null) return none;

        const holder = trade.holderId === personId;
        const opener = trade.origin === Core.ORIGINS.INVITATION
            ? trade.holderId : trade.counterpartyId;

        // ⚠ YOU TAKE YOUR WORDS BACK WHILE YOU ARE WAITING; ONCE IT IS YOUR
        // MOVE, YOU ANSWER. Bob invites Sarah, Sarah offers, and now Bob has
        // both a Refuse and a Withdraw that do almost the same thing — except
        // Refuse tells her no and Withdraw says "never mind" and leaves her
        // guessing. Two buttons for one act is clutter, and the honest one wins.
        //
        // trade-core permits both; this narrows what is OFFERED, which is the
        // right way round. A screen may show less than the rules allow.
        const canWithdraw = personId === opener &&
            Core.waitingOn(trade) !== personId;

        if (trade.state === Core.STATES.INVITED) {
            return {
                // Replying means putting your own dates up — or none at all,
                // which settles it outright rather than waiting to be accepted.
                offer: !holder,
                refuse: !holder,
                accept: false,
                withdraw: canWithdraw,
            };
        }
        if (trade.state === Core.STATES.OFFERED) {
            return {
                offer: false,
                refuse: holder,
                accept: holder,
                withdraw: canWithdraw,
            };
        }
        return none;
    }

    // How it reads. Written from the reader's side of the conversation, in the
    // words they would use about it themselves.
    /**
     * @param {*} trade
     * @param {string} personId the reader
     * @param {(personId: string) => string} [nameOf]
     * @return {{headline: string, detail: string}}
     */
    function wordingFor(trade, personId, nameOf) {
        const name = nameOf || (id => id);
        const holder = trade.holderId === personId;
        const other = holder ? trade.counterpartyId : trade.holderId;
        const them = name(other);
        const place = trade.roleName || trade.assignment.roleSlug;
        const count = (trade.offered || []).length;

        if (trade.state === Core.STATES.INVITED) {
            return holder
                ? {
                    headline: 'You asked ' + them,
                    detail: 'Waiting to hear back about ' + place + '.',
                }
                : {
                    headline: them + ' asked you',
                    detail: 'They cannot make ' + place + '. You can offer one ' +
                        'of your own dates in return, or simply take it.',
                };
        }

        if (trade.state === Core.STATES.OFFERED) {
            return holder
                ? {
                    headline: them + ' will swap',
                    detail: count === 1
                        ? 'They will take ' + place + ' if you take theirs.'
                        : 'They will take ' + place + ' if you take one of ' +
                          'these ' + count + '.',
                }
                : {
                    headline: 'You offered ' + them + ' ' +
                        (count === 1 ? 'a date' : count + ' dates'),
                    detail: 'Waiting on them to pick one.',
                };
        }

        // Ended. Said in the past tense, and said at all — an offer that simply
        // stops being answered teaches somebody not to make the next one.
        if (trade.state === Core.STATES.SETTLED) {
            return {
                headline: 'Sorted with ' + them,
                detail: holder
                    ? them + ' has ' + place + ' now.'
                    : 'You have ' + place + ' now.',
            };
        }
        if (trade.state === Core.STATES.REFUSED) {
            return {
                // Either end can refuse, so who said it comes off the Trade,
                // not off which end the reader is on (MS-824: a holder who
                // refused an offer was being told "You said no" from the
                // other side).
                headline: trade.closedBy === personId ? 'You said no' : them + ' said no',
                detail: 'Nothing changed. ' + place + ' is still ' +
                    (holder ? 'yours' : 'theirs') + '.',
            };
        }
        // Withdrawn. Either the person who opened it took their words back, or
        // it was killed from outside the conversation — and those want quite
        // different sentences, because they leave the reader with different
        // thoughts about what to do next (MS-212).
        if (trade.closedBecause === Core.CAUSES.SETTLED) {
            return {
                headline: 'Sorted another way',
                detail: place + ' found somebody else while this was open.',
            };
        }
        if (trade.closedBecause === Core.CAUSES.FILLED) {
            return {
                headline: 'Somebody else was put in',
                detail: 'An editor filled ' + place + '. Nothing you could ' +
                    'have done faster.',
            };
        }
        if (trade.closedBecause === Core.CAUSES.GONE) {
            return {
                headline: 'That place has gone',
                detail: place + ' is no longer on the Event.',
            };
        }
        if (trade.closedBecause === Core.CAUSES.OFFER_GONE) {
            return holder
                ? {
                    headline: 'Their offer fell through',
                    detail: 'What ' + them + ' offered went to somebody else. ' +
                        place + ' is still looking for cover.',
                }
                : {
                    headline: 'Your offer fell through',
                    detail: 'What you offered went to somebody else, so the ' +
                        'swap for ' + place + ' ended.',
                };
        }
        if (trade.closedBecause === Core.CAUSES.KEPT) {
            return {
                headline: holder ? 'You kept it' : them + ' kept it',
                detail: (holder ? 'You are' : 'They are') + ' doing ' + place +
                    ' after all, so there is nothing to cover.',
            };
        }
        return { headline: 'Taken back', detail: 'Nothing changed.' };
    }

    // ── Somebody with no account is texted (MS-249) ─────────────────────────
    //
    // An invitation to a Person with no Linked User goes as a text with a link
    // to answer. The picker says beforehand whether it can, and the sent row
    // says afterwards whether it did, so the holder knows when to ask in
    // person instead. The church's hours are the send path's, so a held text
    // says "in the morning" rather than naming an hour.
    /** @type {Object<string, string>} */
    const TEXT_LINES = Object.freeze({
        sent: 'Texted',
        held: 'Will text them in the morning',
        failed: "Couldn't text them — ask them yourself",
        unreachable: 'No phone — ask them yourself',
    });

    /**
     * @param {*} person a directory Person
     * @return {?string}
     */
    function reachLabel(person) {
        const p = person || {};
        if (p.userId) return null;
        const phone = p.contact && typeof p.contact.phone === 'string' ? p.contact.phone.trim() : '';
        return phone ? "No account — we'll text them" : 'No account and no phone — ask them yourself';
    }

    /**
     * @param {*} trade
     * @param {string} personId
     * @return {?string}
     */
    function textLineFor(trade, personId) {
        if (!trade || trade.holderId !== personId) return null;
        const status = trade.invitationText && trade.invitationText.status;
        return TEXT_LINES[status] || null;
    }

    // Which kind of "waiting on you" a row is. Both want your answer and they
    // mean opposite things: somebody answering YOUR ask (the date is yours,
    // the one you would give away) and somebody asking YOU (the date is
    // theirs, the one you would take on). Read side by side as the same card,
    // so the screen marks them apart. Null for a row that is not your move.
    const KINDS = Object.freeze({
        answer: { label: 'Answer to your ask', icon: 'swap_horiz' },
        ask: { label: 'Asking you to cover', icon: 'front_hand' },
    });

    /** @param {*} trade @param {string} personId @return {?string} */
    function kindOf(trade, personId) {
        const holder = trade.holderId === personId;
        if (trade.state === Core.STATES.OFFERED && holder) return 'answer';
        if (trade.state === Core.STATES.INVITED && !holder) return 'ask';
        return null;
    }

    // One Trade as a row. `today` decides whether it is still live at all.
    /**
     * @param {*} trade
     * @param {*} options
     * @return {*}
     */
    function rowFor(trade, options) {
        const opts = options || {};
        const personId = opts.personId;
        const waiting = Core.waitingOn(trade);
        const words = wordingFor(trade, personId, opts.nameOf);
        const kind = kindOf(trade, personId);

        return {
            id: trade.id,
            key: trade.id,
            mine: trade.holderId === personId,
            // The one thing the page sorts on. Null once it has ended.
            waitingOnYou: !!waiting && waiting === personId,
            waitingOnThem: !!waiting && waiting !== personId,
            over: waiting === null,
            headline: words.headline,
            detail: words.detail,
            kind: kind,
            kindLabel: kind ? KINDS[kind].label : null,
            kindIcon: kind ? KINDS[kind].icon : null,
            // The Trade's place is always the holder's — so from the holder's
            // end it is yours, and from the other end it is theirs.
            placeLabel: trade.holderId === personId ? 'Your date' : 'Their date',
            can: actionsFor(trade, personId),
            offered: trade.offered || [],
            assignment: trade.assignment,
            eventName: trade.eventName,
            roleName: trade.roleName || trade.assignment.roleSlug,
            date: trade.assignment && trade.assignment.date,
            otherId: trade.holderId === personId
                ? trade.counterpartyId : trade.holderId,
            textLine: textLineFor(trade, personId),
        };
    }

    // Everything a person has going, as rows, split by whose move it is — plus
    // the ones that have ENDED and which this reader has not yet been told about
    // (MS-212).
    //
    // ⚠ THE ENDED ONES ARE A SEPARATE LIST, NOT A THIRD SORT ORDER. They want
    // nothing from the reader except to be read, and mixing a thing you must
    // answer with a thing you must merely notice is how both get ignored.
    /**
     * @param {Array<*>} trades
     * @param {*} options
     * @return {*}
     */
    function rowsFor(trades, options) {
        const opts = options || {};
        const all = trades || [];
        const rows = Core.liveOnes(all, opts.today).map(t => rowFor(t, opts));
        const ended = Core.noticesFor(all, opts.personId, opts.today)
            .map(t => rowFor(t, opts));

        return {
            all: rows.concat(ended),
            live: rows,
            // Waiting on you first, always. This is a page somebody opens
            // because something needs them, and burying that under what they
            // are waiting for would make them hunt for it.
            yours: rows.filter(r => r.waitingOnYou),
            theirs: rows.filter(r => r.waitingOnThem),
            ended: ended,
        };
    }

    // ── One swap per place ───────────────────────────────────────────────────
    //
    // ⚠ A PLACE YOU ASKED THREE PEOPLE ABOUT IS ONE SWAP, NOT THREE. Each ask is
    // its own Trade, but what the reader has going is one place looking for
    // somebody. So your asks are gathered by the place they are about — one
    // card, a line per person — and the tab counts places. An ask SENT TO you
    // stays its own: it is somebody else's place, and each one wants its own
    // answer.
    //
    // A place sits in front of you if ANY line on it waits on you; those lines
    // come first inside it. Ended rows are news, not swaps, and stay apart —
    // but each still counts, as it did before.
    /**
     * @param {*} rows what rowsFor returned
     * @return {{yours: Array<*>, theirs: Array<*>, count: number}}
     */
    function byPlace(rows) {
        const r = rows || { live: [], ended: [] };
        /** @type {Array<*>} */
        const groups = [];
        /** @type {Object<string, *>} */
        const mineByPlace = {};
        (r.live || []).forEach((/** @type {*} */ row) => {
            const placeKey = row.mine ? Core.assignmentKey(row.assignment) : null;
            let group = placeKey ? mineByPlace[placeKey] : null;
            if (!group) {
                group = {
                    key: placeKey ? 'place:' + placeKey : row.key,
                    mine: row.mine,
                    rows: [],
                    assignment: row.assignment,
                    date: row.date,
                    roleName: row.roleName,
                    eventName: row.eventName,
                    placeLabel: row.placeLabel,
                };
                groups.push(group);
                if (placeKey) mineByPlace[placeKey] = group;
            }
            group.rows.push(row);
        });
        groups.forEach(g => {
            g.rows = g.rows.filter((/** @type {*} */ x) => x.waitingOnYou)
                .concat(g.rows.filter((/** @type {*} */ x) => !x.waitingOnYou));
            g.waitingOnYou = g.rows[0].waitingOnYou;
        });
        return {
            yours: groups.filter(g => g.waitingOnYou),
            theirs: groups.filter(g => !g.waitingOnYou),
            count: groups.length + (r.ended || []).length,
        };
    }

    // How many things this person has not seen — the whole notification
    // (MS-215). Both halves count: something waiting on an answer, and something
    // that ended while they were not looking. The second is the one the first
    // cut missed, and it is the one that matters more — a person who is never
    // told their offer died concludes the app ate it.
    /**
     * @param {Array<*>} trades
     * @param {*} options
     * @return {*}
     */
    function needingYou(trades, options) {
        const rows = rowsFor(trades, options);
        return rows.yours.length + rows.ended.length;
    }

    // ── Who can be asked ─────────────────────────────────────────────────────

    // ⚠ HIDDEN MEANS ABSENT, NOT DISABLED (ADR-0021 §1). Somebody Inactive, or
    // hidden by a tag, must not appear at all: a greyed row saying why they
    // cannot help still prints the name the tag exists to hide, which is the tag
    // failing at the one job it has. `RolesCore.assignablePeople` already holds
    // that rule and this must not grow a second copy of it.
    //
    // People who FAIL VISIBILITY still appear (MS-529). Hiding them would make a
    // typed name vanish; the row is not selectable, with the locked reason.
    // People with no Linked User stay selectable on a public Event, and on a
    // members-only Event they already participate in.
    //
    // ⚠ A LINKED USER IS JUDGED AS A MEMBER. The picker cannot read other
    // people's ranks (users docs are own-only). Member is the account floor,
    // and it is who a members-only Event is for.
    /**
     * @param {Array<*>} people
     * @param {*} options
     * @return {Array<*>}
     */
    function askableFrom(people, options) {
        const opts = options || {};
        const already = opts.alreadyAsked || [];
        const occ = opts.occurrence || null;
        const eventIsPublic = Occurrences &&
            Occurrences.visibilityOf(occ) === 'public';
        const participantIds = (occ && occ.participantIds) ||
            opts.participantIds || [];

        const askable = Roles.assignablePeople(people, {
            rank: opts.rank, hidingTags: opts.hidingTags,
            // Whole tags and groups that do not serve (ADR 0086).
            nonServing: opts.nonServing, groups: opts.groups,
        }).filter(p =>
            p.id !== opts.personId && already.indexOf(p.id) === -1);
        const blocked = roleReasons(askable, opts.roleDef, opts.slot, people);

        return askable.map(p => inviteeRow(p, {
            holderId: opts.personId,
            alreadyAsked: already,
            eventIsPublic: eventIsPublic,
            participantIds: participantIds,
            occurrence: occ,
            roleReason: blocked[p.id] || null,
        }));
    }

    // ⚠ THE ROLE'S OWN RULES, BEFORE ANYBODY IS ASKED (ADR-0030). Settling a
    // Trade refuses somebody the Role does not allow, so an invitation to them
    // can only ever end in that refusal — the accident this stops. They stay
    // LISTED (a typed name must not vanish) and are greyed with the reason.
    //
    // A courtesy, like the cover list's: judged on what each person IS — sex,
    // tags, the allowlist, the groups they are in — without the Event's roster,
    // which a member cannot read. `inviteToTrade` judges the rest with the
    // roster in hand. A one-off job has no definition and no rules to break.
    /**
     * @param {Array<*>} askable who would be listed
     * @param {*} roleDef the Role as this Event runs it, or null
     * @param {*} slot the slot being handed on, or null
     * @param {Array<*>} people the whole directory, for line-up rules
     * @return {Object<string, string>} person id → why the Role refuses them
     */
    function roleReasons(askable, roleDef, slot, people) {
        const out = {};
        if (!roleDef || !slot || !askable.length) return out;
        Roles.candidatesFor(roleDef, slot, {
            people: askable, knownPeople: people || [],
            assigned: [], assignedElsewhere: [], relationships: [],
        }).forEach(c => {
            if (!c.eligible) out[c.personId] = c.reason;
        });
        return out;
    }

    // What a greyed row says. About the Role, never about the person — the
    // holder is reading a neighbour's name, and "Gus is a man" is not a
    // sentence the screen should be saying.
    const ROLE_REASON_TEXT = Object.freeze({
        sexMismatch: 'This Role is set aside for somebody else',
        sexUnknown: 'This Role asks for a man or a woman',
        missingRequiredTag: 'This Role asks for something they do not carry',
        excludedByTag: 'This Role is not one they are offered',
        notOnAllowlist: 'Only people on this Role’s list may take it',
        noOptionFits: 'This Role is set aside for somebody else',
        notInRequiredGroup: 'This Role is staffed from one group',
    });
    const ROLE_REASON_FALLBACK = 'The Role does not allow them to take this one';

    /**
     * @param {*} person
     * @param {*} opts
     * @return {*}
     */
    function inviteeRow(person, opts) {
        const hasLinkedUser = !!(person && person.userId);
        const linkedUserCanSee = hasLinkedUser && Occurrences &&
            Occurrences.canSee('member', opts.occurrence, person.id);
        const verdict = Core.inviteEligibility({
            inviteeId: person.id,
            holderId: opts.holderId,
            alreadyAsked: opts.alreadyAsked,
            eventIsPublic: opts.eventIsPublic === true,
            linkedUserCanSee: linkedUserCanSee,
            isParticipant: (opts.participantIds || []).indexOf(person.id) !== -1,
            roleEligible: !opts.roleReason,
        });
        let disabledReason = null;
        if (verdict.reason === Core.REASONS.NOT_VISIBLE) {
            disabledReason = Core.INVITE_NO_ACCOUNT_REASON;
        } else if (verdict.reason === Core.REASONS.NOT_ELIGIBLE) {
            disabledReason = ROLE_REASON_TEXT[opts.roleReason] || ROLE_REASON_FALLBACK;
        }
        return Object.assign({}, person, {
            selectable: verdict.ok,
            disabledReason: disabledReason,
        });
    }

    // Who is already in a conversation about this place — they cannot be asked
    // twice, and the picker should not offer them at all rather than refusing
    // after the tap.
    /**
     * @param {Array<*>} trades
     * @param {*} assignment
     * @param {string} today
     * @return {Array<string>}
     */
    function alreadyAsked(trades, assignment, today) {
        return Core.liveOnes(trades || [], today)
            .filter(t => Core.sameAssignment(t.assignment, assignment))
            .map(t => t.counterpartyId);
    }

    // How many more people may be asked. Zero renders the picker's own reason
    // rather than an empty list.
    /**
     * @param {Array<*>} trades
     * @param {*} assignment
     * @param {string} today
     * @return {number}
     */
    function invitesLeft(trades, assignment, today) {
        return Math.max(0, Core.MAX_INVITATIONS -
            Core.liveInvitationCount(trades, assignment, today));
    }

    const TradesView = {
        actionsFor,
        wordingFor,
        rowFor,
        rowsFor,
        byPlace,
        needingYou,
        askableFrom,
        alreadyAsked,
        invitesLeft,
        reachLabel,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = TradesView;
    } else {
        /** @type {*} */ (global).TradesView = TradesView;
    }
}(typeof window !== 'undefined' ? window : globalThis));
