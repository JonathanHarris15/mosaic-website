// Copy the pure domain modules the Cloud Functions need out of `public/` and
// into `functions/shared/` (MS-20).
//
// ⚠ WHY THIS EXISTS. `functions/` deploys as its own bundle: only that folder
// is uploaded, so nothing in it can `require('../public/...')`. Until now that
// did not matter — the functions restated the handful of constants they needed
// (`assignment-conversion.js` has its own copy of the assignment states) and a
// test held the copies together.
//
// MS-20 breaks that. ADR-0030 says a member taking a place off the cover list
// must be refused BY THE SERVER, not merely by the screen — and answering "may
// this person take this place" is the whole of `RolesCore.candidatesFor`: five
// restriction kinds, the allowlist, sex requirements, Role exclusivity, the
// relationship and group rules. Restating that by hand would duplicate the most
// security-sensitive logic in the app, in the one place a divergence would be
// invisible: the server would quietly permit what the screen refuses, or the
// reverse, and no test of either half would notice.
//
// So the modules are COPIED rather than rewritten. There is one authored copy,
// in `public/`. `test/functions-shared-sync.test.js` asserts the copies match
// what this script would produce, so a stale copy fails `npm test` rather than
// being discovered in production.
//
// Run by hand (`node scripts/sync-shared-to-functions.js`) and automatically
// before every functions deploy, via the `predeploy` hook in firebase.json.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FROM = path.join(ROOT, 'public');
const TO = path.join(ROOT, 'functions', 'shared');

