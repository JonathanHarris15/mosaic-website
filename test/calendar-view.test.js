const { test } = require('node:test');
const assert = require('node:assert');

// MS-153 – MS-157 — the sentences a person actually reads.
//
// Every one of these is copy the design considered carefully, and copy left in
// a template is copy nobody tests. The picker's block reasons especially: the
// whole point of that screen is that an editor can see who was passed over AND
// why, so "returns a reason, never a boolean" is pinned here.

const View = require('../public/calendar-view.js');
const Core = require('../public/events-occurrence-core.js');
const Roles = require('../public/roles-core.js');

// ── A failure must never read as an empty church ──────────────────────────────

test('each way the Calendar can fail gets its own sentence', () => {
    // All of these render as an empty calendar if you let them, and "this church
    // has no events" is exactly what a real failure looks like from the outside.
    const fs = require('node:fs');
    const path = require('node:path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'calendar.js'), 'utf8');

    const CAUSES = [
        ['permission-denied', /permissions problem/],
        // Raised while a composite index is still building, for a few minutes
        // after a deploy. It fixes itself, so the wording must say so.
        ['failed-precondition', /index it needs is being built/],
        ['unavailable', /connection/],
    ];

    CAUSES.forEach(([code, wording]) => {
        assert.match(src, new RegExp("'" + code + "'"), code + ' is not distinguished');
        assert.match(src, wording, code + ' has no sentence of its own');
    });
});

// ── Small formatting ──────────────────────────────────────────────────────────

test('initials take the first and last name', () => {
    assert.strictEqual(View.initials('Bethany Croft'), 'BC');
    assert.strictEqual(View.initials('Caleb van der Munro'), 'CM');
    assert.strictEqual(View.initials('Prince'), 'P');
    assert.strictEqual(View.initials(''), '?');
    assert.strictEqual(View.initials(null), '?');
});

test('times read unhurried, in lower case', () => {
    assert.strictEqual(View.formatTime('19:00'), '7:00 pm');
    assert.strictEqual(View.formatTime('09:30'), '9:30 am');
    assert.strictEqual(View.formatTime('12:00'), '12:00 pm');
    assert.strictEqual(View.formatTime('00:15'), '12:15 am');
    assert.strictEqual(View.formatTime(''), '');
});

test('a list of things reads as a sentence, not a comma dump', () => {
    assert.strictEqual(View.listSentence(['Setup']), 'Setup');
    assert.strictEqual(View.listSentence(['Setup', 'Sound']), 'Setup and Sound');
    assert.strictEqual(View.listSentence(['Setup', 'Sound', 'Kids']), 'Setup, Sound and Kids');
    assert.strictEqual(View.listSentence([]), '');
});

// ── The visibility ladder ─────────────────────────────────────────────────────

test('every rung has a name, an icon, and a sentence saying who sees it', () => {
    // An editor has to tell five levels apart at a glance without reading
    // documentation, so a label alone is not enough.
    Core.VISIBILITY_ORDER.forEach(level => {
        assert.ok(View.visibilityLabel(level), level + ' has no label');
        assert.ok(View.visibilityIcon(level), level + ' has no icon');
        assert.ok(View.visibilityWho(level).length > 20, level + ' has no plain-language sentence');
    });
});

test('the ladder renders in model order', () => {
    assert.deepStrictEqual(
        View.visibilityLadder().map(r => r.level),
        Core.VISIBILITY_ORDER
    );
});

test('an unset rung reads as locked, not as anything reassuring', () => {
    assert.strictEqual(View.visibilityLabel(undefined), 'Not set');
    assert.strictEqual(View.visibilityIcon(undefined), 'lock');
    assert.match(View.visibilityWho(undefined), /Nobody can see this/);
});

test('the roster toggle is meaningless where everyone can see the Event anyway', () => {
    // At Anyone and Members, hiding the roster from "participants" hides it from
    // nobody. The design drops the control and explains rather than silently
    // doing nothing.
    assert.strictEqual(View.rosterToggleApplies('public'), false);
    assert.strictEqual(View.rosterToggleApplies('member'), false);
    assert.strictEqual(View.rosterToggleApplies('participant'), true);
    assert.strictEqual(View.rosterToggleApplies('editor'), true);
    assert.strictEqual(View.rosterToggleApplies('elder'), true);
});

// ── The recurrence sentence ───────────────────────────────────────────────────

test('a weekly pattern reads as one sentence', () => {
    assert.strictEqual(
        View.recurrenceSentence({ freq: 'weekly', startDate: '2026-07-01', weekday: 3, time: '19:00' }),
        'Every Wednesday at 7:00 pm, until further notice.'
    );
});

test('a fortnightly pattern says every other', () => {
    assert.strictEqual(
        View.recurrenceSentence({ freq: 'fortnightly', startDate: '2026-07-01', weekday: 3, time: '19:00' }),
        'Every other Wednesday at 7:00 pm, until further notice.'
    );
});

test('a monthly pattern names which weekday of the month', () => {
    // The model repeats the same weekday-of-month, so the sentence has to say
    // so — "every month" would leave the editor guessing which Wednesday.
    assert.strictEqual(
        View.recurrenceSentence({ freq: 'monthly', startDate: '2026-07-01', weekday: 3, time: '19:00' }),
        'The first Wednesday of the month at 7:00 pm, until further notice.'
    );
    assert.match(
        View.recurrenceSentence({ freq: 'monthly', startDate: '2026-07-15', weekday: 3 }),
        /^The third Wednesday of the month/
    );
});

test('a one-off says once, and does not carry on', () => {
    const s = View.recurrenceSentence({ freq: 'once', startDate: '2026-07-15', time: '19:00' });
    assert.strictEqual(s, 'Once, on Wednesday 15 July at 7:00 pm.');
    assert.ok(!/until further notice/.test(s), 'a single date has nothing to carry on');
});

test('an ending is named rather than left implied', () => {
    assert.match(
        View.recurrenceSentence({
            freq: 'weekly', startDate: '2026-07-01', weekday: 3, time: '19:00',
            ends: { kind: 'onDate', date: '2026-09-30' },
        }),
        /until 30 September\.$/
    );
    assert.match(
        View.recurrenceSentence({
            freq: 'weekly', startDate: '2026-07-01', weekday: 3, time: '19:00',
            ends: { kind: 'afterCount', count: 12 },
        }),
        /, 12 times\.$/
    );
});

test('a pattern with no time still reads as a sentence', () => {
    assert.strictEqual(
        View.recurrenceSentence({ freq: 'weekly', startDate: '2026-07-01', weekday: 3 }),
        'Every Wednesday, until further notice.'
    );
});

test('the next few dates are the chips under the sentence', () => {
    const dates = View.nextDates({ freq: 'weekly', startDate: '2026-07-01', weekday: 3 }, '2026-07-01', 5);
    assert.deepStrictEqual(dates, ['2026-07-01', '2026-07-08', '2026-07-15', '2026-07-22', '2026-07-29']);
});

// ── The month grid ────────────────────────────────────────────────────────────

test('the grid is Sunday-start and always whole weeks', () => {
    const cells = View.monthGrid('2026-07', []);
    assert.strictEqual(cells.length % 7, 0);
    assert.strictEqual(cells[0].date, '2026-06-28', 'the leading days of the previous month fill the corner');
    assert.ok(cells.some(c => c.date === '2026-07-31' && c.inMonth));
});

test('a month that needs six rows gets six, rather than hiding real dates', () => {
    // August 2026 starts on a Saturday, so five rows cannot hold it. Truncating
    // would hide dates from the one screen whose job is showing them.
    const cells = View.monthGrid('2026-08', []);
    assert.strictEqual(cells.length, 42);
    assert.ok(cells.some(c => c.date === '2026-08-31' && c.inMonth));
});

test('out-of-month days are marked so they can be dimmed', () => {
    const cells = View.monthGrid('2026-07', []);
    assert.strictEqual(cells[0].inMonth, false);
    assert.strictEqual(cells.find(c => c.date === '2026-07-01').inMonth, true);
});

test('today is marked, and only today', () => {
    const cells = View.monthGrid('2026-07', [], '2026-07-15');
    assert.strictEqual(cells.filter(c => c.isToday).length, 1);
    assert.strictEqual(cells.find(c => c.isToday).date, '2026-07-15');
});

test('a cell carries its events, and flags the ones that need sorting', () => {
    const declined = {
        id: 'a', date: '2026-07-15', name: 'Midweek',
        assignments: [{ personId: 'p1', roleSlug: 'kids', slotId: 's1', state: 'declined' }],
    };
    const calm = {
        id: 'b', date: '2026-07-16', name: 'Prayer',
        assignments: [{ personId: 'p2', roleSlug: 'kids', slotId: 's1', state: 'pending' }],
    };
    const cells = View.monthGrid('2026-07', [declined, calm]);

    assert.strictEqual(cells.find(c => c.date === '2026-07-15').needsAttention, true);
    assert.strictEqual(cells.find(c => c.date === '2026-07-16').needsAttention, false,
        'Pending is the resting state — if every unconfirmed assignment shouts, nothing does');
    assert.strictEqual(cells.find(c => c.date === '2026-07-15').events.length, 1);
});

test('an empty month is still a grid, not a message', () => {
    const cells = View.monthGrid('2026-07', []);
    assert.ok(cells.length > 0);
    assert.ok(cells.every(c => c.events.length === 0));
});

// ── Week grouping ─────────────────────────────────────────────────────────────

test('the list view groups by week, in date order', () => {
    const groups = View.weekGroups([
        { id: 'b', date: '2026-07-22' },
        { id: 'a', date: '2026-07-15' },
        { id: 'c', date: '2026-07-16' },
    ]);

    assert.strictEqual(groups.length, 2);
    assert.deepStrictEqual(groups[0].events.map(e => e.id), ['a', 'c']);
    assert.deepStrictEqual(groups[1].events.map(e => e.id), ['b']);
});

test('only the current week is labelled "this week"', () => {
    const groups = View.weekGroups([{ id: 'a', date: '2026-07-15' }, { id: 'b', date: '2026-07-22' }], '2026-07-16');
    assert.match(groups[0].label, /this week$/);
    assert.ok(!/this week/.test(groups[1].label));
});

// ── The picker's reasons ──────────────────────────────────────────────────────

test('an eligible person has no reason', () => {
    assert.strictEqual(View.blockReason({ personId: 'p1', eligible: true }), null);
});

test('every ineligibility the model can produce yields a reason, never a boolean', () => {
    // A boolean here would turn the picker back into a silent omission with
    // extra steps. Every reason the model knows must have words.
    Object.keys(Roles.REASONS).forEach(key => {
        const reason = View.blockReason(
            { personId: 'p1', eligible: false, reason: Roles.REASONS[key] },
            { people: [] }
        );
        assert.strictEqual(typeof reason, 'string', Roles.REASONS[key] + ' produced no words');
        assert.ok(reason.length > 3, Roles.REASONS[key] + ' produced an empty subtitle');
    });
});

test('a reason the model does not know still gets words', () => {
    const reason = View.blockReason({ personId: 'p1', eligible: false, reason: 'somethingNew' }, {});
    assert.strictEqual(reason, 'Cannot take this place');
});

test('a sex rule is named by the sex it asked for, which rides on the reason', () => {
    assert.strictEqual(
        View.blockReason({ eligible: false, reason: Roles.REASONS.SEX_MISMATCH, wantsSex: 'female' }, {}),
        'This Role needs a woman'
    );
    assert.strictEqual(
        View.blockReason({ eligible: false, reason: Roles.REASONS.SEX_MISMATCH, wantsSex: 'male' }, {}),
        'This Role needs a man'
    );
});

test('a woman refused by a rule for men is told it needs a man, from RolesCore itself', () => {
    const role = { slug: 'r', slots: [{ id: 's1' }], restrictions: [{ kind: Roles.RESTRICTIONS.SEX, sex: 'female' }] };
    const verdict = Roles.candidatesFor(role, role.slots[0], { people: [{ id: 'm', name: 'M', sex: 'male' }] })[0];
    assert.strictEqual(View.blockReason(verdict, {}), 'This Role needs a woman');
});

// The two "already busy" reasons are deliberately separate (ADR-0020).
// ALREADY_ASSIGNED is a second slot of THIS Role; SERVING_ELSEWHERE is another
// Role the same morning. They used to be one, which is how the liturgy ended up
// faked in as a seat and tripping this Role's relationship rules.

test('already assigned means this Role, and needs no list of elsewhere', () => {
    assert.strictEqual(
        View.blockReason(
            { eligible: false, reason: Roles.REASONS.ALREADY_ASSIGNED },
            { otherRoles: ['Setup', 'Sound'] }
        ),
        'Already in this Role'
    );
});

test('serving elsewhere names where, rather than leaving the editor hunting', () => {
    assert.strictEqual(
        View.blockReason(
            { eligible: false, reason: Roles.REASONS.SERVING_ELSEWHERE },
            { otherRoles: ['Setup', 'Sound'] }
        ),
        'Already serving this morning — Setup and Sound'
    );
});

test('serving elsewhere still says so when the Roles cannot be named', () => {
    assert.strictEqual(
        View.blockReason({ eligible: false, reason: Roles.REASONS.SERVING_ELSEWHERE }, {}),
        'Already serving this morning'
    );
});

test('being off an allowlist says so plainly, never "cannot take this place"', () => {
    assert.strictEqual(
        View.blockReason({ eligible: false, reason: Roles.REASONS.NOT_ON_ALLOWLIST }, {}),
        'Not on the list of people who do this Role'
    );
});

test('a relationship conflict names the person it clashes with', () => {
    assert.strictEqual(
        View.blockReason(
            { eligible: false, reason: Roles.REASONS.RELATIONSHIP_CONFLICT, conflictsWith: 'p2' },
            { people: [{ id: 'p2', name: 'Caleb Munro' }] }
        ),
        'Married to Caleb Munro, who is already in this Role'
    );
});

test('a group requirement names the group', () => {
    assert.strictEqual(
        View.blockReason(
            { eligible: false, reason: Roles.REASONS.NOT_IN_REQUIRED_GROUP },
            { groupName: 'Kids Ministry' }
        ),
        'Not in the Kids Ministry group'
    );
});

test('an inactive person is not proposed, and is told so plainly', () => {
    assert.strictEqual(
        View.blockReason({ eligible: false, reason: Roles.REASONS.INACTIVE }, {}),
        'No longer active'
    );
});

test('the fairness note sits in the same slot a reason would', () => {
    // Which is also where an auto-assign suggestion will sit later, so no
    // relayout is needed then.
    assert.strictEqual(
        View.fairnessNote({ personId: 'p1', eligible: true }, { groupName: 'Kids Ministry', lastServed: '6 weeks ago' }),
        'Kids Ministry group · last served 6 weeks ago'
    );
});

// ── Changing a pattern ────────────────────────────────────────────────────────

const orphan = (date, n) => ({
    date: date,
    assignments: Array.from({ length: n }, (_, i) => ({ personId: 'p' + i })),
});

test('each row says exactly what its choice will do', () => {
    assert.strictEqual(
        View.orphanOutcome(orphan('2026-07-01', 4), 'delete'),
        'This one goes, and so do its 4 assignments.'
    );
    assert.strictEqual(
        View.orphanOutcome(orphan('2026-07-01', 4), 'move'),
        'This one moves onto the new pattern, and its 4 assignments come with it.'
    );
});

test('one assignment is not "1 assignments"', () => {
    assert.match(View.orphanOutcome(orphan('2026-07-01', 1), 'delete'), /its 1 assignment\./);
});

test('the footer recomputes from the choices', () => {
    const orphans = [orphan('2026-07-01', 2), orphan('2026-07-08', 3), orphan('2026-07-15', 1)];
    assert.strictEqual(
        View.orphanSummary(orphans, { '2026-07-01': 'move', '2026-07-08': 'delete', '2026-07-15': 'delete' }),
        '1 moving, 2 going — which loses 4 assignments.'
    );
});

test('when nothing is being deleted, the footer says nothing is lost', () => {
    const orphans = [orphan('2026-07-01', 2), orphan('2026-07-08', 3)];
    assert.strictEqual(
        View.orphanSummary(orphans, { '2026-07-01': 'move', '2026-07-08': 'move' }),
        '2 dates moving. Nothing is lost.'
    );
});

test('Move is the default, so an undecided row counts as moving', () => {
    assert.strictEqual(View.orphanSummary([orphan('2026-07-01', 2)], {}), '1 date moving. Nothing is lost.');
});

// ── The past-event question ───────────────────────────────────────────────────

test('the prompt uses small words for small numbers', () => {
    const four = { assignments: Array.from({ length: 4 }, (_, i) => ({ personId: 'p' + i, state: 'pending' })) };
    assert.strictEqual(View.unconfirmedPrompt(four), 'Four people were never confirmed. Did they serve?');
});

test('one person is singular', () => {
    assert.strictEqual(
        View.unconfirmedPrompt({ assignments: [{ personId: 'p1', state: 'pending' }] }),
        'One person was never confirmed. Did they serve?'
    );
});

test('nothing unconfirmed renders nothing — a prompt with nothing to ask is a nag', () => {
    assert.strictEqual(View.unconfirmedPrompt({ assignments: [] }), null);
    assert.strictEqual(View.unconfirmedPrompt({ assignments: [{ personId: 'p1', state: 'confirmed' }] }), null);
    assert.strictEqual(View.unconfirmedPrompt({}), null);
});

test('a declined assignment is never a question', () => {
    assert.strictEqual(
        View.unconfirmedPrompt({ assignments: [{ personId: 'p1', state: 'declined' }] }),
        null,
        'they told us — there is nothing to ask'
    );
});

test('the tick-list footer recomputes, and says "for good"', () => {
    const questions = [{ personId: 'p1' }, { personId: 'p2' }, { personId: 'p3' }, { personId: 'p4' }];
    assert.strictEqual(
        View.serveTickSummary(questions, { p1: true, p2: true }),
        '2 serves recorded. 2 stay unanswered, for good.'
    );
    assert.strictEqual(
        View.serveTickSummary(questions, {}),
        'Nothing recorded. All 4 stay unanswered, for good.'
    );
    assert.strictEqual(
        View.serveTickSummary(questions, { p1: true, p2: true, p3: true, p4: true }),
        'All 4 serves recorded.'
    );
});

// ── Upcoming ──────────────────────────────────────────────────────────────────

const OCCURRENCES = [
    {
        id: 'b', date: '2026-07-19', name: 'Prayer Evening',
        assignments: [{ personId: 'me', roleSlug: 'prayer', slotId: 's1', state: 'pending', label: 'Prayer' }],
    },
    {
        id: 'a', date: '2026-07-15', name: 'Midweek Gathering',
        assignments: [
            { personId: 'me', roleSlug: 'kids', slotId: 's1', state: 'confirmed', label: 'Kids Ministry' },
            { personId: 'p9', roleSlug: 'kids', slotId: 's2', state: 'declined', label: 'Kids Ministry' },
        ],
    },
];

test('the rail is derived from the events themselves, and sorted by date', () => {
    // Never a second list. A parallel list is a list that goes stale.
    const mine = View.myCommitments(OCCURRENCES, 'me');
    assert.deepStrictEqual(mine.map(c => c.date), ['2026-07-15', '2026-07-19']);
    assert.deepStrictEqual(mine.map(c => c.roleLabel), ['Kids Ministry', 'Prayer']);
});

test('the block reads the month it is under, and asks for nothing of its own', () => {
    // It had a window and a query of its own — today through a fortnight,
    // whatever month the grid was on — because it sat at the TOP of the page
    // where nothing said which month it meant. Under the grid, it answers for
    // the rows the grid already has, so there is no second read to keep in step
    // and no window to pick.
    assert.strictEqual(View.upcomingRange, undefined,
        'the block still has a range of its own to fetch');
    assert.strictEqual(View.UPCOMING_WINDOWS, undefined,
        'the block still has windows to choose between');
    assert.strictEqual(View.upcomingWindow, undefined);
});

test('a day already gone is not something you have on', () => {
    // The card is about what is coming. A serve you have already done sitting
    // under "Upcoming" reads as a thing still to do.
    const withPast = [
        { id: 'gone', date: '2026-07-01', name: 'Pluckers Trivia', isPast: true,
          assignments: [{ personId: 'me', roleSlug: 'contestants', slotId: 's1', state: 'confirmed', label: 'Contestants' }] },
    ].concat(OCCURRENCES);

    const mine = View.myCommitments(withPast, 'me');
    assert.deepStrictEqual(mine.map(c => c.date), ['2026-07-15', '2026-07-19']);
});

test('a month with nothing left in it says so plainly', () => {
    // A month entirely behind you is the empty case, not an error — and the
    // sentence does not name the month, because the heading above it does.
    const allPast = [
        { id: 'gone', date: '2026-07-29', name: 'Pluckers Trivia', isPast: true,
          assignments: [{ personId: 'me', roleSlug: 'contestants', slotId: 's1', state: 'confirmed', label: 'Contestants' }] },
    ];
    const mine = View.myCommitments(allPast, 'me');
    assert.deepStrictEqual(mine, []);
    assert.strictEqual(View.myCommitmentsSentence(mine), 'Nothing on for you.');
});

test('the rail carries somebody else’s nothing', () => {
    assert.deepStrictEqual(View.myCommitments(OCCURRENCES, 'nobody'), []);
    assert.deepStrictEqual(View.myCommitments(OCCURRENCES, null), []);
});

test('each commitment carries its state and tone for the dot', () => {
    const mine = View.myCommitments(OCCURRENCES, 'me');
    assert.strictEqual(mine[0].stateLabel, 'Confirmed');
    assert.strictEqual(mine[0].tone, 'good');
    assert.strictEqual(mine[1].tone, 'calm');
});

test('the summary sentence counts what is still waiting on your yes', () => {
    const mine = View.myCommitments(OCCURRENCES, 'me');
    assert.strictEqual(
        View.myCommitmentsSentence(mine),
        '2 things. 1 still waiting on your yes.'
    );
});

// It used to name every place, which meant the same Role on two dates printed
// its name twice — "2 things — Set-up and Set-up." That reads as a bug even
// when it is true, and the rows saying exactly that sit right underneath.
test('past one it counts rather than naming, so a repeat cannot read as a bug', () => {
    const twice = [
        { roleLabel: 'Set-up', state: 'pending' },
        { roleLabel: 'Set-up', state: 'pending' },
    ];
    const sentence = View.myCommitmentsSentence(twice);
    assert.strictEqual(sentence, '2 things, all still waiting on your yes.');
    assert.doesNotMatch(sentence, /Set-up.*Set-up/);
});

test('one IS named — there is no repetition to trip over', () => {
    assert.strictEqual(
        View.myCommitmentsSentence([{ roleLabel: 'Setup', state: 'pending' }]),
        'Setup, still waiting on your yes.'
    );
});

test('with nothing outstanding the sentence does not invent a nag', () => {
    const confirmed = [{ roleLabel: 'Setup', state: 'confirmed' }];
    assert.strictEqual(View.myCommitmentsSentence(confirmed), 'Setup, answered.');
    assert.strictEqual(
        View.myCommitmentsSentence([
            { roleLabel: 'Setup', state: 'confirmed' },
            { roleLabel: 'Kids', state: 'confirmed' },
        ]),
        '2 things, all answered.'
    );
});

// The card and the Commitments page were the last two surfaces still
// disagreeing about one word. "Pending" is the organiser's word for their own
// wait; this card answers "what am I down for", so it uses the owner's.
test('the card reads Unconfirmed to the person it is about', () => {
    const mine = View.myCommitments(OCCURRENCES, 'me');
    const waiting = mine.find(c => c.state === 'pending');
    assert.strictEqual(waiting.stateLabel, 'Unconfirmed');
});

test('the empty sentence does not repeat the month in the heading', () => {
    assert.strictEqual(View.myCommitmentsSentence([]), 'Nothing on for you.');
    // Nothing left over from when it took a window's words.
    assert.strictEqual(View.myCommitmentsSentence([], 'the next month'), 'Nothing on for you.');
});

// ── The liturgy on the card (MS-828) ──────────────────────────────────────────
//
// A Music Helper who only checks the Calendar must not read the card as "you
// are free that week". The liturgy is fields on the Sunday's service record,
// not Assignments, so it arrives as `services` and is shown, never answered.

const SUNDAY = '2026-07-19';
const SERVICES = [
    { date: SUNDAY, preacherId: 'p9', musicHelpers: [{ name: 'Me', id: 'me' }] },
    // A Sunday already behind us.
    { date: '2026-07-05', musicLeaderId: 'me' },
];

test('a liturgical Role reaches the card, read-only and on the booklet', () => {
    const mine = View.myCommitments([], 'me', [], { services: SERVICES, today: '2026-07-10' });
    assert.strictEqual(mine.length, 1, 'the past Sunday is dropped; the coming one is kept');
    const row = mine[0];
    assert.strictEqual(row.date, SUNDAY);
    assert.strictEqual(row.roleLabel, 'Music Helper');
    assert.strictEqual(row.eventName, 'Sunday Service');
    assert.strictEqual(row.answerable, false);
    assert.strictEqual(row.liturgical, true);
    assert.strictEqual(row.stateLabel, 'On the booklet', 'the same words the Commitments page uses');
    assert.notStrictEqual(row.state, 'pending', 'it must never draw Confirm/Decline');
});

test('a Servant Role and a liturgical Role on one Sunday are two rows', () => {
    const occurrences = [{
        id: 'sunday_service_' + SUNDAY, date: SUNDAY, name: 'Sunday Service',
        assignments: [{ personId: 'me', roleSlug: 'sound_desk', slotId: 's1', state: 'pending', label: 'Sound desk' }],
    }];
    const mine = View.myCommitments(occurrences, 'me', DEFS, { services: SERVICES, today: '2026-07-10' });
    assert.deepStrictEqual(mine.map((/** @type {any} */ c) => c.roleLabel).sort(), ['Music Helper', 'Sound desk']);
    assert.deepStrictEqual(mine.map((/** @type {any} */ c) => c.answerable).sort(), [false, true]);
});

test('without services the card is what it always was', () => {
    const before = View.myCommitments(OCCURRENCES, 'me');
    assert.deepStrictEqual(before.map((/** @type {any} */ c) => c.answerable), [true, true]);
    assert.ok(before.every((/** @type {any} */ c) => c.liturgical === false));
});

test('the sentence never counts the liturgy as waiting on a yes', () => {
    const lit = { roleLabel: 'Music Helper', state: null, liturgical: true };
    assert.strictEqual(View.myCommitmentsSentence([lit]), 'Music Helper, on the booklet.');
    assert.strictEqual(View.myCommitmentsSentence([lit, Object.assign({}, lit, { roleLabel: 'Preacher' })]),
        '2 things, all on the booklet.');
    assert.strictEqual(
        View.myCommitmentsSentence([lit, { roleLabel: 'Setup', state: 'pending' }]),
        '2 things. 1 still waiting on your yes.'
    );
    // "All answered" would claim the booklet was answered too.
    assert.strictEqual(
        View.myCommitmentsSentence([lit, { roleLabel: 'Setup', state: 'confirmed' }]),
        '2 things, nothing waiting on your yes.'
    );
});

test('each card row has its own key, even for one Role on two Sundays', () => {
    const services = [
        { date: '2026-07-19', musicHelpers: [{ name: 'Me', id: 'me' }] },
        { date: '2026-07-26', musicHelpers: [{ name: 'Me', id: 'me' }] },
    ];
    const mine = View.myCommitments([], 'me', [], { services: services, today: '2026-07-10' });
    assert.strictEqual(new Set(mine.map((/** @type {any} */ c) => c.key)).size, 2);
});

test('a liturgical row is said positively, not inferred from being unanswerable', () => {
    // Commitments-core marks it; the card reads the mark.
    const mine = View.myCommitments([], 'me', [], { services: SERVICES, today: '2026-07-10' });
    assert.strictEqual(mine[0].liturgical, true);
    const odd = View.myCommitments([{
        id: 'x', date: '2026-07-19', name: 'Thing',
        assignments: [{ personId: 'me', roleSlug: 'kids', slotId: 's1', state: 'confirmed' }],
    }], 'me', DEFS);
    assert.strictEqual(odd[0].liturgical, false);
});

test('a Sunday is mine when I hold its liturgy', () => {
    const service = SERVICES[0];
    const mine = View.liturgicalRoleOn(service, 'me');
    assert.deepStrictEqual(mine, {
        label: 'Music Helper', state: null, stateLabel: 'On the booklet', tone: null, liturgical: true,
    });
    assert.strictEqual((View.liturgicalRoleOn(service, 'p9') || {}).label, 'Preacher');
    assert.strictEqual(View.liturgicalRoleOn(service, 'nobody'), null);
    assert.strictEqual(View.liturgicalRoleOn(null, 'me'), null);
    assert.strictEqual(View.liturgicalRoleOn(service, null), null, 'no Person, no "mine"');
    // A name typed in by hand belongs to nobody.
    assert.strictEqual(View.liturgicalRoleOn({ preacher: 'Visiting Speaker', preacherId: null }, 'me'), null);
});

// ── Places still to fill ──────────────────────────────────────────────────────
//
// A place is open when it is empty OR when the person in it said no. One rule,
// both cases — which is what brings the warning back by itself when somebody
// declines, with nothing having to remember it was ever cleared.

const KIDS = { slug: 'kids', name: 'Kids Ministry', slots: [{ id: 's1' }, { id: 's2' }] };
const SOUND = { slug: 'sound_desk', name: 'Sound desk', slots: [{ id: 's1' }] };
const DEFS = [KIDS, SOUND];

test('an untouched date is every place open', () => {
    // The sparse promise: a date nobody has done anything to has no document at
    // all, and it is exactly the date with the most to fill.
    const date = { id: 'x', date: '2026-08-09', seriesRoleSlugs: ['kids', 'sound_desk'] };
    assert.strictEqual(View.openPlaces(date, DEFS), 3);
});

test('somebody standing in a place closes it, and their no opens it again', () => {
    const base = { id: 'x', date: '2026-08-09', seriesRoleSlugs: ['sound_desk'] };

    const empty = View.openPlaces(base, DEFS);
    const filled = View.openPlaces(Object.assign({}, base, {
        assignments: [{ personId: 'p1', roleSlug: 'sound_desk', slotId: 's1', state: 'pending' }],
    }), DEFS);
    const declined = View.openPlaces(Object.assign({}, base, {
        assignments: [{ personId: 'p1', roleSlug: 'sound_desk', slotId: 's1', state: 'declined' }],
    }), DEFS);

    assert.strictEqual(empty, 1);
    assert.strictEqual(filled, 0, 'a pending yes still holds the place');
    assert.strictEqual(declined, 1, 'the warning must come back on its own');
});

test('MS-794 — roles come from the series list; legacy occurrenceRoleSlugs are ignored', () => {
    const date = {
        id: 'x', date: '2026-08-09',
        seriesRoleSlugs: ['sound_desk', 'kids'],
        occurrenceRoleSlugs: ['sound_desk'],
    };
    assert.strictEqual(View.openPlaces(date, DEFS), 3);
});

test('a liturgical Role is not a place this screen can chase', () => {
    // It is filled in the order of service and prints in the booklet.
    const liturgical = Roles.LITURGICAL_SLUGS[0];
    const sunday = {
        id: 'sunday_service_2026-08-09', date: '2026-08-09',
        seriesRoleSlugs: [liturgical, 'sound_desk'],
    };
    const defs = DEFS.concat([{ slug: liturgical, name: 'Preacher', slots: [{ id: 'p1' }] }]);
    assert.strictEqual(View.openPlaces(sunday, defs), 1);
});

test('a one-off Role is open only while nobody at all is on it', () => {
    // No slots, no count — it is a label and some people.
    const base = { id: 'x', date: '2026-08-09', oneOffRoles: [{ id: 'o1', label: 'Unlock the hall' }] };

    assert.strictEqual(View.openPlaces(base, DEFS), 1);
    assert.strictEqual(View.openPlaces(Object.assign({}, base, {
        assignments: [{ personId: 'p1', oneOffId: 'o1', state: 'pending' }],
    }), DEFS), 0);
    assert.strictEqual(View.openPlaces(Object.assign({}, base, {
        assignments: [{ personId: 'p1', oneOffId: 'o1', state: 'declined' }],
    }), DEFS), 1);
});

test('a date nothing is happening on has nothing to chase', () => {
    const roles = { seriesRoleSlugs: ['kids'] };
    const cancelled = Object.assign({ id: 'x', date: '2026-08-09', cancelled: true }, roles);
    const gone = Object.assign({ id: 'x', date: '2026-08-09', movedTo: '2026-08-16' }, roles);
    const past = Object.assign({ id: 'x', date: '2026-06-09', isPast: true }, roles);

    assert.strictEqual(View.openPlaces(cancelled, DEFS), 0);
    assert.strictEqual(View.openPlaces(gone, DEFS), 0);
    assert.strictEqual(View.openPlaces(past, DEFS), 0, 'nobody can fill last month');
});

test('a Role whose definition is not in hand is not counted as a gap', () => {
    // Guessing would put a number on the screen nobody can act on.
    const date = { id: 'x', date: '2026-08-09', seriesRoleSlugs: ['welcome_team'] };
    assert.strictEqual(View.openPlaces(date, DEFS), 0);
    assert.strictEqual(View.openPlaces(date, []), 0);
});

test('the gap is said the same way wherever it appears', () => {
    assert.strictEqual(View.placesToFillLabel(1), '1 place to fill');
    assert.strictEqual(View.placesToFillLabel(3), '3 places to fill');
});

// ── Needs sorting ─────────────────────────────────────────────────────────────

const PEOPLE = [{ id: 'p9', name: 'Bethany Croft' }];

test('a decline becomes one plain sentence', () => {
    const rows = View.needsSorting(OCCURRENCES, PEOPLE);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].sentence, 'Bethany Croft declined Kids Ministry. The place still needs someone.');
    assert.strictEqual(rows[0].icon, 'error');
});

