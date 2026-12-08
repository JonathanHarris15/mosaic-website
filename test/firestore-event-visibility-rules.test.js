const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// MS-150 — the Event visibility boundary itself.
//
// These rules cannot be exercised from here — that needs a live project, and the
// sub-task keeps a human verification step for exactly that reason (as MS-133
// did). What CAN be pinned is the SHAPE, so the boundary cannot be widened by an
// unrelated edit without a test going red and somebody having to think about it.
//
// The failure being guarded against is not a crash. It is a rule quietly
// becoming `if true` during a refactor, and nobody noticing that the elders'
// meeting went public.
//
// Follows the pattern of firestore-relationship-sharing-rules.test.js.

// Normalised to LF — the block patterns close on `\n    \}`, which never
// matches a CRLF checkout, leaving the shape they pin unchecked.
const rules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8')
    .replace(/\r\n/g, '\n');

const Core = require('../public/events-occurrence-core.js');

const blockFor = pattern => {
    const m = rules.match(pattern);
    assert.ok(m, 'no rule block matching ' + pattern);
    return m[1];
};

const eventsBlock = () => blockFor(/match \/events\/\{eventId\}\s*\{([\s\S]*?)\n {4}\}/);
const occurrencesBlock = () => blockFor(/match \/event_occurrences\/\{occurrenceId\}\s*\{([\s\S]*?)\n {4}\}\n/);
const rosterBlock = () => blockFor(/match \/roster\/\{assignmentId\}\s*\{([\s\S]*?)\n {6}\}/);
const attachmentsBlock = () => blockFor(/match \/attachments\/\{attachmentId\}\s*\{([\s\S]*?)\n {6}\}/);
const fnBody = name => blockFor(new RegExp('function ' + name + '\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n    \\}'));

// ── The series collection is closed ───────────────────────────────────────────

