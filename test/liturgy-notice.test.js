/**
 * The "you're on the booklet" and "you're no longer" texts for a Sunday's
 * liturgical Roles (MS-829): which Service writes put somebody on or take
 * them off, the 15-minute hold, what is still true when it ends, and the
 * words. Notify only — no accept, no deny.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const ln = require('../functions/liturgy-notice.js');

const DATE = '2026-12-06';
const LATER = '2026-12-13';
const T0 = Date.parse('2026-11-30T15:00:00Z');
const MIN = 60 * 1000;

/** @param {Array<*>} changes @return {Array<string>} */
function keys(changes) {
    return changes.map((c) => `${c.kind}:${c.personId}:${c.roleSlug}`).sort();
}

/* ── what a write changed ─────────────────────────────────────────────── */

test('each single-field Role put on is a put-on, taken off is a taken-off', () => {
    /** @type {Object<string, string>} */
    const fields = {
        serviceLeaderId: 'service_leader',
        musicLeaderId: 'worship_leader',
        preacherId: 'preacher',
    };
    Object.keys(fields).forEach((field) => {
        assert.deepEqual(keys(ln.liturgyChanges({}, {[field]: 'p1'})),
            [`on:p1:${fields[field]}`]);
        assert.deepEqual(keys(ln.liturgyChanges({[field]: 'p1'}, {})),
            [`off:p1:${fields[field]}`]);
    });
});

test('adding one Music Helper to the list tells only that one', () => {
    const before = {musicHelpers: [{name: 'Ann', id: 'p1'}]};
    const after = {musicHelpers: [{name: 'Ann', id: 'p1'}, {name: 'Bo', id: 'p2'}]};
    assert.deepEqual(keys(ln.liturgyChanges(before, after)), ['on:p2:worship_helper']);
    assert.deepEqual(keys(ln.liturgyChanges(after, before)), ['off:p2:worship_helper']);
});

test('a prayer carried by somebody is the Prayer Role', () => {
    const after = {carriedBy: {prayerOfConfession: {id: 'p3', name: 'Cy'}}};
    assert.deepEqual(keys(ln.liturgyChanges({}, after)), ['on:p3:prayer']);
    assert.deepEqual(keys(ln.liturgyChanges(after, {})), ['off:p3:prayer']);
});

test('a typed name with no Person id is nobody', () => {
    assert.deepEqual(ln.liturgyChanges({}, {
        musicHelpers: [{name: 'Visiting Singer', id: null}],
        carriedBy: {prayerOfPraise: {name: 'Guest'}},
    }), []);
});

test('a move between Roles is a put-on for the new one and a taken-off for the old', () => {
    // The taken-off is queued, then dropped when the hold ends if a put-on
    // for that same date goes in the same message (see `stillTrue`).
    assert.deepEqual(keys(ln.liturgyChanges({preacherId: 'p1'}, {serviceLeaderId: 'p1'})),
        ['off:p1:preacher', 'on:p1:service_leader']);
});

test('a save that changes no Role changes nothing', () => {
    const svc = {preacherId: 'p1', theme: 'Advent'};
    assert.deepEqual(ln.liturgyChanges(svc, Object.assign({}, svc, {theme: 'Hope'})), []);
    assert.equal(ln.touchesRoles(svc, Object.assign({}, svc, {theme: 'Hope'})), false);
    assert.equal(ln.touchesRoles(svc, {preacherId: 'p2'}), true);
    assert.equal(ln.touchesRoles(svc, Object.assign({}, svc, {liturgyOrderId: 'x'})), true);
});

/* ── the hold ─────────────────────────────────────────────────────────── */

test('a change waiting on the hold is cancelled by its opposite', () => {
    const on = {personId: 'p1', roleSlug: 'worship_helper', kind: 'on'};
    const off = Object.assign({}, on, {kind: 'off'});
    /** @type {Array<*>} */
    let pending = ln.withChange([], on, DATE, T0);
    assert.equal(pending.length, 1);
    pending = ln.withChange(pending, off, DATE, T0 + MIN);
    assert.deepEqual(pending, [], 'a put-on undone in the hold sends nothing, not a taken-off');

    // And the other way: taken off, then put straight back.
    pending = ln.withChange([], off, DATE, T0);
    pending = ln.withChange(pending, on, DATE, T0 + MIN);
    assert.deepEqual(pending, []);
});