test('a decline names the Role by its name, not the id it was first saved under', () => {
    // A Role renamed after it was made keeps its first slug, so printing the
    // slug told people somebody had declined "coffee" when they had declined
    // Setup & Teardown.
    const renamed = [{ id: 'r-1', name: 'Setup & Teardown', slug: 'coffee' }];
    const month = [{
        id: 'a', date: '2026-12-13',
        assignments: [{ personId: 'p9', roleSlug: 'coffee', state: 'declined' }],
    }];
    const rows = View.needsSorting(month, PEOPLE, renamed);
    assert.strictEqual(rows[0].sentence,
        'Bethany Croft declined Setup & Teardown. The place still needs someone.');
});

test('nobody having answered yet is not a problem', () => {
    const future = [{ id: 'a', date: '2030-01-01', assignments: [{ personId: 'p1', state: 'pending' }] }];
    assert.deepStrictEqual(View.needsSorting(future, PEOPLE), []);
});

test('a date already gone needs no sorting, whether declined or never answered', () => {
    const past = [{ id: 'a', date: '2020-01-01', isPast: true, visibility: 'participant', assignments: [
        { personId: 'p1', state: 'pending' },
        { personId: 'p9', roleSlug: 'kids', state: 'declined' },
    ] }];
    assert.deepStrictEqual(View.needsSorting(past, PEOPLE), []);
    const flagged = View.monthGrid('2020-01', past).filter(c => c.needsAttention);
    assert.strictEqual(flagged.length, 0, 'the red glyph outlived the date');
});

