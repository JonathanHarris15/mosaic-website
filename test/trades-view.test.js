const { test } = require('node:test');
const assert = require('node:assert');

const View = require('../public/trades-view.js');
const Core = require('../public/trade-core.js');

// One Trade, from each end (MS-190, MS-214, MS-216).
//
// ⚠ THE SAME DOCUMENT READS DIFFERENTLY DEPENDING ON WHERE YOU STAND, and that
// is the whole difficulty of the Commitments page. "You asked Sarah" and "Bob
// asked you" are one Trade in one state. Every row is therefore built FOR
// somebody, and the first thing it works out is whether the next move is theirs.

const TODAY = '2026-03-01';
const BOB = 'person-bob';
const SARAH = 'person-sarah';

const KIDS = { occurrenceId: 'occ-14', roleSlug: 'kids', slotId: 's1', date: '2026-03-14' };
const COFFEE = { occurrenceId: 'occ-28', roleSlug: 'coffee', slotId: 's1', date: '2026-03-28' };
const LAST_YEAR = { occurrenceId: 'occ-old', roleSlug: 'kids', slotId: 's1', date: '2025-12-07' };

const NAMES = { [BOB]: 'Bob', [SARAH]: 'Sarah' };
const nameOf = id => NAMES[id] || id;

const trade = over => Object.assign({
    id: 't1',
    origin: Core.ORIGINS.INVITATION,
    state: Core.STATES.INVITED,
    assignment: KIDS,
    roleName: 'Kids Ministry',
    eventName: 'Morning Service',
    holderId: BOB,
    counterpartyId: SARAH,
    offered: [],
    chosen: null,
}, over || {});

const rowFor = (t, personId) =>
    View.rowFor(t, { personId, today: TODAY, nameOf });

// ── Whose move is it ────────────────────────────────────────────────────────

test('an invitation waits on the person invited, from both sides', () => {
    const t = trade();

    assert.equal(rowFor(t, BOB).waitingOnThem, true);
    assert.equal(rowFor(t, BOB).waitingOnYou, false);
    assert.equal(rowFor(t, SARAH).waitingOnYou, true);
});

test('an offer waits on the holder, from both sides', () => {
    const t = trade({ state: Core.STATES.OFFERED, offered: [COFFEE] });

    assert.equal(rowFor(t, BOB).waitingOnYou, true);
    assert.equal(rowFor(t, SARAH).waitingOnThem, true);
});

test('one that has ended is waiting on nobody', () => {
    const t = trade({ state: Core.STATES.SETTLED });

    const row = rowFor(t, BOB);
    assert.equal(row.over, true);
    assert.equal(row.waitingOnYou, false);
    assert.equal(row.waitingOnThem, false);
});

// ── How it reads ────────────────────────────────────────────────────────────

test('the same invitation says two different things', () => {
    const t = trade();

    assert.equal(rowFor(t, BOB).headline, 'You asked Sarah');
    assert.equal(rowFor(t, SARAH).headline, 'Bob asked you');
});

test('an invitation tells the invited person both ways out', () => {
    // Offering something back and simply taking it are both normal answers.
    // Somebody who only wants to help should not have to work out that leaving
    // the picker empty is how you do it.
    const detail = rowFor(trade(), SARAH).detail;

    assert.match(detail, /offer one of your own/i);
    assert.match(detail, /simply take it/i);
});

test('an offer of one date and an offer of several read differently', () => {
    const one = trade({ state: Core.STATES.OFFERED, offered: [COFFEE] });
    const many = trade({
        state: Core.STATES.OFFERED, offered: [COFFEE, LAST_YEAR, KIDS],
    });

    assert.match(rowFor(one, BOB).detail, /if you take theirs/);
    assert.match(rowFor(many, BOB).detail, /one of these 3/);
});

test('a settled one says who ended up with the place', () => {
    const t = trade({ state: Core.STATES.SETTLED });

    assert.match(rowFor(t, BOB).detail, /Sarah has Kids Ministry now/);
    assert.match(rowFor(t, SARAH).detail, /You have Kids Ministry now/);
});