// The closure, smallest first. None of these requires anything beyond the
// others in this list, which is what makes copying them safe — a module that
// reached for the DOM or for Firestore could not come along.
const MODULES = [
    // MS-426. The four access questions — reads-as-elder, reads-as-editor,
    // writes-the-record, is-an-elder — plus Event rungs and hidden-tag
    // lifting. Everything else that used to carry its own rank list asks
    // here, so a Pastoral Assistant cannot be remembered in one door and
    // forgotten in another. First because the modules below require it.
    'permission-catalog.js',
    'account-levels-core.js',
    'access-core.js',
    // MS-612. Approving a Name Fix recomposes the full name with the same
    // rule the profile used, so the server cannot store a spelling the
    // blanks would not have produced.
    'person-name.js',
    'events-occurrence-core.js',
    // One place on an Event: its identity, its roster and cover ids, the cover
    // list it should produce, and the derived fields. Every door that touches
    // a place — answer, take, trade, cover, nudge — reads it from here.
    'place-core.js',
    // MS-79. Every rule about a Task — when one is overdue, which dates a
    // repeat produces, what an occurrence may override — and the writes in
    // functions/ have to agree with the page about all of it. It reads its
    // recurrence vocabulary straight out of events-occurrence-core.js, which
    // is why it sits here beside it.
    'tasks-core.js',
    // MS-278. The `cal_` tools edit Events, and every decision about what an
    // Event is — the recurrence, the visibility stamp, what a move does to the
    // assignments riding on a date — already lives in these two. They take a
    // `db` and touch no browser API, so they come across whole rather than
    // being restated. functions/calendar-writes.js is a thin door onto them.
    'events-core.js',
    'events-store.js',
    'roles-core.js',
    'cover-core.js',
    'away-core.js',
    'trade-core.js',
    // MS-824. A Trade's push says the sentence its Commitments row says,
    // so the server reads the row's wording from the same module.
    'trades-view.js',
    'usage-stats-core.js',
    'theme-similarity-core.js',
    // ADR-0080. The congregation's Liturgy Elements and Orders. The MCP read
    // emits a Sunday in its order, and the Printables catalog reads a
    // Sunday's fields, rows and hymns off its elements.
    'liturgy-order-core.js',
    'service-involvement-core.js',
    // The translator between a filled order and any other order, including a
    // bulletin that is not an order yet. The callable and the pages share it.
    'liturgy-translate-core.js',
    'liturgy-save-core.js',
    'mcp-guidance-core.js',
    'service-note-core.js',
    'service-dotted-keys-core.js',
    'service-read-core.js',
    'mosaic-identity.js',
    'service-authorship.js',
    // MS-360. The server is the ONLY thing that validates a public form's
    // submission — a browser answering one is not something we control — so the
    // required-question check, the rung, whether the form is closed and the
    // absent-not-null person field all have to be the same code here as on the
    // page. A restated copy is how the screen comes to refuse what the server
    // accepts.
    'forms-core.js',
    // MOS-24. The finance totals door sums the budget with the same tree,
    // year and quarter rules as the Budget tab, so an elder's numbers and the
    // treasurer's cannot differ.
    'budget-core.js',
    // MOS-28. Which Budget line a QuickBooks charge lands on, what a sync
    // keeps of a person's pick, and what a write-back sends. The Finance
    // settings screen describes the connection with the same module.
    'quickbooks-core.js',
    // MOS-26. The giver callable decides a gift's line, finds a giver and
    // plans a merge with the same rules the Givers tab shows.
    'giver-core.js',
    // MOS-25. Fund balances, General and when a repeating transfer falls due:
    // the daily job and the totals door must agree with the Budget tab to the
    // cent and to the day.
    'funds-core.js',
    // MOS-27. What a check or cash entry needs and the row it makes, what may
    // change, and the actuals the totals door sums: the callable and the
    // Ledger tab must agree. Requires funds-core.js, so it comes after it.
    'ledger-core.js',
    // MOS-36, MOS-34. When two vendor names are the same vendor: matching a
    // charge to a Scheduled payment and the categorizer's history both ask here.
    'vendor-core.js',
    // MOS-32. The spending categorizer: history, Jev, the dollar limit; the
    // sync files with it and Finance settings checks its settings with it.
    'categorize-core.js',
    // MOS-36. When a Scheduled payment falls and which charge pays it: the
    // sync's matcher, the elder's door and the Scheduled tab must agree. Needs
    // funds-core.js (the rule) and vendor-core.js, so it comes after both.
    'scheduled-core.js',
    // MOS-37. Last year's actual and this year's projected full year: the
    // totals door computes them and the Budget tab words the hover with the
    // same module. It requires budget-core.js beside it, which is here too.
    'projection-core.js',
    // MOS-29. Whether a Bank deposit is Explained, its split by budget line
    // and what an Adjustment is: the link callable, the QuickBooks write-back
    // and the Ledger tab must agree to the cent.
    'deposit-core.js',
    // MOS-30. Online giving: what a Stripe charge becomes in the Ledger, a
    // portal's rules, the fee a giver covers. The webhook, the public give
    // door and the give page must agree to the cent.
    'giving-core.js',
    // MOS-34. Who gets a Year-end statement, what is on it, when it needs
    // correcting, and the letter: the PDF the function draws and the preview
    // and list on the Statements tab must agree.
    'statement-core.js',
    // MOS-33. The quarterly report: the report door builds it and freezes it
    // when published, and the Reports tab draws it, from the same model.
    // Requires budget-core.js, funds-core.js and ledger-core.js beside it.
    'report-core.js',
    // MS-278. The MCP writes on a Shepherding Profile — a note, a status, a
    // tag, a document — and the rule from MS-262 holds: every tool delegates,
    // and it delegates to THE SAME code the page calls. These four carry the
    // decisions the browser used to make alone: what a Pastoral Record entry
    // looks like, what an empty Note Body is, what a Note Body reads as in
    // prose, and the Author rule that refuses an untraceable document.
    //
    // ⚠ shepherding-core.js reaches for `firebase.firestore.FieldValue` as a
    // bare global in its three commit helpers, because it was written for a
    // browser where every script shares one scope. functions/shepherding-writes.js
    // sets that global from firebase-admin before calling them. That is the
    // price of one code path instead of two, and it is the right price.
    'document-body-core.js',
    'note-markdown-core.js',
    'shepherding-core.js',
    'shepherding-documents-core.js',
    // Blanks a Printable asks an event to fill. printable-core.js normalises
    // them on every save, so the copy has to sit beside it.
    'printable-link-core.js',
    // MS-730. Rewrites sunday_typed wires to event fill-ins on load.
    // printable-core.js requires it, so the copy travels with the record.
    'printable-legacy-migrate-core.js',
    // The Printables tools. printable-core.js carries the whole record shape
    // and, more to the point, the HTML parser: an assistant writes a page as
    // markup and the SAME strict parser the code view uses turns it into
    // elements, so a tool cannot accept markup the editor would refuse.
    // printable-data-core.js is the catalog an assistant reads to know which
    // fields it may wire, and it is the permission boundary's first half — it
    // holds nothing elder-only (except Pastoral prayer subjects), which is
    // exactly why it is safe to hand over.
    'printable-core.js',
    // MS-688. The standing instructions an assistant reads before it
    // changes a Printable. Shipped with the tools, not written on the
    // MCP Manager page, so the words and the page cannot drift.
    'printable-guidance.js',
    // Directory details and the form person picker. Shipped with the
    // shepherding tools, not written on the MCP Manager page, so the
    // assistant is told the answer shape even when nobody has written a
    // guidance file for it.
    'shepherding-guidance.js',
    // MS-588. Per-Sunday booklet text (prayer-country facts, Mosaic Kids,
    // announcements). printable-data-core.js reads it to turn an occurrence
    // fill-in into announcement rows and Mosaic Kids questions.
    'sunday-typed-core.js',
    // MS-622. Which printed event announcements belong on a Sunday. The
    // booklet resolver calls it, so the assistant and the page agree.
    'printed-announcement-lines.js',
    // MS-621 / MS-623. What may be written on an event, and when a tell fires.
    'event-announcement-core.js',
    'event-tell-core.js',
    // MS-661. Which version of a hymn prints. printable-data-core.js asks it
    // for the sunday_hymns sheets, so the assistant and the page agree.
    'hymn-versions.js',
    'printable-data-core.js',
    // MS-489 / MS-433. The assistant is refused at a box an elder holds, and
    // "is this box held" has to be the page's answer — heartbeat expiry, the
    // Shepherding idle rule, your own claim never blocking you — or the server
    // and the screen will disagree about who has a note open.
    'presence-core.js',
    // MS-682. What the Admin Dashboard shows about Notifications — the
    // mask on a Device token, when one counts as stale, the registry of
    // everything the church sends, and the picture of the send path. The
    // callables shape their payloads with it and the page renders them with
    // it, so a token cannot be masked one way on the wire and another on
    // screen.
    'notification-admin-core.js',
    // MS-435 / MS-437. Where a Care List cell lives, the old shape's
    // normaliser, and one column change against the latest list. The assistant
    // writing a cell has to follow exactly the page's rules, or its write lands
    // somewhere the page does not read — or wipes what the page wrote.
    'care-list-core.js',
    // MS-693. The Resources library. Where a thing is filed is FilingCore's
    // answer on the page and has to be the same answer here — "may this
    // folder go inside that one", "what is under this folder" — and
    // resources-core.js carries the rest: the size cap, where the bytes go,
    // and the pin rank a drag produces. An assistant tidying the shelf and a
    // person dragging it write the same numbers only because this is one
    // copy. FilingCore first: resources-core requires it.
    'filing-core.js',
    'resources-core.js',
    // MS-483 / MS-484. The same for a Form Document: one field per answer, and
    // filing settled from the stored record, whoever changed the subject.
    'form-document-core.js',
];