test('a calm month produces no rows at all', () => {
    const calm = [{ id: 'a', date: '2026-07-15', assignments: [{ personId: 'p1', state: 'confirmed' }] }];
    assert.deepStrictEqual(View.needsSorting(calm, PEOPLE), []);
});

// ── The colour an Event shows up as ───────────────────────────────────────────
//
// A fixed palette, not a free colour. A free colour lets somebody pick
// something unreadable, and — worse here — pick the error red, which is the one
// colour on this calendar that means something specific and must keep meaning
// it.

test('the palette is a closed set, each entry usable on its own', () => {
    assert.ok(View.EVENT_COLOURS.length >= 6, 'too few to be worth choosing between');

    const slugs = View.EVENT_COLOURS.map(c => c.slug);
    assert.strictEqual(new Set(slugs).size, slugs.length, 'two colours share a slug');

    View.EVENT_COLOURS.forEach(c => {
        assert.ok(resolve(c.bar), c.slug + ' has no usable bar colour');
        assert.ok(c.name && c.name.length, c.slug + ' has no name a person could say');
    });
});

test('nothing in the palette is the red that means "needs sorting"', () => {
    // Red is spoken for. A chip in the error red says one thing on this
    // calendar, and a chosen colour must never be able to say it by accident.
    // Compared by resolved value, not by token name: two different names for
    // the same hex would still look identical on the chip.
    const red = resolve(View.ATTENTION_COLOUR).toUpperCase();
    View.EVENT_COLOURS.forEach(c => {
        assert.notStrictEqual(resolve(c.bar).toUpperCase(), red, c.slug + ' is the error red');
    });
});