test('the opposite on another date or Role cancels nothing', () => {
    const on = {personId: 'p1', roleSlug: 'worship_helper', kind: 'on'};
    /** @type {Array<*>} */
    let pending = ln.withChange([], on, DATE, T0);
    pending = ln.withChange(pending, Object.assign({}, on, {kind: 'off'}), LATER, T0);
    pending = ln.withChange(pending, {personId: 'p1', roleSlug: 'preacher', kind: 'off'}, DATE, T0);
    assert.equal(pending.length, 3);
});

test('the same change twice is held once, from the first time', () => {
    const on = {personId: 'p1', roleSlug: 'preacher', kind: 'on'};
    const pending = ln.withChange(ln.withChange([], on, DATE, T0), on, DATE, T0 + 5 * MIN);
    assert.deepEqual(pending, [{date: DATE, roleSlug: 'preacher', kind: 'on', at: T0}]);
});

// What a sweep would take now, read through the public claim.
const dueOf = (/** @type {Array<*>} */ pending, /** @type {number} */ nowMs) =>
    ln.claimFor({pending: pending}, nowMs).due;
// The words a request carries, read through the public request.
const wordsOf = (/** @type {Array<*>} */ entries) => {
    const req = /** @type {*} */ (ln.notifyRequest('p1', entries, 'https://x'));
    return req && {message: req.values.message, wording: req.wording};
};

test('a change is due at 15 minutes, not at 14', () => {
    const pending = [{date: DATE, roleSlug: 'preacher', kind: 'on', at: T0}];
    assert.deepEqual(dueOf(pending, T0 + 14 * MIN), []);
    assert.deepEqual(dueOf(pending, T0 + 15 * MIN), pending);
});

test('a person\'s changes wait for the newest one, so a sitting is one message', () => {
    const pending = [
        {date: DATE, roleSlug: 'preacher', kind: 'on', at: T0},
        {date: LATER, roleSlug: 'preacher', kind: 'on', at: T0 + 4 * MIN},
    ];
    assert.deepEqual(dueOf(pending, T0 + 18 * MIN), [], 'the newest is still in its hold');
    assert.deepEqual(dueOf(pending, T0 + 19 * MIN), pending);
});

test('but nothing waits past 20 minutes for somebody still being edited', () => {
    const pending = [
        {date: DATE, roleSlug: 'preacher', kind: 'on', at: T0},
        {date: LATER, roleSlug: 'preacher', kind: 'on', at: T0 + 12 * MIN},
    ];
    assert.deepEqual(dueOf(pending, T0 + 19 * MIN), []);
    assert.deepEqual(dueOf(pending, T0 + 20 * MIN), [pending[0]],
        'the old one goes; the new one keeps its own hold');
});

/* ── still true when the hold ends ────────────────────────────────────── */

test('a put-on goes only if they still hold that Role on a fresh read', () => {
    const due = [{date: DATE, roleSlug: 'preacher', kind: 'on', at: T0}];
    const held = ln.stillTrue('p1', due, {[DATE]: {happening: true, service: {preacherId: 'p1'}}}, '2026-11-30');
    assert.deepEqual(held.send, due);
    const gone = ln.stillTrue('p1', due, {[DATE]: {happening: true, service: {preacherId: 'p2'}}}, '2026-11-30');
    assert.deepEqual(gone.send, []);
    assert.deepEqual(gone.drop, due);
});

test('a taken-off goes if they no longer hold that Role, even keeping another', () => {
    const due = [{date: DATE, roleSlug: 'preacher', kind: 'off', at: T0}];
    const kept = ln.stillTrue('p1', due, {[DATE]: {happening: true,
        service: {carriedBy: {prayerOfPraise: {id: 'p1', name: 'Ann'}}}}}, '2026-11-30');
    assert.deepEqual(kept.send, due, 'Preacher and Prayer, losing Preacher, is told');
    const off = ln.stillTrue('p1', due, {[DATE]: {happening: true, service: {}}}, '2026-11-30');
    assert.deepEqual(off.send, due);
    const back = ln.stillTrue('p1', due, {[DATE]: {happening: true, service: {preacherId: 'p1'}}}, '2026-11-30');
    assert.deepEqual(back.send, [], 'put back on since: not true');
});