const BANNER = [
    '// ⚠ GENERATED FILE — DO NOT EDIT.',
    '//',
    '// Copied from public/%NAME% by scripts/sync-shared-to-functions.js, because',
    '// functions/ deploys as its own bundle and cannot require across into',
    '// public/. Edit the original; run the script; commit both.',
    '//',
    '// test/functions-shared-sync.test.js fails if this copy is stale.',
    '',
    '',
];

function render(name, source) {
    // The banner takes the body's line ending. It used to be joined with \n
    // and glued onto a source read straight off disk — so on a Windows
    // checkout, where core.autocrlf hands over CRLF, every copy came out
    // eight bytes different from itself and the staleness test could never
    // pass. Eight bytes: one per banner line.
    const eol = source.includes('\r\n') ? '\r\n' : '\n';
    return BANNER.join(eol).replace('%NAME%', name) + source;
}

function sourceOf(name) {
    return fs.readFileSync(path.join(FROM, name), 'utf8');
}

function expected(name) {
    return render(name, sourceOf(name));
}

function copyPath(name) {
    return path.join(TO, name);
}

function sync() {
    fs.mkdirSync(TO, { recursive: true });
    const written = [];
    MODULES.forEach(name => {
        const want = expected(name);
        const at = copyPath(name);
        const have = fs.existsSync(at) ? fs.readFileSync(at, 'utf8') : null;
        if (have !== want) {
            fs.writeFileSync(at, want);
            written.push(name);
        }
    });
    return written;
}

if (require.main === module) {
    const written = sync();
    if (!written.length) {
        console.log('functions/shared is already up to date.');
    } else {
        written.forEach(n => console.log('synced ' + n));
    }
}

module.exports = { MODULES, FROM, TO, render, sourceOf, expected, copyPath, sync };