test('an Event with no colour chosen looks exactly as it did before', () => {
    // The whole existing calendar has no colour stored on anything, so the
    // fallback IS the current appearance. If this changes, every event in the
    // church silently restyles.
    assert.strictEqual(View.colourOf({}).bar, 'var(--event-steel)');
    assert.strictEqual(View.colourOf(null).bar, 'var(--event-steel)');
});

test('a stored colour nobody recognises falls back rather than blanking the chip', () => {
    // An old slug, a typo, a hand-edited document. A chip with no left edge
    // reads as a rendering bug, not as "unknown colour".
    assert.strictEqual(View.colourOf({ colour: 'chartreuse' }).bar, 'var(--event-steel)');
    assert.strictEqual(View.colourOf({ colour: 42 }).bar, 'var(--event-steel)');
});

test('a recurring Event takes its colour from the series, a one-off from itself', () => {
    const gold = View.EVENT_COLOURS.find(c => c.slug === 'gold');

    // Inherited: every date of the series shows the same colour.
    assert.strictEqual(View.colourOf({ seriesId: 'midweek', seriesColour: 'gold' }).slug, 'gold');
    // A one-off Event's occurrence IS the whole Event, so it carries its own.
    assert.strictEqual(View.colourOf({ seriesId: null, colour: 'gold' }).slug, 'gold');
    assert.strictEqual(View.colourOf({ colour: 'gold' }).bar, gold.bar);
});