test('one killed by somebody else’s settlement says so, rather than vanishing',
    () => {
        // ⚠ Silence is what makes people stop using a system like this. An
        // offer that simply stops being answered teaches them not to make the
        // next one.
        const t = trade({
            state: Core.STATES.WITHDRAWN, closedBecause: 'settled',
        });

        const row = rowFor(t, SARAH);
        assert.equal(row.headline, 'Sorted another way');
        assert.match(row.detail, /found somebody else/);
    });

test('a refusal says plainly that nothing moved', () => {
    const t = trade({ state: Core.STATES.REFUSED });

    assert.match(rowFor(t, BOB).headline, /Sarah said no/);
    assert.match(rowFor(t, BOB).detail, /still yours/);
    assert.match(rowFor(t, SARAH).detail, /still theirs/);
});

// ── What you may do ─────────────────────────────────────────────────────────

test('the invited person may reply or refuse; the sender may only take it back',
    () => {
        const t = trade();

        assert.deepEqual(rowFor(t, SARAH).can,
            { offer: true, refuse: true, accept: false, withdraw: false });
        assert.deepEqual(rowFor(t, BOB).can,
            { offer: false, refuse: false, accept: false, withdraw: true });
    });

test('facing an offer, the holder accepts or refuses and the offerer waits',
    () => {
        const t = trade({ state: Core.STATES.OFFERED, offered: [COFFEE] });

        assert.deepEqual(rowFor(t, BOB).can,
            { offer: false, refuse: true, accept: true, withdraw: false });
        assert.deepEqual(rowFor(t, SARAH).can,
            { offer: false, refuse: false, accept: false, withdraw: false });
    });

test('an uninvited offer is the offerer’s to take back', () => {
    const t = trade({
        origin: Core.ORIGINS.OFFER, state: Core.STATES.OFFERED,
        offered: [COFFEE],
    });

    assert.equal(rowFor(t, SARAH).can.withdraw, true,
        'she opened it, so it is hers to take back');
    assert.equal(rowFor(t, BOB).can.withdraw, false);
});

test('nothing at all may be done to one that has ended', () => {
    [Core.STATES.SETTLED, Core.STATES.REFUSED, Core.STATES.WITHDRAWN]
        .forEach(state => {
            const can = rowFor(trade({ state }), BOB).can;
            assert.deepEqual(Object.values(can), [false, false, false, false],
                state);
        });
});

// ── The whole pile ──────────────────────────────────────────────────────────

test('the split is by whose move it is, not by who started it', () => {
    const pile = [
        trade({ id: 'asked-them' }),
        trade({ id: 'they-asked-me', holderId: SARAH, counterpartyId: BOB }),
        trade({
            id: 'they-offered', state: Core.STATES.OFFERED, offered: [COFFEE],
        }),
    ];

    const rows = View.rowsFor(pile, { personId: BOB, today: TODAY, nameOf });

    // Bob began one of these and not the other, and both need him today.
    assert.deepEqual(rows.yours.map(r => r.id).sort(),
        ['they-asked-me', 'they-offered']);
    assert.deepEqual(rows.theirs.map(r => r.id), ['asked-them']);
});

test('one whose date has passed is in no list at all', () => {
    const rows = View.rowsFor([trade({ assignment: LAST_YEAR })],
        { personId: BOB, today: TODAY, nameOf });

    assert.deepEqual(rows.all, []);
});

// ⚠ AN ENDED ONE COUNTS TOO (MS-212). This test used to assert 1 here, on the
// reading that a notification is for things wanting an answer. That was half of
// MS-215's criterion — "a waiting invitation OR AN ENDED OFFER" — and the half
// it dropped is the one that matters more: somebody who is never told their
// offer died concludes the app ate it.
test('the notification counts what needs you and what ended without you', () => {
    const pile = [
        trade({ id: 'a', holderId: SARAH, counterpartyId: BOB }),
        trade({ id: 'b' }),
        trade({ id: 'c', state: Core.STATES.SETTLED }),
    ];

    assert.equal(View.needingYou(pile, { personId: BOB, today: TODAY }), 2);

    // And what Bob himself ended does not count — that is his own news.
    const own = [trade({ id: 'c', state: Core.STATES.SETTLED, closedBy: BOB })];
    assert.equal(View.needingYou(own, { personId: BOB, today: TODAY }), 0);
});