test('a move sends the put-on only: a taken-off beside a put-on that date is dropped', () => {
    /** @type {Array<*>} */
    let pending = [];
    ln.liturgyChanges({preacherId: 'p1'}, {serviceLeaderId: 'p1'}).forEach((c) => {
        pending = ln.withChange(pending, c, DATE, T0);
    });
    const out = ln.stillTrue('p1', dueOf(pending, T0 + 15 * MIN),
        {[DATE]: {happening: true, service: {serviceLeaderId: 'p1'}}}, '2026-11-30');
    assert.deepEqual(out.send.map((e) => e.kind + ':' + e.roleSlug), ['on:service_leader']);
});

test('a taken-off is not dropped by a put-on on another date', () => {
    const due = [
        {date: DATE, roleSlug: 'preacher', kind: 'off', at: T0},
        {date: LATER, roleSlug: 'preacher', kind: 'on', at: T0},
    ];
    const out = ln.stillTrue('p1', due, {
        [DATE]: {happening: true, service: {}},
        [LATER]: {happening: true, service: {preacherId: 'p1'}},
    }, '2026-11-30');
    assert.equal(out.send.length, 2);
});

test('a past date, or a Sunday not happening, sends nothing', () => {
    const due = [{date: DATE, roleSlug: 'preacher', kind: 'on', at: T0}];
    const svc = {[DATE]: {happening: true, service: {preacherId: 'p1'}}};
    assert.deepEqual(ln.stillTrue('p1', due, svc, '2026-12-07').send, []);
    assert.deepEqual(ln.stillTrue('p1', due, {[DATE]: {happening: false, service: {preacherId: 'p1'}}},
        '2026-11-30').send, []);
    assert.deepEqual(ln.stillTrue('p1', due, {}, '2026-11-30').send, [], 'an unread date sends nothing');
});

/* ── claiming before sending ──────────────────────────────────────────── */

const ON = {date: DATE, roleSlug: 'preacher', kind: 'on', at: T0};
const OFF_LATER = {date: DATE, roleSlug: 'preacher', kind: 'off', at: T0 + 16 * MIN};

test('a claim moves due changes out of the waiting list before anything is sent', () => {
    const claim = /** @type {*} */ (ln.claimFor({pending: [ON]}, T0 + 15 * MIN));
    assert.deepEqual(claim.due, [ON]);
    assert.deepEqual(claim.fields.pending, []);
    assert.deepEqual(claim.fields.sending, [ON]);
    assert.equal(claim.fields.sendingSince, T0 + 15 * MIN);
    assert.equal(claim.fields.hasPending, true, 'a claim is still found by the next sweep');
});

test('a live claim by another sweep is left alone; a stale one goes back to waiting', () => {
    const notice = {pending: [], sending: [ON], sendingSince: T0 + 15 * MIN};
    assert.deepEqual(ln.claimFor(notice, T0 + 20 * MIN).due, [], 'somebody is sending it now');
    const stale = ln.claimFor(notice, T0 + 26 * MIN);
    assert.deepEqual(stale.due, [ON], 'a crashed run is taken over');
});

test('a taken-off arriving while its put-on is being sent is held as a real taken-off', () => {
    const claim = /** @type {*} */ (ln.claimFor({pending: [ON]}, T0 + 15 * MIN));
    const pending = ln.withChange(claim.fields.pending,
        {personId: 'p1', roleSlug: 'preacher', kind: 'off'}, DATE, OFF_LATER.at);
    assert.deepEqual(pending, [OFF_LATER]);
    const done = /** @type {*} */ (ln.finishFor(
        Object.assign({}, claim.fields, {pending: pending}), claim.fields.sendingSince, 'sent', claim.due));
    assert.deepEqual(done.fields.pending, [OFF_LATER], 'they were told on, so they are told off');
    assert.deepEqual(done.fields.sending, []);
});

test('outside the church hours the claim goes back, and cancels against an undo made meanwhile', () => {
    const claim = /** @type {*} */ (ln.claimFor({pending: [ON]}, T0 + 15 * MIN));
    const back = /** @type {*} */ (ln.finishFor(claim.fields, claim.fields.sendingSince, 'window', claim.due));
    assert.deepEqual(back.fields.pending, [ON]);
    const undone = /** @type {*} */ (ln.finishFor(Object.assign({}, claim.fields, {pending: [OFF_LATER]}),
        claim.fields.sendingSince, 'window', claim.due));
    assert.deepEqual(undone.fields.pending, [], 'never told, so neither is told');
    assert.equal(undone.fields.hasPending, false);
});