test('the store and the display layer agree on what the colours are', () => {
    // events-store.js restates the slugs because it must not depend on a display
    // module. Restating is fine; drifting is not — a slug the store accepts and
    // the palette does not know renders as the fallback, so an editor picks a
    // colour, it saves, and nothing changes.
    const Store = require('../public/events-store.js');
    assert.deepStrictEqual(
        Store.COLOUR_SLUGS.slice().sort(),
        View.EVENT_COLOURS.map(c => c.slug).sort()
    );
});

test('a Sunday draws in navy by default', () => {
    // Navy, the deepest of the three seal tiles, for the one date the whole
    // church turns up to. It was ocean because ocean was what Sundays happened
    // to be drawing in already — an argument that would have kept the first
    // guess forever. Settled in MS-231.
    const Core = require('../public/events-occurrence-core.js');
    assert.strictEqual(View.colourOf({ seriesId: Core.SUNDAY_SERVICE_ID }).slug, 'navy');
    // But it is only a default. A colour is decoration — unlike a Sunday's
    // visibility and its liturgy, there is nothing to protect by settling it.
    assert.strictEqual(
        View.colourOf({ seriesId: Core.SUNDAY_SERVICE_ID, seriesColour: 'plum' }).slug, 'plum');
});

// These colours used to be hexes copied out of the theme, and these tests
// existed to catch the copies drifting. They are var(--token) now, so the
// drift cannot happen — what is worth checking instead is that every token
// they name actually exists. A var() pointing at nothing does not fall back;
// it removes the property, and the chip draws with no colour at all.
const theme = require('../tailwind.config.js').theme.extend.colors;
const tokenOf = (v) => (String(v).match(/^var\(--([a-z0-9-]+)\)$/) || [])[1];
const resolve = (v) => theme[tokenOf(v)];