// ── Who may be asked ────────────────────────────────────────────────────────

const PEOPLE = [
    // One `name` field — a Person has no firstName/lastName pair.
    { id: 'p1', name: 'Ann' },
    // ⚠ Inactive lives under `membership`, not on the Person. Getting that
    // wrong here would have made this test pass against code that filtered
    // nobody at all.
    { id: 'p2', name: 'Ben', membership: { inactive: true } },
    { id: 'p3', name: 'Cara', tags: ['tag-hidden'] },
    { id: 'p4', name: 'Dave', shepherdingHidden: true },
    { id: BOB, name: 'Bob' },
];

test('somebody Inactive is absent, not offered and refused', () => {
    const found = View.askableFrom(PEOPLE, {
        rank: 'member', hidingTags: [], personId: BOB,
    });

    assert.equal(found.find(p => p.id === 'p2'), undefined);
});

test('somebody a tag hides is absent — a greyed row still prints the name', () => {
    // ⚠ ADR-0021 §1. A blocked row saying why they cannot help still shows the
    // name the tag exists to hide, which is the tag failing at its one job.
    const found = View.askableFrom(PEOPLE, {
        rank: 'member', hidingTags: ['tag-hidden'], personId: BOB,
    });

    assert.equal(found.find(p => p.id === 'p3'), undefined);
    assert.equal(found.find(p => p.id === 'p4'), undefined);
});

test('you are never in your own picker', () => {
    const found = View.askableFrom(PEOPLE, {
        rank: 'member', hidingTags: [], personId: BOB,
    });

    assert.equal(found.find(p => p.id === BOB), undefined);
});

test('somebody already in a conversation about this place is not offered again',
    () => {
        const asked = View.alreadyAsked([trade({ counterpartyId: 'p1' })],
            KIDS, TODAY);
        const found = View.askableFrom(PEOPLE, {
            rank: 'member', hidingTags: [], personId: BOB, alreadyAsked: asked,
        });

        assert.equal(found.find(p => p.id === 'p1'), undefined,
            'asking twice is noise, and the picker should not offer it');
    });

test('somebody who refused can be offered again', () => {
    // A refusal answers one question. It is not a standing instruction.
    const asked = View.alreadyAsked(
        [trade({ counterpartyId: 'p1', state: Core.STATES.REFUSED })],
        KIDS, TODAY);

    assert.deepEqual(asked, []);
});

test('the picker knows how many more may be asked', () => {
    const live = [
        trade({ id: 'a', counterpartyId: 'p1' }),
        trade({ id: 'b', counterpartyId: 'p2' }),
    ];

    assert.equal(View.invitesLeft(live, KIDS, TODAY), 1);
    assert.equal(View.invitesLeft([], KIDS, TODAY), Core.MAX_INVITATIONS);
});

test('offers crowding in do not use up the three', () => {
    const live = [1, 2, 3, 4].map(n => trade({
        id: 'o' + n, origin: Core.ORIGINS.OFFER,
        state: Core.STATES.OFFERED, counterpartyId: 'p' + n, offered: [COFFEE],
    }));

    assert.equal(View.invitesLeft(live, KIDS, TODAY), Core.MAX_INVITATIONS);
});

// ── Visibility (MS-529 / MS-532) ────────────────────────────────────────────
//
// The picker still LISTS people who cannot see the Event — hiding a typed name
// would look like Mosaic did not recognise them. They are not selectable.