test('the events series collection is no longer world-readable', () => {
    const block = eventsBlock();
    assert.doesNotMatch(
        block,
        /allow read: if true/,
        'the moment "Elders\' Meeting" can be a series, `if true` publishes its name to the internet'
    );
    assert.match(block, /allow read: if [\s\S]*rankCanSee\(/);
});

test('the Sunday Service series stays readable by everyone, with no migration in between', () => {
    // Named rather than stamped, so the Services page and the congregant-facing
    // Service Guide keep working exactly as they do today.
    assert.match(eventsBlock(), /eventId == 'sunday_service'/);
});

test('writing a series is still editor-only', () => {
    assert.match(eventsBlock(), /allow create, update, delete: if editsWith\('calendar\.events\.edit'\)/);
});

// ── The five rungs ────────────────────────────────────────────────────────────

test('all five visibility rungs are named in the rules', () => {
    // The model's ladder and the rules' ladder must be the same ladder. If a rung
    // is added to one and not the other, the new rung is enforced by nothing.
    const laddered = rules.slice(rules.indexOf('function rankCanSee'));
    Core.VISIBILITY_ORDER.forEach(rung => {
        assert.match(laddered, new RegExp("'" + rung + "'"), 'the rung "' + rung + '" is not enforced');
    });
});

test('each rung is gated on the rank that owns it', () => {
    const body = fnBody('rankCanSee');
    assert.match(body, /visibility == 'public'/, 'public needs no rank at all');
    // Rank, or the matching visibility.rung.* key. A saved map can open one
    // rung without carrying the whole rank.
    assert.match(body, /visibility == 'member' && \(mapHas\('visibility\.rung\.member'\) \|\| isMember\(\)\)/);
    assert.match(body, /visibility == 'editor' && \(mapHas\('visibility\.rung\.editor'\) \|\| readsAsEditor\(\)\)/);
    assert.match(body, /visibility == 'elder' && \(mapHas\('visibility\.rung\.elder'\) \|\| readsAsElder\(\)\)/);
});

test('a member cannot reach participant Events by rank alone', () => {
    // Rank is not the door for `participant` — the participant list is. A member
    // clause covering it would show every restricted Event to every member.
    const body = fnBody('rankCanSee');
    assert.doesNotMatch(body, /isMember\(\) && visibility in/,
        'a member must not satisfy a list of rungs — only their own');
    assert.doesNotMatch(body, /isMember\(\) && visibility == 'participant'/);
});

test('an editor and above sees participant Events without holding a Role', () => {
    assert.match(fnBody('rankCanSee'),
        /visibility == 'participant' && \(mapHas\('visibility\.rung\.participant'\) \|\| readsAsEditor\(\)\)/);
});

// ── Failing closed ────────────────────────────────────────────────────────────

test('an Event with no visibility stamped is readable by nobody', () => {
    const body = fnBody('stampedVisibility');
    assert.match(body, /'visibility' in resource\.data/,
        'reading an absent field must be guarded, not assumed');
    assert.match(body, /: 'none'/, 'the fallback must be a value that matches no rung');

    // And 'none' must genuinely match nothing.
    assert.strictEqual(Core.VISIBILITY_ORDER.indexOf('none'), -1);
    assert.doesNotMatch(fnBody('rankCanSee'), /'none'/);
});

test('every rung is an equality test, never a negation that could let anything through', () => {
    const body = fnBody('rankCanSee');
    assert.doesNotMatch(body, /visibility != /, 'a != test admits every value the author did not think of');
    assert.doesNotMatch(body, /if true/);
});

// ── participant, answered without a per-row lookup ────────────────────────────

test('participant is answered from the occurrence’s own participant list', () => {
    const body = fnBody('isEventParticipant');
    assert.match(body, /resource\.data\.participantIds/,
        'the list must be ON the document — a get() per row hits the lookup limits (MS-130)');
    assert.match(body, /myPersonId\(\) in resource\.data\.participantIds/);
});

test('the participant check does no document lookup of its own', () => {
    const body = fnBody('isEventParticipant');
    // myPersonId() reads the signed-in user's own record — one lookup, the same
    // for every row. What must NOT appear is a get() of the series or another
    // occurrence, which would be one lookup PER returned document.
    assert.doesNotMatch(body, /get\(\/databases\/\$\(database\)\/documents\/event/);
});

test('a missing participant list is guarded rather than assumed', () => {
    assert.match(fnBody('isEventParticipant'), /'participantIds' in resource\.data/);
});

test('the occurrence read rule uses rank OR participation, and nothing else', () => {
    const block = occurrencesBlock();
    assert.match(block, /rankCanSee\(stampedVisibility\(\)\)/);
    assert.match(block, /stampedVisibility\(\) == 'participant' && isEventParticipant\(\)/);
    assert.doesNotMatch(block, /allow read: if true/);
});

test('only an editor writes an occurrence', () => {
    assert.match(occurrencesBlock(), /allow create, update, delete: if editsWith\('calendar\.events\.edit'\)/);
});

// ── The roster subcollection ──────────────────────────────────────────────────

test('the roster is a subcollection, because a field cannot be hidden from a reader', () => {
    assert.match(rules, /match \/event_occurrences\/\{occurrenceId\}\/roster\/\{assignmentId\}|match \/roster\/\{assignmentId\}/);
});

test('your own assignment is always readable', () => {
    assert.match(
        rosterBlock(),
        /resource\.data\.personId == myPersonId\(\)/,
        'you are always allowed to know what you have been asked to do'
    );
});

test('everyone else’s assignment depends on the Event’s roster setting', () => {
    const block = rosterBlock();
    assert.match(block, /rosterShared == true/, 'an explicit true — an absent field must not share the roster');
    assert.doesNotMatch(block, /rosterShared != false/);
});

test('the roster is not world-readable', () => {
    const block = rosterBlock();
    assert.doesNotMatch(block, /allow read: if true/);
    assert.doesNotMatch(block, /allow read, write: if true/);
});

test('only an editor writes the roster — members confirming for themselves is MS-20', () => {
    assert.match(rosterBlock(), /allow create, update, delete: if editsWith\('calendar\.events\.edit'\)/);
});

// ── The collection-group roster read ──────────────────────────────────────────

test('the collection-group roster rule lets you read your own row and nobody else’s', () => {
    // The Calendar needs your own assignments across a whole month without
    // reading anybody else's, so it queries each roster for your Person id.
    const block = blockFor(/match \/\{path=\*\*\}\/roster\/\{assignmentId\}\s*\{([\s\S]*?)\n {4}\}/);
    assert.match(block, /resource\.data\.personId == myPersonId\(\)/);
    assert.match(block, /readsAsEditor\(\)/);
    assert.doesNotMatch(block, /allow read: if true/);
});

test('the collection-group roster grants no writes', () => {
    // Writing goes through the occurrence's own roster rule. A collection-group
    // write rule here would be a second, wider door onto the same documents.
    const block = blockFor(/match \/\{path=\*\*\}\/roster\/\{assignmentId\}\s*\{([\s\S]*?)\n {4}\}/);
    assert.doesNotMatch(block, /allow (create|update|delete|write)/);
});

// ── The rank helpers ──────────────────────────────────────────────────────────

test('the member floor excludes a viewer', () => {
    const body = fnBody('isMember');
    assert.match(body,
        /accessRank\(\) in \['member', 'editor', 'admin', 'elder', 'super_admin', 'pastoral_assistant'\]/);
    assert.match(body, /mapHas\('directory\.view'\)/);
    assert.match(body, /mapHas\('visibility\.rung\.member'\)/);
    assert.match(body, /isEditor\(\)/);
    assert.doesNotMatch(body, /'viewer'/, 'a viewer is signed in but sees only public things');
    assert.doesNotMatch(body, /'kiosk'/);
    ['member', 'editor', 'admin', 'elder', 'super_admin', 'pastoral_assistant'].forEach(level => {
        assert.match(body, new RegExp("'" + level + "'"), level + ' is missing from the member floor');
    });
});

test('myPersonId guards the absent field rather than assuming it', () => {
    const body = fnBody('myPersonId');
    assert.match(body, /'personId' in d/);
    assert.match(body, /: null/, 'an unlinked User has no Person, and must match no participant list');
});

// ── Event Attachments (MS-287) ────────────────────────────────────────────────
//
// A file attached to one occurrence. Unlike the roster there is no sharing
// toggle to check — the decision (confirmed on the ticket) is that anyone who
// can already see the Event can see what is attached to it, so the read gate
// is the occurrence's OWN visibility, read off the parent document.

test('attachments are not world-readable', () => {
    const block = attachmentsBlock();
    assert.doesNotMatch(block, /allow read: if true/);
    assert.doesNotMatch(block, /allow read, write: if true/);
});

test('attachments are readable by anyone who can already see the occurrence, via the parent\'s stamped visibility', () => {
    const block = attachmentsBlock();
    assert.match(
        block,
        /rankCanSee\(get\(\/databases\/\$\(database\)\/documents\/event_occurrences\/\$\(occurrenceId\)\)\.data\.visibility\)/,
        'the gate must read the OCCURRENCE\'s stamp, not invent a stamp of its own'
    );
});

test('a participant sees attachments on their own participant-rung Event, the one rung rank alone cannot answer', () => {
    const block = attachmentsBlock();
    assert.match(block, /visibility == 'participant'/);
    assert.match(block, /myPersonId\(\) in get\([\s\S]*\)\.data\.participantIds/);
});

test('only an editor may attach or remove a file', () => {
    assert.match(attachmentsBlock(), /allow create, update, delete: if editsWith\('calendar\.events\.edit'\)/);
});

test('a kiosk is not refused — it already sees every occurrence', () => {
    assert.match(attachmentsBlock(), /isKiosk\(\)/);
});

// ── The other half of the Files tab ──────────────────────────────────────────
//
// An Event Document is written here rather than uploaded, but it sits on the
// same tab and answers the same question about who may see it. These rules have
// no way to name a condition once and use it twice, so the gate is restated —
// and a restated rule is one somebody tightens on one tab and forgets on the
// other. That is the drift worth a test.

const documentsBlock = () => blockFor(/match \/documents\/\{documentId\}\s*\{([\s\S]*?)\n {6}\}/);

test('an Event Document is gated exactly like an Event Attachment, character for character', () => {
    assert.strictEqual(
        documentsBlock().trim(),
        attachmentsBlock().trim(),
        'the two Files-tab rules have drifted apart — one tab now shows what the other hides'
    );
});

test('an Event Document is not world-readable', () => {
    assert.doesNotMatch(documentsBlock(), /allow read: if true/);
    assert.doesNotMatch(documentsBlock(), /allow read: if request\.auth != null;/);
});

test('an Event Document reads the occurrence\'s own stamp, like everything else on the Event', () => {
    assert.match(
        documentsBlock(),
        /rankCanSee\(get\(\/databases\/\$\(database\)\/documents\/event_occurrences\/\$\(occurrenceId\)\)\.data\.visibility\)/
    );
});

test('only an editor may write an Event Document', () => {
    assert.match(documentsBlock(), /allow create, update, delete: if editsWith\('calendar\.events\.edit'\)/);
});

// ── Linked Resources ─────────────────────────────────────────────────────────
//
// A Resource linked to a date sits on the same Files tab, so it is gated the
// same way. Restated, like the Documents rule, and held to the same test.

const resourceLinksBlock = () => blockFor(/match \/resource_links\/\{resourceId\}\s*\{([\s\S]*?)\n {6}\}/);

test('a linked Resource is gated exactly like an Event Attachment, character for character', () => {
    assert.strictEqual(
        resourceLinksBlock().trim(),
        attachmentsBlock().trim(),
        'the Files-tab rules have drifted apart — one part of the tab now shows what another hides'
    );
});

// ── Event announcements (MS-621) ──────────────────────────────────────────────
//
// The words and how the announcement goes out are two records because a rule
// cannot hide a field. A non-editor who can read the event can read the words
// and cannot read how it goes out, and cannot write either record.

const seriesWords = () => blockFor(/match \/events\/\{eventId\}\s*\{[\s\S]*?match \/announcements\/\{announcementId\}\s*\{([\s\S]*?)\n {6}\}/);
const seriesPlans = () => blockFor(/match \/events\/\{eventId\}\s*\{[\s\S]*?match \/announcement_going_out\/\{announcementId\}\s*\{([\s\S]*?)\n {6}\}/);
const occurrenceWords = () => blockFor(/match \/event_occurrences\/\{occurrenceId\}\s*\{[\s\S]*?match \/announcements\/\{announcementId\}\s*\{([\s\S]*?)\n {6}\}/);
const occurrencePlans = () => blockFor(/match \/event_occurrences\/\{occurrenceId\}\s*\{[\s\S]*?match \/announcement_going_out\/\{announcementId\}\s*\{([\s\S]*?)\n {6}\}/);

test('series announcement words follow the series read, and do not widen it', () => {
    const block = seriesWords();
    assert.match(block, /eventId == 'sunday_service'/);
    assert.match(block, /rankCanSee\(/);
    assert.doesNotMatch(block, /participantIds/);
    assert.doesNotMatch(block, /allow read: if true/);
});

test('a printed week count on a series is readable on the same terms as the words', () => {
    const block = seriesPlans();
    const printedAt = block.indexOf("way == 'printed'");
    assert.ok(printedAt !== -1, 'a printed record is the one read that widens');
    assert.ok(printedAt < block.indexOf('rankCanSee'), 'the week count is not a told record');
    assert.ok(printedAt < block.indexOf("eventId == 'sunday_service'"));
    assert.match(block, /isKiosk\(\)/);
    assert.doesNotMatch(block, /participantIds/);
    assert.doesNotMatch(block, /readsAsEditor/);
    assert.doesNotMatch(block, /tagIds/);
});

test('a told series announcement stays editor-only, and nobody else may write how it goes out', () => {
    const block = seriesPlans();
    assert.match(block, /\|\| isEditor\(\);/);
    assert.match(block, /allow create, update, delete: if editsWith\('calendar\.events\.edit'\)/);
    assert.doesNotMatch(block, /readsAsEditor/);
});

test('a non-editor cannot write series announcement words', () => {
    assert.match(seriesWords(), /allow create, update, delete: if editsWith\('calendar\.events\.edit'\)/);
    assert.doesNotMatch(seriesWords(), /readsAsEditor/);
});

test('occurrence announcement words are the one-off, and a date of a series is closed', () => {
    const block = occurrenceWords();
    assert.match(block, /oneOffOccurrence\(\)/);
    assert.match(block, /rankCanSee\(/);
    assert.match(block, /allow create, update, delete: if editsWith\('calendar\.events\.edit'\) && oneOffOccurrence\(\)/);
    assert.doesNotMatch(block, /readsAsEditor/);
});

test('a printed week count on a one-off is readable on the same terms as the words', () => {
    const block = occurrencePlans();
    const printedAt = block.indexOf("way == 'printed'");
    assert.ok(printedAt !== -1, 'a printed record is the one read that widens');
    assert.match(block, /oneOffOccurrence\(\)/);
    assert.ok(printedAt < block.indexOf('rankCanSee'), 'the week count is not a told record');
    assert.ok(printedAt < block.indexOf('participantIds'));
    assert.match(block, /isKiosk\(\)/);
    assert.doesNotMatch(block, /readsAsEditor/);
    assert.doesNotMatch(block, /tagIds/);
});

test('a told occurrence announcement stays editor-only, and only a one-off may store it', () => {
    const block = occurrencePlans();
    assert.match(block, /isEditor\(\)/);
    assert.match(block, /allow create, update, delete: if editsWith\('calendar\.events\.edit'\) && oneOffOccurrence\(\)/);
    assert.doesNotMatch(block, /readsAsEditor/);
});