test('the red a chip uses for "needs sorting" is the theme\'s error red', () => {
    assert.strictEqual(tokenOf(View.ATTENTION_COLOUR), 'error');
    assert.ok(resolve(View.ATTENTION_COLOUR), '--error is not in the theme');
});

test('the amber a chip uses for "places to fill" is the theme\'s warning', () => {
    assert.strictEqual(tokenOf(View.WARNING_COLOUR), 'warning');
    assert.ok(resolve(View.WARNING_COLOUR), '--warning is not in the theme');

    // The pair the chip background needs. Without them the class is simply not
    // generated and the chip draws with no background at all.
    assert.ok(theme['warning-container'], 'no background for the warning chip');
    assert.ok(theme['on-warning-container'], 'no text colour for the warning chip');
});

test('every event colour names a token that exists', () => {
    for (const c of View.EVENT_COLOURS) {
        assert.ok(resolve(c.bar), `${c.slug}: no token behind ${c.bar}`);
        assert.ok(resolve(c.tint), `${c.slug}: no token behind ${c.tint}`);
    }
});

test('a chosen colour and the warning amber cannot be mistaken for each other', () => {
    // They are the same amber. A chosen colour only ever draws the BAR down the
    // side of a chip; the warning only ever tints the BACKGROUND. So a tinted
    // chip always means the app is saying something.
    const amber = View.EVENT_COLOURS.find(c => c.slug === 'amber');
    assert.strictEqual(resolve(amber.bar).toUpperCase(), resolve(View.WARNING_COLOUR).toUpperCase());
    assert.ok(View.EVENT_COLOURS.every(c => c.tint !== c.bar), 'a bar and a background look alike');
});