const PUBLIC_OCC = { id: 'occ-sun', visibility: 'public', participantIds: [] };
const MEMBER_OCC = { id: 'occ-youth', visibility: 'member', participantIds: [] };
const MEMBER_ON_IT = {
    id: 'occ-youth', visibility: 'member', participantIds: ['p1'],
};

const DIRECTORY = [
    { id: 'p1', name: 'Ann' },
    { id: 'p5', name: 'Eve', userId: 'uid-eve' },
    { id: BOB, name: 'Bob' },
];

test('an unlinked Person stays selectable on a public Event', () => {
    const found = View.askableFrom(DIRECTORY, {
        rank: 'member', hidingTags: [], personId: BOB,
        occurrence: PUBLIC_OCC,
    });
    const ann = found.find(p => p.id === 'p1');
    assert.ok(ann);
    assert.equal(ann.selectable, true);
    assert.equal(ann.disabledReason, null);
});

test('an unlinked Person is listed, not hidden, on a members-only Event', () => {
    const found = View.askableFrom(DIRECTORY, {
        rank: 'member', hidingTags: [], personId: BOB,
        occurrence: MEMBER_OCC,
    });
    const ann = found.find(p => p.id === 'p1');
    assert.ok(ann, 'hiding them would make a typed name vanish');
    assert.equal(ann.selectable, false);
    assert.equal(ann.disabledReason, Core.INVITE_NO_ACCOUNT_REASON);
    assert.equal(ann.disabledReason, "No account — can't invite on this event");
});

test('an unlinked participant on a members-only Event stays selectable', () => {
    const found = View.askableFrom(DIRECTORY, {
        rank: 'member', hidingTags: [], personId: BOB,
        occurrence: MEMBER_ON_IT,
    });
    const ann = found.find(p => p.id === 'p1');
    assert.equal(ann.selectable, true);
});

test('a Linked User who can see a members-only Event stays selectable', () => {
    const found = View.askableFrom(DIRECTORY, {
        rank: 'member', hidingTags: [], personId: BOB,
        occurrence: MEMBER_OCC,
    });
    const eve = found.find(p => p.id === 'p5');
    assert.equal(eve.selectable, true);
    assert.equal(eve.disabledReason, null);
});

// MS-249 / MS-527: the inviter learns who will be texted, and whether it went.

test('the picker says who will be texted when they have no account', () => {
    assert.strictEqual(View.reachLabel({ userId: 'u1', contact: { phone: '5550001' } }), null);
    assert.strictEqual(View.reachLabel({ contact: { phone: '5550001' } }), "No account — we'll text them");
    assert.strictEqual(View.reachLabel({ contact: { phone: '  ' } }), 'No account and no phone — ask them yourself');
    assert.strictEqual(View.reachLabel({}), 'No account and no phone — ask them yourself');
});

test('a sent invitation shows its text status, each on its own line', () => {
    const base = {
        id: 't9', origin: Core.ORIGINS.INVITATION, state: Core.STATES.INVITED,
        holderId: BOB, counterpartyId: SARAH, assignment: KIDS,
        eventName: 'Sunday Service', roleName: 'Kids',
    };
    const line = (/** @type {*} */ status) => View.rowFor(
        Object.assign({}, base, status ? { invitationText: { status } } : {}),
        { personId: BOB, nameOf: () => 'Sarah' }).textLine;
    assert.strictEqual(line('sent'), 'Texted');
    assert.strictEqual(line('held'), 'Will text them in the morning');
    assert.strictEqual(line('failed'), "Couldn't text them — ask them yourself");
    assert.strictEqual(line('unreachable'), 'No phone — ask them yourself');
    assert.strictEqual(line(null), null);
});

test('the person invited never sees the text status line', () => {
    const t = {
        id: 't9', origin: Core.ORIGINS.INVITATION, state: Core.STATES.INVITED,
        holderId: BOB, counterpartyId: SARAH, assignment: KIDS,
        invitationText: { status: 'sent' },
    };
    assert.strictEqual(View.rowFor(t, { personId: SARAH, nameOf: () => 'Bob' }).textLine, null);
});