test('a send that throws goes back with a count, and is given up after 3', () => {
    let notice = /** @type {*} */ ({pending: [ON]});
    /** @type {Array<*>} */
    let gaveUp = [];
    for (let i = 1; i <= 3; i++) {
        const now = T0 + (15 + i) * MIN;
        const claim = /** @type {*} */ (ln.claimFor(notice, now));
        assert.equal(claim.due.length, 1, `attempt ${i} is claimed`);
        const out = /** @type {*} */ (ln.finishFor(claim.fields, now, 'failed', claim.due));
        notice = out.fields;
        gaveUp = out.gaveUp;
        if (i < 3) assert.equal(notice.pending[0].attempts, i);
    }
    assert.deepEqual(notice.pending, []);
    assert.equal(gaveUp.length, 1);
});

test('finishing a claim somebody else took over changes nothing', () => {
    const claim = /** @type {*} */ (ln.claimFor({pending: [ON]}, T0 + 15 * MIN));
    assert.equal(ln.finishFor(Object.assign({}, claim.fields, {sendingSince: T0 + 40 * MIN}),
        claim.fields.sendingSince, 'sent', claim.due), null);
});

/* ── a trigger delivered twice ────────────────────────────────────────── */

test('an event already seen is skipped, and only the last 20 are kept', () => {
    let seen = /** @type {Array<string>} */ ([]);
    for (let i = 0; i < 25; i++) seen = ln.recordEvent(seen, 'e' + i).seen;
    assert.equal(seen.length, 20);
    assert.equal(ln.recordEvent(seen, 'e24').fresh, false);
    assert.equal(ln.recordEvent(seen, 'e0').fresh, true);
    assert.equal(ln.recordEvent(seen, null).fresh, true, 'no id, no check');
});

/* ── the words ────────────────────────────────────────────────────────── */

test('one put-on reads as the booklet sentence, with the link, never accept or deny', () => {
    const words = /** @type {*} */ (wordsOf([{date: DATE, roleSlug: 'worship_helper', kind: 'on'}]));
    assert.equal(words.message, 'You\'re on the booklet as Music Helper on Sunday, December 6.');
    assert.equal(words.wording, 'liturgy_on');
    const t = ln.templatesForSendPath();
    assert.match(t.text.liturgy_on, /\{message\}.*\{link\}/);
    const all = JSON.stringify(t);
    assert.doesNotMatch(all, /accept|deny|decline/i);
});

test('one taken-off reads as no action needed', () => {
    const words = /** @type {*} */ (wordsOf([{date: DATE, roleSlug: 'worship_helper', kind: 'off'}]));
    assert.equal(words.message,
        'You\'re no longer Music Helper on Sunday, December 6. No action needed.');
    assert.equal(words.wording, 'liturgy_off');
});

test('a burst over several Sundays and Roles is one message, in date order', () => {
    const words = /** @type {*} */ (wordsOf([
        {date: LATER, roleSlug: 'preacher', kind: 'on'},
        {date: DATE, roleSlug: 'prayer', kind: 'on'},
        {date: DATE, roleSlug: 'worship_leader', kind: 'off'},
        {date: DATE, roleSlug: 'service_leader', kind: 'on'},
    ]));
    assert.equal(words.wording, 'liturgy_on');
    assert.equal(words.message,
        'You\'re on the booklet as Prayer and Service Leader on Sunday, December 6 ' +
        'and Preacher on Sunday, December 13. ' +
        'You\'re no longer Music Leader on Sunday, December 6. No action needed.');
});

test('the request names a Person, a purpose, the first date and Commitments', () => {
    const req = /** @type {*} */ (ln.notifyRequest('p1', [{date: LATER, roleSlug: 'preacher', kind: 'on'},
        {date: DATE, roleSlug: 'preacher', kind: 'off'}], 'https://x'));
    assert.equal(req.personId, 'p1');
    assert.equal(req.purpose, 'liturgy_role');
    assert.equal(req.url, 'https://x/commitments.html');
    assert.equal(req.serviceDate, DATE);
    assert.equal(req.expectReply, false);
    assert.equal(ln.notifyRequest('p1', [], 'https://x'), null);
});