// ── The fairness note (MS-17) ────────────────────────────────────────────────
//
// Two facts, in the order fairness weighs them: how long since this Role, and
// how much they are carrying. Never one combined score — a number nobody can
// decompose is a number nobody trusts.

test('the note says how long since they did this Role, in the Event\'s own units', () => {
    assert.strictEqual(
        View.fairnessNote({ eligible: true }, { recency: 9, unit: 'Sunday' }),
        'last did this 9 Sundays ago'
    );
});

test('never having done it reads as not having done it all season', () => {
    assert.strictEqual(
        View.fairnessNote({ eligible: true }, { recency: 12, unit: 'Sunday', neverServed: true }),
        'not done this in 12 Sundays'
    );
});

test('other work this season is named beside it', () => {
    assert.strictEqual(
        View.fairnessNote({ eligible: true }, { recency: 9, unit: 'Sunday', otherJobs: 2 }),
        'last did this 9 Sundays ago · 2 other jobs this season'
    );
});

test('being over the rest budget is said outright, and replaces the count', () => {
    // This is the one that should stop an editor picking them, so it must not
    // be left for them to work out from a number.
    assert.strictEqual(
        View.fairnessNote({ eligible: true }, { recency: 1, unit: 'Sunday', otherJobs: 6, spent: true }),
        'last did this 1 Sunday ago · over their rest budget'
    );
});