// MS-824: either end can refuse. Who said no comes off the Trade.
test('a refusal says who refused, from either side', () => {
    const offer = {
        id: 't8', origin: Core.ORIGINS.OFFER, state: Core.STATES.REFUSED,
        holderId: BOB, counterpartyId: SARAH, assignment: KIDS, closedBy: BOB,
    };
    const name = (/** @type {string} */ id) => (id === BOB ? 'Bob' : 'Sarah');
    assert.strictEqual(View.wordingFor(offer, SARAH, name).headline, 'Bob said no');
    assert.strictEqual(View.wordingFor(offer, BOB, name).headline, 'You said no');
    const invite = Object.assign({}, offer, { origin: Core.ORIGINS.INVITATION, closedBy: SARAH });
    assert.strictEqual(View.wordingFor(invite, BOB, name).headline, 'Sarah said no');
    assert.strictEqual(View.wordingFor(invite, SARAH, name).headline, 'You said no');
});

// ── Which kind of "waiting on you" it is ────────────────────────────────────
//
// Two rows both want your answer and meant opposite things: somebody answering
// YOUR ask ("Ann will swap" — the date shown is yours, the one you give away)
// and somebody asking YOU ("Bob asked you" — the date shown is theirs, the one
// you would take on). Side by side they read as the same card.

test('an offer on your own place is an answer to your ask', () => {
    const row = rowFor(trade({ state: Core.STATES.OFFERED, offered: [COFFEE] }), BOB);
    assert.equal(row.kind, 'answer');
    assert.equal(row.kindLabel, 'Answer to your ask');
});

test('an invitation you received is somebody asking you', () => {
    const row = rowFor(trade(), SARAH);
    assert.equal(row.kind, 'ask');
    assert.equal(row.kindLabel, 'Asking you to cover');
});

test('the date on a row always says whose it is', () => {
    // The Trade's place is always the holder's, whichever end you read it from.
    assert.equal(rowFor(trade(), BOB).placeLabel, 'Your date');
    assert.equal(rowFor(trade(), SARAH).placeLabel, 'Their date');
});

test('a row waiting on them has no kind to tell apart', () => {
    assert.equal(rowFor(trade(), BOB).kind, null);
});

// ── The Role's own rules (ADR-0030) ─────────────────────────────────────────
//
// Settling a Trade refuses somebody the Role does not allow. So the picker must
// not let you ASK them: an invitation whose every answer ends in that refusal
// is the accident. They stay listed — hiding them would make a typed name
// vanish — but greyed, with the Role's reason in their words.

const Roles = require('../public/roles-core.js');

const WOMEN_ONLY = {
    id: 'kids', slug: 'kids', name: 'Kids Ministry',
    slots: [{ id: 's1' }],
    restrictions: [{ kind: Roles.RESTRICTIONS.ANY_OF, scope: 'person',
        options: [{ conditions: [{ kind: Roles.RESTRICTIONS.SEX, sex: 'female' }] }] }],
};
const SERVERS = [
    { id: 'p6', name: 'Fay', sex: 'female', userId: 'uid-fay' },
    { id: 'p7', name: 'Gus', sex: 'male', userId: 'uid-gus' },
    { id: 'p8', name: 'Hal', sex: 'male', userId: 'uid-hal', doesNotServe: true },
    { id: BOB, name: 'Bob' },
];
const askFor = (def, over) => View.askableFrom(SERVERS, Object.assign({
    rank: 'member', hidingTags: [], personId: BOB,
    occurrence: PUBLIC_OCC, roleDef: def, slot: def && def.slots[0],
}, over || {}));

test('somebody the Role allows can be asked', () => {
    const fay = askFor(WOMEN_ONLY).find(p => p.id === 'p6');
    assert.equal(fay.selectable, true);
    assert.equal(fay.disabledReason, null);
});

test('somebody the Role refuses is listed but cannot be asked, and says why', () => {
    const gus = askFor(WOMEN_ONLY).find(p => p.id === 'p7');
    assert.ok(gus, 'hiding them would make a typed name vanish');
    assert.equal(gus.selectable, false);
    assert.equal(gus.disabledReason, 'This Role is set aside for somebody else');
});