test('somebody carrying nothing gets no load clause at all', () => {
    assert.strictEqual(
        View.fairnessNote({ eligible: true }, { recency: 4, unit: 'Sunday', otherJobs: 0 }),
        'last did this 4 Sundays ago'
    );
});

test('the note is empty rather than wrong when there is no history to read', () => {
    // A one-off Event is not a series, so there is no run of past occurrences to
    // be fair across. Saying nothing beats inventing a number.
    assert.strictEqual(View.fairnessNote({ eligible: true }, {}), '');
});

test('a group name still leads the note, as it did before fairness existed', () => {
    assert.strictEqual(
        View.fairnessNote({ eligible: true }, { groupName: 'Tuesday', recency: 3, unit: 'time' }),
        'Tuesday group · last did this 3 times ago'
    );
});

test('a Role\'s name is read from its definition, whatever slug it was saved under', () => {
    const renamed = [{ id: 'r-1', name: 'Setup & Teardown', slug: 'coffee' }];
    assert.strictEqual(View.roleNameOf('coffee', renamed), 'Setup & Teardown');
    assert.strictEqual(View.roleNameOf('preacher', []), 'Preacher');
});

test('a week is named by how far off it is, then by its dates', () => {
    const on = (/** @type {string} */ week) => View.weekLabel(week, '2026-12-15');
    assert.strictEqual(on('2026-12-13'), 'This week');
    assert.strictEqual(on('2026-12-20'), 'Next week');
    assert.strictEqual(on('2026-12-06'), 'Last week');
    assert.strictEqual(on('2027-01-10'), '10–16 January');
    assert.strictEqual(on('2026-12-27'), '27 December – 2 January');
});

// ── The phone's List and Grid (MOS-41) ───────────────────────────────────────

test('weekOf gives the Sunday-first week holding a date, across a month end', () => {
    assert.deepStrictEqual(View.weekOf('2026-12-31'),
        ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    assert.strictEqual(View.weekOf('2026-12-13')[0], '2026-12-13', 'a Sunday starts its own week');
});

test('dayGroups lists each day once, in date order, untimed first, within the window', () => {
    const occ = [
        { id: 'c', date: '2026-12-20', time: '18:00' },
        { id: 'a', date: '2026-12-20', time: '10:30' },
        { id: 'b', date: '2026-12-20' },
        { id: 'd', date: '2026-12-17', time: '19:00' },
        { id: 'old', date: '2026-12-10', time: '19:00' },
        { id: 'late', date: '2027-01-30', time: '19:00' },
    ];
    const groups = View.dayGroups(occ, '2026-12-16', '2027-01-15');
    assert.deepStrictEqual(groups.map(g => g.date), ['2026-12-17', '2026-12-20']);
    assert.deepStrictEqual(groups[1].events.map((/** @type {any} */ o) => o.id), ['b', 'a', 'c']);
});

test('dayGroups keeps something already running when the window opens', () => {
    // A camp that started on Monday is still on when you pick Wednesday. Left
    // out, the list would say Wednesday is empty while the camp is going on.
    const camp = { id: 'camp', date: '2026-12-14', endDate: '2026-12-18' };
    const groups = View.dayGroups([camp], '2026-12-16', '2026-12-31');
    assert.deepStrictEqual(groups.map(g => g.date), ['2026-12-16']);
});

test('waitingOnYou counts only answers still owed, from today on, naming each Role once', () => {
    /** @param {string} date @param {string} roleLabel @param {string} state @param {boolean} answerable */
    const c = (date, roleLabel, state, answerable) => ({ date, roleLabel, state, answerable });
    const w = View.waitingOnYou([
        c('2026-12-20', 'Welcome Team', 'pending', true),
        c('2026-12-27', 'Welcome Team', 'pending', true),
        c('2026-12-23', 'Reader', 'pending', true),
        c('2026-12-10', 'Sound', 'pending', true),       // past
        c('2026-12-24', 'Coffee', 'confirmed', true),    // already answered
        c('2026-12-24', 'Prayers', 'pending', false),    // the liturgy: nothing to answer
    ], '2026-12-16');
    assert.strictEqual(w.count, 3);
    assert.strictEqual(w.roles, 'Welcome Team, Reader');
});