test('a Non-server is absent from the picker, whatever the Role', () => {
    assert.equal(askFor(WOMEN_ONLY).find(p => p.id === 'p8'), undefined);
    assert.equal(askFor(null).find(p => p.id === 'p8'), undefined);
});

test('a whole tag that does not serve takes its people out of the picker', () => {
    const found = View.askableFrom(
        SERVERS.map(p => (p.id === 'p6' ? Object.assign({}, p, { tags: ['tag-kids'] }) : p)),
        { rank: 'member', hidingTags: [], personId: BOB, occurrence: PUBLIC_OCC,
            nonServing: { tagIds: ['tag-kids'], groupIds: [] } });
    assert.equal(found.find(p => p.id === 'p6'), undefined);
});

test('a one-off job has no rules, so nobody is greyed for one', () => {
    const found = askFor(null);
    assert.equal(found.find(p => p.id === 'p7').selectable, true);
});

test('no account outranks the Role — the reason shown is the one to act on first', () => {
    const found = View.askableFrom(
        [{ id: 'p9', name: 'Ivo', sex: 'male' }, { id: BOB, name: 'Bob' }],
        { rank: 'member', hidingTags: [], personId: BOB, occurrence: MEMBER_OCC,
            roleDef: WOMEN_ONLY, slot: WOMEN_ONLY.slots[0] });
    assert.equal(found[0].selectable, false);
    assert.equal(found[0].disabledReason, Core.INVITE_NO_ACCOUNT_REASON);
});

// ── One swap per place, however many people you asked ───────────────────────
//
// Bob declines the 14th and asks Sarah, Ian and Josiah. That is ONE swap — one
// place looking for somebody — not three. The page draws it as one card with a
// line per person, and the tab counts it once.

const IAN = 'person-ian';
const JOSIAH = 'person-josiah';
const places = (/** @type {*} */ trades, /** @type {string} */ personId) =>
    View.byPlace(View.rowsFor(trades, { personId, today: TODAY, nameOf }));

test('three asks about one place are one swap', () => {
    const out = places([
        trade({ id: 'a', counterpartyId: SARAH }),
        trade({ id: 'b', counterpartyId: IAN }),
        trade({ id: 'c', counterpartyId: JOSIAH }),
    ], BOB);
    assert.strictEqual(out.count, 1);
    assert.strictEqual(out.yours.length, 0);
    assert.strictEqual(out.theirs.length, 1);
    assert.deepStrictEqual(out.theirs[0].rows.map((/** @type {*} */ r) => r.id), ['a', 'b', 'c']);
    assert.strictEqual(out.theirs[0].roleName, 'Kids Ministry');
    assert.strictEqual(out.theirs[0].date, '2026-03-14');
});

test('one of them answering puts the whole place in front of you, answer first', () => {
    const out = places([
        trade({ id: 'a', counterpartyId: SARAH }),
        trade({ id: 'b', counterpartyId: IAN, state: Core.STATES.OFFERED, offered: [COFFEE] }),
    ], BOB);
    assert.strictEqual(out.count, 1);
    assert.strictEqual(out.theirs.length, 0);
    assert.deepStrictEqual(out.yours[0].rows.map((/** @type {*} */ r) => r.id), ['b', 'a']);
    assert.strictEqual(out.yours[0].waitingOnYou, true);
});

test('somebody asking you is its own swap, and two places are two', () => {
    const out = places([
        trade({ id: 'a', counterpartyId: SARAH }),
        trade({ id: 'b', counterpartyId: IAN, assignment: COFFEE }),
        trade({ id: 'c', holderId: IAN, counterpartyId: BOB, assignment: COFFEE }),
    ], BOB);
    assert.strictEqual(out.count, 3);
    assert.strictEqual(out.yours.length, 1);
    assert.strictEqual(out.yours[0].mine, false);
});
