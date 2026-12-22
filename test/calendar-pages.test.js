const { test } = require('node:test');
const ONE_OFF = require('../public/events-occurrence-core.js').ONE_OFF_SLUG;
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// MS-153 – MS-157 — the two Calendar pages.
//
// These pages are Alpine markup over a plain component object, and nothing type
// checks the join between them. A template that says `formatDayMonthShort(...)`
// when the component never defined it fails SILENTLY in the browser: Alpine
// swallows the error per-expression and the row simply renders blank. That is
// exactly the bug this file exists to catch — it caught one during the build.
//
// So: load each component for real, read its page, pull out every identifier the
// markup reaches for, and assert the component actually has it.

const PUBLIC = path.join(__dirname, '..', 'public');

// The Roles surface is shared between the Event detail screen and the service
// page, so its markup lives in roles-panel.js and each page carries a
// placeholder (MS-16). Reading a page here means reading what the browser will
// actually see, so the panel is spliced back in — otherwise every assertion
// about a slot row would quietly pass by finding nothing at all.
const RolesPanel = require('../public/roles-panel.js');

// What a Role needs on an Event is the Event's own (ADR 0085): its seats,
// rules and rest live on the series under `roleSettings`, and nothing reads
// them off the Role. The fixtures here describe each Role as the Event runs
// it, so this files those parts under the series they are run by — leaving
// alone any setting the series already gives itself.
const SETTING_FIELDS = ['slots', 'nextSlotSeq', 'restrictions', 'intensity', 'allowsAnotherRole'];
function settingsOf(defs, existing) {
    const out = Object.assign({}, existing || {});
    (defs || []).forEach(d => {
        const own = {};
        SETTING_FIELDS.forEach(f => { if (d && d[f] !== undefined) own[f] = d[f]; });
        if (d && d.slug && !out[d.slug] && Object.keys(own).length) out[d.slug] = own;
    });
    return out;
}
function runBy(series, defs) {
    return series && Object.assign({}, series, { roleSettings: settingsOf(defs, series.roleSettings) });
}

function readPage(htmlFile) {
    const html = fs.readFileSync(path.join(PUBLIC, htmlFile), 'utf8');
    return html.replace(
        /<div data-roles-panel="(\w+)"><\/div>/g,
        (whole, name) => RolesPanel.MARKUP[name] || whole);
}

// ── Loading a page component without a browser ────────────────────────────────

function loadComponent(scriptFile, factoryName, overrides, config) {
    const sandbox = {
        console: console,
        Promise: Promise,
        Date: Date,
        Object: Object,
        Array: Array,
        Math: Math,
        String: String,
        Number: Number,
        JSON: JSON,
        Set: Set,
        Map: Map,
        encodeURIComponent: encodeURIComponent,
        URLSearchParams: URLSearchParams,
        URL: URL,
        setTimeout: setTimeout,
    };

    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;

    // The real modules, so the component is wired to the code it ships with.
    sandbox.EventsOccurrenceCore = require('../public/events-occurrence-core.js');
    sandbox.EventsStore = require('../public/events-store.js');
    sandbox.EventAttachmentsCore = require('../public/event-attachments-core.js');
    sandbox.CalendarView = require('../public/calendar-view.js');
    sandbox.RolesCore = require('../public/roles-core.js');
    sandbox.FamilyCore = require('../public/family-core.js');
    sandbox.EventsCore = require('../public/events-core.js');
    sandbox.RoleRulesCore = require('../public/role-rules-core.js');
    sandbox.FairnessCore = require('../public/fairness-core.js');
    sandbox.DateUtils = require('../public/date-utils.js');
    sandbox.AutoAssignCore = require('../public/auto-assign-core.js');
    sandbox.AutoAssignGridCore = require('../public/auto-assign-grid-core.js');
    sandbox.AutoAssignEditCore = require('../public/auto-assign-edit-core.js');
    sandbox.AutoAssignPanelCore = require('../public/auto-assign-panel-core.js');
    sandbox.AutoAssignSavedCore = require('../public/auto-assign-saved-core.js');
    sandbox.RecurringRosterCore = require('../public/recurring-roster-core.js');
    sandbox.AwayCore = require('../public/away-core.js');
    sandbox.AwayStore = require('../public/away-store.js');
    sandbox.AccessCore = require('../public/access-core.js');
    sandbox.EventAnnouncementCore = require('../public/event-announcement-core.js');
    sandbox.EventTellCore = require('../public/event-tell-core.js');
    sandbox.EventAnnouncementStore = require('../public/event-announcement-store.js');
    sandbox.EventAnnouncementPanel = require('../public/event-announcement-panel.js');
    Object.assign(sandbox, {
        FilingCore: require('../public/filing-core.js'),
        ResourcesCore: require('../public/resources-core.js'),
        ResourcesStore: require('../public/resources-store.js'),
    });

    // The browser-only edges, stubbed just enough to construct the component.
    sandbox.location = { search: '?id=midweek_2026-07-15', href: '' };
    sandbox.auth = { onAuthStateChanged() {} };
    sandbox.getUserData = async () => ({});
    sandbox.db = {};
    sandbox.document = { addEventListener() {} };

    // A test that needs to watch what the page writes swaps `db` for a fake.
    Object.assign(sandbox, overrides || {});

    vm.createContext(sandbox);
    // Run inside the sandbox, not required, so its fetch is the page's fetch
    // — the fake a test hands in, the same way the browser would.
    vm.runInContext(fs.readFileSync(path.join(PUBLIC, 'storage-media.js'), 'utf8'), sandbox,
        { filename: 'storage-media.js' });
    vm.runInContext(fs.readFileSync(path.join(PUBLIC, scriptFile), 'utf8'), sandbox, { filename: scriptFile });

    assert.strictEqual(typeof sandbox[factoryName], 'function',
        scriptFile + ' does not define window.' + factoryName);
    return sandbox[factoryName](config);
}

// Alpine gives every component `$nextTick` and `$refs`; the raw object built
// here has neither. A page that measures its own layout needs both to exist —
// with no DOM behind them the measuring simply finds nothing and stops, which
// is what a test wants.
function withAlpine(page) {
    page.$nextTick = fn => fn();
    page.$refs = {};
    return page;
}

// Every member the component exposes, including getters (which live on the
// object as accessor descriptors, so a plain `in` check finds them).
function membersOf(component) {
    return new Set(Object.keys(Object.getOwnPropertyDescriptors(component)));
}

// ── Pulling the identifiers out of the markup ─────────────────────────────────

const ALPINE_ATTRS = /(?:x-text|x-show|x-if|x-model[.\w]*|x-html|x-for|@click|@change|@keydown[.\w]*|@pointer[.\w]*|@touch[.\w]*|:class|:href|:disabled|:checked|:selected|:value|:aria-label|:style|:inert)\s*=\s*"([^"]*)"/g;

// Things a template may legitimately name that are not component members.
const ALLOWED = new Set([
    // Alpine magics and JS globals
    '$event', '$refs', '$el', '$dispatch', '$nextTick', '$watch', '$store', '$data',
    'Object', 'Array', 'Math', 'String', 'Number', 'JSON', 'Boolean', 'Date',
    'true', 'false', 'null', 'undefined', 'new', 'typeof', 'in', 'of', 'return',
    'behavior', 'smooth', 'window', 'console',
]);

// The loop variables an x-for introduces, e.g. "ev in cell.events" -> ev,
// "(d, i) in [...]" -> d, i.
function loopVars(html) {
    const vars = new Set();
    const re = /x-for\s*=\s*"([^"]*)"/g;
    let m;
    while ((m = re.exec(html))) {
        const left = m[1].split(/\s+in\s+/)[0].trim();
        left.replace(/[()]/g, '').split(',').forEach(v => {
            const name = v.trim();
            if (name) vars.add(name);
        });
    }
    return vars;
}

// The parameters of any arrow function inside an expression. `o` in
// `list.find(o => o.id === x)` is a local, not a component member.
function arrowParams(expression) {
    const params = new Set();
    const add = raw => raw.split(',').forEach(p => {
        const name = p.trim().replace(/[()]/g, '');
        if (name) params.add(name);
    });

    let m;
    const bare = /([A-Za-z_$][\w$]*)\s*=>/g;
    while ((m = bare.exec(expression))) add(m[1]);
    const parenthesised = /\(([^)]*)\)\s*=>/g;
    while ((m = parenthesised.exec(expression))) add(m[1]);

    return params;
}

// Top-level identifiers in an expression: a bare word that is not a property
// access (`.foo`), not an object key (`foo:`), not inside a string, and not an
// arrow-function parameter.
function identifiersIn(expression) {
    const withoutStrings = expression
        .replace(/'(?:[^'\\]|\\.)*'/g, "''")
        .replace(/`(?:[^`\\]|\\.)*`/g, '``');

    const locals = arrowParams(withoutStrings);
    const found = new Set();

    // A leading `$` is part of the identifier — `$event` and `$refs` are Alpine
    // magics, not references to `event` and `refs`.
    const re = /(\.)?(\$?[A-Za-z_][A-Za-z0-9_$]*)\s*(:)?/g;
    let m;
    while ((m = re.exec(withoutStrings))) {
        if (m[1] === '.' || m[3] === ':') continue;
        if (locals.has(m[2])) continue;
        found.add(m[2]);
    }
    return found;
}

function checkPage(htmlFile, scriptFile, factoryName) {
    const html = readPage(htmlFile);
    const component = loadComponent(scriptFile, factoryName);
    const members = membersOf(component);
    const locals = loopVars(html);

    const missing = new Map();
    let m;
    ALPINE_ATTRS.lastIndex = 0;
    while ((m = ALPINE_ATTRS.exec(html))) {
        identifiersIn(m[1]).forEach(name => {
            if (members.has(name) || locals.has(name) || ALLOWED.has(name)) return;
            if (!missing.has(name)) missing.set(name, m[1].trim().slice(0, 80));
        });
    }

    assert.deepStrictEqual(
        Array.from(missing.entries()),
        [],
        htmlFile + ' reaches for things ' + scriptFile + ' does not define. ' +
        'Alpine swallows these per-expression, so the browser renders blank rather than erroring.'
    );
}

// ── The markup itself holds together ──────────────────────────────────────────
//
// Both of these shipped, and both render as a page that draws its heading and
// then stops — no error, nothing in the console, just missing.
//
//   A STRAY </div> closed an x-if wrapper early. Alpine renders ONE root
//   element per template, so everything after the stray tag became a sibling
//   and was silently dropped. The page showed a title and a date and nothing
//   else.
//
//   A MISSING ">" on an opening tag, left behind when an attribute was removed.
//   The browser swallows the following elements into the attribute list, so a
//   whole row vanishes into a tag nobody can see.
//
// Neither is catchable by eye in a 400-line template, and neither fails any
// test about behaviour, because the component underneath is perfectly fine.

const VOID_ELEMENTS = new Set([
    'br', 'hr', 'img', 'input', 'meta', 'link', 'source',
    'area', 'base', 'col', 'embed', 'param', 'track', 'wbr',
]);

// Style and script bodies are not markup — CSS braces and JS comparisons both
// contain characters a tag scanner would take for tags.
function markupOf(html) {
    return html
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<script[\s\S]*?<\/script>/gi, '');
}

const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*?)(\/?)>/g;

function tagProblems(html) {
    const src = markupOf(html);
    const problems = [];
    const stack = [];

    // An opening tag whose ">" went missing swallows whatever follows it. The
    // giveaway is a "<" inside what the scanner read as the attribute list.
    let m;
    TAG.lastIndex = 0;
    while ((m = TAG.exec(src))) {
        const [, closing, tag, attrs, selfClosing] = m;

        if (attrs.indexOf('<') !== -1) {
            problems.push('<' + tag + '> is missing its ">" — it has swallowed '
                + 'the markup after it: ' + attrs.replace(/\s+/g, ' ').trim().slice(0, 70));
            continue;
        }
        if (VOID_ELEMENTS.has(tag) || selfClosing) continue;

        if (!closing) { stack.push(tag); continue; }
        if (stack[stack.length - 1] === tag) { stack.pop(); continue; }

        problems.push('</' + tag + '> closes nothing — the innermost open tag is <'
            + (stack[stack.length - 1] || 'nothing') + '>');
        break;
    }

    if (stack.length) problems.push('never closed: ' + stack.join(' > '));
    return problems;
}

// Alpine renders the FIRST root element of a template and drops the rest,
// without saying so.
function xIfRootCounts(html) {
    const src = markupOf(html);
    const counts = [];
    const opener = /<template\s+x-if\s*=\s*"([^"]*)"\s*>/g;

    let open;
    while ((open = opener.exec(src))) {
        let depth = 0;
        let roots = 0;
        TAG.lastIndex = open.index + open[0].length;

        let m;
        while ((m = TAG.exec(src))) {
            const [, closing, tag, , selfClosing] = m;
            if (tag === 'template' && closing && depth === 0) break;
            if (VOID_ELEMENTS.has(tag) || selfClosing) { if (depth === 0) roots++; continue; }
            if (!closing) { if (depth === 0) roots++; depth++; } else { depth--; }
        }
        counts.push({ expression: open[1], roots: roots });
    }
    return counts;
}

const CALENDAR_PAGES = ['calendar.html', 'calendar-event.html', 'auto-assign.html', 'recurring-events.html', 'away.html'];

test('every calendar page is well-formed markup', () => {
    CALENDAR_PAGES.forEach(file => {
        assert.deepStrictEqual(tagProblems(readPage(file)), [], file + ' has broken markup');
    });
});

test('every x-if template has exactly one root element', () => {
    CALENDAR_PAGES.forEach(file => {
        xIfRootCounts(readPage(file)).forEach(found => {
            assert.strictEqual(found.roots, 1,
                file + ': x-if="' + found.expression + '" has ' + found.roots
                + ' root elements. Alpine renders the first and silently drops the rest.');
        });
    });
});

// ── The pages ─────────────────────────────────────────────────────────────────

test('the Calendar page only binds to things its component defines', () => {
    checkPage('calendar.html', 'calendar.js', 'calendarPage');
});

test('the Event detail page only binds to things its component defines', () => {
    checkPage('calendar-event.html', 'calendar-event.js', 'eventDetailPage');
});

test('the Auto-assign page only binds to things its component defines', () => {
    checkPage('auto-assign.html', 'auto-assign.js', 'autoAssignPage');
});

test('the Recurring Events page only binds to things its component defines', () => {
    checkPage('recurring-events.html', 'recurring-events.js', 'recurringEventsPage');
});

// ── The Away page's one piece of real logic ──────────────────────────────────

// A Firestore just big enough for the Away store: one person's `away`
// subcollection, read in date order and written in batches.
function fakeAwayDb(initial) {
    const docs = new Map((initial || []).map(s => [s.id, Object.assign({}, s)]));
    let minted = 0;
    const commits = [];
    const col = {
        doc(id) {
            const ref = { id: id || ('new' + (++minted)) };
            return ref;
        },
        orderBy() {
            return {
                async get() {
                    const list = Array.from(docs.entries())
                        .map(([id, d]) => ({ id, data: () => Object.assign({}, d) }))
                        .sort((a, b) => (a.data().start < b.data().start ? -1 : 1));
                    return { docs: list };
                },
            };
        },
    };
    const db = {
        collection() { return { doc() { return { collection() { return col; } }; } }; },
        batch() {
            const ops = [];
            return {
                set(ref, payload) { ops.push(['set', ref.id, payload]); },
                delete(ref) { ops.push(['delete', ref.id]); },
                async commit() {
                    if (db.fail) throw Object.assign(new Error('offline'), { code: 'unavailable' });
                    ops.forEach(([op, id, payload]) => {
                        if (op === 'set') docs.set(id, Object.assign({}, docs.get(id) || {}, payload));
                        else docs.delete(id);
                    });
                    commits.push(ops);
                },
            };
        },
        docs, commits, fail: false,
    };
    return db;
}

function awayPageWith(db) {
    const page = loadComponent('away.js', 'awayPage', { db: db || fakeAwayDb() });
    page.personId = 'p_me';
    page.subjectId = 'p_me';
    // Pinned, so the September dates below are never "before today".
    page.today = '2026-09-01';
    return page;
}

const SERVING_27 = [{ date: '2026-09-27', when: 'Sunday 27 September', role: 'Coffee', event: 'Sunday Service', occurrenceId: 'o1' }];

test('a tap marks a day away and saves it, with no button to press', async () => {
    const db = fakeAwayDb();
    const page = awayPageWith(db);

    await page.toggle('2026-09-27');

    assert.deepStrictEqual(page.stretches.map(s => [s.start, s.end]), [['2026-09-27', '2026-09-27']]);
    assert.strictEqual(db.docs.size, 1, 'the tap was not saved');
    assert.strictEqual(Array.from(db.docs.values())[0].authorPersonId, 'p_me');
});

test('a second tap on the same day clears it', async () => {
    const db = fakeAwayDb([{ id: 'a1', start: '2026-09-27', end: '2026-09-27' }]);
    const page = awayPageWith(db);
    page.stretches = [{ id: 'a1', start: '2026-09-27', end: '2026-09-27' }];

    await page.toggle('2026-09-27');

    assert.strictEqual(page.stretches.length, 0);
    assert.strictEqual(db.docs.size, 0, 'the cleared day is still stored');
});

test('a drag marks every day it crosses, saved once on release', async () => {
    const db = fakeAwayDb();
    const page = awayPageWith(db);

    page.press('2026-09-10');
    page.dragTo('2026-09-12');
    page.dragTo('2026-09-14');
    assert.strictEqual(db.commits.length, 0, 'saved mid-drag');
    page.release();
    await page.queue;

    assert.deepStrictEqual(page.stretches.map(s => [s.start, s.end]), [['2026-09-10', '2026-09-14']]);
    assert.strictEqual(db.commits.length, 1);
    assert.strictEqual(page.drag, null);
});

test('a drag that starts on an away day clears, and splits what it cuts', async () => {
    const stored = [{ id: 'a1', start: '2026-09-01', end: '2026-09-30', authorPersonId: 'p_sarah' }];
    const db = fakeAwayDb(stored);
    const page = awayPageWith(db);
    page.stretches = stored.slice();

    page.press('2026-09-10');
    assert.strictEqual(page.drag.on, false, 'starting on an away day did not clear');
    page.dragTo('2026-09-12');
    page.release();
    await page.queue;

    assert.deepStrictEqual(page.stretches.map(s => [s.start, s.end]),
        [['2026-09-01', '2026-09-09'], ['2026-09-13', '2026-09-30']]);
    assert.strictEqual(db.docs.size, 2);
    assert.ok(Array.from(db.docs.values()).every(d => d.authorPersonId === 'p_sarah'),
        'clearing some of Sarah\'s days put the rest in somebody else\'s mouth');
});

test('the calendar answers the drag before it is let go', () => {
    const page = awayPageWith();
    page.places = SERVING_27;

    page.press('2026-09-25');
    page.dragTo('2026-09-28');

    assert.strictEqual(page.hasClash, true, 'the clash waited for the finger to lift');
    assert.strictEqual(page.allClear, false, 'reassured mid-drag');
    const sept = require('../public/away-core.js').monthGrid(2026, 8, page.gridOptions());
    const cell = sept.cells.find(c => c.iso === '2026-09-26');
    assert.strictEqual(cell.away, true);
    assert.strictEqual(cell.pending, 'on');
});

test('a day before today cannot be marked, and a drag stops at today', async () => {
    // REPORTED FROM A PHONE. The rail starts at this month, so its first days
    // are already gone — and marking them showed them navy while the sentence,
    // counting from today, said "No days marked yet".
    const db = fakeAwayDb();
    const page = awayPageWith(db);
    page.today = '2026-11-07';

    await page.toggle('2026-11-02');
    assert.strictEqual(page.stretches.length, 0, 'a day that has gone was marked');
    assert.strictEqual(db.commits.length, 0);

    page.press('2026-11-09');
    page.dragTo('2026-11-01');
    assert.strictEqual(page.drag.to, '2026-11-07', 'the drag ran back past today');
    await page.release();
    assert.deepStrictEqual(page.stretches.map(s => [s.start, s.end]), [['2026-11-07', '2026-11-09']]);
    assert.match(page.sentence, /^Three days marked/);
});

test('a cancelled drag changes nothing', () => {
    const db = fakeAwayDb();
    const page = awayPageWith(db);

    page.press('2026-09-10');
    page.dragTo('2026-09-14');
    page.cancelDrag();
    page.release();

    assert.strictEqual(page.stretches.length, 0);
    assert.strictEqual(db.commits.length, 0);
});

test('a conflict already on record shows with nothing being touched', () => {
    // The screen opens on it. A place you are serving on a day you already said
    // you were away is still yours to sort out tomorrow.
    const page = awayPageWith();
    page.places = SERVING_27;
    page.stretches = [{ id: 'a1', start: '2026-09-27', end: '2026-09-27' }];

    assert.strictEqual(page.drag, null);
    assert.equal(page.hasClash, true, 'and it still says so');
    assert.equal(page.conflicts.length, 1);
    assert.match(page.clashHeading, /falls on a day you're away/);
});

test('the all-clear shows once days are marked and nothing of yours is on them', async () => {
    const page = awayPageWith();
    page.places = SERVING_27;
    page.today = '2026-09-01';
    assert.equal(page.allClear, false, 'reassured about nothing');

    await page.toggle('2026-09-20');
    assert.equal(page.allClear, true);

    await page.toggle('2026-09-27');
    assert.equal(page.allClear, false, 'all clear while serving on an away day');
});

test('a failed save shows what is really stored, and says why', async () => {
    const db = fakeAwayDb();
    db.fail = true;
    const page = awayPageWith(db);

    await page.toggle('2026-09-27');

    assert.strictEqual(page.stretches.length, 0, 'the screen still shows a day that never saved');
    assert.match(page.error, /No connection/);
    assert.strictEqual(page.saving, false);
});

test('a pointer press starts a drag and a keyboard press toggles', async () => {
    const page = awayPageWith();

    page.pointerDown({ button: 2 }, '2026-09-10');
    assert.strictEqual(page.drag, null, 'a right-click started painting');

    page.pointerDown({ button: 0, pointerId: 1, target: {} }, '2026-09-10');
    assert.ok(page.drag, 'a left press did not start a drag');
    page.cancelDrag();

    // The click that follows a pointer press is ignored — the press did it.
    page.keyed({ detail: 1 }, '2026-09-10');
    assert.strictEqual(page.stretches.length, 0);

    // Enter or Space on a focused day reports no clicks counted.
    await page.keyed({ detail: 0 }, '2026-09-10');
    assert.strictEqual(page.stretches.length, 1, 'the keyboard cannot mark a day');
});

test('a finger that went down on a day paints rather than turning the month', () => {
    const page = withAlpine(awayPageWith());
    page.anchor = page.firstMonth;
    page.loadPlaces = async () => {};

    page.press(page.today);
    page.swipeFrom({ changedTouches: [{ clientX: 200, clientY: 300 }] });
    page.swipeTo({ changedTouches: [{ clientX: 100, clientY: 300 }] });

    assert.strictEqual(page.railIndex, 0, 'a drag across a week turned the page');
});

test('the Away page only binds to things its component defines', () => {
    // MS-188. This page draws the SAME day cell twice — once for the desktop
    // pair of months and once for the phone's scroll — so a helper renamed on
    // one and not the other is exactly the blank-cell bug this file exists for.
    checkPage('away.html', 'away.js', 'awayPage');
});

// ── How auth.js actually exposes itself ───────────────────────────────────────

test('auth.js declares auth and db as consts, so they are NOT window properties', () => {
    // A classic script's top-level `const` creates a global LEXICAL binding, not
    // a property of window. So `auth` resolves and `window.auth` is undefined.
    // `function getUserData()` DOES become a window property, which makes the
    // inconsistency easy to trip over.
    const authJs = fs.readFileSync(path.join(PUBLIC, 'auth.js'), 'utf8');
    assert.match(authJs, /^const auth = firebase\.auth\(\);$/m);
    assert.match(authJs, /^const db = firebase\.firestore\(\);$/m);
    assert.doesNotMatch(authJs, /window\.auth\s*=/, 'if this changes, the rule below changes with it');
    assert.doesNotMatch(authJs, /window\.db\s*=/);
});

test('no page reaches for window.auth, window.db or window.getUserData', () => {
    // This shipped once: `window.auth.onAuthStateChanged(...)` threw
    // "Cannot read properties of undefined" on page load, and nothing in the
    // test suite noticed because the suite stubs these as properties.
    const PAGES = ['calendar.js', 'calendar-event.js', 'roles-manager.js', 'service-calendar.js'];

    PAGES.forEach(file => {
        const src = fs.readFileSync(path.join(PUBLIC, file), 'utf8');
        ['auth', 'db', 'getUserData'].forEach(name => {
            assert.doesNotMatch(
                src,
                new RegExp('window\\.' + name + '\\b'),
                file + ' uses window.' + name + ', which is undefined — use the bare identifier'
            );
        });
    });
});

test('the Calendar pages resolve the signed-in user the way every other page does', () => {
    ['calendar.js', 'calendar-event.js'].forEach(file => {
        const src = fs.readFileSync(path.join(PUBLIC, file), 'utf8');
        assert.match(src, /\bauth\.onAuthStateChanged\(/, file);
        assert.match(src, /\bgetUserData\(/, file);
    });
});

// ── The pages load what they need ─────────────────────────────────────────────

test('each page loads every module its component reaches for', () => {
    // A missing <script> tag is the other half of the same silent failure: the
    // component constructs, then throws the moment it touches the module.
    const NEEDED = {
        'calendar.html': ['events-occurrence-core.js', 'events-store.js', 'calendar-view.js', 'date-utils.js', 'calendar.js'],
        'calendar-event.html': ['events-occurrence-core.js', 'events-store.js', 'calendar-view.js', 'roles-core.js', 'date-utils.js', 'calendar-event.js'],
        // Auto-assign steps the solve across dates, so it needs BOTH the loop
        // and the fairness underneath it — the loop imports nothing and would
        // throw the moment it was handed a solve that was not there.
        'auto-assign.html': ['events-occurrence-core.js', 'events-store.js', 'roles-core.js', 'events-core.js',
                             'fairness-core.js', 'auto-assign-core.js', 'auto-assign-grid-core.js',
                             'auto-assign-edit-core.js', 'auto-assign-panel-core.js',
                             'auto-assign-saved-core.js',
                             'calendar-view.js', 'date-utils.js', 'auto-assign.js'],
        // Away reads the Calendar's own occurrences to find the places a
        // stretch clashes with, rather than opening a second read path.
        'away.html': ['away-core.js', 'away-store.js', 'events-store.js', 'events-occurrence-core.js',
                      'roles-core.js', 'date-utils.js', 'away.js'],
    };

    Object.keys(NEEDED).forEach(page => {
        const html = readPage(page);
        NEEDED[page].forEach(src => {
            assert.match(html, new RegExp('src="' + src.replace('.', '\\.') + '"'), page + ' does not load ' + src);
        });
    });
});

test('the week-shift page loads the modules it now depends on', () => {
    // MS-152 taught the shift to move occurrences; without these it silently
    // skips them and loses the week's roster.
    const html = readPage('service-calendar.html');
    assert.match(html, /src="events-occurrence-core\.js"/);
    assert.match(html, /src="events-store\.js"/);
});

// ── The Calendar is reachable ─────────────────────────────────────────────────

test('the dashboard offers the Calendar, and it is not the Services card', () => {
    const html = readPage('index.html');
    assert.match(html, /href="calendar\.html"/, 'the Calendar has no way in');
    assert.match(html, /data-card-key="calendar"/);
    // The Services card keeps its stored key, or every user's saved dashboard
    // arrangement scrambles.
    assert.match(html, /data-card-key="service-calendar"/);
});

// ── Behaviour the design is explicit about ────────────────────────────────────

// -- Where a chip goes --------------------------------------------------------
//
// Every chip opens the Event page, Sundays included. This REVERSES an earlier
// rule that sent a Sunday straight to its order of service.
//
// That rule was defending the LITURGY, and the defence still stands - it just
// moved to where it belongs. The Event page never draws a liturgical Role as a
// fillable card ("a liturgical Role is never drawn as a fillable card on a
// date"), so nothing about the booklet got less safe. What changed is the click:
// a Sunday now carries Servant Roles like any other date, and sending the chip
// to the liturgy made the date with the MOST people on it the only one you could
// not open to see who they were.

function calendarIn(hrefs) {
    const ctx = {
        console, Promise, Date, Object, Array, Math, String, Number, JSON, Set, Map,
        encodeURIComponent, URLSearchParams,
    };
    ctx.window = ctx;
    ctx.EventsOccurrenceCore = require('../public/events-occurrence-core.js');
    ctx.EventsStore = require('../public/events-store.js');
    ctx.CalendarView = require('../public/calendar-view.js');
    ctx.DateUtils = require('../public/date-utils.js');
    ctx.auth = { onAuthStateChanged() {} };
    ctx.db = {};
    ctx.location = { set href(v) { hrefs.push(v); }, get href() { return hrefs[hrefs.length - 1]; } };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(PUBLIC, 'calendar.js'), 'utf8'), ctx, { filename: 'calendar.js' });
    return ctx.calendarPage();
}

test('every chip opens its own date, Sundays the same as anything else', () => {
    const hrefs = [];
    const page = calendarIn(hrefs);

    page.open({ id: 'sunday_service_2026-07-12', date: '2026-07-12', isSunday: true });
    page.open({ id: 'midweek_2026-07-15', date: '2026-07-15', isSunday: false });

    assert.strictEqual(hrefs[0], 'calendar-event.html?id=sunday_service_2026-07-12');
    assert.strictEqual(hrefs[1], 'calendar-event.html?id=midweek_2026-07-15');
});

test('the order of service is still one click from a Sunday', () => {
    // The chip no longer lands there, so this page is the ONLY route to a
    // Sunday's liturgy from the Calendar. It lives at the top of the side
    // column rather than in the header, but if it ever disappears entirely the
    // liturgy becomes unreachable from here.
    const html = readPage('calendar-event.html');
    assert.ok(/:href="servicesHref"/.test(html),
        'a Sunday Event page has no link to its order of service');

    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = { id: 'sunday_service_2026-07-12', seriesId: 'sunday_service', date: '2026-07-12' };
    assert.strictEqual(page.servicesHref, 'service-builder.html?date=2026-07-12');
});

test('the Calendar never promises a Sunday chip goes somewhere it does not', () => {
    // The grid, the legend and the list row all used to advertise "opens its
    // order of service" with a leaves-this-page arrow. A promise the click no
    // longer keeps is worse than no promise.
    const html = readPage('calendar.html');
    assert.ok(!/opens its order of service/.test(html));
    assert.ok(!/north_east/.test(html), 'a chip still advertises leaving for another surface');
});

test('only an editor and above is offered "New event"', () => {
    const page = loadComponent('calendar.js', 'calendarPage');
    ['editor', 'admin', 'elder', 'super_admin'].forEach(rank => {
        page.rank = rank;
        assert.strictEqual(page.canCreate, true, rank + ' should be able to create');
    });
    ['member', 'viewer', null].forEach(rank => {
        page.rank = rank;
        assert.strictEqual(page.canCreate, false, String(rank) + ' should not be able to create');
    });
});

test('"Only mine" filters on the Role held on the event itself', () => {
    // Not a parallel list. A parallel list is a list that goes stale.
    const page = loadComponent('calendar.js', 'calendarPage');
    page.personId = 'me';
    page.occurrences = [
        { id: 'a', date: '2026-07-15', mine: { label: 'Kids Ministry' } },
        { id: 'b', date: '2026-07-16', mine: null },
    ];

    assert.strictEqual(page.visible.length, 2);
    page.onlyMine = true;
    assert.deepStrictEqual(page.visible.map(o => o.id), ['a']);
});

test('your part reads the Role name even when the Roles arrive after the events (MOS-41)', async () => {
    // The page draws the events first and fetches the Role names on their own,
    // so the "You" line was stamped before any name existed and read the slug.
    const roles = [{ id: 'welcome', data: () => ({ slug: 'welcome', name: 'Welcome Team' }) }];
    const page = loadComponent('calendar.js', 'calendarPage', {
        db: { collection: () => ({ get: async () => ({ docs: roles }) }) },
    });
    page.personId = 'me';
    const occurrence = {
        id: 'sunday_service__2026-12-20', date: '2026-12-20', seriesId: 'sunday_service',
        assignments: [{ personId: 'me', roleSlug: 'welcome', slotId: 's1', state: 'pending' }],
    };
    page.occurrences = [Object.assign({}, occurrence, { mine: page.myRoleOn(occurrence, null) })];
    assert.strictEqual(page.occurrences[0].mine.label, 'welcome', 'before the Roles arrive there is only the slug');

    await page.loadRoleDefinitions();

    assert.strictEqual(page.occurrences[0].mine.label, 'Welcome Team');
});

test('a member sees the roster only when the editor shared it; their own part always', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');

    page.rank = 'member';
    page.occurrence = { id: 'x', rosterShared: false };
    assert.strictEqual(page.canSeeRoster, false);

    page.occurrence = { id: 'x', rosterShared: true };
    assert.strictEqual(page.canSeeRoster, true);

    page.rank = 'editor';
    page.occurrence = { id: 'x', rosterShared: false };
    assert.strictEqual(page.canSeeRoster, true, 'an editor always sees the roster');
});

test('the Sunday variant offers no visibility control at all', () => {
    // Settled, not disabled. There is no control to grey out.
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';
    page.occurrence = { id: 'sunday_service_2026-07-12', seriesId: 'sunday_service' };

    assert.strictEqual(page.isSunday, true);
    assert.strictEqual(page.visibility, 'public');
    assert.strictEqual(page.visibilityEditable, false);
});

test('liturgical Roles are never offered on an Event', () => {
    // They stay wired to the Service exactly as they are today, which is what
    // keeps the printed Sunday booklet safe. Offered on the event's own tabs
    // (MS-229), since that is the only place Roles are chosen at all.
    const Roles = require('../public/roles-core.js');
    const page = seriesPage({ id: 'x', roleSlugs: [] });
    page.roleDefinitions = [
        { slug: 'kids', name: 'Kids Ministry', slots: [{ id: 's1' }] },
        { slug: 'preacher', name: 'Preacher', slots: [] },
    ];

    const offered = page.rolesAvailable.map(r => r.slug);
    assert.deepStrictEqual(offered, ['kids']);
    Roles.LITURGICAL_SLUGS.forEach(slug => {
        assert.strictEqual(offered.indexOf(slug), -1, slug + ' must not be offered on an Event');
    });
});

test('the past-event prompt renders nothing when there is nothing to ask', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';
    page.occurrence = { id: 'x', date: '2020-01-01' };

    page.assignments = [];
    assert.strictEqual(page.unconfirmedPrompt, null);

    page.assignments = [{ personId: 'p1', roleSlug: 'kids', slotId: 's1', state: 'confirmed' }];
    assert.strictEqual(page.unconfirmedPrompt, null);

    page.assignments = [{ personId: 'p1', roleSlug: 'kids', slotId: 's1', state: 'pending' }];
    assert.match(page.unconfirmedPrompt, /never confirmed\. Did they serve\?$/);
});

test('the Event page asks for somebody to fill a declined place only until the Event is over', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';
    page.assignments = [{ personId: 'p1', roleSlug: 'kids', slotId: 's1', state: 'declined' }];

    page.occurrence = { id: 'x', date: '2099-01-01', visibility: 'participant' };
    assert.strictEqual(page.needsEditor, true);
    page.occurrence = { id: 'x', date: '2020-01-01', visibility: 'participant' };
    assert.strictEqual(page.needsEditor, false);
});

test('the past-event prompt never appears on a future Event', () => {
    // Before the date, silence is simply nobody having answered yet.
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';
    page.occurrence = { id: 'x', date: '2099-01-01' };
    page.assignments = [{ personId: 'p1', roleSlug: 'kids', slotId: 's1', state: 'pending' }];

    assert.strictEqual(page.isPast, false);
    assert.strictEqual(page.unconfirmedPrompt, null);
});

test('a member is never shown the tidy-up prompt', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'member';
    page.occurrence = { id: 'x', date: '2020-01-01' };
    page.assignments = [{ personId: 'p1', roleSlug: 'kids', slotId: 's1', state: 'pending' }];
    assert.strictEqual(page.unconfirmedPrompt, null);
});

test('a declined assignment is never offered as a question to answer', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = { id: 'x', date: '2020-01-01' };
    page.assignments = [
        { personId: 'p1', roleSlug: 'kids', slotId: 's1', state: 'declined' },
        { personId: 'p2', roleSlug: 'kids', slotId: 's2', state: 'pending' },
    ];
    assert.deepStrictEqual(page.openQuestions.map(q => q.personId), ['p2']);
});

// ── Controls that exist in the markup but can never be seen ───────────────────
//
// `cal-row-actions` starts at opacity 0 and is revealed by `.cal-row:hover`. A
// control given that class WITHOUT a `.cal-row` ancestor is therefore invisible
// on a desktop for ever — it is in the markup, it passes every binding check
// above, and no one can click it. That shipped once: the button that removes a
// recurring Role from an Event sat in a card header that was not a `.cal-row`,
// so an editor who added a Role could never take it off again.

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img',
    'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

// Walk the tags, carrying a stack of "is this ancestor a .cal-row", and report
// every hover-revealed control that has no row to be revealed by.
function orphanedRowActions(html) {
    const body = html.slice(html.indexOf('<body'));
    const tags = /<(\/?)([a-z][\w-]*)((?:"[^"]*"|'[^']*'|[^>'"])*?)(\/?)>/gi;
    const stack = [];
    const orphans = [];
    let m;

    while ((m = tags.exec(body))) {
        const [, closing, name, attrs, selfClosed] = m;
        const tag = name.toLowerCase();
        if (closing) { stack.pop(); continue; }

        const classes = (/class\s*=\s*"([^"]*)"/.exec(attrs) || [, ''])[1].split(/\s+/);
        if (classes.indexOf('cal-row-actions') !== -1 && stack.indexOf(true) === -1) {
            orphans.push((/aria-label\s*=\s*"([^"]*)"/.exec(attrs) || [, tag])[1]);
        }
        if (!selfClosed && !VOID_TAGS.has(tag)) stack.push(classes.indexOf('cal-row') !== -1);
    }
    return orphans;
}

test('every hover-revealed control sits in a row that can reveal it', () => {
    ['calendar-event.html', 'calendar.html'].forEach(file => {
        const html = readPage(file);
        assert.deepStrictEqual(orphanedRowActions(html), [],
            file + ' hides a control with no .cal-row to reveal it');
    });
});

test('the control that removes a recurring Role from an Event is reachable', () => {
    // It lives on the event's Roles tab now, not on one date and not on a
    // second page — but it is still a control that once shipped invisible, so
    // it stays pinned.
    const html = readPage('recurring-events.html');
    assert.ok(/askRemoveSeriesRole\(/.test(html), 'nothing removes a recurring Role');
    assert.deepStrictEqual(orphanedRowActions(html).filter(l => /role/i.test(l)), []);
});

test('an editor can set the state of a one-off assignment, not just remove them', () => {
    // A one-off Role is still a real Assignment carrying a real state — it goes
    // in pending like any other. Without a control here an editor can put
    // somebody on the door and never mark them confirmed, so the strip lies.
    const html = readPage('calendar-event.html');

    ['pending', 'confirmed', 'declined'].forEach(state => {
        assert.ok(html.indexOf("setState(a, '" + state + "')") !== -1,
            'the one-off strip offers no way to mark someone ' + state);
    });
    // And it has to SHOW the state, or the control has nothing to read back.
    assert.ok(/stateTone\(a\)/.test(html), 'a one-off assignment never shows its state');
});

// ── Removing a Role that people are already on ────────────────────────────────
//
// Taking a Role off an Event deletes every Assignment on it — that is correct
// (leaving them behind keeps people as participants of a Role the Event no
// longer has, which is also what lets them SEE a restricted Event). But it is a
// silent deletion behind a single small button, so it asks first, and only when
// there is actually somebody to lose. An empty Role removes on the click.

function eventPageWithRole() {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';
    page.occurrence = { id: 'x', date: '2026-07-15', seriesRoleSlugs: ['kids'], oneOffRoles: [{ id: 'o1', label: 'Unlock the hall' }] };
    page.people = [{ id: 'p1', name: 'Dave Rowe' }, { id: 'p2', name: 'Sarah Kent' }];
    page.roleDefinitions = [{ slug: 'kids', name: 'Kids Ministry', slots: [{ id: 's1' }] }];
    page.saved = 0;
    page.persist = async () => { page.saved++; };
    return page;
}

// The per-date versions of these are gone: WHICH Roles an Event carries is
// decided once, on the Event. The same guarantees now live on that screen —
// "taking a Role off the Event asks first when people are on it" and "the
// question names how many dates and how many people it costs" — where the cost
// is larger, because it is every date rather than one.

test('a one-off job asks the same question, and names the same way', async () => {
    const page = eventPageWithRole();
    page.assignments = [
        { personId: 'p1', roleSlug: ONE_OFF, oneOffId: 'o1', state: 'pending' },
        { personId: 'p2', roleSlug: ONE_OFF, oneOffId: 'o1', state: 'confirmed' },
    ];

    await page.askRemoveOneOffRole('o1');
    assert.ok(page.pendingRemoval, 'deleted a one-off job with two people on it silently');
    assert.ok(/Dave Rowe/.test(page.pendingRemoval.sentence));
    assert.ok(/Sarah Kent/.test(page.pendingRemoval.sentence));
    assert.strictEqual(page.saved, 0);

    await page.confirmRemoval();
    assert.deepStrictEqual(page.occurrence.oneOffRoles, []);
    assert.deepStrictEqual(page.assignments, []);
    assert.strictEqual(page.saved, 1);
});

test('an empty one-off job goes without a question too', async () => {
    const page = eventPageWithRole();
    page.assignments = [];

    await page.askRemoveOneOffRole('o1');
    assert.strictEqual(page.pendingRemoval, null);
    assert.deepStrictEqual(page.occurrence.oneOffRoles, []);
});

test('the remove buttons go through the question, never straight to the deletion', () => {
    // Two pages since MS-229 — a Role comes off the EVENT beside its rota, a
    // one-off job comes off one DATE — and the guard has to hold on both.
    const series = readPage('recurring-events.html');
    const date = readPage('calendar-event.html');
    // The unguarded ones still exist — they are what the confirmation calls —
    // but nothing in the markup may reach them directly.
    assert.ok(!/@click="removeSeriesRole\(/.test(series), 'a click removes a Role without asking');
    assert.ok(!/@click="removeOneOffRole\(/.test(date), 'a click deletes a one-off job without asking');
    assert.ok(/askRemoveSeriesRole\(/.test(series) && /askRemoveOneOffRole\(/.test(date));
});

// ── The colour an Event shows up as ───────────────────────────────────────────

test('a chosen colour never overrides "needs sorting"', () => {
    // The red is the end of an escalation across four surfaces. A colour is
    // decoration and must never be able to shout, or to stop something shouting.
    const page = loadComponent('calendar.js', 'calendarPage');
    const View = require('../public/calendar-view.js');

    assert.strictEqual(page.chipBar({ seriesColour: 'gold' }), View.colourFor('gold').bar);
    assert.strictEqual(page.chipBar({ seriesColour: 'gold', needsAttention: true }), View.ATTENTION_COLOUR);
});

test('a recurring Event colours the series, a one-off colours itself', async () => {
    // Two different documents, and the difference matters: colouring the series
    // moves every date at once, which is the whole point of choosing it there.
    const writes = [];
    const fakeDb = {
        collection: name => ({
            doc: id => ({
                path: name + '/' + id,
                async set(data, options) { writes.push({ path: name + '/' + id, data, options }); },
                collection: sub => fakeDb.collection(name + '/' + id + '/' + sub),
            }),
            async get() { return { docs: [] }; },
            where() { return this; },
        }),
    };

    const recurring = loadComponent('calendar-event.js', 'eventDetailPage', { db: fakeDb });
    recurring.rank = 'editor';
    recurring.occurrence = { id: 'midweek_2026-07-15', seriesId: 'midweek', date: '2026-07-15' };
    recurring.series = { id: 'midweek', name: 'Midweek Gathering' };
    await recurring.setColour('gold');

    assert.deepStrictEqual(writes.map(w => w.path), ['events/midweek']);
    assert.strictEqual(writes[0].data.colour, 'gold');
    assert.strictEqual(recurring.colour.slug, 'gold');

    writes.length = 0;
    const oneOff = loadComponent('calendar-event.js', 'eventDetailPage', { db: fakeDb });
    oneOff.rank = 'editor';
    oneOff.occurrence = { id: 'harvest_supper', seriesId: null, date: '2026-07-15' };
    oneOff.series = null;
    await oneOff.setColour('plum');

    assert.deepStrictEqual(writes.map(w => w.path), ['event_occurrences/harvest_supper']);
    assert.strictEqual(writes[0].data.colour, 'plum');
    assert.strictEqual(oneOff.colour.slug, 'plum');
});

test('the colour section is offered to editors and writes through the store', () => {
    const html = readPage('calendar-event.html');
    assert.ok(/Colour on the calendar/.test(html), 'no colour section on the Event page');
    assert.ok(/setColour\(c\.slug\)/.test(html));
    // It must say which way the change lands — series-wide or this one — because
    // both are reasonable to expect and only one is true.
    assert.ok(/every date of this event/.test(html));
});

// ── Files (MS-287) ─────────────────────────────────────────────────────────────
//
// A file attached to one occurrence. Bytes go to Storage first, THEN the
// Firestore pointer is written — the same order a Directory Photo upload
// already uses — so a fake Storage plus a fake Firestore is enough to drive
// the whole flow without a browser or a real bucket.

function attachmentsFakeDb() {
    const writes = [];
    let counter = 0;

    function attachmentDoc(occurrenceId, attachmentId) {
        const id = attachmentId || 'auto' + (++counter);
        const path = 'event_occurrences/' + occurrenceId + '/attachments/' + id;
        return {
            id: id,
            path: path,
            async set(data) { writes.push({ path: path, data: data }); },
        };
    }

    function occurrenceDoc(occurrenceId) {
        return {
            collection(sub) {
                assert.strictEqual(sub, 'attachments');
                return { doc: attachmentId => attachmentDoc(occurrenceId, attachmentId) };
            },
        };
    }

    return {
        collection(name) {
            assert.strictEqual(name, 'event_occurrences');
            return { doc: occurrenceId => occurrenceDoc(occurrenceId) };
        },
        batch() {
            const deletes = [];
            return {
                delete(ref) { deletes.push(ref.path); },
                async commit() { deletes.forEach(p => writes.push({ path: p, deleted: true })); },
            };
        },
        _writes: writes,
    };
}

// A fake `firebase.storage()` standing in for the real SDK.
//
// ⚠ `getDownloadURL()` THROWS here, on purpose. It is not an unimplemented
// corner of the fake — it is the assertion. That call mints a token which
// serves the file to anyone holding the link, signed out, forever, without
// storage.rules ever being asked (ADR-0046), so the page must never reach for
// it on an attachment. If it does, the test that made it happen goes red and
// says why, rather than a reviewer having to notice a line that looks normal.
function fakeFirebase(opts) {
    const uploads = [];
    const o = opts || {};
    const noPublicUrl = {
        async getDownloadURL() {
            throw new Error('getDownloadURL() must never be called on an attachment');
        },
    };
    return {
        _uploads: uploads,
        auth() {
            return {
                currentUser: 'currentUser' in o ? o.currentUser : {
                    async getIdToken() { return 'id-token-for-this-reader'; },
                },
            };
        },
        storage() {
            return {
                ref() {
                    return {
                        child(path) {
                            return Object.assign({
                                bucket: 'mosaic-hymn-database.appspot.com',
                                fullPath: path,
                                async put(file, putOpts) {
                                    uploads.push({ path: path, file: file, opts: putOpts });
                                    return { ref: noPublicUrl };
                                },
                            }, noPublicUrl);
                        },
                    };
                },
            };
        },
    };
}

// The browser edges `openAttachment` uses: one fetch, one object URL, one
// anchor clicked. Records what happened so a test can read it back.
function fakeBrowser(response) {
    const calls = { fetches: [], clicked: [], revoked: [] };
    const anchor = {
        click() { calls.clicked.push({ href: anchor.href, download: anchor.download }); },
        remove() {},
    };
    return {
        _calls: calls,
        fetch: async (url, init) => {
            calls.fetches.push({ url: url, init: init });
            return response;
        },
        URL: {
            createObjectURL(blob) { calls.blob = blob; return 'blob:the-bytes'; },
            revokeObjectURL(u) { calls.revoked.push(u); },
        },
        document: {
            addEventListener() {},
            createElement() { return anchor; },
            body: { appendChild() {} },
        },
    };
}

test('an editor attaches a file: it uploads first, then the Firestore pointer names where it landed', async () => {
    const db = attachmentsFakeDb();
    const firebase = fakeFirebase();
    const page = loadComponent('calendar-event.js', 'eventDetailPage', { db: db, firebase: firebase });
    page.rank = 'editor';
    page.uid = 'u1';
    page.personId = 'p1';
    page.people = [{ id: 'p1', name: 'Edie Torres' }];
    page.occurrence = { id: 'picnic_2026-07-11', seriesId: 'picnic', date: '2026-07-11' };

    await page.uploadAttachment({ name: 'Order of Service.pdf', size: 1024, type: 'application/pdf' });

    assert.strictEqual(page.attachmentError, '');
    assert.strictEqual(page.attachments.length, 1);
    assert.strictEqual(page.attachments[0].name, 'Order of Service.pdf');
    assert.strictEqual(page.attachments[0].uploadedByName, 'Edie Torres');

    assert.strictEqual(firebase._uploads.length, 1, 'the bytes must actually go to Storage');
    assert.match(firebase._uploads[0].path, /^event_attachments\/picnic_2026-07-11\//);

    assert.strictEqual(db._writes.length, 1, 'the Firestore write happens AFTER the upload, not instead of it');
    assert.strictEqual(db._writes[0].data.storagePath, firebase._uploads[0].path);
    assert.ok(!('url' in db._writes[0].data),
        'the record must point at the path behind the rule, never at a public link');
});

// -- Reading a file back is a request the rule gets to refuse ---------------
//
// The point of all this: the bytes travel over a request carrying THIS
// account's token, so storage.rules is asked "may this person see this Event?"
// every single time. A URL in an href is asked nothing, once, by nobody.

// A PDF is a file the browser can DRAW, so clicking it opens it here rather
// than saving it (ADR-0047) — but it is fetched exactly the way a download was:
// as this reader, so the rule is asked. What must never appear is a link.
test('opening an attachment fetches it as the signed-in reader, not from a public link', async () => {
    const browser = fakeBrowser({ ok: true, status: 200, async blob() { return 'the-pdf-bytes'; } });
    const firebase = fakeFirebase();
    const page = loadComponent('calendar-event.js', 'eventDetailPage',
        Object.assign({ db: attachmentsFakeDb(), firebase: firebase }, browser));

    await page.openAttachment({
        id: 'att1',
        name: 'Order of Service.pdf',
        contentType: 'application/pdf',
        storagePath: 'event_attachments/picnic_2026-07-11/att1/Order of Service.pdf',
    });

    assert.strictEqual(page.attachmentError, '');
    assert.strictEqual(browser._calls.fetches.length, 1);

    const call = browser._calls.fetches[0];
    assert.match(call.url, /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/mosaic-hymn-database\.appspot\.com\/o\//);
    assert.match(call.url, /alt=media$/);
    assert.strictEqual(call.init.headers.Authorization, 'Firebase id-token-for-this-reader',
        "without the reader's own token the rule cannot tell who is asking");

    assert.strictEqual(page.preview.status, 'ready');
    assert.strictEqual(page.preview.kind, 'pdf');
    assert.strictEqual(page.preview.name, 'Order of Service.pdf');
    // A blob URL, made here from bytes already fetched. It dies with the tab
    // and means nothing to anyone else — unlike the Storage download link this
    // whole path exists to avoid.
    assert.strictEqual(page.preview.url, 'blob:the-bytes');
    assert.strictEqual(browser._calls.clicked.length, 0, 'a viewable file should open, not save');
});

// The other door. Nothing can draw a .zip, so clicking it does what it always
// did.
test('a file nothing can show is saved instead, the moment it is clicked', async () => {
    const browser = fakeBrowser({ ok: true, status: 200, async blob() { return 'the-zip-bytes'; } });
    const page = loadComponent('calendar-event.js', 'eventDetailPage',
        Object.assign({ db: attachmentsFakeDb(), firebase: fakeFirebase() }, browser));

    await page.openAttachment({
        id: 'att2',
        name: 'Photos.zip',
        storagePath: 'event_attachments/picnic_2026-07-11/att2/Photos.zip',
    });

    assert.strictEqual(page.attachmentError, '');
    assert.strictEqual(page.preview, null, 'there is nothing to show, so nothing should open');
    assert.deepStrictEqual(browser._calls.clicked,
        [{ href: 'blob:the-bytes', download: 'Photos.zip' }]);
    assert.strictEqual(page.openingAttachmentId, null);
});

test('saving the file you are looking at does not ask Storage for it twice', async () => {
    const browser = fakeBrowser({ ok: true, status: 200, async blob() { return 'the-pdf-bytes'; } });
    const page = loadComponent('calendar-event.js', 'eventDetailPage',
        Object.assign({ db: attachmentsFakeDb(), firebase: fakeFirebase() }, browser));

    await page.openAttachment({
        id: 'att1',
        name: 'Order of Service.pdf',
        storagePath: 'event_attachments/picnic_2026-07-11/att1/Order of Service.pdf',
    });
    page.downloadFromPreview();

    assert.strictEqual(browser._calls.fetches.length, 1, 'the bytes were already here');
    assert.deepStrictEqual(browser._calls.clicked,
        [{ href: 'blob:the-bytes', download: 'Order of Service.pdf' }]);
});

test('a reader the rule refuses is told so, and handed nothing', async () => {
    const browser = fakeBrowser({ ok: false, status: 403, async blob() { return ''; } });
    const page = loadComponent('calendar-event.js', 'eventDetailPage',
        Object.assign({ db: attachmentsFakeDb(), firebase: fakeFirebase() }, browser));

    await page.openAttachment({
        id: 'att1',
        name: 'Elders Floor Plan.pdf',
        storagePath: 'event_attachments/elders_2026-07-11/att1/Elders Floor Plan.pdf',
    });

    assert.strictEqual(page.preview.status, 'error');
    assert.match(page.preview.error, /access/i);
    assert.strictEqual(page.preview.url, '', 'a refused file has no bytes to point at');
    assert.strictEqual(browser._calls.clicked.length, 0, 'nothing may reach the browser');
});

test('a reader the rule refuses is told so on the download path too', async () => {
    const browser = fakeBrowser({ ok: false, status: 403, async blob() { return ''; } });
    const page = loadComponent('calendar-event.js', 'eventDetailPage',
        Object.assign({ db: attachmentsFakeDb(), firebase: fakeFirebase() }, browser));

    await page.openAttachment({
        id: 'att1',
        name: 'Elders Plans.zip',
        storagePath: 'event_attachments/elders_2026-07-11/att1/Elders Plans.zip',
    });

    assert.match(page.attachmentError, /access/i);
    assert.strictEqual(browser._calls.clicked.length, 0, 'nothing may reach the browser');
    assert.strictEqual(page.openingAttachmentId, null);
});

// A .csv is the one attachment this app reads for itself rather than handing to
// the browser, so the wiring between the viewer and the parser is worth a test.
test('a spreadsheet arrives at the viewer as rows, not as commas', async () => {
    const browser = fakeBrowser({
        ok: true, status: 200,
        async blob() { return { async text() { return 'Name,Role\nBethany,Welcome\n'; } }; },
    });
    const page = loadComponent('calendar-event.js', 'eventDetailPage',
        Object.assign({ db: attachmentsFakeDb(), firebase: fakeFirebase() }, browser));

    await page.openAttachment({
        id: 'att3',
        name: 'Sign-up.csv',
        storagePath: 'event_attachments/picnic_2026-07-11/att3/Sign-up.csv',
    });

    assert.strictEqual(page.preview.status, 'ready');
    assert.strictEqual(page.preview.kind, 'sheet');
    assert.deepStrictEqual(page.preview.rows, [['Name', 'Role'], ['Bethany', 'Welcome']]);
    assert.strictEqual(page.preview.truncated, false);
});

test('closing the viewer lets go of the bytes it was holding', async () => {
    const browser = fakeBrowser({ ok: true, status: 200, async blob() { return 'the-pdf-bytes'; } });
    const page = loadComponent('calendar-event.js', 'eventDetailPage',
        Object.assign({ db: attachmentsFakeDb(), firebase: fakeFirebase() }, browser));

    await page.openAttachment({
        id: 'att1',
        name: 'Order of Service.pdf',
        storagePath: 'event_attachments/picnic_2026-07-11/att1/Order of Service.pdf',
    });
    page.closeAttachmentPreview();

    assert.strictEqual(page.preview, null);
});

test('a file over the size cap is refused before anything uploads', async () => {
    const db = attachmentsFakeDb();
    const firebase = fakeFirebase();
    const page = loadComponent('calendar-event.js', 'eventDetailPage', { db: db, firebase: firebase });
    page.rank = 'editor';
    page.occurrence = { id: 'picnic_2026-07-11' };

    const Core2 = require('../public/event-attachments-core.js');
    await page.uploadAttachment({ name: 'video.mov', size: Core2.MAX_ATTACHMENT_BYTES + 1 });

    assert.match(page.attachmentError, /25\s?MB/);
    assert.strictEqual(page.attachments.length, 0);
    assert.strictEqual(firebase._uploads.length, 0, 'a refused file must never reach Storage');
    assert.strictEqual(db._writes.length, 0);
});

test('a member cannot attach a file, whatever they call the method with', async () => {
    const db = attachmentsFakeDb();
    const firebase = fakeFirebase();
    const page = loadComponent('calendar-event.js', 'eventDetailPage', { db: db, firebase: firebase });
    page.rank = 'member';
    page.occurrence = { id: 'picnic_2026-07-11' };

    await page.uploadAttachment({ name: 'flyer.png', size: 100 });

    assert.strictEqual(firebase._uploads.length, 0);
    assert.strictEqual(db._writes.length, 0);
});

test('removing an attachment asks first, then deletes the pointer and drops it from the list', async () => {
    const db = attachmentsFakeDb();
    const page = loadComponent('calendar-event.js', 'eventDetailPage', { db: db });
    page.rank = 'editor';
    page.occurrence = { id: 'picnic_2026-07-11' };
    page.attachments = [
        { id: 'att1', name: 'Order of Service.pdf' },
        { id: 'att2', name: 'Map to the field.png' },
    ];

    page.askRemoveAttachment(page.attachments[0]);
    assert.strictEqual(page.pendingAttachmentRemoval.id, 'att1');
    assert.strictEqual(db._writes.length, 0, 'asking must not delete anything yet');

    await page.confirmRemoveAttachment();

    assert.strictEqual(page.pendingAttachmentRemoval, null);
    assert.deepStrictEqual(page.attachments.map(a => a.id), ['att2']);
    assert.ok(db._writes.some(w => w.deleted && w.path === 'event_occurrences/picnic_2026-07-11/attachments/att1'));
});

test('cancelling the removal dialog deletes nothing', () => {
    const db = attachmentsFakeDb();
    const page = loadComponent('calendar-event.js', 'eventDetailPage', { db: db });
    page.attachments = [{ id: 'att1', name: 'Order of Service.pdf' }];
    page.askRemoveAttachment(page.attachments[0]);
    page.cancelAttachmentRemoval();

    assert.strictEqual(page.pendingAttachmentRemoval, null);
    assert.strictEqual(page.attachments.length, 1, 'nothing was confirmed, so nothing is gone');
});

test('the Files tab is offered to a member, but only an editor sees anything that writes', () => {
    const html = readPage('calendar-event.html');
    // The tab bar itself is no longer editor-only — Files (and Event) are open
    // to anyone who gets this far; only Attendance stays behind isEditor.
    assert.doesNotMatch(html, /<div class="m-tabs mt-gutter" x-show="isEditor">/);
    assert.match(html, /tab === 'files'/);
    assert.match(html, /x-show="canManageAttachments"/, 'uploading must be gated to an editor');
});

// ── Managing the Sunday Service as an Event ───────────────────────────────────
//
// MS-13 built this series — locked, carrying the liturgical Roles — and nothing
// could ever open it. The Calendar now has a door to it. What must NOT change is
// where a Sunday CHIP goes: the liturgy is still built one Sunday at a time in
// the order of service, and that separation is what keeps the printed booklet
// safe.

function seriesDb(seed) {
    const docs = Object.assign({}, seed);
    const writes = [];
    const db = {
        collection: name => ({
            doc: id => ({
                path: name + '/' + id,
                async get() {
                    const d = docs[name + '/' + id];
                    return { exists: !!d, id: id, data: () => d };
                },
                async set(data, options) {
                    writes.push({ path: name + '/' + id, data: data });
                    docs[name + '/' + id] = Object.assign({}, docs[name + '/' + id], data);
                },
                collection: sub => db.collection(name + '/' + id + '/' + sub),
            }),
            where() { return this; },
            async get() { return { docs: [] }; },
        }),
    };
    db.__writes = writes;
    db.__docs = docs;
    return db;
}

// The merged Recurring Events page, opened on one series (MS-229).
//
// ⚠ `series` here is the LIST and `chosen` is the one being managed — the
// opposite way round from the screen this behaviour used to live on, where
// `series` was the single loaded document. Every test that used to say
// `page.series = {…}` says `seriesPage({…})` instead, so the difference is
// stated once rather than got wrong in twenty places.
function seriesPage(series, overrides) {
    const page = loadComponent('recurring-events.js', 'recurringEventsPage', overrides);
    page.rank = 'editor';
    page.series = [series];
    page.seriesId = series.id;
    page.startSeriesDraft();
    return page;
}

test('opening the Sunday Service creates it if it has never existed', async () => {
    // The repair moved with the screen (MS-229): it used to happen on the way
    // into a second page, and that page is gone. Picking the Sunday out of the
    // list is now the moment it gets created if it never existed, or repaired
    // if it drifted.
    const Roles = require('../public/roles-core.js');
    const db = seriesDb({});
    const page = seriesPage({ id: 'sunday_service', roleSlugs: [] }, { db: db });

    await page.reconcileSunday();

    assert.strictEqual(page.chosen.name, 'Sunday Service');
    assert.deepStrictEqual(db.__writes.map(w => w.path), ['events/sunday_service']);

    // Every liturgical Role is shown, and every one of them is locked.
    const shown = page.liturgicalRows.map(r => r.slug).sort();
    assert.deepStrictEqual(shown, Roles.LITURGICAL_SLUGS.slice().sort());
    // …and none of them is a row an editor can open and give rules to.
    assert.deepStrictEqual(page.tableRoles.filter(s => Roles.LITURGICAL_SLUGS.indexOf(s) !== -1), []);
});

test('a repair that cannot be written still leaves the rota readable', async () => {
    // A church whose Sunday drifted still gets to read its rota. A failed
    // repair is an admin's problem, not a reason to show nothing.
    const page = seriesPage({ id: 'sunday_service', name: 'Sunday Service', roleSlugs: [] }, {
        db: { collection: () => { throw new Error('denied'); } },
    });

    await page.reconcileSunday();

    assert.strictEqual(page.error, '', 'a failed repair took the page down with it');
    assert.strictEqual(page.chosen.name, 'Sunday Service');
});

test('a liturgical Role is never offered for removal, and refuses if asked', async () => {
    const Roles = require('../public/roles-core.js');
    const db = seriesDb({});
    const page = seriesPage({ id: 'sunday_service', roleSlugs: [] }, { db: db });
    // Set from here so the array is this realm's — the page's own `[]` is the
    // sandbox's, and deepStrictEqual compares prototypes.
    page.roleDefinitions = [];
    await page.reconcileSunday();

    // Not in the removable list...
    assert.deepStrictEqual(Array.from(page.tableRoles), []);
    // ...and not offered for adding either, since it is already on and locked.
    assert.deepStrictEqual(
        page.rolesAvailable.filter(d => Roles.LITURGICAL_SLUGS.indexOf(d.slug) !== -1), []);

    // And the store refuses even if something reached past the screen.
    db.__writes.length = 0;
    await page.removeSeriesRole(Roles.LITURGICAL_SLUGS[0]);
    assert.match(page.error, /locked/i);
    assert.deepStrictEqual(db.__writes, [], 'wrote anyway');
});

test('the Calendar offers the events that repeat as a thing above all their dates', () => {
    // Two different doors, and they must stay different: this one opens the
    // EVENTS - their time, and the Roles each one carries every date - while a
    // chip opens one date of one of them.
    //
    // It used to be a single button marked "Sunday Service", which was the only
    // door to the only series anybody had. A button per Event does not survive
    // the second one, so the door is now the list and the Sunday Service is its
    // first row.
    const html = readPage('calendar.html');
    assert.ok(/href="recurring-events\.html"/.test(html),
        'no way into the events that repeat');

    const hrefs = [];
    const page = calendarIn(hrefs);
    page.open({ id: 'sunday_service_2026-07-12', date: '2026-07-12', isSunday: true });
    assert.doesNotMatch(hrefs[0], /series=/, 'a chip opened the whole series instead of its date');
});

test('the Recurring Events page keeps every door it promises', () => {
    // The rota is deliberately read-only, so the page exists to be left
    // through: to one date, to a new recurring Event, and to the draft room
    // with the ticked dates in hand. A door that leads nowhere strands the
    // editor on a screen that cannot change the thing they came to change.
    //
    // ⚠ There is no longer a door to "the Event itself" — it is a tab, not a
    // page (MS-229), and a link out to one would be a link to a redirect.
    const page = loadComponent('recurring-events.js', 'recurringEventsPage');
    page.seriesId = 'sunday_service';

    assert.strictEqual(page.seriesHref, undefined, 'the Event is a tab, not a door');
    assert.strictEqual(page.eventHref, undefined);
    assert.strictEqual(page.dateHref('2026-08-09'),
        'calendar-event.html?id=sunday_service_2026-08-09', 'no door into a single date');

    // The create form defaults to "just once", which is the wrong default from a
    // page that is entirely about the ones that come round.
    assert.match(page.newEventHref, /repeats=/, 'a new event from here would not repeat');

    // Auto-assign with nothing ticked drafts the series itself — this is the
    // door that moved off the Calendar, where it could not know which series
    // you meant. With columns ticked it carries that range instead, and the
    // label is the only thing that says which of the two you are about to get.
    assert.strictEqual(page.draftHref, 'auto-assign.html?series=sunday_service');
    assert.strictEqual(page.draftLabel, 'Fill the rota');

    page.allDates = ['2026-08-09', '2026-08-16', '2026-08-23'];
    page.selected = ['2026-08-09', '2026-08-16'];
    assert.strictEqual(page.draftHref,
        'auto-assign.html?series=sunday_service&from=2026-08-09&to=2026-08-16');
    assert.strictEqual(page.draftLabel, 'Fill 2 dates');

    // A scattered tick counts what will really open, not what was ticked.
    page.selected = ['2026-08-09', '2026-08-23'];
    assert.strictEqual(page.draftLabel, 'Fill 3 dates');
});

test('the draft room takes the series and range it is handed', () => {
    // The other half of that door. Landing on a default range of the
    // alphabetically-first series would throw away the choice the editor just
    // made, and make them make it again from a dropdown.
    const page = loadComponent('auto-assign.js', 'autoAssignPage', {
        location: { search: '?series=midweek&from=2026-08-05&to=2026-08-26', href: '' },
    });
    page.series = [{ id: 'sunday_service', name: 'Sunday Service' }, { id: 'midweek', name: 'Midweek' }];
    page.onRangeSettled = () => {};

    page.applyIncoming();

    assert.strictEqual(page.seriesId, 'midweek', 'ignored the series it was sent to');
    assert.strictEqual(page.fromDate, '2026-08-05');
    assert.strictEqual(page.toDate, '2026-08-26');
    assert.strictEqual(page.preset, null, 'a ticked range is not one of the presets');
});

test('the draft room ignores a link it cannot honour, rather than erroring', () => {
    // A stale or hand-typed link should open the ordinary page. An id in the
    // address bar is a request, not a permission.
    const page = loadComponent('auto-assign.js', 'autoAssignPage', {
        location: { search: '?series=elders_only&from=nonsense&to=2026-08-26', href: '' },
    });
    page.series = [{ id: 'sunday_service', name: 'Sunday Service' }];
    page.seriesId = 'sunday_service';
    page.fromDate = '2026-07-01';
    page.toDate = '2026-07-29';
    page.onRangeSettled = () => {};

    page.applyIncoming();

    assert.strictEqual(page.seriesId, 'sunday_service', 'took a series it cannot see');
    assert.strictEqual(page.fromDate, '2026-07-01', 'took half a range');
    assert.strictEqual(page.toDate, '2026-07-29');
});

test('the Recurring Events page loads its models in an order that works', () => {
    // Classic scripts, so a core loaded after the page that reads it is
    // undefined at parse time — the page renders and simply cannot lay a grid
    // out. The same trap the events store test below covers.
    const html = readPage('recurring-events.html');
    const at = name => html.indexOf('src="' + name + '"');

    ['events-core.js', 'events-occurrence-core.js', 'roles-core.js',
        'calendar-view.js', 'recurring-roster-core.js'].forEach(dep => {
        assert.ok(at(dep) !== -1, 'recurring-events.html does not load ' + dep);
        assert.ok(at(dep) < at('recurring-events.js'),
            'recurring-events.js is loaded before ' + dep);
    });
    assert.ok(at('events-core.js') < at('events-store.js'),
        'the events store is loaded before the series model');
});

test('every page that loads the events store loads the series model first', () => {
    // events-store.js now reaches for window.EventsCore. A classic script that
    // loads them the other way round leaves it undefined at parse time — and the
    // page renders, it just cannot manage a series.
    ['calendar.html', 'calendar-event.html', 'service-calendar.html'].forEach(file => {
        const html = readPage(file);
        if (html.indexOf('events-store.js') === -1) return;
        const core = html.indexOf('src="events-core.js"');
        const store = html.indexOf('src="events-store.js"');
        assert.ok(core !== -1, file + ' loads the events store without the series model');
        assert.ok(core < store, file + ' loads the events store before the series model');
    });
});

// ── Roles the whole Event carries turn up on every date of it ─────────────────
//
// Adding "Sound desk" to the Sunday Service has to mean every Sunday has a sound
// desk to fill. Without this the series screen is a list that does nothing: you
// add a Role, go to a Sunday, and it is not there.

function eventPageOn(occurrence, series, defs) {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';
    page.occurrence = occurrence;
    page.series = runBy(series, defs);
    page.roleDefinitions = defs;
    return page;
}

const SOUND = { slug: 'sound_desk', name: 'Sound desk', slots: [{ id: 's1' }] };
const COFFEE = { slug: 'coffee', name: 'Coffee', slots: [{ id: 'c1' }] };

test('a Role added to the Event shows on every date of it, ready to fill', () => {
    const page = eventPageOn(
        { id: 'sunday_service_2026-08-02', seriesId: 'sunday_service', date: '2026-08-02' },
        { id: 'sunday_service', roleSlugs: ['sound_desk'], lockedRoleSlugs: [] },
        [SOUND]
    );

    assert.deepStrictEqual(page.managedRoles.map(r => r.def.slug), ['sound_desk']);
    assert.strictEqual(page.managedRoles[0].slots.length, 1, 'no place to put anybody');
    assert.strictEqual(page.managedRoles[0].fromSeries, true);
});

test('a liturgical Role is never drawn as a fillable card on a date', () => {
    // It prints in the booklet and is filled in the order of service. A card
    // here with a picker on it would be a second, silent way to set it.
    const Roles = require('../public/roles-core.js');
    const liturgical = Roles.LITURGICAL_SLUGS[0];
    const page = eventPageOn(
        { id: 'sunday_service_2026-08-02', seriesId: 'sunday_service', date: '2026-08-02' },
        { id: 'sunday_service', roleSlugs: [liturgical, 'sound_desk'], lockedRoleSlugs: [liturgical] },
        [SOUND, { slug: liturgical, name: 'Preacher', slots: [{ id: 'p1' }] }]
    );

    assert.deepStrictEqual(page.managedRoles.map(r => r.def.slug), ['sound_desk']);
});

test('MS-794 — a legacy per-date occurrenceRoleSlugs value does not add a role card', () => {
    const page = eventPageOn(
        { id: 'sunday_service_2026-08-02', seriesId: 'sunday_service', date: '2026-08-02',
          occurrenceRoleSlugs: ['coffee'] },
        { id: 'sunday_service', roleSlugs: ['sound_desk'], lockedRoleSlugs: [] },
        [SOUND, COFFEE]
    );

    assert.deepStrictEqual(page.managedRoles.map(r => r.def.slug), ['sound_desk']);
    assert.strictEqual(page.managedRoles[0].fromSeries, true);
});

test('the same Role on both the Event and the date is drawn once', () => {
    const page = eventPageOn(
        { id: 'x_2026-08-02', seriesId: 'x', date: '2026-08-02', occurrenceRoleSlugs: ['sound_desk'] },
        { id: 'x', roleSlugs: ['sound_desk'] },
        [SOUND]
    );

    assert.deepStrictEqual(page.managedRoles.map(r => r.def.slug), ['sound_desk']);
});

test('assignments on a Sunday Servant Role carry the three states like anywhere else', async () => {
    const page = eventPageOn(
        { id: 'sunday_service_2026-08-02', seriesId: 'sunday_service', date: '2026-08-02' },
        { id: 'sunday_service', roleSlugs: ['sound_desk'], lockedRoleSlugs: [] },
        [SOUND]
    );
    page.people = [{ id: 'p1', name: 'Dave Rowe' }];
    page.persist = async () => {};

    const Core = require('../public/events-occurrence-core.js');
    page.assignments = Core.assignToSlot(page.assignments, {
        personId: 'p1', roleSlug: 'sound_desk', slotId: 's1',
    }, { actorUid: 'u1', at: 'T1' });

    const row = page.managedRoles[0].slots[0];
    assert.strictEqual(row.assignment.state, Core.STATES.PENDING, 'did not start pending');

    await page.setState(row.assignment, 'confirmed');
    assert.strictEqual(page.managedRoles[0].slots[0].assignment.state, 'confirmed');

    await page.setState(page.managedRoles[0].slots[0].assignment, 'declined');
    assert.strictEqual(page.managedRoles[0].needsAttention, true, 'a declined Sunday Role never flags');
});

test('no managed Role is removable from one date at all', () => {
    // WHICH Roles an Event carries is decided once, on the Event. A button here
    // would be silently changing every date, or silently changing none.
    const html = readPage('calendar-event.html');
    assert.ok(!/askRemoveManagedRole\(/.test(html));
    assert.ok(!/addManagedRole\(/.test(html));
    // A way THROUGH to where it is decided, instead.
    assert.ok(/Change the roles this event needs/.test(html));
});

test('a Sunday date shows its Roles section at all', () => {
    // It once did not: the whole section was hidden on a Sunday, so the welcome
    // team and the sound desk had nowhere to be asked. The liturgical Roles stay
    // out of it, which is what made hiding the section look reasonable.
    const html = readPage('calendar-event.html');
    assert.ok(!/x-show="!isSunday && \(isEditor \|\| canSeeRoster\)"/.test(html),
        'the Roles section is hidden on a Sunday, so its Servant Roles cannot be filled');
});

test('the Sunday Service screen offers both jobs on a date, and keeps them apart', () => {
    const page = seriesPage({ id: 'sunday_service', name: 'Sunday Service' });

    // Who's on → the Event page for that Sunday, where Servant Roles are filled.
    assert.strictEqual(page.dateHref('2026-08-02'),
        'calendar-event.html?id=sunday_service_2026-08-02');
    // The liturgy → still the order of service, and only there.
    assert.strictEqual(page.orderOfServiceHref('2026-08-02'),
        'service-builder.html?date=2026-08-02');
});

// ── Creating an event on a day you clicked ────────────────────────────────────
//
// The month grid is where you already are when you decide something needs to go
// on a date. Making somebody go to "New event" and then type the date they just
// pointed at is a step for nothing.

test('clicking a day offers to create an event on that day', () => {
    const page = loadComponent('calendar.js', 'calendarPage');
    page.rank = 'editor';

    page.openDayMenu({ date: '2026-07-15' }, { clientX: 300, clientY: 200 });

    assert.ok(page.dayMenu, 'clicking a day offered nothing');
    assert.strictEqual(page.dayMenu.date, '2026-07-15');
    assert.strictEqual(page.newEventHref('2026-07-15'),
        'calendar-event.html?new=1&date=2026-07-15');
});

test('somebody who cannot create events is not offered the menu', () => {
    // Offering it and then refusing on the next screen would be a worse answer
    // than not offering it.
    const page = loadComponent('calendar.js', 'calendarPage');
    page.rank = 'member';

    page.openDayMenu({ date: '2026-07-15' }, { clientX: 300, clientY: 200 });
    assert.strictEqual(page.dayMenu, null);
});

test('the menu stays on screen when you click near an edge', () => {
    const page = loadComponent('calendar.js', 'calendarPage');
    page.rank = 'editor';
    page.viewport = { width: 1000, height: 700 };

    // Bottom-right corner: it has to come back inside, or it renders where
    // nobody can reach it.
    page.openDayMenu({ date: '2026-07-15' }, { clientX: 995, clientY: 695 });
    assert.ok(page.dayMenu.x + page.dayMenu.width <= 1000, 'the menu runs off the right');
    assert.ok(page.dayMenu.y + page.dayMenu.height <= 700, 'the menu runs off the bottom');

    // Anywhere with room, it sits where the mouse is.
    page.openDayMenu({ date: '2026-07-15' }, { clientX: 300, clientY: 200 });
    assert.strictEqual(page.dayMenu.x, 300);
    assert.strictEqual(page.dayMenu.y, 200);
});

test('clicking an event opens the event, and never the day menu', () => {
    // The chip sits INSIDE the day cell, so without stopping the click the same
    // gesture would both open an event and offer to create one.
    const html = readPage('calendar.html');
    assert.ok(/@click\.stop="open\(ev\)"/.test(html),
        'an event chip lets its click reach the day underneath');
});

test('the day menu closes on Escape and on the next click', () => {
    const page = loadComponent('calendar.js', 'calendarPage');
    page.rank = 'editor';
    page.openDayMenu({ date: '2026-07-15' }, { clientX: 10, clientY: 10 });

    page.closeDayMenu();
    assert.strictEqual(page.dayMenu, null);

    const html = readPage('calendar.html');
    assert.ok(/@keydown\.escape\.window="closeDayMenu\(\)"/.test(html));
    assert.ok(/@click\.outside="closeDayMenu\(\)"/.test(html));
});

test('the new-event form starts on the day you clicked, not today', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage', {
        location: { search: '?new=1&date=2026-09-20', href: '' },
    });
    page.rank = 'editor';

    return page.load().then(() => {
        assert.strictEqual(page.creating, true);
        assert.strictEqual(page.draft.date, '2026-09-20');
    });
});

// ── Somebody preaching cannot also be on the welcome team ─────────────────────
//
// A Sunday's liturgical Roles are fields on the Service, not Assignments, so
// nothing in the Assignment model knows about them. Without this, the picker for
// the sound desk cheerfully offers you the preacher.

function sundayPicker(holders) {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';
    page.occurrence = { id: 'sunday_service_2026-08-02', seriesId: 'sunday_service', date: '2026-08-02' };
    page.series = runBy({ id: 'sunday_service', roleSlugs: ['sound_desk'], lockedRoleSlugs: [] }, [SOUND]);
    page.roleDefinitions = [SOUND];
    page.people = [
        { id: 'p1', name: 'Dave Rowe', status: 'active' },
        { id: 'p2', name: 'Sam Hale', status: 'active' },
    ];
    page.liturgicalHolders = holders;
    page.picker = { open: true, roleSlug: 'sound_desk', slotId: 's1', query: '', hideBlocked: false, picked: null };
    return page;
}

test('somebody holding a liturgical Role is blocked from a Sunday Servant Role', () => {
    const page = sundayPicker([{ personId: 'p2', roleSlug: 'preacher' }]);

    const sam = page.candidates.find(c => c.personId === 'p2');
    const dave = page.candidates.find(c => c.personId === 'p1');

    assert.strictEqual(sam.eligible, false, 'the preacher was offered the sound desk');
    assert.strictEqual(dave.eligible, true, 'somebody free was blocked');
});

test('the reason says which liturgical Role they are already down for', () => {
    // "Already serving here" alone leaves the editor hunting for where. This is
    // the whole point of showing blocked people rather than hiding them.
    const page = sundayPicker([{ personId: 'p2', roleSlug: 'preacher' }]);

    const sam = page.candidates.find(c => c.personId === 'p2');
    assert.match(sam.subtitle, /Preacher/,
        'the reason does not name the liturgical Role: ' + sam.subtitle);
});

test('a blocked liturgical holder is still SHOWN, not hidden', () => {
    // Seeing who was passed over, and why, is the feature. Quietly dropping them
    // from the list looks like they do not exist.
    const page = sundayPicker([{ personId: 'p2', roleSlug: 'preacher' }]);
    assert.deepStrictEqual(page.candidates.map(c => c.personId).sort(), ['p1', 'p2']);
    assert.strictEqual(page.blockedCount, 1);
});

test('nothing is blocked on a Sunday with nobody down for the liturgy yet', () => {
    const page = sundayPicker([]);
    assert.strictEqual(page.candidates.filter(c => c.eligible).length, 2);
});

test('a midweek event never consults the liturgy', () => {
    // There is no Service document for a Wednesday, and reading one would be
    // asking a question about the wrong kind of day.
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';
    page.occurrence = { id: 'midweek_2026-08-05', seriesId: 'midweek', date: '2026-08-05' };
    page.series = runBy({ id: 'midweek', roleSlugs: ['sound_desk'] }, [SOUND]);
    page.roleDefinitions = [SOUND];
    page.people = [{ id: 'p2', name: 'Sam Hale', status: 'active' }];
    // Even if something put holders here, a non-Sunday must not act on them.
    page.liturgicalHolders = [{ personId: 'p2', roleSlug: 'preacher' }];
    page.picker = { open: true, roleSlug: 'sound_desk', slotId: 's1', query: '', hideBlocked: false, picked: null };

    assert.strictEqual(page.candidates.find(c => c.personId === 'p2').eligible, true);
});

// ── Who the picker will not even offer ────────────────────────────────────────

function pickerWith(people, extra) {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = (extra && extra.rank) || 'editor';
    page.occurrence = { id: 'midweek_2026-08-05', seriesId: 'midweek', date: '2026-08-05' };
    page.series = runBy({ id: 'midweek', roleSlugs: ['sound_desk'] }, [SOUND]);
    page.roleDefinitions = [SOUND];
    page.people = people;
    page.hidingTags = (extra && extra.hidingTags) || [];
    page.picker = { open: true, roleSlug: 'sound_desk', slotId: 's1', query: '', hideBlocked: false, picked: null };
    return page;
}

test('somebody no longer active never appears in the picker, not even blocked', () => {
    const page = pickerWith([
        { id: 'p1', name: 'Dave Rowe' },
        { id: 'p2', name: 'Gone Away', membership: { inactive: true } },
    ]);
    assert.deepStrictEqual(page.candidates.map(c => c.personId), ['p1']);
});

test('somebody hidden by a tag never appears, because a blocked row prints their name', () => {
    const page = pickerWith([
        { id: 'p1', name: 'Dave Rowe' },
        { id: 'p2', name: 'Private Person', tags: ['safeguarding'] },
    ], { hidingTags: ['safeguarding'] });

    assert.deepStrictEqual(page.candidates.map(c => c.personId), ['p1']);
    assert.strictEqual(page.blockedCount, 0, 'a hidden Person was shown as blocked');
});

test('an elder sees the hidden Person, since the tag hides them from everyone else', () => {
    const page = pickerWith([
        { id: 'p1', name: 'Dave Rowe' },
        { id: 'p2', name: 'Private Person', tags: ['safeguarding'] },
    ], { rank: 'elder', hidingTags: ['safeguarding'] });

    assert.deepStrictEqual(page.candidates.map(c => c.personId).sort(), ['p1', 'p2']);
});

test('the page says so when it could not check which tags hide people', () => {
    // Failing open here would offer hidden people to an editor and look like
    // nothing had gone wrong, which is the one outcome a privacy rule must not
    // produce quietly.
    const page = loadComponent('calendar-event.js', 'eventDetailPage', {
        db: { collection: () => ({ async get() { throw new Error('nope'); } }) },
    });

    return page.loadHidingTags().then(() => {
        // strictEqual on the length, not deepStrictEqual on the array: the
        // component is built inside a vm realm, so its [] is not reference-equal
        // to this file's Array.prototype.
        assert.strictEqual(page.hidingTags.length, 0);
        assert.match(page.error, /could not be read/i);
    });
});

// ── A date that is not happening must not look like it is ─────────────────────
//
// "Skip this one" has always written a marker and the Calendar has always
// ignored it, so a skipped date drew a normal chip. Moving an instance makes
// that worse: the original date would draw the event AND the new date would draw
// it, so one gathering would appear twice.

test('a skipped or moved date is drawn as not happening', () => {
    const page = loadComponent('calendar.js', 'calendarPage');
    page.rank = 'editor';
    page.today = '2026-08-01';
    page.occurrences = [
        { id: 'a', date: '2026-08-02', seriesId: 's', name: 'Prayer', cancelled: true },
        { id: 'b', date: '2026-08-09', seriesId: 's', name: 'Prayer', movedTo: '2026-08-15' },
        { id: 'c', date: '2026-08-15', seriesId: 's', name: 'Prayer', movedFrom: '2026-08-09' },
        { id: 'd', date: '2026-08-16', seriesId: 's', name: 'Prayer' },
    ];

    assert.strictEqual(page.chipKind(page.occurrences[0]), 'off');
    assert.strictEqual(page.chipKind(page.occurrences[1]), 'off');
    assert.strictEqual(page.chipKind(page.occurrences[2]), 'other', 'the date it moved TO is happening');
    assert.strictEqual(page.chipKind(page.occurrences[3]), 'other');
});

test('a date that moved says where it went', () => {
    const page = loadComponent('calendar.js', 'calendarPage');
    assert.strictEqual(page.movedNote({ movedTo: '2026-08-15' }), 'Moved to 15 August');
    assert.strictEqual(page.movedNote({ movedFrom: '2026-08-09' }), 'Moved from 9 August');
    assert.strictEqual(page.movedNote({ cancelled: true }), 'Not happening');
    assert.strictEqual(page.movedNote({}), '');
});

test('a date not happening never counts as needing sorting', () => {
    // Nobody has to chase a decline for a gathering that is not taking place.
    const Core = require('../public/events-occurrence-core.js');
    const page = loadComponent('calendar.js', 'calendarPage');
    page.rank = 'editor';
    page.today = '2026-08-01';

    const declined = [{ personId: 'p1', roleSlug: 'kids', slotId: 's1', state: 'declined' }];
    assert.strictEqual(Core.needsAttention({ assignments: declined }), true);
    assert.strictEqual(page.chipBar({ cancelled: true, needsAttention: true }),
        require('../public/calendar-view.js').colourOf({}).bar,
        'a skipped date still shouts in the error red');
});

// ── Moving one instance from the Event page ───────────────────────────────────

test('a repeating Event offers to move just this one', () => {
    const html = readPage('calendar-event.html');
    assert.ok(/openMove\(\)/.test(html), 'no way to move a single date');
    assert.ok(/saveMove\(\)/.test(html));
});

test('moving is offered only where it means something', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';

    // A repeating Event: yes — that is the whole case.
    page.occurrence = { id: 'p_2026-08-02', seriesId: 'p', date: '2026-08-02' };
    page.series = { id: 'p', recurrence: { freq: 'monthly', startDate: '2026-08-02', weekday: 0, nth: 1 } };
    assert.strictEqual(page.canMove, true);

    // A one-off has no pattern to leave alone; you just change its date.
    page.occurrence = { id: 'harvest', seriesId: null, date: '2026-08-02' };
    page.series = null;
    assert.strictEqual(page.canMove, false);

    // The Sunday Service: its order of service lives under its own date.
    page.occurrence = { id: 'sunday_service_2026-08-02', seriesId: 'sunday_service', date: '2026-08-02' };
    page.series = { id: 'sunday_service' };
    assert.strictEqual(page.canMove, false);
});

test('the move form refuses the date it is already on before writing anything', async () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';
    page.occurrence = { id: 'p_2026-08-02', seriesId: 'p', date: '2026-08-02' };
    page.series = { id: 'p', recurrence: { freq: 'monthly', startDate: '2026-08-02', weekday: 0, nth: 1 } };

    page.openMove();
    assert.strictEqual(page.move.toDate, '2026-08-02', 'the form does not start where it is');
    assert.strictEqual(page.moveValid, false, 'moving to the same date looked fine');

    page.move.toDate = '2026-08-15';
    assert.strictEqual(page.moveValid, true);
});

// ── Getting rid of an Event ───────────────────────────────────────────────────
//
// Two different asks that look like one. A one-off is DELETED — it is its own
// single document and there is nothing above it. One date of a repeating Event
// is SKIPPED — the pattern still produces that date, so deleting the document
// would only remove the note saying it is off and the Calendar would draw the
// event straight back.

test('a one-off can be deleted from its own page; a date of a series cannot', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';

    page.occurrence = { id: 'harvest', seriesId: null, date: '2026-08-02' };
    assert.strictEqual(page.canDelete, true);

    page.occurrence = { id: 'p_2026-08-02', seriesId: 'p', date: '2026-08-02' };
    assert.strictEqual(page.canDelete, false, 'the pattern would draw it back');

    // A member never gets the offer.
    page.rank = 'member';
    page.occurrence = { id: 'harvest', seriesId: null, date: '2026-08-02' };
    assert.strictEqual(page.canDelete, false);
});

test('the page offers both, and says which people go with it', () => {
    const html = readPage('calendar-event.html');
    assert.ok(/deleteThisEvent\(\)/.test(html), 'a one-off has no way to be deleted');
    assert.ok(/skipThisOne\(\)/.test(html), 'a date of a series has no way to be skipped');
    assert.ok(/pendingDelete/.test(html), 'deleting an event happens without a word of warning');

    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.assignments = [];
    assert.match(page.deleteSentence, /Nobody/);
    page.assignments = [{ personId: 'p1' }];
    assert.match(page.deleteSentence, /^One person/);
    page.assignments = [{ personId: 'p1' }, { personId: 'p2' }];
    assert.match(page.deleteSentence, /^2 people/);
});

test('deleting a one-off takes its roster and its announcements and leaves the page', async () => {
    const writes = [];
    const fakeDb = {
        collection: name => ({
            doc: id => ({
                path: name + '/' + id,
                async get() {
                    return { exists: true, id: id, data: () => ({ seriesId: null, date: '2026-08-02' }) };
                },
                collection: sub => ({
                    async get() {
                        return {
                            docs: [{ id: 'r1', ref: { path: name + '/' + id + '/' + sub + '/r1' } }],
                        };
                    },
                }),
            }),
        }),
        batch: () => ({
            delete: ref => writes.push(ref.path),
            set() {}, update() {},
            async commit() {},
        }),
    };

    const location = { search: '?id=harvest', href: '' };
    const page = loadComponent('calendar-event.js', 'eventDetailPage', { db: fakeDb, location });
    page.rank = 'editor';
    page.occurrence = { id: 'harvest', seriesId: null, date: '2026-08-02' };
    page.pendingDelete = true;

    await page.deleteThisEvent();

    assert.deepStrictEqual(writes, [
        'event_occurrences/harvest/roster/r1',
        'event_occurrences/harvest/announcements/r1',
        'event_occurrences/harvest/announcement_going_out/r1',
        'event_occurrences/harvest/resource_links/r1',
        'event_occurrences/harvest',
    ]);
    assert.match(location.href, /calendar\.html/,
        'the page stays open on something that is gone');
});

// The bug: "Skip this one" is usually the FIRST thing to land on a date, so its
// write is usually the write that CREATES the document — and it wrote the flag
// alone. An occurrence with no `visibility` is refused to everyone by the rule
// and dropped by every list query, so the skip vanished and the Calendar drew
// the date as though nothing had happened.
test('skipping a date nobody has touched hands over the series, so the date is stamped', async () => {
    let written = null;
    const fakeDb = {
        collection: name => ({
            doc: id => ({
                path: name + '/' + id,
                async get() {
                    const err = new Error('Missing or insufficient permissions.');
                    err.code = 'permission-denied';
                    throw err;
                },
                async set(data, options) { written = { path: name + '/' + id, data, options }; },
            }),
        }),
    };

    const page = loadComponent('calendar-event.js', 'eventDetailPage', { db: fakeDb });
    page.rank = 'editor';
    page.occurrence = { id: 'p_2026-08-02', seriesId: 'p', date: '2026-08-02', cancelled: false };
    page.series = { id: 'p', visibility: 'participant', rosterShared: true };

    await page.skipThisOne();

    assert.strictEqual(page.occurrence.cancelled, true);
    assert.strictEqual(written.path, 'event_occurrences/p_2026-08-02');
    assert.strictEqual(written.data.cancelled, true);
    assert.strictEqual(written.data.visibility, 'participant',
        'unstamped, the skip is invisible to everyone including the editor who made it');
    assert.strictEqual(written.data.seriesId, 'p');
    assert.strictEqual(written.data.date, '2026-08-02');
});

// ── The details of a repeating Event ──────────────────────────────────────────
//
// They live on the SERIES, because they are true of every date of it. So the
// screen that sets which Roles recur is the same screen that sets the name, the
// time, the place and who can see it — one place for "what this Event IS".

test('editing a repeating Event goes to the Event, not to a pattern-only modal', () => {
    // And since MS-229 "the Event" is its tabs beside its rota, not a second
    // reading of this page under a different query.
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = { id: 'x', seriesId: 'midweek', date: '2026-08-19' };
    assert.strictEqual(page.eventHref, 'recurring-events.html?series=midweek');

    const html = readPage('calendar-event.html');
    assert.ok(/:href="eventHref"/.test(html),
        'one date of a repeating Event has no way through to the Event itself');
    assert.doesNotMatch(html, /calendar-event\.html\?series=/,
        'a link still points at the page that became a redirect');
});

test('the Event screen edits everything that is true of every date', () => {
    // The event's own tabs, beside its rota (MS-229).
    const html = readPage('recurring-events.html');
    ['seriesDraft.name', 'seriesDraft.location', 'seriesDraft.description',
     'saveSeriesTime(', 'openPattern()', 'setSeriesVisibility(', 'addSeriesRole(', 'setColour(']
        .forEach(binding => {
            assert.ok(html.indexOf(binding) !== -1,
                'the Event screen cannot set ' + binding);
        });
});

test('details are held in a draft, so a half-typed name is never saved', () => {
    const page = seriesPage({
        id: 'midweek', name: 'Midweek', location: 'The hall', description: '',
    });

    assert.strictEqual(page.seriesDetailsChanged, false);
    page.seriesDraft.name = 'Midweek Gathering';
    assert.strictEqual(page.seriesDetailsChanged, true);

    // Undo puts it back rather than leaving a half-edit sitting there.
    page.startSeriesDraft();
    assert.strictEqual(page.seriesDraft.name, 'Midweek');
    assert.strictEqual(page.seriesDetailsChanged, false);
});

test('an Event cannot be saved with no name', () => {
    const page = seriesPage({ id: 'midweek', name: 'Midweek' });
    page.seriesDraft.name = '   ';
    assert.strictEqual(page.seriesDetailsValid, false);
});

test('the Sunday Service keeps its name and its pattern', () => {
    // Everything else in the app refers to both. Renaming it or moving it off
    // Sundays would break the Service Guide and every Involvement record.
    const html = readPage('recurring-events.html');
    assert.ok(/:value="seriesDraft.name"[\s\S]{0,400}:disabled="isSundaySeries"/.test(html),
        'the Sunday Service can be renamed');
    // Changing the pattern is offered behind `patternEditable`, which is the
    // one place the "not a Sunday" rule is written — a second spelling of it in
    // the markup is a second place for it to drift.
    assert.ok(/x-show="patternEditable"[\s\S]{0,200}openPattern\(\)/.test(html),
        'the Change pattern button is not guarded against the Sunday Service');

    const page = seriesPage({ id: 'sunday_service', name: 'Sunday Service' });
    assert.strictEqual(page.isSundaySeries, true);
    assert.strictEqual(page.patternEditable, false, 'a Sunday offered a pattern change');

    const midweek = seriesPage({ id: 'midweek', name: 'Midweek' });
    assert.strictEqual(midweek.patternEditable, true);
});

test('a Sunday says it is settled rather than greying a control out', () => {
    // Settled is not disabled. A greyed control implies a permission you might
    // one day be given; these four are facts about what a Sunday IS.
    const html = readPage('recurring-events.html');
    const settled = html.match(/class="m-settled/g) || [];
    assert.ok(settled.length >= 3,
        'the Sunday\'s settled sentences are drawn as disabled controls instead');
    // Whitespace-tolerant: these are prose in the markup and wrap where they wrap.
    const flat = html.replace(/\s+/g, ' ');
    assert.ok(flat.indexOf('A Sunday Service is always public — that is settled, not a setting.') !== -1);
    assert.ok(flat.indexOf('Every Sunday, by definition. That one is settled.') !== -1);
    assert.ok(flat.indexOf('The Sunday Service keeps its name — everything else in the app refers to it.') !== -1);
});

// ── A one-off Event was creatable and then frozen ─────────────────────────────

test('a one-off Event can have its details changed after it exists', () => {
    const html = readPage('calendar-event.html');
    ['occurrenceDraft.name', 'occurrenceDraft.date', 'occurrenceDraft.time',
     'occurrenceDraft.location', 'occurrenceDraft.description', 'saveOccurrenceDetails()']
        .forEach(binding => {
            assert.ok(html.indexOf(binding) !== -1, 'a one-off cannot set ' + binding);
        });
});

test('the details panel is a one-off\'s, not every Event\'s', () => {
    // One date of a repeating Event must not offer these: its name and time
    // belong to the whole Event, and its date needs "Move this one".
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';

    page.occurrence = { id: 'harvest', seriesId: null, date: '2026-09-20' };
    assert.strictEqual(page.isOneOff, true);

    page.occurrence = { id: 'midweek_2026-08-05', seriesId: 'midweek', date: '2026-08-05' };
    assert.strictEqual(page.isOneOff, false);
});

// ── Saying something about ONE date of a repeating Event (MS-288) ────────────

test('a repeating Event shows the description typed on the Event itself', () => {
    // It did not. The page read the date's own document and nothing else, so a
    // description typed on the Midweek Gathering was invisible on every date of
    // it — with the words plainly filled in one screen away.
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = { id: 'midweek_2026-08-05', seriesId: 'midweek', date: '2026-08-05' };
    page.series = { id: 'midweek', description: 'Prayer and a cup of tea.' };

    assert.strictEqual(page.eventDescription, 'Prayer and a cup of tea.');
});

test('a date with something of its own says it AS WELL, not instead', () => {
    // Two descriptions, two questions. What the Event is for is still true on
    // the week the trestle tables are wanted, and hiding it was the bug.
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = {
        id: 'midweek_2026-08-05', seriesId: 'midweek', date: '2026-08-05',
        description: 'Bring trestle tables — eating after.',
    };
    page.series = { id: 'midweek', description: 'Prayer and a cup of tea.' };

    assert.strictEqual(page.eventDescription, 'Prayer and a cup of tea.');
    assert.strictEqual(page.dateDescription, 'Bring trestle tables — eating after.');
});

test("a one-off's description is the Event's, and it has no second one", () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = { id: 'harvest', seriesId: null, date: '2026-09-20', description: 'Supper in the hall.' };

    assert.strictEqual(page.eventDescription, 'Supper in the hall.');
    assert.strictEqual(page.dateDescription, null,
        "a one-off's own words would be printed twice on the one screen");
});

test('the page draws both descriptions, and reads each through the model', () => {
    const html = readPage('calendar-event.html');
    const flat = html.replace(/\s+/g, ' ');
    assert.strictEqual(html.indexOf('x-text="occurrence.description"'), -1,
        'the page reads a raw field again instead of the model');
    // Each is drawn in parts, so an address in it is a link and a Resource's
    // address reads as the Resource's name.
    assert.ok(flat.indexOf('describedParts(eventDescription)') !== -1);
    assert.ok(flat.indexOf('describedParts(dateDescription)') !== -1,
        'a member is shown nothing of what is different about this date');
    assert.ok(flat.indexOf('describedParts(eventDescription)') < flat.indexOf('describedParts(dateDescription)'),
        "what is different about this date reads before the Event's own words");
    assert.doesNotMatch(flat, /x-html="[^"]*[dD]escription/,
        'a description is typed text and must never be drawn as HTML');
});

test("the Event's description cannot be edited from one date of it", () => {
    // It is true of every date. An editable box here would change the fifteenth
    // of July AND every other week from a screen about the fifteenth.
    const html = readPage('calendar-event.html');
    const flat = html.replace(/\s+/g, ' ');
    assert.strictEqual(flat.indexOf('x-model="seriesDraft.description"'), -1,
        "the Event's description is editable from one date of it");
    assert.strictEqual(flat.indexOf('x-model="series.description"'), -1,
        "the Event's description is editable from one date of it");
});

test('one date of a repeating Event has a box of its own', () => {
    const html = readPage('calendar-event.html');
    const flat = html.replace(/\s+/g, ' ');
    assert.ok(flat.indexOf('x-show="canEditDetails && isDateOfSeries"') !== -1,
        'a date of a series still has nowhere to say anything about itself');
    assert.ok(flat.indexOf('Individual description') !== -1);

    // It overrides the Event's own words, so it reads directly under them in
    // the main column — not across the page in the side column, which left you
    // holding one sentence in your head while you read the other.
    assert.ok(flat.indexOf('x-text="eventDescription"') < flat.indexOf('x-show="canEditDetails && isDateOfSeries"'),
        'the box no longer sits under what the Event says');
    assert.ok(flat.indexOf('x-show="canEditDetails && isDateOfSeries"') < flat.indexOf('<aside'),
        'the box drifted back into the side column');

    // With those words above it, the help line only said them again.
    assert.strictEqual(flat.indexOf('Leave it empty and this date says what the event says.'), -1,
        'the box still explains what the sentence above it already shows');
});

test('that box edits the description and NOTHING else', () => {
    // The one-off panel edits the whole Event because a one-off IS its one
    // date. A date of a series must not: its name, place and time are true of
    // every date, and its date the store refuses outright.
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = { id: 'midweek_2026-08-05', seriesId: 'midweek', date: '2026-08-05', name: 'Midweek' };

    assert.strictEqual(page.occurrenceOwnFields.join(','), 'description');

    page.startOccurrenceDraft();
    assert.strictEqual(page.occurrenceDetailsChanged, false);
    // Changing something it does not own is not a change it will save.
    page.occurrenceDraft.name = 'Something else';
    assert.strictEqual(page.occurrenceDetailsChanged, false);
    page.occurrenceDraft.description = 'Eating after.';
    assert.strictEqual(page.occurrenceDetailsChanged, true);
});

test('typing spaces into an empty box is not a change worth a document', () => {
    // A date of a series has no document until something lands on it. Saving
    // whitespace would write a whole one — stamp, series, date — to store a
    // description of null, and put an event on the Calendar that says nothing.
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = { id: 'midweek_2026-08-05', seriesId: 'midweek', date: '2026-08-05' };
    page.startOccurrenceDraft();

    page.occurrenceDraft.description = '   ';
    assert.strictEqual(page.occurrenceDetailsChanged, false);

    page.occurrenceDraft.description = '  Eating after.  ';
    assert.strictEqual(page.occurrenceDetailsChanged, true);
});

test('a page with nothing loaded yet is neither kind of Event', () => {
    // `!isOneOff` answers true before anything has loaded, which would hand an
    // empty page a date-of-a-series' rules and show it the wrong panel.
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = null;

    assert.strictEqual(page.isOneOff, false);
    assert.strictEqual(page.isDateOfSeries, false);
    assert.strictEqual(page.occurrenceOwnFields.join(',').indexOf('name'), 0,
        'an unloaded page was given a date-of-a-series\' field list');
});

test('a date of a series needs no name or date of its own to be saveable', () => {
    // It borrows both from the Event, so the one-off's validity check would
    // hold the Save button down forever.
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = { id: 'midweek_2026-08-05', seriesId: 'midweek', date: '2026-08-05' };
    page.startOccurrenceDraft();
    page.occurrenceDraft.description = 'Eating after.';

    assert.strictEqual(page.occurrenceDetailsValid, true);
});

test('a one-off holds its edits in a draft and can undo them', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = { id: 'harvest', seriesId: null, date: '2026-09-20', name: 'Harvest', time: '' };
    page.startOccurrenceDraft();

    assert.strictEqual(page.occurrenceDetailsChanged, false);
    page.occurrenceDraft.time = '18:30';
    assert.strictEqual(page.occurrenceDetailsChanged, true);
    page.startOccurrenceDraft();
    assert.strictEqual(page.occurrenceDraft.time, '');
});

test('a one-off cannot be saved with no name or no date', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = { id: 'harvest', seriesId: null, date: '2026-09-20', name: 'Harvest' };
    page.startOccurrenceDraft();

    page.occurrenceDraft.name = '  ';
    assert.strictEqual(page.occurrenceDetailsValid, false);
    page.occurrenceDraft.name = 'Harvest';
    page.occurrenceDraft.date = '';
    assert.strictEqual(page.occurrenceDetailsValid, false);
});

test('a one-off\'s visibility control actually changes its visibility', async () => {
    // It used to render, take the click, and do NOTHING: the handler returned
    // early on `!this.series`, and a one-off has none.
    const writes = [];
    const fakeDb = {
        collection: name => ({
            doc: id => ({
                path: name + '/' + id,
                async get() { return { exists: true, id: id, data: () => ({}) }; },
                async set(data) { writes.push({ path: name + '/' + id, data: data }); },
                collection: sub => fakeDb.collection(name + '/' + id + '/' + sub),
            }),
            where() { return this; },
            async get() { return { docs: [] }; },
        }),
    };

    const page = loadComponent('calendar-event.js', 'eventDetailPage', { db: fakeDb });
    page.rank = 'editor';
    page.occurrence = { id: 'harvest', seriesId: null, date: '2026-09-20', visibility: 'member' };
    page.series = null;

    await page.setVisibility('public');

    assert.deepStrictEqual(writes.map(w => w.path), ['event_occurrences/harvest']);
    assert.strictEqual(writes[0].data.visibility, 'public');
    assert.strictEqual(page.visibility, 'public');
});

// ── One date of a repeating Event only decides who is on ─────────────────────
//
// What the Event IS — who may see it, what colour it draws, which Roles it
// carries — is true of every date, so it is decided once, on the Event. One
// date decides only who is standing in those Roles that day, plus the jobs that
// exist for that day alone.
//
// A control that appears on both would let somebody change every date from a
// screen that looks like it is about one of them.

test('one date of a repeating Event does not decide who can see it', () => {
    const html = readPage('calendar-event.html');
    // The ladder is still on the page — for a ONE-OFF, whose occurrence is the
    // whole Event — so the guard is what matters.
    assert.ok(/x-show="editsEvent && isOneOff"[\s\S]*?Who can see this/.test(html),
        'the visibility ladder is offered on one date of a repeating Event');
});

test('one date of a repeating Event does not decide its colour', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';

    page.occurrence = { id: 'midweek_2026-08-05', seriesId: 'midweek', date: '2026-08-05' };
    page.series = { id: 'midweek' };
    assert.strictEqual(page.colourEditable, false, 'a colour set here would change every date');

    // A one-off's occurrence IS the whole Event, so it decides its own.
    page.occurrence = { id: 'harvest', seriesId: null, date: '2026-09-20' };
    page.series = null;
    assert.strictEqual(page.colourEditable, true);
});

test('a Role the Event carries is shown on one date but never changed there', () => {
    const html = readPage('calendar-event.html');
    // No way to put a managed Role on one date, and no way to take one off it.
    assert.ok(!/addManagedRole\(/.test(html),
        'a managed Role can still be added to one date');
    assert.ok(!/askRemoveManagedRole\(/.test(html),
        'a managed Role can still be removed from one date');
    // The one-off strip is untouched: those jobs exist for that day alone.
    assert.ok(/addOneOffRole\(\)/.test(html));
    assert.ok(/askRemoveOneOffRole\(/.test(html));
});

test('taking a Role off the Event asks first when people are on it', () => {
    // The guard moved with the control. Removing a Role from the EVENT drops
    // everybody in it on EVERY date, which is a bigger thing than the per-date
    // removal this used to guard, not a smaller one.
    const html = readPage('recurring-events.html');
    assert.ok(/askRemoveSeriesRole\(/.test(html),
        'a Role comes off the whole Event with no question asked');
    assert.ok(!/@click="removeSeriesRole\(/.test(html),
        'a click removes a Role from every date without asking');
});

test('the question names how many dates and how many people it costs', async () => {
    const page = seriesPage({ id: 'midweek', name: 'Midweek', roleSlugs: ['sound_desk'], lockedRoleSlugs: [] });
    page.roleDefinitions = [SOUND];
    page.people = [{ id: 'p1', name: 'Dave Rowe' }, { id: 'p2', name: 'Sam Hale' }];
    page.seriesRoleUsage = async () => ([
        { date: '2026-08-05', personIds: ['p1'] },
        { date: '2026-08-12', personIds: ['p1', 'p2'] },
    ]);

    await page.askRemoveSeriesRole('sound_desk');

    assert.ok(page.pendingRemoval, 'removed a Role from every date without asking');
    assert.match(page.pendingRemoval.sentence, /2 dates/);
    assert.match(page.pendingRemoval.sentence, /Dave Rowe/);
    assert.match(page.pendingRemoval.sentence, /Sam Hale/);
});

test('a Role nobody is on comes off the Event without a question', async () => {
    const page = seriesPage({ id: 'midweek', name: 'Midweek', roleSlugs: ['sound_desk'], lockedRoleSlugs: [] });
    page.roleDefinitions = [SOUND];
    page.seriesRoleUsage = async () => [];
    let saved = null;
    page.setSeriesRoles = async slugs => { saved = slugs; };

    await page.askRemoveSeriesRole('sound_desk');

    assert.strictEqual(page.pendingRemoval, null);
    assert.deepStrictEqual(saved, []);
});

// ── One Sunday decides who is on, and nothing else ────────────────────────────
//
// Same split as any repeating Event, and a Sunday needs it more: what a Sunday
// IS is settled in three different places — its pattern by definition, its
// visibility by rule, its liturgy in the order of service. None of that is one
// date's to change, so none of it is offered here.

function sundayDate() {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';
    page.occurrence = { id: 'sunday_service_2026-08-02', seriesId: 'sunday_service', date: '2026-08-02' };
    page.series = { id: 'sunday_service', recurrence: { freq: 'weekly', weekday: 0, startDate: '2023-01-01', time: '10:30' } };
    return page;
}

test('one Sunday does not decide its colour or who can see it', () => {
    const page = sundayDate();
    assert.strictEqual(page.colourEditable, false);
    assert.strictEqual(page.isOneOff, false);
    // Its visibility is settled by rule, not by a control that could be wrong.
    assert.strictEqual(page.visibilityEditable, false);
});

test('one Sunday does not decide the pattern, and is not skippable here', () => {
    // Every Sunday, by definition — there is no pattern to change. And skipping
    // one here would mark the EVENT off while its order of service sat
    // untouched under its own date, so one Sunday would say two things.
    const page = sundayDate();
    assert.strictEqual(page.canMove, false);
    assert.strictEqual(page.patternEditable, false);

    const html = readPage('calendar-event.html');
    assert.ok(/x-show="editsEvent && patternEditable"/.test(html),
        'the pattern controls are not guarded for a Sunday');
});

test('a repeating Event that is not a Sunday keeps all of that', () => {
    // The guard has to be about Sundays, not about repeating Events.
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';
    page.occurrence = { id: 'midweek_2026-08-05', seriesId: 'midweek', date: '2026-08-05' };
    page.series = { id: 'midweek', recurrence: { freq: 'weekly', weekday: 3, startDate: '2026-08-05' } };

    assert.strictEqual(page.patternEditable, true);
    assert.strictEqual(page.canMove, true);
});

test('one Sunday has a way through to the Sunday Service itself', () => {
    // Without it, the only door to the Sunday Service as an Event is a button on
    // the Calendar — so from a Sunday you would have to go back to find it.
    // Since MS-229 that door opens Recurring Events, on the Sunday.
    const page = sundayDate();
    assert.strictEqual(page.eventHref, 'recurring-events.html?series=sunday_service');

    const html = readPage('calendar-event.html');
    assert.ok(/:href="eventHref"/.test(html), 'no way through to the Event from one date of it');
});

test('the way through is offered on every date of a repeating Event, Sundays included', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';

    page.occurrence = { id: 'sunday_service_2026-08-02', seriesId: 'sunday_service', date: '2026-08-02' };
    assert.strictEqual(page.eventHref, 'recurring-events.html?series=sunday_service');

    page.occurrence = { id: 'midweek_2026-08-05', seriesId: 'midweek', date: '2026-08-05' };
    assert.strictEqual(page.eventHref, 'recurring-events.html?series=midweek');

    // A one-off has no Event above it — it IS the Event.
    page.occurrence = { id: 'harvest', seriesId: null, date: '2026-09-20' };
    assert.strictEqual(page.eventHref, null);
});

test('a liturgical Role on the Event screen is named, not slugged', () => {
    // They are code-defined, so they are NOT in the `roles` collection — a
    // lookup that only searches stored definitions falls through to the slug and
    // the screen reads "worship_helper" at somebody.
    const Roles = require('../public/roles-core.js');
    const page = seriesPage({
        id: 'sunday_service',
        roleSlugs: ['worship_helper', 'service_leader', 'prayer', 'sound_desk'],
        lockedRoleSlugs: ['worship_helper', 'service_leader', 'prayer'],
    });
    page.roleDefinitions = [SOUND];

    const named = {};
    page.liturgicalRows.forEach(r => { named[r.slug] = r.name; });
    page.tableRoles.forEach(slug => { named[slug] = page.roleName(slug); });

    assert.strictEqual(named.worship_helper, 'Music Helper');
    assert.strictEqual(named.service_leader, 'Service Leader');
    assert.strictEqual(named.prayer, 'Prayer');
    assert.strictEqual(named.sound_desk, 'Sound desk');

    // And every liturgical slug resolves, not just these three.
    page.series = [{
        id: 'sunday_service', roleSlugs: Roles.LITURGICAL_SLUGS.slice(), lockedRoleSlugs: [],
    }];
    page.liturgicalRows.forEach(r => {
        assert.notStrictEqual(r.name, r.slug, r.slug + ' renders as its slug');
    });
});

test('a Role row starts from how many people the Event needs on it', () => {
    // How many people is the Event's to say (EventsCore.effectiveRole). A Role
    // it has not set up starts at one person and no rules: the Role's own old
    // seats are never read.
    const page = seriesPage({
        id: 'x', roleSlugs: ['coffee', 'kids'], lockedRoleSlugs: [],
        roleSettings: { coffee: { slots: [{ id: 's1' }, { id: 's2' }, { id: 's3' }] } },
    });
    page.roleDefinitions = [
        { slug: 'coffee', name: 'Coffee', slots: [{ id: 's1' }] },
        { slug: 'kids', name: "Children's Ministry", slots: [{ id: 's1', requirement: 'male' }, { id: 's2', requirement: 'female' }] },
    ];
    page.buildRoleForms();

    assert.strictEqual(page.countOf('coffee'), 3);
    assert.strictEqual(page.countOf('kids'), 1);
    assert.deepStrictEqual(Array.from(page.formFor('kids').team), []);
});

// ── The Calendar on a phone ───────────────────────────────────────────────────
//
// Both Calendar pages were WRITTEN for the phone shell — they carry
// `html.shell-mobile` rules and a layout that stacks the rail above the grid —
// and neither loaded the script that sets that class. So every one of those
// rules was dead: styling for a mode the page had no way to enter.

test('both Calendar pages can actually enter the phone shell', () => {
    ['calendar.html', 'calendar-event.html'].forEach(file => {
        const html = readPage(file);
        assert.ok(/src="mobile-shell\.js"/.test(html), file + ' cannot enter the shell');
        assert.ok(/href="mobile-shell\.css"/.test(html), file + ' has no shell stylesheet');
        assert.ok(/window\.MOBILE_HEADER/.test(html), file + ' has no shell header');
        assert.ok(/src="mobile-shell-header\.js"/.test(html), file + ' never builds its header');
    });
});

test('the shell script loads before anything that reads the class', () => {
    // It sets `.shell-mobile` on the documentElement, and the page's own styles
    // and scripts branch on it. Loaded late, the first paint is the desktop one.
    ['calendar.html', 'calendar-event.html'].forEach(file => {
        const html = readPage(file);
        assert.ok(html.indexOf('mobile-shell.js') < html.indexOf('mobile-shell-header.js'),
            file + ' builds its header before it knows it is in the shell');
        assert.ok(html.indexOf('mobile-shell.js') < html.indexOf('src="calendar'),
            file + ' runs its page script before the shell class is set');
    });
});

test('a Calendar page carrying shell-mobile rules is a page that loads the shell', () => {
    // The general form of the bug, so the next page to add one of these rules
    // cannot forget the script that makes it mean anything.
    fs.readdirSync(PUBLIC).filter(f => f.endsWith('.html')).forEach(file => {
        const html = readPage(file);
        if (!/html\.shell-mobile|body\.shell-mobile/.test(html)) return;
        assert.ok(/src="mobile-shell\.js"/.test(html),
            file + ' styles the phone shell but never loads it, so none of those rules fire');
    });
});

test('the phone offers the Calendar, and it is not the Services screen', () => {
    // On mobile, route "calendar" is SERVICES — it predates MS-99 and was only
    // relabelled. Reading the two the other way round sends somebody to the
    // wrong screen entirely.
    // The drawer list lives in mobile/destinations.js — shared with the shell's
    // own drawer, which is a separate document and cannot load data.js.
    const D = require('../public/mobile/destinations.js');
    const appJs = fs.readFileSync(path.join(PUBLIC, 'mobile', 'app.js'), 'utf8');

    const calendar = D.DESTINATIONS.find(d => d.key === 'calendar');
    assert.ok(calendar && calendar.label === 'Calendar' && calendar.route === 'events',
        'the phone drawer has no Calendar');
    const services = D.DESTINATIONS.find(d => d.key === 'service-calendar');
    assert.ok(services && services.label === 'Services' && services.route === 'calendar',
        'the Services entry moved or was renamed — check nothing navigates by it');

    assert.ok(D.homeTiles(null).some(t => t.label === 'Calendar' && t.route === 'events'),
        'the phone home has no Calendar tile');
    assert.match(appJs, /homeTiles\(/, 'Home no longer reads its tiles from the shared list');
    assert.strictEqual(D.SHELL_PAGES.events, 'calendar.html', 'the Calendar route opens nothing');
});

test('the Calendar opens as a list on a phone, and a grid on a desktop', () => {
    // Seven columns across a 390px screen gives ~50px a day, which fits a number
    // and nothing else. The list view was already built and reads well one
    // finger-width at a time — so the phone starts there rather than on a grid
    // nobody can use. Month is still one tap away.
    const wide = loadComponent('calendar.js', 'calendarPage');
    assert.strictEqual(wide.view, 'month');

    const phone = loadComponent('calendar.js', 'calendarPage', { MOSAIC_SHELL: 'mobile' });
    assert.strictEqual(phone.view, 'list');
});

// ── The phone's own month ─────────────────────────────────────────────────────
//
// A `dotStrip` helper was once built for a phone month view the templates never
// drew, and was deleted for exactly that reason: it was a feature that could not
// be seen. The design asks for it back — so this time the tests hold BOTH ends,
// the helper and the markup that renders it.

test('the phone has a month of its own, and the desktop grid never runs there', () => {
    // Seven columns across 390px is about 50px a day, which fits a number and
    // nothing else. So the grid stands down and the strip replaces it — rather
    // than the phone showing a squeezed copy nobody can use.
    const html = readPage('calendar.html');

    assert.ok(/html\.shell-mobile \.cal-desktop-only\s*{\s*display:\s*none/.test(html),
        'the desktop layout still draws on a phone');
    assert.ok(/html\.shell-mobile \.cal-phone-only\s*{\s*display:\s*flex/.test(html),
        'the phone block never becomes visible');
    assert.ok(/\.cal-phone-only\s*{\s*display:\s*none/.test(html),
        'the phone block draws on a desktop too');

    // The grid, the desktop toolbar and the desktop list all stand down.
    ['cal-desktop-only cal-toolbar', 'cal-desktop-only m-cal', 'cal-desktop-only cal-list"']
        .forEach(marker => assert.ok(html.indexOf(marker) !== -1,
            'a desktop-only block was never marked as one: ' + marker));

    assert.ok(/stripDots\(d\)/.test(html), 'the week strip renders no dots');
});

test('the month with names is drawn only in the Grid (MOS-41)', () => {
    // The List has its week; a month above it as well would be a second answer
    // to the question the week strip already answers.
    const html = readPage('calendar.html');
    const pills = html.indexOf('gridPills(cell)');
    assert.ok(pills !== -1, 'the Grid moved — this test no longer looks at it');
    // The gate is on the WRAPPER around the rail — see the note on that.
    const gate = html.lastIndexOf('x-show=', html.lastIndexOf('x-ref="monthRail"', pills));
    assert.ok(html.slice(gate).startsWith('x-show="view === \'month\'"'),
        'the phone draws its month in the List as well as the Grid');
});

test('the "you" block says its sentence once, not twice', () => {
    // The desktop's copy and the phone's navy one are the same sentence. Both
    // on one screen reads as a bug, because it is one.
    const html = readPage('calendar.html');
    const said = html.split(/x-text="mySentence"/).length - 1;
    // One: the phone's navy copy gave way to the banner (MOS-41).
    assert.strictEqual(said, 1, 'the sentence moved or was duplicated again');
    const heading = html.split(/x-text="myMonthShort"/).length - 1;
    assert.strictEqual(heading, 1, 'a copy of the block cannot say which month it means');
});

test('the phone puts the door to Your commitments on top of both views (MOS-41)', () => {
    // SAME PLACE IN BOTH VIEWS. The phone's "you" block was a navy card under
    // the month with its own tick and cross; it is now one banner that always
    // goes to Your commitments, above the week in the List and above the month
    // in the Grid — and the editor's needs-sorting under it, on top too.
    const html = readPage('calendar.html');
    const banner = html.indexOf('href="commitments.html" x-show="personId"');
    const sorting = html.indexOf('cal-alert cal-ph-alert');
    const week = html.indexOf('x-for="d in phoneWeek"');
    const month = html.indexOf('x-ref="monthRail"');
    const body = html.indexOf('x-for="group in phoneGroups"');
    assert.ok([banner, sorting, week, month, body].every(i => i !== -1), 'the phone lost one of its pieces');
    assert.ok(banner < sorting && sorting < week && sorting < month && month < body,
        'the banners are no longer on top of both views');

    // ⚠ THE DESKTOP KEEPS ITS "YOU" BLOCK IN THE RAIL, below a screen-tall grid.
    const rail = html.indexOf('<aside class="cal-rail');
    const deskYou = html.lastIndexOf('x-text="myMonthShort"');
    assert.ok(deskYou > rail, 'the desktop copy sits below a screen-tall grid');
    assert.ok(banner < rail, 'the phone banner went into the desktop rail');
});

test('the block has no window to choose, because the grid already chose', () => {
    const html = readPage('calendar.html');
    assert.doesNotMatch(html, /cycleUpcomingWindow|setUpcomingWindow|upcomingWindowLabel/,
        'the block still carries a control for a question the month answers');
    assert.doesNotMatch(html, /<select/,
        'a select is back, and its list is drawn where the page cannot reach it');
});

test('the "you" block reads the month the grid loaded, and asks for nothing more', async () => {
    // TWO READS BECAME ONE. The block had a query of its own, which is how the
    // two could disagree about the same Sunday. It now reads the rows the grid
    // has already fetched, so paging is the only thing that changes it.
    const asked = [];
    const page = withAlpine(loadComponent('calendar.js', 'calendarPage', {
        EventsStore: Object.assign({}, require('../public/events-store.js'), {
            async loadCalendar(db, opts) {
                asked.push(opts);
                return [{
                    id: 'a', date: '2026-08-09', seriesId: 'sunday_service', name: 'Sunday Service',
                    assignments: [{ personId: 'p1', roleSlug: 'setup', slotId: 's1', state: 'pending', label: 'Setup' }],
                }];
            },
        }),
    }));
    page.personId = 'p1';
    page.today = '2026-08-05';
    page.month = '2026-08';
    page.railAnchor = '2026-06';

    await page.load();

    // ⚠ ONE READ, AND IT COVERS THE WHOLE RAIL. Every month drawn needs its
    // events, or sliding lands on an empty grid that fills in a moment later —
    // which is the swap this replaced, one frame down. The happy consequence is
    // that paging inside the rail costs no read at all.
    assert.strictEqual(asked.length, 1, 'the block still fetches a second time');
    assert.deepStrictEqual({ from: asked[0].from, to: asked[0].to },
        { from: '2026-06-01', to: '2026-10-31' });
    assert.strictEqual(page.myCommitments.length, 1, 'the block answered for the whole rail');
    assert.strictEqual(page.myMonthShort, 'You in August');

    // Paging moves it, which is the whole point of the change — and it moves
    // without going back to the database, because September is already in hand.
    await page.goToMonth('2026-09');
    assert.strictEqual(page.myMonthShort, 'You in September');
    assert.strictEqual(asked.length, 1, 'a month already on the rail was fetched again');
});

test('a day already gone is not something the month says you have on', async () => {
    // The current month runs from today; a month ahead runs whole. There is no
    // arithmetic here doing that — `isPast` is stamped on every row by the one
    // load, and the block simply drops those.
    const page = loadComponent('calendar.js', 'calendarPage', {
        EventsStore: Object.assign({}, require('../public/events-store.js'), {
            async loadCalendar() {
                return [
                    { id: 'gone', date: '2026-08-02', name: 'Workday',
                      assignments: [{ personId: 'p1', roleSlug: 'setup', slotId: 's1', state: 'confirmed', label: 'Setup' }] },
                    { id: 'soon', date: '2026-08-09', name: 'Sunday Service',
                      assignments: [{ personId: 'p1', roleSlug: 'coffee', slotId: 's1', state: 'pending', label: 'Coffee' }] },
                ];
            },
        }),
    });
    page.personId = 'p1';
    page.today = '2026-08-05';
    page.month = '2026-08';

    await page.load();

    assert.strictEqual(page.myCommitments.map(c => c.date).join(), '2026-08-09',
        'a serve already done is listed as something still to do');
});

test('a month you are not in says so, rather than showing nothing at all', async () => {
    const page = loadComponent('calendar.js', 'calendarPage', {
        EventsStore: Object.assign({}, require('../public/events-store.js'), {
            async loadCalendar() { return []; },
        }),
    });
    page.personId = 'p1';
    page.today = '2026-08-05';
    page.month = '2026-11';

    await page.load();

    assert.deepStrictEqual(page.myCommitments, []);
    assert.strictEqual(page.mySentence, 'Nothing on for you.');
    assert.strictEqual(page.myMonthShort, 'You in November');
});

test('the "you" block ignores the grid\u2019s filters \u2014 your own serve is not a display option', async () => {
    const page = loadComponent('calendar.js', 'calendarPage');
    page.personId = 'p1';
    page.today = '2026-07-31';
    page.month = '2026-08';
    page.occurrences = [{
        id: 'x', date: '2026-08-02', seriesId: 'sunday_service', name: 'Sunday Service',
        assignments: [{ personId: 'p1', roleSlug: 'setup', slotId: 's1', state: 'confirmed', label: 'Setup' }],
    }];
    page.onlyMine = true;
    page.hiddenSeries = ['sunday_service'];

    assert.strictEqual(page.myCommitments.length, 1,
        'unticking a series in Show hid something you agreed to do');
});

test('a signed-out page has no "you" to answer about', () => {
    const page = loadComponent('calendar.js', 'calendarPage');
    page.personId = null;
    page.occurrences = [{
        id: 'x', date: '2026-08-02', name: 'Sunday Service',
        assignments: [{ personId: 'p1', roleSlug: 'setup', slotId: 's1', state: 'confirmed', label: 'Setup' }],
    }];

    assert.deepStrictEqual(page.myCommitments, []);
    // And the block is not drawn at all, rather than drawn saying "nothing".
    assert.match(readPage('calendar.html'), /<section x-show="personId"/,
        'a visitor is told they have nothing on, which is not the same as having no account');
});

// ── Places still to fill ──────────────────────────────────────────────────────

test('only an editor is shown the places still to fill', () => {
    // A member cannot fill one. A count they can do nothing about is weather.
    const defs = [{ slug: 'sound_desk', name: 'Sound desk', slots: [{ id: 's1' }] }];
    const date = { id: 'x', date: '2026-08-09', seriesRoleSlugs: ['sound_desk'], seriesRoleSettings: settingsOf(defs) };

    const member = loadComponent('calendar.js', 'calendarPage');
    member.rank = 'member';
    member.roleDefinitions = defs;
    assert.strictEqual(member.placesToFill(date), 0);

    const editor = loadComponent('calendar.js', 'calendarPage');
    editor.rank = 'editor';
    editor.roleDefinitions = defs;
    assert.strictEqual(editor.placesToFill(date), 1);
    assert.strictEqual(editor.placesToFillLabel(date), '1 place to fill');
});

// This used to assert the opposite, on the grounds that the definitions were
// "read for somebody never shown them". That stopped being true in MS-20: a
// member IS shown them, on their own card, and without them it reads them
// their Role's SLUG. The read is the price of the card saying "Setup &
// Teardown" instead of `setup_teardown`.
test('a member reads the Role definitions too — their own card names Roles', async () => {
    const asked = [];
    const page = loadComponent('calendar.js', 'calendarPage', {
        db: {
            collection: name => {
                asked.push(name);
                return { get: async () => ({ docs: [] }) };
            },
        },
    });
    page.rank = 'member';

    await page.loadRoleDefinitions();
    assert.deepStrictEqual(asked, ['roles']);
});

test('an unfilled chip goes amber, and a decline still outranks it', () => {
    const page = loadComponent('calendar.js', 'calendarPage');
    page.rank = 'editor';
    page.roleDefinitions = [{ slug: 'sound_desk', name: 'Sound desk', slots: [{ id: 's1' }] }];

    const open = { id: 'x', date: '2026-08-09', seriesRoleSlugs: ['sound_desk'], seriesRoleSettings: settingsOf(page.roleDefinitions) };
    assert.strictEqual(page.chipKind(open), 'unfilled');
    assert.strictEqual(
        page.stripDots({ events: [open] })[0],
        require('../public/calendar-view.js').WARNING_COLOUR);

    // Somebody having said no is the thing that cannot wait.
    assert.strictEqual(page.chipKind(Object.assign({}, open, { needsAttention: true })), 'declined');
    // And a date that is not happening has nothing to fill.
    assert.strictEqual(page.chipKind(Object.assign({}, open, { cancelled: true })), 'off');
});

test('an amber chip still says you are on it', () => {
    // The "you" dot reads off `mine`, or the warning would swallow the one
    // thing the person looking at it cares most about.
    const page = loadComponent('calendar.js', 'calendarPage');
    page.rank = 'editor';
    page.roleDefinitions = [{ slug: 'sound_desk', name: 'Sound desk', slots: [{ id: 's1' }] }];

    const open = { id: 'x', date: '2026-08-09', seriesRoleSlugs: ['sound_desk'], seriesRoleSettings: settingsOf(page.roleDefinitions), mine: { label: 'Setup' } };
    assert.strictEqual(page.chipKind(open), 'unfilled');
    assert.strictEqual(page.showsYou(open), true);

    // Not on the ones it was never drawn on.
    assert.strictEqual(page.showsYou({ id: 'y', date: '2026-08-09', mine: { label: 'Setup' }, cancelled: true }), false);
    assert.strictEqual(page.showsYou({ id: 'z', date: '2026-08-09' }), false);
});

test('the warning lives on the event, not in the corner of the day', () => {
    // WHICH event is short of people is answered on the event, where you would
    // click to fix it. The corner speaks only for an event the day is holding
    // back, because nothing else on screen can.
    const html = readPage('calendar.html');
    assert.ok(html.indexOf('x-show="cell.needsAttention && moreOn(cell, m.month, ci)"') !== -1,
        'the corner says again what the event already says');

    const from = html.indexOf('x-for="ev in chipsOn(');
    const chip = html.slice(from, html.indexOf('</template>', from));
    assert.ok(/m-chip__line--fill[\s\S]*?placesToFillLabel\(ev\)/.test(chip), 'the event does not say how many places it is short');
    assert.ok(/m-chip__line--sort[\s\S]*?Needs sorting/.test(chip), 'the event does not say it needs sorting');
});

/* ── The cleanup pass (MS-230) ──────────────────────────────────────────── */

test('no event carries a fill, and only the two warnings carry a colour of their own', () => {
    // A chosen event colour draws the BAR. What the app has to say about an
    // event is said in words under its name, so a quiet week stays quiet.
    const flat = readPage('mosaic.css').replace(/\s+/g, '');
    ['mine', 'other', 'declined', 'unfilled'].forEach(kind =>
        assert.ok(flat.indexOf('.m-chip--' + kind + '{background') === -1, 'a fill came back: ' + kind));
    ['fill', 'sort'].forEach(line =>
        assert.ok(flat.indexOf('.m-chip__line--' + line + '{') !== -1, 'a warning lost its colour: ' + line));
});

test('which column a cell is in comes from the data, never from its position', () => {
    // ⚠ THE BUG THIS EXISTS FOR. Alpine leaves its own <template> as the
    // grid's first child, so the nth cell is NOT the nth child. Keyed on
    // nth-child, the Sunday tint landed on Saturday and the last column's
    // rule landed on Friday — which is exactly what shipped to the preview.
    const html = readPage('calendar.html');
    const css = readPage('mosaic.css').replace(/\s+/g, '');

    assert.ok(html.indexOf("ci % 7 === 0 ? 'm-cal__cell--sunday'") !== -1,
        'the Sunday column is no longer marked from the loop index');
    assert.ok(html.indexOf("ci % 7 === 6 ? 'm-cal__cell--rowend'") !== -1,
        'the last column is no longer marked from the loop index');

    assert.ok(css.indexOf('.m-cal__cell--sunday:not(.m-cal__cell--outside){background') !== -1,
        'Sunday lost its tone');
    assert.ok(css.indexOf('.m-cal__cell--rowend{border-right:0') !== -1,
        'the last column lost the rule that stops it doubling the container border');

    // Saturday is a day like any other. Tinting both ends draws a box round
    // the weekend, which is somebody else's week, not this one's.
    assert.ok(!/m-cal__cell--saturday/.test(css) && !/m-cal__cell--weekend/.test(css),
        'the weekend is tinted at both ends again');

    // And nothing in the grid keys off position any more.
    assert.ok(!/\.m-cal__(cell|grid)[^{]*nth-child/.test(css),
        'a rule in the month grid is keyed on nth-child again');
});

test('what a day can hold is measured, never calculated', () => {
    // The first try divided the row height by a chip height, and a chip is not
    // one height — a name that wraps to two lines is half as tall again, so the
    // day that got cut was exactly the crowded one the sum was protecting.
    const page = loadComponent('calendar.js', 'calendarPage');
    const cell = { date: '2026-08-30', events: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };

    // Unmeasured, a day draws everything and claims to be hiding nothing —
    // that is the state the measurement has to be taken in.
    assert.strictEqual(page.chipsOn(cell, '2026-08', 30).length, 3);
    assert.strictEqual(page.moreOn(cell, '2026-08', 30), 0);

    page.fits = { '2026-08-30': 2 };
    assert.strictEqual(page.chipsOn(cell, '2026-08', 30).length, 2, 'the day drew past what fits');
    assert.strictEqual(page.moreOn(cell, '2026-08', 30), 1, 'the day did not say what it was holding back');

    // A day where not even one fits still draws one. Blank tells you less
    // than half.
    page.fits = { '2026-08-30': 0 };
    assert.strictEqual(page.chipsOn(cell, '2026-08', 30).length, 1, 'a crowded day was drawn blank');
});

test('opening a day opens its WEEK, and the rows around it hold still', () => {
    // A cell cannot be taller than its row, so the row is what grows — and once
    // it has, every day on it shows everything rather than sitting beside empty
    // space with events still hidden.
    const page = loadComponent('calendar.js', 'calendarPage');
    page.month = '2026-08';
    page.cellHeight = 118;
    page.fits = { '2026-08-30': 2, '2026-09-01': 1, '2026-08-23': 2 };

    const sunday = { date: '2026-08-30', events: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
    const tuesday = { date: '2026-09-01', events: [{ id: 'd' }, { id: 'e' }] };
    const weekAbove = { date: '2026-08-23', events: [{ id: 'f' }, { id: 'g' }, { id: 'h' }] };

    // 35 and 37 are the same row (week 5); 28 is the row above it (week 4).
    page.cellClick(sunday, '2026-08', 35, { clientX: 10, clientY: 10 });
    assert.strictEqual(page.expandedWeek, '2026-08#5', 'a crowded day did not open its week');
    assert.strictEqual(page.expandedFrom, '2026-08-30', 'the week forgot which day opened it');

    assert.strictEqual(page.chipsOn(sunday, '2026-08', 35).length, 3, 'the opened day is still cut');
    assert.strictEqual(page.chipsOn(tuesday, '2026-08', 37).length, 2,
        'a day on the opened row is still cut, next to a row that grew for it');
    assert.strictEqual(page.chipsOn(weekAbove, '2026-08', 28).length, 2,
        'opening one week redrew the week above it');

    // Every cell is pinned to a number — the others to what they were, the
    // opened row to what it is growing towards. Off a browser there is
    // nothing to grow into, so it starts and stays where it began.
    assert.strictEqual(page.cellStyle('2026-08', 28), 'height:118px', 'the week above was left to reflow');
    assert.strictEqual(page.cellStyle('2026-08', 35), 'height:118px', 'the opened row has no height to travel from');

    page.collapseWeek();
    assert.strictEqual(page.expandedWeek, null, 'the week did not close');
    assert.strictEqual(page.cellStyle('2026-08', 28), '', 'the rows stayed pinned after closing');
});

test('the height every row is pinned to is taken when the week opens, not remembered', () => {
    // ⚠ THE BUG THIS EXISTS FOR. `openWeek` used to measure only when it had no
    // number at all, so whatever the first frame after loading happened to say
    // stood for the rest of the visit — and that frame is taken before the
    // display face has arrived, while the toolbar is still a line taller than
    // it ends up. Every row was then pinned about ten pixels under the height
    // it was actually drawn at, so opening one week dropped all five. One row
    // was asked to move and the whole month moved.
    //
    // Nothing is open at the moment of the press, so the rows are still fitted
    // and the browser's answer is the one to keep.
    const cell = { offsetParent: {}, offsetHeight: 128, getBoundingClientRect: () => ({ height: 128.05 }) };
    const month = { querySelector: () => cell };
    const page = withAlpine(loadComponent('calendar.js', 'calendarPage'));
    page.$refs.monthRailWide = {
        offsetParent: {}, offsetWidth: 900,
        querySelectorAll: sel => (sel === '[data-rail-month]' ? [month, month, month, month, month] : []),
    };
    page.month = '2026-08';
    page.railAnchor = '2026-06';
    page.cellHeight = 118.44;   // what the page loaded with, and it is wrong

    page.openWeek('2026-08', 35, '2026-08-30');

    assert.strictEqual(page.cellHeight, 128.05,
        'the week opened on a height remembered from page load');
    assert.strictEqual(page.cellStyle('2026-08', 28), 'height:128.05px',
        'a week nobody opened was pinned to a stale height, so it moved too');
});

test('a row height belongs to the month it was measured in', () => {
    // ⚠ THE BUG THIS EXISTS FOR. Five months are laid out at once and they do
    // not span the same number of weeks: June 2026 takes five rows, August
    // takes six. Measuring whichever cell came first in the rail took June's
    // five-row height and pinned August's six rows to it — every row on screen
    // a fifth too tall, the grid overflowing, the "animation" the whole month
    // jumping at once, and two snaps on the way back down.
    const page = loadComponent('calendar.js', 'calendarPage');
    page.month = '2026-08';
    page.cellHeight = 118;
    page.expandedWeek = '2026-08#5';

    assert.strictEqual(page.cellStyle('2026-08', 0), 'height:118px',
        'the month on screen is not pinned at all');
    assert.strictEqual(page.cellStyle('2026-06', 0), '',
        'a neighbouring month was pinned to this month row height');
    assert.strictEqual(page.cellStyle('2026-09', 0), '',
        'a neighbouring month was pinned to this month row height');

    // And it reads the month on screen out of the rail rather than the first
    // one drawn — the rail starts two months back.
    const js = readPage('calendar.js');
    assert.ok(/months\s*&&\s*months\[this\.railIndex\]/.test(js),
        'the row height is measured off whichever month happens to be first');

    // The grid that stops dividing its space equally is that one grid, not
    // every grid on the rail.
    const html = readPage('calendar.html');
    assert.ok(html.indexOf("expandedWeek && m.month === month ? 'm-cal__grid--open' : ''") !== -1,
        'every month on the rail stops dividing its space, not just the open one');
    assert.ok(/\.m-cal--fit \.m-cal__grid--open\{[^}]*grid-auto-rows:auto/.test(readPage('mosaic.css')),
        'the open grid still divides its space equally, so no row can grow');
});

test('a week opens from the height it already had, never straight to the answer', () => {
    // Setting the finished height at once is not a fast animation, it is no
    // animation: the browser has nothing to interpolate from because the row
    // never had a number. So it is pinned to where it was first, and the
    // target is measured a drawn frame later.
    const page = loadComponent('calendar.js', 'calendarPage');
    page.month = '2026-08';
    page.cellHeight = 118;

    page.openWeek('2026-08', 35, '2026-08-30');
    assert.strictEqual(page.openHeight, 118,
        'the row was given its finished height on the same frame it opened');

    // And a cell that cannot be measured falls back to where it started
    // rather than to zero — a row collapsing to nothing is not an animation
    // either, it is a disappearance.
    assert.strictEqual(page.openRowHeight(), 0, 'a grid with no layout claimed a height');
    assert.strictEqual(page.cellStyle('2026-08', 35), 'height:118px');
});

test('the way out is the control you came in by', () => {
    // One collapse button, on the day whose button opened the week — where
    // the eye and the mouse already are. Seven across an opened row would be
    // seven ways to do one thing.
    const page = loadComponent('calendar.js', 'calendarPage');
    page.cellHeight = 118;
    page.fits = { '2026-08-30': 2 };
    const opener = { date: '2026-08-30', events: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
    const neighbour = { date: '2026-09-01', events: [{ id: 'd' }] };

    assert.ok(page.showsToggle(opener, '2026-08', 35), 'a day holding events back offers no way in');
    assert.ok(!page.showsToggle(neighbour, '2026-08', 37), 'a day drawing everything still offered one');

    page.toggleWeek(opener, '2026-08', 35);
    assert.ok(page.showsToggle(opener, '2026-08', 35), 'the opened day offers no way back out');
    assert.ok(!page.showsToggle(neighbour, '2026-08', 37),
        'every day on the opened row grew its own collapse button');

    // And the same control closes it.
    page.toggleWeek(opener, '2026-08', 35);
    assert.strictEqual(page.expandedWeek, null, 'the button that opened the week would not close it');
});

test('a click on a day means different things depending on what that day is doing', () => {
    // A day holding events back opens its week — that is the whole affordance.
    // Inside the open week a click means nothing: offering to create an event
    // under the thing somebody just asked to see more of is the opposite of
    // the answer.
    const page = loadComponent('calendar.js', 'calendarPage');
    page.rank = 'editor';
    page.viewport = { width: 1440, height: 900 };
    page.fits = { '2026-08-30': 2 };

    const crowded = { date: '2026-08-30', events: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
    const quiet = { date: '2026-08-31', events: [{ id: 'd' }] };

    page.cellClick(crowded, '2026-08', 35, { clientX: 10, clientY: 10 });
    assert.strictEqual(page.expandedWeek, '2026-08#5', 'a crowded day did not open its week');
    assert.strictEqual(page.dayMenu, null, 'opening a week also offered to create an event');

    // Inside the open week, nothing.
    page.cellClick(quiet, '2026-08', 36, { clientX: 10, clientY: 10 });
    assert.strictEqual(page.expandedWeek, '2026-08#5', 'a click inside the open week closed it');
    assert.strictEqual(page.dayMenu, null, 'a click inside the open week offered a new event');

    // A quiet day on another row shuts it.
    page.cellClick(quiet, '2026-08', 28, { clientX: 10, clientY: 10 });
    assert.strictEqual(page.expandedWeek, null, 'clicking off the open week left it open');

    // With nothing open and nothing hidden, it is the day menu, as before.
    page.cellClick(quiet, '2026-08', 28, { clientX: 10, clientY: 10 });
    assert.ok(page.dayMenu && page.dayMenu.date === '2026-08-31', 'the day menu stopped opening');
});

test('a day holding events back is clickable for everyone, not just editors', () => {
    // A member cannot create an event, but a day that is hiding three of their
    // church's events from them is still theirs to open.
    const html = readPage('calendar.html');
    assert.ok(html.indexOf("canCreate || moreOn(cell, m.month, ci) ? 'm-cal__cell--clickable'") !== -1,
        'only an editor can open a crowded day');
});

test('leaving the grid closes whatever week was open on it', () => {
    // Coming back to a month with one row still hanging open is a state nobody
    // asked for and nothing on screen would explain.
    const page = loadComponent('calendar.js', 'calendarPage');
    page.expandedWeek = '2026-08#5';
    page.setView('list');
    assert.strictEqual(page.expandedWeek, null, 'a week stayed open behind the list');
});

test('a filter left on is never invisible', () => {
    // "Only mine" and the series ticks moved into a disclosure, and a
    // disclosure is closed most of the time. The panel they came from was
    // always on screen, so the count on the button is what replaces it.
    const page = loadComponent('calendar.js', 'calendarPage');
    assert.strictEqual(page.activeFilters, 0, 'a page with nothing filtered claims a filter');

    page.onlyMine = true;
    assert.strictEqual(page.activeFilters, 1, '"Only mine" is on and nothing says so');

    page.hiddenSeries = ['midweek', 'youth'];
    assert.strictEqual(page.activeFilters, 3, 'unticked series are not counted');
});

test('a phone card carries one notice about the event, not five', () => {
    // The card could stack out-for-cover, needs-sorting, places-to-fill and
    // Sunday at once, and a card that is all alarm is one nobody reads the top
    // line of. Loudest wins; what is about YOU keeps its own line above.
    const page = loadComponent('calendar.js', 'calendarPage');
    page.rank = 'editor';
    page.roleDefinitions = [{ slug: 'sound', slots: [{ id: 's1' }] }];

    const short = { seriesRoleSlugs: ['sound'], seriesRoleSettings: settingsOf(page.roleDefinitions), assignments: [], date: '2026-08-23' };
    assert.strictEqual(page.phoneNotice({ needsAttention: true, outForCover: true }), 'sorting',
        'out for cover shouted over somebody actually saying no');
    assert.strictEqual(page.phoneNotice(Object.assign({ outForCover: true }, short)), 'places',
        'a date short of people lost to the quietest of the three');
    assert.strictEqual(page.phoneNotice({ outForCover: true }), 'cover');
    assert.strictEqual(page.phoneNotice({}), '', 'a date with nothing wrong drew a notice anyway');
});

test('a member is never shown a count of places they cannot fill', () => {
    // The amber is a job, and a count of gaps somebody can do nothing about is
    // weather. This is the one gate the cleanup pass must not have loosened.
    const page = loadComponent('calendar.js', 'calendarPage');
    page.rank = 'member';
    page.roleDefinitions = [{ slug: 'sound', slots: [{ id: 's1' }] }];

    const short = { seriesRoleSlugs: ['sound'], seriesRoleSettings: settingsOf(page.roleDefinitions), assignments: [], date: '2026-08-23' };
    assert.strictEqual(page.placesToFill(short), 0, 'a member was told how many places are open');
    assert.strictEqual(page.chipKind(short), 'other', 'a member got an amber chip');
    assert.strictEqual(page.phoneNotice(short), '', 'a member got the amber line on a phone card');
});

test('the legend is gone, and so is the church glyph', () => {
    // Three of the legend's four items were already said in words an inch
    // away. The glyph was a fourth way of saying Sunday, next to a name that
    // says it, in a serif that says it, over a bar that says it.
    const html = readPage('calendar.html');

    assert.ok(html.indexOf('You are serving') === -1, 'the legend is still under the grid');
    assert.ok(html.indexOf('Places to fill') === -1, 'the legend is still under the grid');
    assert.ok(html.indexOf('>church<') === -1 && html.indexOf('church</span>') === -1,
        'the church glyph is still drawn somewhere on the Calendar');

    // The WORD stays, at the head of its column.
    assert.ok(/\['Sun',/.test(html), 'the word Sunday went with the glyph');
});

test('the desktop page never scrolls, and an opened week scrolls its own section', () => {
    // The month arrives whole. A week opened out is taller than its share, so
    // the section holding the month scrolls it. The page itself stays put.
    const html = readPage('calendar.html');
    const css = readPage('mosaic.css').replace(/\s+/g, '');

    assert.ok(/<body class="m-page m-page--panes"/.test(html), 'the page no longer fits the window');
    assert.ok(/html:not\(\.shell-mobile\)\.m-page--panes\{[^}]*overflow:hidden/.test(css),
        'the window itself can scroll, or the phone is pinned too');
    assert.ok(html.indexOf(":class=\"expandedWeek ? 'm-cal--open' : ''\"") !== -1,
        'nothing lets the month grow when a week opens');
    assert.ok(/\.m-cal--fit\.m-cal--open \.cal-rail-months \{ flex: 0 0 auto; \}/.test(html),
        'an opened week has nowhere to grow into');
});

test('a scrollbar that comes and goes cannot slide the rail out from under the month', () => {
    // ⚠ THE BUG THIS EXISTS FOR, AND IT SHIPPED THREE WAYS. Five months sit in
    // one row, each 100% of a box, and the rail is translated by a pixel COUNT
    // measured off the DOM. A scrollbar appearing later — on the page, inside
    // the grid, partway through a row growing — takes ~15px off that box while
    // the count stays where it was, so the rail over-slides by a scrollbar for
    // every month it has already moved. It draws as the next month bleeding in
    // at the right edge and the Sundays cut off at the left.
    //
    // Present from the first paint, the width is a constant. That is the fix,
    // and it is why nothing here has to re-measure anything.
    const flat = readPage('calendar.html').replace(/\s+/g, ' ');

    const css = readPage('mosaic.css').replace(/\s+/g, '');
    assert.ok((css.match(/\.m-cal--fit\{[^}]*\}/g) || []).some(r => /overflow-y:scroll|overflow:hiddenscroll/.test(r)),
        'the month\'s scrollbar can appear and disappear again');
    // ⚠ The shared section class says `auto`, and wins on weight alone.
    assert.ok(/html:not\(\.shell-mobile\) \.m-cal--fit\.m-pane__scroll \{ overflow-y: scroll; \}/.test(flat),
        'the section the month sits in hides its scrollbar again');
    assert.ok(!/overflow-y:\s*auto;[^}]*\}[^{]*\{[^}]*cal-rail-months/.test(flat)
        && !/cal-rail-months\s*\{[^}]*overflow-y:\s*auto/.test(flat),
        'the rail box grows its own scrollbar again, which changes a month width');
    assert.ok(flat.indexOf('scrollbar-gutter') === -1,
        'a gutter is being reserved for a scrollbar that is now always there');
});

test('a row that grows does it visibly, unless somebody asked for less movement', () => {
    // ⚠ NOT WHITESPACE-STRIPPED. The minifier keeps the space in a descendant
    // selector, and stripping it turns `.m-cal--open .m-cal__cell` into
    // `.m-cal--open.m-cal__cell` — a different rule about a different element.
    const css = readPage('mosaic.css');

    // ⚠ NAMING THE TOKEN IS NOT THE SAME AS HAVING IT. This assertion matched
    // the rule's text for months while the rule did nothing at all: neither
    // --duration-slow nor --ease-standard was declared in mosaic.css, so the
    // declaration was dropped whole and the row snapped open and snapped shut.
    // Motion is generated into this file now. That the names still RESOLVE is
    // checked in test/css-custom-properties.test.js and
    // test/calendar-week-open.test.js, which is the half this one cannot see.
    assert.ok(/\.m-cal--open \.m-cal__cell\{transition:height var\(--duration-slow\)/.test(css),
        'an opening week snaps rather than grows');
    assert.ok(/@media \(prefers-reduced-motion:reduce\)\{\.m-cal--open \.m-cal__cell\{transition:none\}\}/.test(css),
        'asking for less movement does not stop the row animating');

    // The duration the page waits before letting the grid divide the window
    // again has to be at least the one the row animates for, or it snaps shut.
    const js = readPage('calendar.js');
    assert.ok(/const OPEN_MS = (3[2-9]\d|[4-9]\d\d)/.test(js),
        'the wait before closing is shorter than --duration-slow, so the row snaps shut');
});

test('the strip shows at most three dots a day', () => {
    // A fourth 5px dot in a ~46px cell has nowhere to go. The strip is a glance;
    // the count lives in the list underneath it.
    const page = loadComponent('calendar.js', 'calendarPage');
    const dots = page.stripDots({ events: [{}, {}, {}, {}, {}] });
    assert.strictEqual(dots.length, 3);
});

test('a day with something to sort shows the same red the chip does', () => {
    const View = require('../public/calendar-view.js');
    const page = loadComponent('calendar.js', 'calendarPage');

    const declined = { needsAttention: true, colour: 'green' };
    assert.strictEqual(page.stripDots({ events: [declined] })[0], View.ATTENTION_COLOUR,
        'a chosen colour was allowed to hide "needs sorting" on the strip');

    // A date nothing is happening on never shouts, exactly as its chip does not.
    const cancelled = { cancelled: true, needsAttention: true };
    assert.notStrictEqual(page.stripDots({ events: [cancelled] })[0], View.ATTENTION_COLOUR);
});

test('the phone body is the picked day in the Grid, and every day from it on in the List (MOS-41)', () => {
    const page = loadComponent('calendar.js', 'calendarPage');
    page.month = '2026-07';
    page.today = '2026-07-29';
    page.occurrences = [
        { id: 'before', date: '2026-07-20', name: 'Earlier', assignments: [] },
        { id: 'a', date: '2026-07-29', name: 'Midweek', assignments: [] },
        { id: 'b', date: '2026-08-02', name: "Women's Study", assignments: [] },
    ];

    page.view = 'month';
    assert.strictEqual(page.phoneGroups.length, 1);
    assert.strictEqual(page.phoneGroups[0].date, '2026-07-29');
    assert.deepStrictEqual(page.phoneGroups[0].events.map(e => e.id), ['a']);

    // The List reads on past the month line, and keeps what came before folded.
    page.view = 'list';
    assert.deepStrictEqual(page.phoneGroups.map((/** @type {any} */ g) => g.date), ['2026-07-29', '2026-08-02']);
    assert.strictEqual(page.phoneEarlierCount, 1);
    page.phoneShowEarlier = true;
    assert.deepStrictEqual(page.phoneGroups.map((/** @type {any} */ g) => g.date), ['2026-07-20', '2026-07-29', '2026-08-02']);
});

test('an empty day and an empty List say different things', () => {
    const page = loadComponent('calendar.js', 'calendarPage');
    page.view = 'month';
    assert.strictEqual(page.phoneEmptyLine, 'Nothing on this day.');
    page.view = 'list';
    assert.strictEqual(page.phoneEmptyLine, 'Nothing from this day on.');
});

test('the List steps a week at a time, over the month line (MOS-41)', async () => {
    const page = withAlpine(loadComponent('calendar.js', 'calendarPage'));
    page.month = '2026-12';
    page.railAnchor = '2026-10';
    page.today = '2026-12-29';
    page.load = async () => {};

    assert.strictEqual(page.phoneWeek[0].date, '2026-12-27');
    await page.shiftWeek(1);
    assert.strictEqual(page.focusedDate, '2027-01-05');
    assert.strictEqual(page.month, '2027-01', 'the month follows the strip');
    assert.ok(page.phoneAwayFromToday);

    await page.goToToday();
    assert.strictEqual(page.focusedDate, '2026-12-29');
    assert.ok(!page.phoneAwayFromToday);
});

test('tapping a day in the Grid keeps you in the Grid, and the List stays the List (MOS-41)', async () => {
    const page = withAlpine(loadComponent('calendar.js', 'calendarPage'));
    page.month = '2026-07';
    page.railAnchor = '2026-05';
    page.load = async () => {};
    page.view = 'list';
    await page.focusDay({ date: '2026-07-15', inMonth: true });
    assert.strictEqual(page.view, 'list');
});

test('the waiting banner counts answers owed in any loaded month, from today on (MOS-41)', () => {
    // An answer owed next month must not leave the banner saying nothing is
    // waiting just because the month on screen is clear.
    const page = loadComponent('calendar.js', 'calendarPage');
    page.month = '2026-12';
    page.today = '2026-12-16';
    page.personId = 'p_mo';
    page.roleDefinitions = [{ slug: 'welcome', name: 'Welcome Team' }];
    const slot = (/** @type {string} */ date, /** @type {string} */ state) => ({
        id: 'o_' + date, date: date, name: 'Sunday', participantIds: ['p_mo'],
        assignments: [{ roleSlug: 'welcome', slotId: 's1', personId: 'p_mo', state: state }],
    });
    page.occurrences = [slot('2026-12-06', 'pending'), slot('2027-01-10', 'pending'), slot('2027-01-17', 'confirmed')];
    const w = page.waitingOnYou;
    assert.strictEqual(w.count, 1);
    assert.strictEqual(w.roles, 'Welcome Team');
});

test('tapping a corner day of the strip goes to that month', async () => {
    // The strip's first and last cells belong to the neighbouring months, which
    // are not loaded. Showing "nothing on this day" for one of those would be a
    // lie rather than an empty day.
    const page = withAlpine(loadComponent('calendar.js', 'calendarPage'));
    page.month = '2026-07';
    page.railAnchor = '2026-05';
    page.load = async () => {};

    await page.focusDay({ date: '2026-06-30', inMonth: false });
    assert.strictEqual(page.month, '2026-06');
    assert.strictEqual(page.focusedDate, '2026-06-30');
    assert.strictEqual(page.view, 'month');
});

test('changing month lets go of the day that was tapped', async () => {
    const page = withAlpine(loadComponent('calendar.js', 'calendarPage'));
    page.month = '2026-07';
    page.railAnchor = '2026-05';
    page.today = '2026-07-29';
    page.load = async () => {};

    await page.focusDay({ date: '2026-07-15', inMonth: true });
    assert.strictEqual(page.focusedDate, '2026-07-15');

    await page.nextMonth();
    // August has no 15th selected, and today is not in it — so the strip falls
    // back to the first, which is a day it is actually showing.
    assert.strictEqual(page.focusedDate, '2026-08-01');
});

// ── One fact, one home: what time a repeating Event happens ───────────────────
//
// The Event screen said "4:30 am" at the top and "at 4:30 pm" at the bottom, and
// both were reading real stored data. `rebuildOccurrence` stamps the rule's time
// onto the occurrence for display; the first save of that date wrote the stamp
// back as if the date had chosen it, and from then on the series could not move
// its own time. `seriesColour` was pulled out of this exact trap one line away
// in the same function — time was not.

test('changing a repeating Event\'s time changes every date of it', () => {
    const Core = require('../public/events-occurrence-core.js');
    const rule = { freq: 'monthly', startDate: '2026-08-02', time: '16:30' };
    // The document still carries the stale stamp. The rule wins anyway, so no
    // migration is needed for the dates this already happened to.
    const stamped = { id: 's_2026-08-02', seriesId: 's', date: '2026-08-02', time: '04:30' };

    assert.strictEqual(Core.timeOf(stamped, rule), '16:30');
});

test('a one-off keeps its own time, because there is no rule to keep it on', () => {
    const Core = require('../public/events-occurrence-core.js');
    const oneOff = { id: 'x', seriesId: null, date: '2026-08-02', time: '18:45' };
    assert.strictEqual(Core.timeOf(oneOff, null), '18:45');
    // A series date with no time on the rule has no time — the stamp is ignored
    // rather than resurrected.
    assert.strictEqual(Core.timeOf({ seriesId: 's', time: '04:30' }, { freq: 'weekly' }), null);
});

test('a date of a series never stores a time of its own', async () => {
    // The write half. Without it every save re-froze the stamp.
    const Store = require('../public/events-store.js');
    const written = {};
    const fakeDb = {
        batch: () => ({ set() {}, update() {}, delete() {}, commit: async () => {} }),
        collection: () => ({
            doc: id => ({
                id: id,
                set: async payload => { written[id] = payload; },
                collection: () => ({ get: async () => ({ docs: [] }), doc: () => ({}) }),
            }),
        }),
    };

    await Store.saveOccurrence(fakeDb, {
        id: 's_2026-08-02', seriesId: 's', date: '2026-08-02', time: '04:30', assignments: [],
    });
    assert.ok(!('time' in written['s_2026-08-02']),
        'a date of a series stored a copy of the series time, which freezes it');

    // A one-off's time is its own and must survive.
    await Store.saveOccurrence(fakeDb, {
        id: 'loose', seriesId: null, date: '2026-08-02', time: '18:45', assignments: [],
    });
    assert.strictEqual(written['loose'].time, '18:45',
        'a one-off lost the only time it has');
});

test('the Event screen reads the time through the model, not off the document', () => {
    const html = readPage('calendar-event.html');
    assert.ok(!/occurrence\.time/.test(html),
        'the title line still reads the stored stamp, so it can disagree with the pattern');
    assert.ok(/formatTime\(eventTime\)/.test(html), 'the title line shows no time at all');

    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = { id: 's_2026-08-02', seriesId: 's', date: '2026-08-02', time: '04:30' };
    page.series = { id: 's', recurrence: { freq: 'monthly', startDate: '2026-08-02', time: '16:30' } };
    assert.strictEqual(page.eventTime, '16:30',
        'the top of the screen still disagrees with the bottom');
});

// ── Where it is, on the date you are looking at ───────────────────────────────
//
// A repeating Event's place is typed once, on the Event. The Event screen read
// it off the DATE, which never has one — so a gathering with "the hall" filled
// in one screen away showed no place at all on every date of it.

test('a date of a series shows the place typed on the Event', () => {
    const Core = require('../public/events-occurrence-core.js');
    const date = { id: 's_2026-08-02', seriesId: 's', date: '2026-08-02' };
    assert.strictEqual(Core.locationOf(date, { id: 's', location: 'The hall' }), 'The hall');
    // Nothing typed anywhere is nowhere, not an empty chip.
    assert.strictEqual(Core.locationOf(date, { id: 's' }), null);
});

test('a place given to one date beats the series, unlike its time', () => {
    const Core = require('../public/events-occurrence-core.js');
    // A moved instance carries the details it was given, and a one-off's
    // occurrence IS the whole Event — so a stored place is deliberate.
    assert.strictEqual(
        Core.locationOf({ seriesId: 's', location: 'The manse' }, { location: 'The hall' }),
        'The manse');
    assert.strictEqual(Core.locationOf({ seriesId: null, location: 'The park' }, null), 'The park');
});

test('the Event screen reads the place through the model, not off the document', () => {
    const html = readPage('calendar-event.html');
    assert.ok(!/occurrence\.location/.test(html),
        'the title line still reads the date alone, so a repeating Event shows no place');
    assert.ok(/x-text="eventLocation"/.test(html), 'the title line shows no place at all');

    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.occurrence = { id: 's_2026-08-02', seriesId: 's', date: '2026-08-02' };
    page.series = { id: 's', location: 'The hall', recurrence: { freq: 'monthly' } };
    assert.strictEqual(page.eventLocation, 'The hall',
        'the header says nowhere while the Event says the hall');
});

// ── Signed out is not the same as an empty church ─────────────────────────────
//
// The phone app opened on its home screen whoever you were. Signed out, that
// meant every tile, the greeting, and behind them every shell page loading as a
// stranger. On the Calendar that renders as a church that holds a service on
// Sunday and does nothing else all week — because a Sunday is fetched BY ID
// regardless of who is asking, while every other Event is filtered by the rungs
// your rank may see. Nothing said so, and no control would let you fix it.

test('the phone app sends a signed-out person to sign in', () => {
    const app = fs.readFileSync(path.join(PUBLIC, 'mobile', 'app.js'), 'utf8');

    // It REPLACES the entry rather than pushing one — otherwise the sign-in
    // screen stays in the back stack and one back gesture after signing in puts
    // you in front of it again. See mobile-login-doors.test.js.
    assert.ok(/nav\(next, null, \{ replace: true \}\)/.test(app),
        'the signed-out redirect pushes a history entry');
    // `undefined` is still loading. Redirecting on it bounces a signed-in person
    // off their own home screen while Firebase restores the session. The
    // decision is phone-session-route.js — one place, so signing in cannot
    // race this redirect.
    assert.ok(/PhoneSessionRoute\.next/.test(app),
        'the redirect decides for itself again, instead of asking the session rule');
});

test('"continue as guest" is a choice, not a bounce', () => {
    // Without remembering it, the guest lands on home, the redirect fires again
    // and throws them straight back — so the button could never work.
    const app = fs.readFileSync(path.join(PUBLIC, 'mobile', 'app.js'), 'utf8');
    assert.ok(/setGuest\(true\); props\.nav\("home"\)/.test(app),
        'choosing guest is not remembered, so the redirect undoes it');
    assert.ok(/PhoneSessionRoute\.next\(\s*userState\[0\], routeState\[0\], isGuest\(\)/.test(app),
        'the redirect ignores a guest who already chose');
    // And signing in, or out, must not leave the flag behind.
    assert.ok(/if \(u\) setGuest\(false\)/.test(app), 'signing in leaves the guest flag set');
    assert.ok(/setGuest\(false\); data\.signOut\(\)/.test(app), 'signing out leaves the guest flag set');
});

test('the Calendar\'s hamburger opens a drawer over the Calendar', () => {
    // It drew a hamburger and did what a back arrow does — went to the app home.
    // Borrowing the app's drawer by navigating to it was no better: the page
    // behind the panel became somewhere else, and closing it was the only way
    // back. A drawer opens over where you are.
    const header = fs.readFileSync(path.join(PUBLIC, 'mobile-shell-header.js'), 'utf8');

    assert.ok(/if \(isMenu\) \{ openDrawer\(\); return; \}/.test(header),
        'the hamburger still navigates somewhere instead of opening a drawer');
    assert.ok(!/mobile\.html#\/home\?menu=1/.test(header),
        'the navigate-away drawer is still wired up');
    assert.ok(/position:fixed;inset:0/.test(header), 'the drawer does not overlay the page');

    // And the app has no leftover machinery for a trip it no longer takes.
    const app = fs.readFileSync(path.join(PUBLIC, 'mobile', 'app.js'), 'utf8');
    assert.ok(!/cameForMenu|menu !== "1"/.test(app),
        'the app still carries the come-here-to-open-the-drawer path');
});

test('a hamburger is only drawn where a drawer can open', () => {
    // Without the destination list there is nothing to open, so the header falls
    // back to a back arrow rather than a control that does nothing.
    const header = fs.readFileSync(path.join(PUBLIC, 'mobile-shell-header.js'), 'utf8');
    assert.ok(/isMenu = !!cfg\.menu[^;]*!!window\.MosaicDestinations/.test(header),
        'a page can ask for a hamburger without loading anything for it to open');

    // Every page that asks for one loads the list.
    fs.readdirSync(PUBLIC).filter(f => f.endsWith('.html')).forEach(file => {
        const html = readPage(file);
        if (!/MOBILE_HEADER\s*=\s*\{[^}]*menu:\s*true/.test(html)) return;
        assert.ok(/mobile\/destinations\.js/.test(html),
            file + ' asks for a hamburger but never loads the destinations it would show');
    });
});

test('both drawers are built from one list', () => {
    // Two renderings of the chrome is the price of a desktop page being its own
    // document. Two LISTS would be the bug — which destinations exist, who may
    // see them, and where each goes are the things that drift into a lie.
    const D = require('../public/mobile/destinations.js');
    assert.ok(D.DESTINATIONS.length, 'the shared list is empty');
    assert.ok(D.DESTINATIONS.every(d => d.icon && d.symbol),
        'a destination is missing one of its two renderings');

    const data = fs.readFileSync(path.join(PUBLIC, 'mobile', 'data.js'), 'utf8');
    const app = fs.readFileSync(path.join(PUBLIC, 'mobile', 'app.js'), 'utf8');
    assert.ok(/window\.MosaicDestinations/.test(data) && /Destinations\.DESTINATIONS/.test(data),
        'the app keeps its own copy of the destination list');
    assert.ok(/window\.MosaicDestinations\.SHELL_PAGES/.test(app),
        'the app keeps its own copy of which routes are shell pages');
    assert.ok(!/key: "hymn-directory"/.test(data), 'the old list is still in data.js');
    assert.ok(!/events: "calendar\.html"/.test(app), 'the old shell-page map is still in app.js');

    // mobile.html must load it before the two files that read it.
    const mobile = readPage('mobile.html');
    assert.ok(mobile.indexOf('mobile/destinations.js') < mobile.indexOf('mobile/data.js'),
        'data.js runs before the list it reads exists');
    assert.ok(mobile.indexOf('mobile/destinations.js') < mobile.indexOf('mobile/app.js'),
        'app.js runs before the list it reads exists');
});

test('both drawers say the same three things about you', () => {
    // The chrome is written twice — the app's drawer is Preact inside
    // mobile.html, the shell's is plain DOM on a desktop page — and the first
    // thing that drifted was the avatar, present in one and missing from the
    // other. So the parts are named in the shared file and both are held to it.
    const D = require('../public/mobile/destinations.js');
    assert.deepStrictEqual(Array.from(D.DRAWER_HEAD), ['avatar', 'name', 'roleLabel']);

    const shell = fs.readFileSync(path.join(PUBLIC, 'mobile-shell-header.js'), 'utf8');
    D.DRAWER_HEAD.forEach(part => {
        assert.ok(shell.indexOf('"data-drawer-part", "' + part + '"') !== -1,
            'the shell drawer has no ' + part);
    });

    // The app's drawer draws all three too — its avatar and role label come from
    // the profile it is handed.
    const app = fs.readFileSync(path.join(PUBLIC, 'mobile', 'app.js'), 'utf8');
    const drawer = app.slice(app.indexOf('function Drawer('), app.indexOf('function App('));
    assert.ok(/<\$\{Avatar\}/.test(drawer), 'the app drawer has no avatar');
    assert.ok(/user\.name/.test(drawer), 'the app drawer has no name');
    assert.ok(/user\.roleLabel/.test(drawer), 'the app drawer has no role label');
});

test('a super admin is not told they are a member', () => {
    // The label map had no `super_admin` and fell through to "Member" — the
    // highest rung in the app telling its holder they were the lowest.
    const D = require('../public/mobile/destinations.js');
    assert.strictEqual(D.roleLabel('super_admin'), 'Super Admin');
    assert.strictEqual(D.roleLabel('admin'), 'Administrator');
    assert.strictEqual(D.roleLabel('elder'), 'Elder');
    assert.strictEqual(D.roleLabel('editor'), 'Editor');
    assert.strictEqual(D.roleLabel('member'), 'Member');

    // Every rank the app can actually hold has a name of its own.
    const RANKS = ['viewer', 'member', 'editor', 'elder', 'admin', 'super_admin'];
    RANKS.forEach(rank => {
        assert.ok(Object.prototype.hasOwnProperty.call(D.ROLE_LABELS, rank),
            rank + ' falls through to the default label');
    });

    // And both drawers read it from here rather than keeping their own.
    const data = fs.readFileSync(path.join(PUBLIC, 'mobile', 'data.js'), 'utf8');
    assert.ok(/Destinations\.accountLabel\(/.test(data), 'the app keeps its own label map');
    assert.ok(!/var ROLE_LABELS = \{/.test(data), 'the old label map is still in data.js');
});

test('a gated destination is hidden until we know who is looking', () => {
    // Fails closed. Offering the Shepherd Dashboard to somebody who will be
    // refused on arrival is worse than not offering it.
    const D = require('../public/mobile/destinations.js');
    const shepherd = D.DESTINATIONS.find(d => d.route === 'shepherd');

    assert.strictEqual(D.canSee(shepherd, null), false);
    assert.strictEqual(D.canSee(shepherd, 'editor'), false);
    assert.strictEqual(D.canSee(shepherd, 'elder'), true);
    assert.strictEqual(D.canSee(shepherd, { permissionLevel: 'elder' }), false);
    // Ungated entries are for everyone, signed in or not.
    assert.strictEqual(D.canSee(D.DESTINATIONS.find(d => d.route === 'events'), null), true);
});

test('a destination goes to the same place from either drawer', () => {
    // The shell's drawer sits on a desktop page, so it cannot use the app's
    // in-memory routing. Every entry still has to resolve to a real URL.
    const D = require('../public/mobile/destinations.js');
    assert.strictEqual(D.routeHref('events'), 'calendar.html?shell=mobile',
        'the Calendar entry does not open the Calendar');
    assert.strictEqual(D.routeHref('people'), 'mobile.html#/people');
    D.DESTINATIONS.forEach(d => {
        const href = D.routeHref(d.route);
        assert.ok(href && !/undefined/.test(href), d.route + ' resolves to ' + href);
    });
});

test('both Calendar pages say when nobody is signed in', () => {
    ['calendar', 'calendar-event'].forEach(page => {
        const html = readPage(page + '.html');
        assert.ok(/x-show="signedOut"/.test(html), page + ' never says you are signed out');
        assert.ok(/:href="signInHref"/.test(html), page + ' says so but offers no way in');
    });

    // And it is a fact about the viewer, not about the month: an editor with
    // nothing on in August must never see it.
    const cal = loadComponent('calendar.js', 'calendarPage');
    cal.loading = false;
    cal.rank = null;
    assert.strictEqual(cal.signedOut, true);
    cal.rank = 'viewer';
    assert.strictEqual(cal.signedOut, false, 'a signed-in viewer is told they are signed out');
    cal.rank = null;
    cal.loading = true;
    assert.strictEqual(cal.signedOut, false, 'the notice flashes before auth has answered');

    const ev = loadComponent('calendar-event.js', 'eventDetailPage');
    ev.loading = false;
    ev.rank = null;
    assert.strictEqual(ev.signedOut, true);
    ev.rank = 'member';
    assert.strictEqual(ev.signedOut, false);
});

test('a Sunday is the one Event a stranger always sees, so it cannot stand for the rest', () => {
    // This is what made the bug read as "my recurring event did not save": the
    // series query filters by visibility rung, and the Sunday Service is added
    // by an explicit fetch outside it. Pin the asymmetry so nobody "tidies" the
    // fetch away, or widens it into a hole.
    const store = fs.readFileSync(path.join(PUBLIC, 'events-store.js'), 'utf8');
    const fn = store.slice(store.indexOf('async function loadVisibleSeries'),
        store.indexOf('async function attachRosters'));

    assert.ok(/where\('visibility', 'in', q\.rungs\)/.test(fn),
        'series are no longer filtered by what the viewer may see');
    assert.ok(/doc\(Core\.SUNDAY_SERVICE_ID\)/.test(fn),
        'the Sunday Service is no longer fetched by id, so a public reader loses it');
    assert.ok(!/doc\((?!Core\.SUNDAY_SERVICE_ID)/.test(fn),
        'something other than the Sunday Service is being fetched around the visibility filter');
});

// ── The Event on a phone ──────────────────────────────────────────────────────

test('a member gets the roster, not the editor\'s Role cards', () => {
    // A member used to get numbered places, empty-slot rows and per-person state
    // controls they cannot use — AND the flat list, so the same people were named
    // twice on one screen. Administering is the editor's job; a member is
    // answering "who else is coming".
    const html = readPage('calendar-event.html');

    const roles = html.indexOf('<!-- ── Roles ──');
    assert.ok(roles !== -1, 'the Roles section moved');
    const gate = html.slice(roles, html.indexOf('>', html.indexOf('<section', roles)));
    assert.ok(/x-show="isEditor"/.test(gate) && !/canSeeRoster/.test(gate),
        'a member is still shown the editor\'s Role cards');

    // And the list they DO get is named once.
    assert.strictEqual(html.split(">Who's serving<").length - 1, 1,
        'the roster is drawn twice, or its heading moved');
});

test('a slot row is survivable on a 390px screen', () => {
    // Number, requirement, avatar, name, state and four buttons is eight things.
    // 390px holds about half, and the rest wrap into a shape nobody designed.
    //
    // The markup and the rules are in different files now — the panel is shared
    // with the service page — so they are read together and checked as one.
    const html = readPage('calendar-event.html') +
        fs.readFileSync(path.join(PUBLIC, 'roles-panel.css'), 'utf8');

    [
        ['cal-slot-index', 'the place number'],
        ['cal-slot-avatar', 'the avatar'],
        ['cal-role-glyph', 'the badge glyph'],
        ['cal-role-everydate', 'the per-card way through to the Event'],
        ['cal-when-icon', 'the date/time/place glyphs'],
    ].forEach(([hook, what]) => {
        assert.ok(html.indexOf('class="' + hook) !== -1 || html.indexOf(' ' + hook + ' ') !== -1,
            'nothing carries ' + hook + ', so ' + what + ' cannot stand down on a phone');
        assert.ok(new RegExp('html\\.shell-mobile[^{]*\\.' + hook).test(html),
            hook + ' is on an element but no phone rule ever hides it');
    });

    // The controls drop to a line of their own rather than squeezing the name.
    assert.ok(/html\.shell-mobile \.cal-slot-row \{[^}]*flex-wrap: wrap/.test(html),
        'a slot row cannot wrap, so its controls squeeze the name off the screen');
});

test('every phone rule on the Event page has something to style', () => {
    // The general form of the bug this page keeps hitting: a rule for a class
    // nothing carries is styling for an element that does not exist.
    const html = readPage('calendar-event.html');
    // The panel's rules live in roles-panel.css now, because the service page
    // needs them too — so both sources are checked against the same markup.
    const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>')) +
        fs.readFileSync(path.join(PUBLIC, 'roles-panel.css'), 'utf8');
    const body = html.slice(html.indexOf('</style>'));

    const hooks = new Set();
    const re = /html\.shell-mobile\s+\.([\w-]+)/g;
    let m;
    while ((m = re.exec(style))) hooks.add(m[1]);
    assert.ok(hooks.size, 'the phone rules moved out of this page');

    hooks.forEach(hook => {
        assert.ok(new RegExp('class="[^"]*\\b' + hook + '\\b').test(body),
            'no element carries ' + hook + ', so that phone rule can never fire');
    });
});

test('a phone card names a Sunday once', () => {
    // The name directly above the marker already says "Sunday Service". A card
    // that says the same thing twice reads as a bug, because it is one.
    const html = readPage('calendar.html');
    assert.ok(!/Sunday service\s*\n?\s*<\/div>/i.test(html),
        'the phone card repeats the event name back at itself');
});

test('a deployed page is never left running against yesterday\'s script', () => {
    // Nothing here is content-hashed — calendar.js is always calendar.js — and
    // Firebase caches everything for an hour by default. So for an hour after a
    // deploy a browser can run the NEW page against the OLD script. Alpine
    // swallows a binding to a member the old script never had, so the symptom is
    // a blank screen rather than an error: this cost an hour to find once.
    const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'firebase.json'), 'utf8'));
    // `hosting` became a LIST when the MCP server got its own site (MS-262).
    // These pages are the church website's, so find that site by name — not
    // by position, which a third site could quietly change.
    const site = (config.hosting || []).find(h => h.target === 'church');
    assert.ok(site, 'the church website is no longer the "church" hosting ' +
        'target this cache rule was written for');
    const headers = site.headers || [];

    const code = headers.find(h => /html\|js\|css|js\|css/.test(h.source || ''));
    assert.ok(code, 'nothing tells hosting to revalidate the pages and scripts');

    const cacheControl = (code.headers || []).find(h => h.key === 'Cache-Control');
    assert.ok(cacheControl && /no-cache|no-store|max-age=0/.test(cacheControl.value),
        'the pages and scripts are still cached without revalidating');
});

test('the shell tells the page how far under the notch it is', () => {
    // Without `viewport-fit=cover` every env(safe-area-inset-*) reads 0, so the
    // shell's own header pads itself by nothing and lands under the dynamic
    // island. Seven pages had forgotten the meta, mobile-shell.css had two
    // safe-area rules that could never fire, and the symptom reads as "the
    // header is too thin" rather than as a missing inset. So the shell sets it.
    const shell = fs.readFileSync(path.join(PUBLIC, 'mobile-shell.js'), 'utf8');
    assert.ok(/viewport-fit=cover/.test(shell),
        'the shell never asks iOS for the safe-area insets it styles against');
    assert.ok(shell.indexOf('viewport-fit') < shell.indexOf('classList.add("shell-mobile")')
        || /classList\.add\("shell-mobile"\)[\s\S]*viewport-fit/.test(shell),
        'the viewport is set after the page has already painted');
});

test('nothing styles a safe-area inset the shell cannot report', () => {
    // The general form: any file leaning on env(safe-area-inset-*) is relying on
    // the shell having asked for it.
    const css = fs.readFileSync(path.join(PUBLIC, 'mobile-shell.css'), 'utf8');
    const shell = fs.readFileSync(path.join(PUBLIC, 'mobile-shell.js'), 'utf8');
    if (!/env\(safe-area-inset/.test(css)) return;
    assert.ok(/viewport-fit=cover/.test(shell),
        'mobile-shell.css pads by safe-area insets that always read 0');
});

// ── A one-off job's own fairness settings (MS-171) ───────────────────────────
//
// A one-off Role is meant to be CHEAP — a label and some people — so these sit
// behind a disclosure. But they have to exist: without them the person who
// unlocks the hall every week reads as doing free work and quietly absorbs
// three more jobs the same morning.

test('a one-off job carries the fairness fields, not just its label', () => {
    // The projection used to drop them, which would have made the toggle below
    // silently do nothing once it existed.
    const page = eventPageWithRole();
    page.occurrence.oneOffRoles = [
        { id: 'o1', label: 'Unlock the hall', intensity: 0.5, allowsAnotherRole: true },
    ];
    const job = page.oneOffRoles[0];

    assert.strictEqual(job.intensity, 0.5);
    assert.strictEqual(job.allowsAnotherRole, true);
});

test('a one-off job nobody has configured owes a week and uses up the morning', () => {
    const job = eventPageWithRole().oneOffRoles[0];
    assert.strictEqual(job.intensity, 1);
    assert.strictEqual(job.allowsAnotherRole, false);
});

test('the options are collapsed until asked for, one job at a time', () => {
    const page = eventPageWithRole();
    assert.strictEqual(page.oneOffOptionsFor, null, 'adding a job stays a sentence and a return key');

    page.toggleOneOffOptions('o1');
    assert.strictEqual(page.oneOffOptionsFor, 'o1');

    page.toggleOneOffOptions('o1');
    assert.strictEqual(page.oneOffOptionsFor, null);
});

test('setting a one-off intensity persists it on the Event', async () => {
    const page = eventPageWithRole();
    await page.setOneOffIntensity('o1', '2.5');

    assert.strictEqual(page.occurrence.oneOffRoles[0].intensity, 2.5);
    assert.strictEqual(page.saved, 1);
});

test('a one-off intensity of 0 is kept — some jobs really are free', async () => {
    const page = eventPageWithRole();
    await page.setOneOffIntensity('o1', '0');
    assert.strictEqual(page.occurrence.oneOffRoles[0].intensity, 0);
});

test('a negative one-off intensity is refused and nothing is written', async () => {
    const page = eventPageWithRole();
    await page.setOneOffIntensity('o1', '-2');

    assert.strictEqual(page.occurrence.oneOffRoles[0].intensity, undefined);
    assert.strictEqual(page.saved, 0);
    assert.match(page.error, /zero or more/i);
});

test('the exclusivity toggle persists on the job it belongs to', async () => {
    const page = eventPageWithRole();
    page.occurrence.oneOffRoles = [{ id: 'o1', label: 'Unlock' }, { id: 'o2', label: 'Lock up' }];

    await page.setOneOffExclusive('o2', true);

    assert.strictEqual(page.occurrence.oneOffRoles[1].allowsAnotherRole, true);
    assert.strictEqual(page.occurrence.oneOffRoles[0].allowsAnotherRole, undefined,
        'the other job is left alone');
});

test('a one-off job with no options set still reads as exclusive to the picker', () => {
    // Absent means exclusive everywhere, so a job created before the toggle
    // existed behaves like every other Role rather than quietly permitting a
    // second one.
    const RolesCore = require('../public/roles-core.js');
    const page = eventPageWithRole();
    assert.strictEqual(RolesCore.allowsAnotherRole(page.oneOffRoles[0]), false);
});

// ── Auto-assign (MS-18) ───────────────────────────────────────────────────────

test('Auto-assign is offered beside a chosen event, to editors, and not on a phone', () => {
    // It MOVED. Auto-assign drafts a run of dates for ONE series, and the
    // Calendar could not know which — so it opened on whichever sorted first
    // alphabetically and made the editor pick again from a dropdown. It now sits
    // on Recurring Events, where a series is already the thing being looked at.
    const calendar = readPage('calendar.html');
    assert.doesNotMatch(calendar, /href="auto-assign\.html"/,
        'the Calendar still offers a door that cannot know which event it opens');

    const html = readPage('recurring-events.html');
    const link = html.match(/<a[^>]*:href="draftHref"[\s\S]*?<\/a>/);

    assert.ok(link, 'Recurring Events does not offer Auto-assign at all');
    // The pane is shared with a member now (MS-287 gave a member a Dates tab
    // and a read-only Event tab in the same pane an editor uses), so the
    // isEditor promise the Calendar makes with `x-show="canCreate"` is no
    // longer the whole page's — it is this footer's, stated here so a later
    // refactor that lifts the grid out cannot quietly drop it.
    assert.match(html, /class="m-actionbar re-desktop-only" x-show="editorLanes && hasRoles && tab === 'rota'"/,
        'the drafting footer is offered to people who cannot use it, or off the Rota tab');
    // The room it opens is a wide grid and says so when you arrive. Better not
    // to offer the journey than to end it with a shrug — so the whole action
    // bar stands down on a phone, and the door goes with it (MS-229).
    const bar = html.match(/<div class="m-actionbar re-desktop-only"[\s\S]*?\n                    <\/div>/);
    assert.ok(bar, 'the drafting footer is not the desktop-only bar');
    assert.ok(bar[0].indexOf(link[0]) !== -1,
        'a phone is offered a page it will be refused');
});

// ── One door, and the choice is made on the other side ──────────────────────

test('one button opens the setup step, where drafting or by hand is chosen', () => {
    // There used to be two — "By hand" and "Auto-assign" — side by side, on
    // every tab. The choice between them is made on the draft room's setup
    // step now, with the range in front of the editor, so the Rota tab offers
    // a single door that never skips that step.
    const page = loadComponent('recurring-events.js', 'recurringEventsPage');
    page.seriesId = 'sunday_service';
    assert.strictEqual(page.byHandHref, undefined, 'a second door into the draft room is back');
    assert.strictEqual(page.byHandLabel, undefined);

    page.allDates = ['2026-08-09', '2026-08-16', '2026-08-23'];
    page.selected = ['2026-08-09', '2026-08-16'];
    assert.doesNotMatch(page.draftHref, /by=hand/, 'the door skips the setup step');

    const html = readPage('recurring-events.html');
    const doors = html.match(/<a[^>]*:href="(draftHref|byHandHref)"[\s\S]*?<\/a>/g) || [];
    assert.strictEqual(doors.length, 1, 'the draft room has ' + doors.length + ' doors, not one');
    assert.match(doors[0], /draftLabel/, 'the label is written out rather than bound');
    assert.doesNotMatch(html, />\s*Show the rota\s*</, 'the footer still reaches off the Rota tab');

    // Sticky, or it is a footer in name only.
    const css = fs.readFileSync(path.join(__dirname, '..', 'build', 'design-components.mjs'), 'utf8');
    assert.match(css, /\.m-actionbar \{[\s\S]*?position: sticky/,
        'the action bar scrolls away with the grid');
});

test('the phone is told why it cannot draft, rather than given a dead button', () => {
    const html = readPage('recurring-events.html');
    const phone = html.match(/<div class="m-actionbar re-phone-only"[\s\S]*?<\/div>\s*<\/div>/);
    assert.ok(phone, 'a phone gets no action bar at all');
    assert.ok(phone[0].indexOf('draftHref') === -1,
        'a phone is offered a grid it will be refused on arrival');
    assert.match(phone[0].replace(/\s+/g, ' '),
        /Drafting a rota is a wide grid of dates against roles, so it waits for a computer\./);
});

// ⚠ A MISSING CORE FUNCTION IS INVISIBLE UNTIL SOMEBODY OPENS THE PAGE.
// Alpine swallows a getter that throws — the span renders empty and the console
// fills up where nobody is looking. `Core.dayMonth` shipped like that: defined
// in the module, used by the page, and left out of the exported list. So rather
// than trust each getter to have its own test, read every core call the page
// makes and check the other side answers to that name.
test('every core function Auto-assign calls is actually exported', () => {
    const source = fs.readFileSync(path.join(PUBLIC, 'auto-assign.js'), 'utf8');
    const modules = {
        Core: require('../public/events-occurrence-core.js'),
        Store: require('../public/events-store.js'),
        Roles: require('../public/roles-core.js'),
        Events: require('../public/events-core.js'),
        Fairness: require('../public/fairness-core.js'),
        Loop: require('../public/auto-assign-core.js'),
        Grid: require('../public/auto-assign-grid-core.js'),
        Edit: require('../public/auto-assign-edit-core.js'),
        View: require('../public/calendar-view.js'),
        Dates: require('../public/date-utils.js'),
    };

    const missing = [];
    const call = /\b(Core|Store|Roles|Events|Fairness|Loop|Dates)\.([A-Za-z_$][\w$]*)\s*\(/g;
    let m;
    while ((m = call.exec(source)) !== null) {
        if (typeof modules[m[1]][m[2]] !== 'function') missing.push(m[1] + '.' + m[2]);
    }

    assert.deepEqual([...new Set(missing)], [],
        'the page calls something its module does not offer');
});

// ⚠ AN EMPTY STRING DISABLES A BUTTON. Alpine removes a boolean attribute for
// `false`, `null` and `undefined` — and for anything else it SETS it, so
// `:disabled="saving"` against `saving: ''` renders `disabled="disabled"`. The
// control greys out on load and nothing can be pressed, with no error anywhere.
//
// It shipped exactly once, on the Roles Manager's non-servers list. Rather than
// remember it, read every boolean binding on every page and check what backs it.
test('no boolean attribute is bound to a value that is empty-string when idle', () => {
    const BOOLEAN_ATTRS = ['disabled', 'checked', 'readonly', 'required', 'hidden'];
    const wrong = [];

    fs.readdirSync(PUBLIC).filter(f => f.endsWith('.html')).forEach(file => {
        const html = fs.readFileSync(path.join(PUBLIC, file), 'utf8');
        const js = path.join(PUBLIC, file.replace(/\.html$/, '.js'));
        if (!fs.existsSync(js)) return;
        const source = fs.readFileSync(js, 'utf8');

        BOOLEAN_ATTRS.forEach(attr => {
            const bind = new RegExp(':' + attr + '="([A-Za-z_$][\\w$.]*)"', 'g');
            let m;
            while ((m = bind.exec(html)) !== null) {
                const name = m[1].split('.')[0];
                // Declared as an empty string somewhere in the component.
                if (new RegExp('\\b' + name + ":\\s*''").test(source)
                    || new RegExp('\\b' + name + ':\\s*""').test(source)) {
                    wrong.push(file + ' :' + attr + '="' + m[1] + '"');
                }
            }
        });
    });

    assert.deepEqual([...new Set(wrong)], [],
        'bind !!value instead — an empty string sets the attribute rather than clearing it');
});

test('Auto-assign is refused to anyone below editor', () => {
    const page = loadComponent('auto-assign.js', 'autoAssignPage');

    page.loading = false;
    ['viewer', 'member'].forEach(rank => {
        page.rank = rank;
        assert.equal(page.isEditor, false, rank + ' should not be able to draft a roster');
        assert.equal(page.refused, true);
    });
    ['editor', 'admin', 'elder', 'super_admin', 'pastoral_assistant'].forEach(rank => {
        page.rank = rank;
        page.account = null;
        assert.equal(page.isEditor, true, rank + ' should be able to draft a roster');
        assert.equal(page.refused, false);
    });
    page.rank = 'viewer';
    page.account = { permissionLevel: 'editor', role: 'editor', pastoralAssistant: true };
    assert.equal(page.isEditor, false, 'a stored ladder does not open auto-assign');

    page.rank = null;
    assert.equal(page.signedOut, true);
    assert.equal(page.refused, false, 'signed out and refused are different sentences');
});

test('a cached ladder string is not the door on auto-assign, cover, or commitments', async () => {
    const Levels = require('../public/account-levels-core.js');
    /** @param {string} uid */
    function signedIn(uid) {
        return {
            /** @param {(user: object) => void} cb */
            onAuthStateChanged(cb) { cb({ uid }); },
        };
    }
    const pages = [
        ['auto-assign.js', 'autoAssignPage'],
        ['cover.js', 'coverPage'],
        ['commitments.js', 'commitmentsPage'],
    ];
    for (const [file, name] of pages) {
        let fetched = false;
        const page = loadComponent(file, name, {
            MosaicLocalCache: {
                readIdentity() { return { permissionLevel: 'editor', role: 'editor' }; },
                writeIdentity() {},
            },
            auth: signedIn('u1'),
            getUserData: async () => {
                fetched = true;
                return { permissionLevel: 'editor', role: 'editor' };
            },
        });
        const rank = await page.resolveRank();
        assert.equal(fetched, true, file + ' trusted the cached ladder');
        assert.equal(rank, 'viewer', file);
    }

    const editor = Levels.userWriteFromLevel(Levels.BUILTIN_LEVEL_IDS.editor);
    let fetched = false;
    const page = loadComponent('auto-assign.js', 'autoAssignPage', {
        MosaicLocalCache: {
            readIdentity() {
                return {
                    permissionLevel: 'member',
                    accountLevelId: editor.accountLevelId,
                    permissions: editor.permissions,
                };
            },
            writeIdentity() {},
        },
        auth: signedIn('u1'),
        getUserData: async () => { fetched = true; return {}; },
    });
    const rank = await page.resolveRank();
    assert.equal(fetched, false, 'a cached account was ignored');
    assert.equal(rank, 'editor');
    assert.equal(page.isEditor, true);
});

test('the three choices about existing people default to keeping them', () => {
    const Loop = require('../public/auto-assign-core.js');
    const page = loadComponent('auto-assign.js', 'autoAssignPage');

    assert.equal(page.choice, Loop.CHOICES.KEEP,
        'an assignment exists because a person put it there; losing one is the ' +
        'failure you do not notice');
    assert.deepEqual(
        page.choices.map(c => c.id),
        [Loop.CHOICES.KEEP, Loop.CHOICES.REPLACE, Loop.CHOICES.LEAVE_OUT]
    );
    // Every option is safer than it sounds, and all three need saying so.
    assert.match(page.choiceFootnote, /already said yes/);
    assert.match(page.choiceFootnote, /said no/);
});

test('the notice about existing people is hidden when there are none', () => {
    const page = loadComponent('auto-assign.js', 'autoAssignPage');

    assert.equal(page.hasOccupied, false);
    page.occupied = ['2026-10-04', '2026-10-11'];
    assert.equal(page.hasOccupied, true);
    assert.match(page.occupiedLine, /^2 of these/);
    page.occupied = ['2026-10-04'];
    assert.match(page.occupiedLine, /^One of these/);
});

test('a range of any length can be drafted — there is no cap', () => {
    const page = loadComponent('auto-assign.js', 'autoAssignPage');
    const Store = require('../public/events-store.js');

    page.series = [{ id: 'sunday_service', name: 'Sunday Service', roleSlugs: [] }];
    page.seriesId = 'sunday_service';
    page.fromDate = '2026-10-04';
    page.toDate = '2027-10-03';        // a whole year, far past the 12-week window

    assert.ok(page.resolvedDates.length > 12);
    assert.equal(page.canDraft, true,
        'a draft that far out is a sketch, and re-drafting nearer the time is the answer');
    assert.equal(Store.SUNDAY_RULE, page.rule, 'the Sunday Service uses its implied rule');
});

// The empty branches of this line return before ever touching a date, so a
// test that only checks those proves the page renders when it has nothing to
// say — and nothing at all about the case the editor actually sees.
test('the resolved range names its first and last date', () => {
    const page = loadComponent('auto-assign.js', 'autoAssignPage');

    page.series = [{ id: 'sunday_service', name: 'Sunday Service', roleSlugs: [] }];
    page.seriesId = 'sunday_service';
    page.fromDate = '2026-10-04';
    page.toDate = '2026-10-25';

    assert.equal(page.resolvedLine, '4 Sundays, 4 October – 25 October');
    assert.equal(page.pretty('2026-10-04'), '4 October');

    page.toDate = '2026-10-04';
    assert.equal(page.resolvedLine, '1 Sunday, 4 October – 4 October');
});

test('nothing can be drafted when the range resolves to no dates', () => {
    const page = loadComponent('auto-assign.js', 'autoAssignPage');

    page.series = [{ id: 'sunday_service', name: 'Sunday Service', roleSlugs: [] }];
    page.seriesId = 'sunday_service';
    page.fromDate = '2026-10-05';      // a Monday
    page.toDate = '2026-10-09';        // to the Friday — no Sunday in between

    assert.deepEqual(page.resolvedDates, []);
    assert.equal(page.canDraft, false);
    assert.match(page.resolvedLine, /No dates/);
});

test('a preset is counted in occurrences, not in weeks', () => {
    const page = loadComponent('auto-assign.js', 'autoAssignPage');

    page.series = [{ id: 'sunday_service', name: 'Sunday Service', roleSlugs: [] }];
    page.seriesId = 'sunday_service';
    page.fromDate = '2026-10-04';
    page.applyPreset(8);

    assert.equal(page.resolvedDates.length, 8,
        'a fortnightly Event\'s twelve is six months of calendar — the number ' +
        'that means anything is its own');
});

// A managed Role launches cold. If a first draft refused to run until somebody
// had already served, no Role could ever have a first draft — the history the
// solve wants is written BY drafting, so the empty case has to go through.
function pageWithHistoryRead(read) {
    const calls = [];
    const query = {
        where(field, op, value) { calls.push([field, op, value]); return query; },
        orderBy(field, dir) { calls.push(['orderBy', field, dir]); return query; },
        get: read,
    };
    const page = loadComponent('auto-assign.js', 'autoAssignPage', {
        db: { collectionGroup: () => query },
    });
    page.series = [{ id: 'sunday_service', name: 'Sunday Service', roleSlugs: [] }];
    page.seriesId = 'sunday_service';
    page.fromDate = '2026-10-04';
    page.toDate = '2026-11-01';
    return { page, calls };
}

test('a first draft with no serve history starts everybody level', async () => {
    const { page } = pageWithHistoryRead(async () => ({ docs: [] }));

    await page.loadHistory(page.resolvedDates);

    assert.deepEqual(page.history, [], 'nobody has served, and that is not an error');
    assert.match(page.notice, /everybody starts level/,
        'the editor should know the draft is even because it is blind, not because it is clever');
    assert.equal(page.error, '', 'a cold start must never block the draft');
});

test('a serve history that cannot be read still lets the draft through', async () => {
    const { page } = pageWithHistoryRead(async () => { throw new Error('missing index'); });

    await assert.doesNotReject(() => page.loadHistory(page.resolvedDates),
        'a roster the editor can fix beats no roster at all');
    assert.deepEqual(page.history, []);
    assert.match(page.notice, /could not be read/);
    assert.match(page.notice, /check the names/, 'say what it cannot know, not just that it failed');
});

test('the serve history is asked for in the order its index is built in', async () => {
    const { page, calls } = pageWithHistoryRead(async () => ({ docs: [] }));

    await page.loadHistory(page.resolvedDates);

    // An inequality with no stated order implies ASCENDING, and the deployed
    // index is (seriesId ASC, serviceDate DESC) — so leaving the order unsaid
    // fails EVERY read, and the failure looks exactly like an empty church.
    assert.deepEqual(calls[calls.length - 1], ['orderBy', 'serviceDate', 'desc']);
    assert.ok(calls.some(c => c[0] === 'seriesId' && c[2] === 'sunday_service'));
});

// A page wired for the grid: one Role with two places, across four Sundays.
function draftedPage(overrides, sandbox) {
    // ⚠ `db` is closed over by the component, so a fake has to go in through
    // the SANDBOX. Setting it on the returned page object looks right and does
    // nothing at all.
    const page = loadComponent('auto-assign.js', 'autoAssignPage', sandbox);
    page.series = [{ id: 'sunday_service', name: 'Sunday Service', roleSlugs: ['coffee'] }];
    page.seriesId = 'sunday_service';
    page.fromDate = '2026-10-04';
    page.toDate = '2026-10-25';
    page.roleDefinitions = [{
        slug: 'coffee', name: 'Coffee', intensity: 1,
        slots: [{ id: 's1' }, { id: 's2' }],
    }];
    page.people = [
        { id: 'p1', name: 'Alice Brown', sex: 'female' },
        { id: 'p2', name: 'Bob Carter', sex: 'male' },
    ];
    // Every way onto the grid reads who is away first; a page here stands for
    // one that already has. Nobody is away unless a test says so.
    page.awayByDate = {};
    Object.assign(page, overrides || {});
    page.series = page.series.map(s => runBy(s, page.storedRoleDefinitions));
    return page;
}

const drafted = (date, seats, gaps) => ({
    date: date, skipped: false, seats: seats || [], gaps: gaps || [], widened: 0, pool: [],
});

test('the grid turns the draft inside out — Roles down, dates across', () => {
    const page = draftedPage();
    page.draft = {
        dates: [
            drafted('2026-10-04', [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 3 }],
                [{ roleSlug: 'coffee', slotId: 's2', detail: { reason: 'sexUnknown' } }]),
            drafted('2026-10-11'), drafted('2026-10-18'), drafted('2026-10-25'),
        ],
    };
    page.buildGrid();

    assert.equal(page.columns.length, 4);
    assert.deepEqual(page.columns.map(c => c.label),
        ['4 October', '11 October', '18 October', '25 October']);

    const row = page.grid.roleRows[0];
    assert.equal(row.name, 'Coffee');
    assert.equal(row.cells.length, 4);
    assert.deepEqual(row.cells[0].places.map(p => p.filled), [true, false]);
    assert.equal(row.cells[0].places[0].card.name, 'Alice Brown');
    // The words come from the same place the Roles tab gets them.
    assert.match(row.cells[0].places[1].reason, /sex on file/);
});

// ⚠ THE NUMBERS ON A CARD ARE READ AS OF ITS OWN DATE.
//
// Load and recency both move as the loop walks the range — that is the whole
// point of the carry-forward. A single figure for the range would contradict
// the draft describing it: somebody the solver correctly seated on week one
// would show as over budget because of the work week four gave them.
test('a card reads its load and recency as of its own date, not the range', () => {
    const page = draftedPage();
    page.draft = {
        dates: [
            drafted('2026-10-04', [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1' }]),
            drafted('2026-10-11', [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1' }]),
            drafted('2026-10-18', [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1' }]),
            drafted('2026-10-25', [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1' }]),
        ],
    };
    page.buildGrid();

    const cards = page.grid.roleRows[0].cells.map(c => c.places[0].card);
    assert.deepEqual(cards.map(c => c.load), [0, 1, 2, 3],
        'week one saw an empty log; week four saw the three the loop had laid down');
    assert.deepEqual(cards.map(c => c.recencyLabel),
        ['Not this season', 'Last time', 'Last time', 'Last time']);
});

test('a held place still gets its history, though the solve never scored it', () => {
    const page = draftedPage();
    page.history = [
        { personId: 'p1', type: 'coffee', serviceDate: '2026-09-27', seriesId: 'sunday_service' },
    ];
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1', held: true, state: 'confirmed' },
        ])],
    };
    page.buildGrid();

    const card = page.grid.roleRows[0].cells[0].places[0].card;
    assert.equal(card.held, true);
    assert.equal(card.recencyLabel, 'Last time', 'a hand-made pick is not the one card with no history');
    assert.equal(card.load, 1);
});

// On this Event, Coffee is done by women; Bob is a man, so anywhere he sits
// in it breaks a rule.
const coffeeForWomen = () => ({ roleDefinitions: [{
    slug: 'coffee', name: 'Coffee', intensity: 1,
    slots: [{ id: 's1' }, { id: 's2' }],
    restrictions: [{ kind: 'anyOf', scope: 'person', options: [{ conditions: [{ kind: 'sex', sex: 'female' }] }] }],
}] });

test('a drafted roster that breaks a rule says so, same as a hand-made one', () => {
    const page = draftedPage(coffeeForWomen());
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's2', personId: 'p2', recency: 4 },
        ])],
    };
    page.buildGrid();

    const card = page.grid.roleRows[0].cells[0].places[1].card;
    assert.equal(card.name, 'Bob Carter');
    assert.match(card.warning, /needs a woman/, 'ADR-0021 — eligibility advises, and has to say what it advises');
    assert.equal(page.columns[0].problems, 1);
});

// Same class of bug as the card above, on the other path: an unfillable place
// names the sex its rule asked for, which RolesCore puts on the reason.
test('an unfillable place names the sex it actually asked for', () => {
    const page = draftedPage();
    page.draft = {
        dates: [drafted('2026-10-04', [], [
            { roleSlug: 'coffee', slotId: 's2', detail: { reason: 'sexMismatch', wantsSex: 'female' } },
        ])],
    };
    page.buildGrid();

    assert.match(page.grid.roleRows[0].cells[0].places[1].reason, /needs a woman/);
});

// ── Dragging people about (MS-180) ──────────────────────────────────────────

test('dropping somebody on an occupied place sends the occupant to the rail', () => {
    const page = draftedPage();
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 },
        ])],
    };
    page.buildGrid();

    page.startDrag(null, 'p2', null, 'directory');
    page.dropOn('2026-10-04', { roleSlug: 'coffee', slotId: 's1' });

    assert.equal(page.grid.roleRows[0].cells[0].places[0].card.name, 'Bob Carter');
    assert.deepEqual(page.displacedCards.map(d => d.name), ['Alice Brown']);
    assert.equal(page.displacedCards[0].dateLabel, '4 October');
    assert.equal(page.dragging, null, 'the hand is empty once the card lands');
});

test('placing somebody from the rail takes them off it', () => {
    const page = draftedPage();
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 },
        ])],
    };
    page.buildGrid();

    page.startDrag(null, 'p2', null, 'directory');
    page.dropOn('2026-10-04', { roleSlug: 'coffee', slotId: 's1' });
    assert.equal(page.displaced.length, 1);

    // Alice, now waiting, goes into the other place.
    page.startDrag(null, 'p1', { date: '2026-10-04' }, 'rail');
    page.dropOn('2026-10-04', { roleSlug: 'coffee', slotId: 's2' });

    assert.deepEqual(page.displaced, []);
    assert.equal(page.grid.roleRows[0].cells[0].places[1].card.name, 'Alice Brown');
});

test('a card dropped on the rail leaves the rota but not the screen', () => {
    const page = draftedPage();
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 },
        ])],
    };
    page.buildGrid();

    page.startDrag(null, 'p1', { date: '2026-10-04', roleSlug: 'coffee', slotId: 's1' });
    page.dropOnRail();

    assert.equal(page.grid.roleRows[0].cells[0].places[0].filled, false);
    assert.deepEqual(page.displacedCards.map(d => d.name), ['Alice Brown']);
    assert.equal(page.tally.empty, 2);
});

test('a moved card is redrawn with the numbers of where it landed', () => {
    const page = draftedPage();
    page.draft = {
        dates: [
            drafted('2026-10-04', [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1' }]),
            drafted('2026-10-11', []),
        ],
    };
    page.buildGrid();
    assert.equal(page.grid.roleRows[0].cells[1].places[0].filled, false);

    page.startDrag(null, 'p1', { date: '2026-10-04', roleSlug: 'coffee', slotId: 's1' });
    page.dropOn('2026-10-11', { roleSlug: 'coffee', slotId: 's1' });

    assert.equal(page.grid.roleRows[0].cells[0].places[0].filled, false);
    const moved = page.grid.roleRows[0].cells[1].places[0].card;
    assert.equal(moved.name, 'Alice Brown');
    assert.equal(moved.load, 0, 'nothing before the 11th any more — the range was re-read');
});

test('dismissing a displaced person is the one way a name leaves the screen', () => {
    const page = draftedPage();
    page.displaced = [{ personId: 'p1', date: '2026-10-04' }];

    page.dismiss({ personId: 'p1', date: '2026-10-04' });
    assert.deepEqual(page.displaced, []);
});

test('re-drafting clears whoever was waiting — they belong to the old draft', () => {
    const page = draftedPage();
    page.displaced = [{ personId: 'p1', date: '2026-10-04' }];
    page.draft = { dates: [drafted('2026-10-04')] };
    page.buildGrid();

    page.backToSetup();
    assert.equal(page.draft, null);
});

// ── The window that follows the scroll ──────────────────────────────────────

test('the range window is read off the grid, not counted in dates', () => {
    const page = draftedPage();
    page.draft = {
        dates: ['2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25'].map(d => drafted(d)),
    };
    page.buildGrid();

    // Half the range visible, scrolled to the far end.
    page.onGridScroll({ scrollLeft: 400, scrollWidth: 800, clientWidth: 400 });

    assert.equal(page.viewLeft, 0.5);
    assert.equal(page.viewWidth, 0.5);
    assert.equal(page.focused, 2, 'the window is over the second half, so the third date');
});

test('a grid that fits entirely shows a window covering the whole strip', () => {
    const page = draftedPage();
    page.draft = { dates: [drafted('2026-10-04'), drafted('2026-10-11')] };
    page.buildGrid();

    page.onGridScroll({ scrollLeft: 0, scrollWidth: 500, clientWidth: 900 });

    assert.equal(page.viewWidth, 1, 'never wider than the strip, however roomy the screen');
    assert.equal(page.focused, 0);
});

// ── The panel (MS-182) ──────────────────────────────────────────────────────

test('the directory offers everyone assignable, with the grid load reading', () => {
    const page = draftedPage();
    page.draft = { dates: [drafted('2026-10-04')] };
    page.buildGrid();

    assert.equal(page.directory.count, 2);
    assert.deepEqual(page.directory.rows.map(r => r.name), ['Alice Brown', 'Bob Carter']);
    assert.equal(page.directory.rows[0].budget, page.windowSize,
        'the directory must not rank people differently from the grid');

    page.search = 'bob';
    assert.deepEqual(page.directory.rows.map(r => r.name), ['Bob Carter']);
});

test('the directory never offers somebody a tag hides', () => {
    const page = draftedPage({ rank: 'editor' });
    page.people = page.people.concat([
        { id: 'p9', name: 'Hidden Person', tags: ['staff-only'] },
    ]);
    page.hidingTags = ['staff-only'];
    page.draft = { dates: [drafted('2026-10-04')] };
    page.buildGrid();

    assert.equal(page.directory.rows.some(r => r.personId === 'p9'), false);
});

test('clicking a card opens the panel for that person and place', () => {
    const page = draftedPage();
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 },
        ])],
    };
    page.buildGrid();

    const place = page.grid.roleRows[0].cells[0].places[0];
    page.selectPlace('2026-10-04', place);

    assert.equal(page.placement.name, 'Alice Brown');
    assert.equal(page.placement.roleName, 'Coffee');
    assert.equal(page.placement.dateLabel, '4 October');
    assert.equal(page.isSelected('2026-10-04', place), true);

    page.closePanel();
    assert.equal(page.selected, null, 'closing returns the panel to the directory');
});

test('an empty place opens nothing — there is no placement to explain', () => {
    const page = draftedPage();
    page.draft = { dates: [drafted('2026-10-04')] };
    page.buildGrid();

    page.selectPlace('2026-10-04', page.grid.roleRows[0].cells[0].places[0]);
    assert.equal(page.selected, null);
});

test('the panel lists the serves the load is made of, not an invented split', () => {
    const page = draftedPage();
    page.history = [
        { id: 'i1', personId: 'p1', type: 'coffee', serviceDate: '2026-09-27', seeded: true },
        { id: 'i2', personId: 'p1', type: 'coffee', serviceDate: '2026-09-20' },
    ];
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1' },
        ])],
    };
    page.buildGrid();
    page.selectPlace('2026-10-04', page.grid.roleRows[0].cells[0].places[0]);

    assert.deepEqual(page.placement.serves.map(s => s.dateLabel), ['27 September', '20 September']);
    assert.equal(page.placement.load, 2, 'the number is 2 because of these two things');
    assert.deepEqual(page.placement.serves.map(s => s.removable), [true, false],
        'a Sunday that happened is a fact; the seeded one is the editor\'s to take back');
});

test('the panel offers who could take the place instead, and what is wrong with each', () => {
    const page = draftedPage(coffeeForWomen());
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's2', personId: 'p1' },
        ])],
    };
    page.buildGrid();
    // Coffee wants women here; Bob is a man.
    page.selectPlace('2026-10-04', page.grid.roleRows[0].cells[0].places[1]);

    const others = page.placement.replacements;
    assert.deepEqual(others.map(c => c.name), ['Bob Carter']);
    assert.match(others[0].reason, /needs a woman/);
    assert.equal(others.some(c => c.personId === 'p1'), false);
});

// ⚠ A serve is a claim about the PAST, so it writes at once — unlike everything
// else on this screen. A past that only existed if you later accepted a rota
// would be a strange thing indeed.
test('seeding a serve writes immediately, and does not redraw the draft', async () => {
    const written = [];
    const page = draftedPage(null, {
        db: {
            collection: () => ({
                doc: () => ({
                    collection: () => ({
                        add: async data => { written.push(data); return { id: 'new1' }; },
                    }),
                }),
            }),
        },
    });
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1' },
        ])],
    };
    page.buildGrid();
    page.selectPlace('2026-10-04', page.grid.roleRows[0].cells[0].places[0]);

    page.seedRole = 'coffee';
    page.seedDate = '2026-09-27';
    await page.addServe();

    assert.equal(written.length, 1);
    assert.equal(written[0].type, 'coffee');
    assert.equal(written[0].serviceDate, '2026-09-27');
    assert.equal(written[0].seeded, true, 'marked as typed in rather than lived through');
    assert.match(page.seedNote, /not redrawn/,
        'nothing re-solves on its own — re-draft is how the editor acts on it');
});

// The whole reason it records a serve and not a number: fairness has two dials.
test('a seeded serve moves load AND recency, which a typed figure could not', async () => {
    const page = draftedPage(null, {
        db: {
            collection: () => ({
                doc: () => ({ collection: () => ({ add: async () => ({ id: 'new1' }) }) }),
            }),
        },
    });
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1' },
        ])],
    };
    page.buildGrid();
    const before = page.grid.roleRows[0].cells[0].places[0].card;
    assert.equal(before.load, 0);
    assert.equal(before.recencyLabel, 'Not this season');

    page.selectPlace('2026-10-04', page.grid.roleRows[0].cells[0].places[0]);
    page.seedRole = 'coffee';
    page.seedDate = '2026-09-27';
    await page.addServe();

    const after = page.grid.roleRows[0].cells[0].places[0].card;
    assert.equal(after.load, 1, 'the burnout gate moved');
    assert.equal(after.recencyLabel, 'Last time', 'and so did the rotation');
});

test('a serve that will not save says so, and records nothing', async () => {
    const page = draftedPage(null, {
        db: {
            collection: () => ({
                doc: () => ({
                    collection: () => ({ add: async () => { throw new Error('refused'); } }),
                }),
            }),
        },
    });
    page.draft = {
        dates: [drafted('2026-10-04', [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1' }])],
    };
    page.buildGrid();
    page.selectPlace('2026-10-04', page.grid.roleRows[0].cells[0].places[0]);
    page.seedRole = 'coffee';
    page.seedDate = '2026-09-27';
    await page.addServe();

    assert.match(page.seedNote, /could not be saved/);
    assert.deepEqual(page.history, [], 'nothing was recorded, so nothing is claimed');
});

test('only dates before the range are offered to seed — the future is not the past', () => {
    const page = draftedPage();
    page.draft = { dates: [drafted('2026-10-04', [
        { roleSlug: 'coffee', slotId: 's1', personId: 'p1' },
    ])] };
    page.buildGrid();
    page.selectPlace('2026-10-04', page.grid.roleRows[0].cells[0].places[0]);

    assert.ok(page.seedDates.length > 0);
    assert.equal(page.seedDates.every(d => d < '2026-10-04'), true);
});

test('the page no longer promises that nothing is saved, because one thing is', () => {
    const html = readPage('auto-assign.html');
    assert.doesNotMatch(html, /Nothing is saved until you accept/,
        'seeding a serve writes at once, so the blanket promise became a lie');
    assert.match(html, /No rota is saved until you accept it/);
    assert.match(html, /Serve records save straight away/);
});

// ── Starting blank (MS-219) ─────────────────────────────────────────────────

test('the setup step offers both doors, not just the drafted one', () => {
    const html = readPage('auto-assign.html');

    assert.match(html, /@click="runBlank\(\)"/, 'no way to start with an empty grid');
    assert.match(html, /@click="runDraft\(\)"/);
    // Which picture gets drawn FIRST is the whole of the choice, so it has to be
    // made before the room opens — by the time you are looking at the wrong one
    // it has already been drawn.
    assert.ok(html.indexOf('runBlank()') < html.indexOf('runDraft()'),
        'the blank door should read as the quieter alternative, first in the row');
});

test('the header says which grid you are looking at', () => {
    // An editor who asked for an empty grid and got a header saying
    // "Auto-assign" would reasonably wonder what it had assigned.
    const page = draftedPage();
    assert.equal(page.draftTitle, 'Auto-assign');

    page.byHand = true;
    assert.equal(page.draftTitle, 'By hand');

    const html = readPage('auto-assign.html');
    assert.match(html, /x-text="draftTitle"/, 'the header is hard-coded and cannot say');
});

test('re-drafting the whole range stops calling it a grid you filled in', () => {
    const page = draftedPage();
    page.byHand = true;
    page.draft = { dates: [drafted('2026-10-04'), drafted('2026-10-11')] };

    page.redraftAll();

    assert.equal(page.byHand, false, 'every date on it has now been drafted');
    assert.equal(page.draftTitle, 'Auto-assign');
});

test('re-drafting ONE column leaves the grid the editor\'s own', () => {
    // The columns before that one are still their work. Re-drafting from the
    // fifth date is a repair, not a change of authorship.
    const page = draftedPage();
    page.byHand = true;
    page.draft = { dates: [drafted('2026-10-04'), drafted('2026-10-11')] };

    page.redraftFrom(1);

    assert.equal(page.byHand, true);
});

test('a blank grid asked for in the address bar is remembered and picked back up', () => {
    // The stored draft is what survives a closed tab, and a draft resumed under
    // the wrong heading has the editor looking for an assignment nothing made.
    const page = draftedPage();
    page.byHand = true;
    assert.equal(page.savedContext().byHand, true);

    page.byHand = false;
    page.offered = { draft: { dates: [] }, byHand: true };
    page.offerStale = [];
    page.resumeDraft();
    assert.equal(page.byHand, true);

    // A draft saved before MS-219 has no such field, and reads as the ordinary
    // kind — which is what every draft saved before it was.
    page.offered = { draft: { dates: [] } };
    page.offerStale = [];
    page.resumeDraft();
    assert.equal(page.byHand, false);
});

test('the address bar asks for a blank grid, and only in so many words', () => {
    const asked = search => {
        const page = loadComponent('auto-assign.js', 'autoAssignPage', {
            location: { search: search, href: '' },
        });
        page.onRangeSettled = () => {};
        page.series = [{ id: 'sunday_service', name: 'Sunday Service' }];
        page.applyIncoming();
        return page.startByHand;
    };

    assert.equal(asked('?series=sunday_service&by=hand'), true);
    assert.equal(asked('?series=sunday_service'), false, 'the ordinary door');
    assert.equal(asked('?series=sunday_service&by=magic'), false,
        'a hand-typed link should open the ordinary page rather than guess');
});

// ── Staleness and re-draft from here (MS-181) ───────────────────────────────

// Each date was drafted reading the dates before it as history, so editing the
// 4th leaves every later column balanced against a Sunday that no longer
// exists. Nothing re-solves on its own — a table that rearranges itself while
// it is being reviewed cannot be reviewed.
test('editing a date marks the later columns, and changes none of their people', () => {
    const page = draftedPage();
    page.draft = {
        dates: ['2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25'].map((d, i) => drafted(d, [
            { roleSlug: 'coffee', slotId: 's1', personId: i % 2 ? 'p1' : 'p2' },
        ])),
    };
    page.buildGrid();
    const before = page.grid.roleRows[0].cells.map(c => c.places[0].card.name);

    page.startDrag(null, 'p1', null, 'directory');
    page.dropOn('2026-10-04', { roleSlug: 'coffee', slotId: 's1' });

    const after = page.grid.roleRows[0].cells.map(c => c.places[0].card.name);
    assert.deepEqual(after.slice(1), before.slice(1), 'no other date moved a single person');
    assert.equal(page.isStale(0), false, 'the edited date was balanced against what came before it');
    assert.deepEqual([1, 2, 3].map(i => page.isStale(i)), [true, true, true]);
    assert.equal(page.staleCount, 3);
});

test('re-drafting from a date clears the marker and keeps that date as it stands', () => {
    const page = draftedPage();
    page.draft = {
        dates: ['2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25'].map(d => drafted(d, [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p2' },
        ])),
    };
    page.buildGrid();

    page.startDrag(null, 'p1', null, 'directory');
    page.dropOn('2026-10-04', { roleSlug: 'coffee', slotId: 's1' });
    assert.equal(page.staleCount, 3);

    page.redraftFrom(0);

    assert.equal(page.staleCount, 0);
    assert.equal(page.grid.roleRows[0].cells[0].places[0].card.name, 'Alice Brown',
        'the date the editor settled is kept exactly as they left it');
});

test('re-drafting twice with nothing in between gives the same answer', () => {
    const page = draftedPage();
    page.draft = {
        dates: ['2026-10-04', '2026-10-11'].map(d => drafted(d, [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1' },
        ])),
    };
    page.buildGrid();

    page.redraftFrom(0);
    const once = JSON.stringify(page.draft.dates[1].seats);
    page.redraftFrom(0);

    assert.equal(JSON.stringify(page.draft.dates[1].seats), once,
        'a draft that redraws differently on Wednesday than Tuesday cannot be reviewed');
});

test('seeding a serve drifts the whole range, not just what comes after a date', async () => {
    const page = draftedPage(null, {
        db: {
            collection: () => ({
                doc: () => ({ collection: () => ({ add: async () => ({ id: 'new1' }) }) }),
            }),
        },
    });
    page.draft = {
        dates: ['2026-10-04', '2026-10-11'].map(d => drafted(d, [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1' },
        ])),
    };
    page.buildGrid();
    page.selectPlace('2026-10-04', page.grid.roleRows[0].cells[0].places[0]);
    page.seedRole = 'coffee';
    page.seedDate = '2026-09-27';
    await page.addServe();

    assert.equal(page.isStale(0), true, 'a serve is history — every column read it');
    assert.equal(page.staleCount, 2);
});

// ── The bottom bar and accepting (MS-183) ───────────────────────────────────

test('the bar counts problems and can take you to the first one', () => {
    const page = draftedPage(coffeeForWomen());
    page.draft = {
        dates: [
            drafted('2026-10-04'),
            // Bob is a man; Coffee wants women here.
            drafted('2026-10-11', [{ roleSlug: 'coffee', slotId: 's2', personId: 'p2' }]),
        ],
    };
    page.buildGrid();

    assert.equal(page.problemCount, 1);
    assert.equal(page.mustLookFirst, true);
    assert.equal(page.acceptLabel, 'Accept anyway');

    page.goToProblems();

    assert.equal(page.selected.personId, 'p2', 'it opens the explanation, not just the column');
    assert.equal(page.focused, 1);
    assert.equal(page.mustLookFirst, false);
});

test('a clean draft says so, and offers the plain button', () => {
    const page = draftedPage();
    page.draft = { dates: [drafted('2026-10-04')] };
    page.buildGrid();

    assert.equal(page.problemCount, 0);
    assert.equal(page.acceptLabel, 'Accept the roster');
    assert.equal(page.mustLookFirst, false, 'a clean draft should feel clean');
});

// Accepting is always allowed — with empty places, because leaving one for
// nearer the day is a real answer, and with warnings, because the editor is the
// final word (ADR-0021). The bar only makes you LOOK.
test('accepting is allowed with empty places, and writes what it drew', async () => {
    let written = null;
    const page = draftedPage(null, {
        EventsStore: Object.assign({}, require('../public/events-store.js'), {
            acceptDraft: async (db, draft, options) => {
                written = { draft: draft, options: options };
                return { dates: ['2026-10-04'], occurrences: 1, assignments: 1 };
            },
        }),
    });
    page.draft = {
        dates: [drafted('2026-10-04', [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1' }])],
    };
    page.buildGrid();
    assert.equal(page.tally.empty, 1);

    await page.acceptRoster();

    assert.ok(written, 'an empty place is not a reason to refuse');
    assert.deepEqual(written.options.roleSlugs, ['coffee']);
    assert.equal(written.options.seriesId, 'sunday_service');
    assert.deepEqual(page.accepted, { dates: ['2026-10-04'], occurrences: 1, assignments: 1 });
});

test('accepting blind is refused; accepting after looking is not', async () => {
    let calls = 0;
    const page = draftedPage(coffeeForWomen(), {
        EventsStore: Object.assign({}, require('../public/events-store.js'), {
            acceptDraft: async () => { calls++; return { dates: [], occurrences: 0, assignments: 0 }; },
        }),
    });
    page.draft = {
        dates: [drafted('2026-10-04', [{ roleSlug: 'coffee', slotId: 's2', personId: 'p2' }])],
    };
    page.buildGrid();

    await page.acceptRoster();
    assert.equal(calls, 0, 'not a gate on the decision — a gate on making it blind');

    page.goToProblems();
    await page.acceptRoster();
    assert.equal(calls, 1);
});

// ⚠ A long range is written date by date, so a failure part way through HAS
// really written the dates before it. "Nothing was saved" would be a lie the
// editor discovers on the Calendar.
test('a half-written accept says some dates may already have landed', async () => {
    const page = draftedPage(null, {
        EventsStore: Object.assign({}, require('../public/events-store.js'), {
            acceptDraft: async () => { throw new Error('network'); },
        }),
    });
    page.draft = { dates: [drafted('2026-10-04')] };
    page.buildGrid();

    await page.acceptRoster();

    assert.match(page.acceptError, /may already/);
    assert.equal(page.accepted, null);
});

test('the draft owns the one-off jobs on its dates too', () => {
    const page = draftedPage();
    page.occurrences = {
        '2026-10-11': { date: '2026-10-11', oneOffRoles: [{ id: 'j1', label: 'Move the piano' }] },
    };

    assert.deepEqual(page.ownedSlugs, ['coffee', 'j1'],
        'without it the accept keeps the old one-off row and adds the drafted one beside it');
});

// ── Kept in the browser (MS-184) ────────────────────────────────────────────

function withStorage(overrides) {
    const box = {};
    const storage = {
        setItem(k, v) { box[k] = v; },
        getItem(k) { return box[k] === undefined ? null : box[k]; },
        removeItem(k) { delete box[k]; },
    };
    const page = draftedPage(overrides, { localStorage: storage });
    return { page, box, storage };
}

test('a draft is written to the browser as it is edited', () => {
    const { page, box } = withStorage();
    page.draft = {
        dates: [drafted('2026-10-04', [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1' }])],
    };
    page.buildGrid();

    page.startDrag(null, 'p2', null, 'directory');
    page.dropOn('2026-10-04', { roleSlug: 'coffee', slotId: 's2' });

    const stored = JSON.parse(box[page.savedKey]);
    assert.equal(stored.draft.dates[0].seats.length, 2,
        'half an hour of dragging must not die with a stray click');
});

test('a stored draft that still matches can be picked back up', () => {
    const { page, box } = withStorage();
    page.draft = {
        dates: [drafted('2026-10-04', [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1' }])],
    };
    page.buildGrid();
    page.remember();

    page.offered = JSON.parse(box[page.savedKey]);
    page.offerStale = [];
    page.resumeDraft();

    assert.equal(page.view, 'draft');
    assert.equal(page.grid.roleRows[0].cells[0].places[0].card.name, 'Alice Brown');
    assert.equal(page.offered, null);
});

test('a stored draft naming somebody who has left is not picked back up', () => {
    const { page, box } = withStorage();
    page.draft = {
        dates: [drafted('2026-10-04', [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1' }])],
    };
    page.buildGrid();
    page.remember();

    const stored = JSON.parse(box[page.savedKey]);
    page.people = [{ id: 'p2', name: 'Bob Carter', sex: 'male' }];
    page.offered = stored;
    page.offerStale = require('../public/auto-assign-saved-core.js')
        .staleReasons(stored, page.savedContext());
    assert.equal(page.offerStale.length, 1);

    page.resumeDraft();
    assert.equal(page.view, 'setup', 'better a fresh draft than a picture of a church that has moved on');
});

test('accepting and discarding both clear what is stored', async () => {
    const { page, box } = withStorage({});
    page.draft = { dates: [drafted('2026-10-04')] };
    page.buildGrid();
    page.remember();
    assert.ok(box[page.savedKey]);

    page.discard();
    assert.equal(box[page.savedKey], undefined);
    assert.equal(page.view, 'setup');
});

test('a browser that refuses to remember does not break the page', () => {
    const page = draftedPage(null, {
        localStorage: {
            setItem() { throw new Error('quota'); },
            getItem() { throw new Error('denied'); },
            removeItem() { throw new Error('denied'); },
        },
    });
    page.draft = { dates: [drafted('2026-10-04')] };
    page.buildGrid();

    assert.doesNotThrow(() => page.remember());
    assert.doesNotThrow(() => page.forgetDraft());
});

// ⚠ The grid is the page. A sticky header inside a scrolling BODY still walks
// up and off, taking the range strip with it — and the strip is only worth
// having if it stays put while you read the columns.
test('the page is pinned to the viewport and the grid scrolls inside it', () => {
    const html = readPage('auto-assign.html');

    assert.match(html, /\.aa-page \{[^}]*overflow: hidden/,
        'the body must not be what scrolls');
    assert.match(html, /\.aa-desk \{ display: none/);
    assert.match(html, /\.aa-desk \{ display: flex/,
        'written as block this rule beats Tailwind and cancels the whole flex column');
    assert.match(html, /x-ref="scroller"[\s\S]{0,200}?@scroll="onGridScroll/,
        'the grid is the scrolling container');
});

test('the draft draws one header, not a second one under the first', () => {
    const html = readPage('auto-assign.html');
    const headers = html.match(/<header[\s>]/g) || [];

    assert.equal(headers.length, 1, 'two bars saying the same kind of thing cost 74px of grid');
    assert.match(html, /<header[\s\S]*?auth-container[\s\S]*?<\/header>/);
    // The event and the dates still name the draft. They live on the range
    // strip, not under the title — a second line made this bar a different
    // height from every other header.
    assert.doesNotMatch(html, /<header[\s\S]*?draftSubtitle[\s\S]*?<\/header>/);
    assert.match(html, /x-text="draftSubtitle"/);
});

// ── The strip is the horizontal scrollbar (thumb behaviour) ─────────────────

function scrubbablePage() {
    const page = draftedPage();
    page.draft = {
        dates: ['2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25'].map(d => drafted(d)),
    };
    page.buildGrid();
    // A grid twice the width of its window: half visible, scrolled to the start.
    const scroller = { scrollLeft: 0, scrollWidth: 1000, clientWidth: 500 };
    page.$refs = { scroller: scroller };
    page.onGridScroll(scroller);
    return { page, scroller };
}

const strip = { getBoundingClientRect: () => ({ left: 0, width: 100 }) };

// ⚠ GRABBED WHERE YOU GRABBED IT. Centring the thumb on the pointer instead
// makes the grid lurch sideways the moment you take hold — the difference
// between dragging a scrollbar and being thrown by one.
test('taking hold of the window does not move it', () => {
    const { page, scroller } = scrubbablePage();
    assert.equal(page.viewWidth, 0.5);

    // Press near the right-hand end of the thumb, which spans 0–50%.
    page.startScrub({ clientX: 40 }, strip);

    assert.equal(scroller.scrollLeft, 0, 'it went nowhere until the pointer did');
    assert.equal(page.grabbedAt, 0.4);
});

test('dragging the window moves the grid one-to-one with the pointer', () => {
    const { page, scroller } = scrubbablePage();

    page.startScrub({ clientX: 10 }, strip);   // grabbed 10% into the thumb
    page.moveScrub({ clientX: 30 }, strip);    // pointer moves 20% along

    assert.ok(Math.abs(scroller.scrollLeft - 200) < 0.001,
        'the thumb starts where the pointer put it: 20% of 1000');
});

test('a press on the empty track jumps, the way a scrollbar track does', () => {
    const { page, scroller } = scrubbablePage();

    // 60% along is past the thumb, which ends at 50%.
    page.startScrub({ clientX: 60 }, strip);

    assert.equal(page.grabbedAt, 0.25, 'centred, because there was no thumb to grab');
    assert.ok(Math.abs(scroller.scrollLeft - 350) < 0.001, 'the window lands under the pointer');
});

test('the window never runs off either end', () => {
    const { page, scroller } = scrubbablePage();

    page.startScrub({ clientX: 25 }, strip);
    page.moveScrub({ clientX: -200 }, strip);
    assert.equal(scroller.scrollLeft, 0);

    page.moveScrub({ clientX: 500 }, strip);
    assert.equal(scroller.scrollLeft, 500, 'the far end is scrollWidth minus one window');
});

test('a grid that fits entirely cannot be dragged, and does not offer to be', () => {
    const page = draftedPage();
    page.draft = { dates: [drafted('2026-10-04')] };
    page.buildGrid();
    const scroller = { scrollLeft: 0, scrollWidth: 500, clientWidth: 900 };
    page.$refs = { scroller: scroller };
    page.onGridScroll(scroller);

    assert.equal(page.canScrub, false, 'a grab cursor over a dead control is a small lie');
    page.startScrub({ clientX: 50 }, strip);
    assert.equal(page.scrubbing, false);
    assert.equal(scroller.scrollLeft, 0);
});

test('moving the pointer without having grabbed anything scrolls nothing', () => {
    const { page, scroller } = scrubbablePage();

    page.moveScrub({ clientX: 90 }, strip);
    assert.equal(scroller.scrollLeft, 0);
});

test('the grid hides its own horizontal bar but keeps the vertical one', () => {
    const html = readPage('auto-assign.html');

    assert.match(html, /\.aa-scroll-clip \{ overflow: hidden/);
    assert.match(html, /\.aa-scroller \{ height: calc\(100% \+ 18px\)/,
        'the bar is pushed out of sight, not switched off');
    // Clipped, never switched off: the trackpad and shift-wheel still scroll
    // the grid sideways, and the strip just shows where that got you.
    assert.doesNotMatch(html, /\.aa-scroller \{[^}]*overflow-x:\s*hidden/);
});

// ── What the editor knows and the church has not recorded ───────────────────

function placedPage(seats) {
    const page = draftedPage();
    page.draft = {
        dates: ['2026-10-04', '2026-10-11'].map(d => drafted(d, (seats || {})[d] || [])),
    };
    page.buildGrid();
    page.selectPlace('2026-10-04', page.grid.roleRows[0].cells[0].places[0]);
    return page;
}

const ON = (page, date) => {
    const day = page.draft.dates.filter(d => d.date === date)[0];
    return (day.seats || []).map(s => s.personId).sort();
};

test('a nudge adds weeks to a load nothing in the serve log accounts for', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });
    assert.equal(page.placement.load, 0);

    page.nudgeBy('p1', 1);
    page.nudgeBy('p1', 1);

    assert.equal(page.placement.nudge, 2);
    assert.equal(page.placement.load, 2, 'and the card reads it the same way the solve will');
});

// Zero is the absence of a nudge, not a nudge of nothing — otherwise every
// person the editor so much as looked at rides along in the saved draft.
test('nudging back to nothing forgets the nudge', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.nudgeBy('p1', 1);
    page.nudgeBy('p1', -1);

    assert.deepEqual(page.nudges, {});
});

// ⚠ A NUDGE IS NOT A SERVE. The seeding control says "they held this Role on
// this date" and moves both dials. This says only "they are carrying more than
// the record shows" — and must never invent a Sunday to say it.
test('a nudge writes no serve, and tells the solve about no Role', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.nudgeBy('p1', 3);

    assert.deepEqual(page.history, [], 'no Sunday was invented');
    assert.deepEqual(page.placement.serves, [], 'and the breakdown still says what it is made of');
    assert.equal(page.draftOptions().nudges.p1, 3, 'but the solve is told');
});

// ── Taking somebody out ─────────────────────────────────────────────────────

test('out on a date empties their places on it and nothing else', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
        '2026-10-11': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.markOut('date');
    assert.equal(page.outPlaces, 1);
    page.takeOut(false);

    assert.deepEqual(ON(page, '2026-10-04'), []);
    assert.deepEqual(ON(page, '2026-10-11'), ['p1'], 'the next date is a different question');
    assert.equal(page.isOut('2026-10-04', 'p1'), true);
    assert.equal(page.isOut('2026-10-11', 'p1'), false);
});

test('out for the rest of the range takes every date from here on', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
        '2026-10-11': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.markOut('rest');
    assert.equal(page.outPlaces, 2);
    page.takeOut(false);

    assert.deepEqual(ON(page, '2026-10-04'), []);
    assert.deepEqual(ON(page, '2026-10-11'), []);
});

// ⚠ TAKEN OUT IS NOT DISPLACED. A displaced person is waiting to be put
// somewhere; somebody who is away is not there at all, and putting them on the
// rail would invite the editor to drag them straight back in.
test('somebody taken out does not land on the displaced rail', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.markOut('date');
    page.takeOut(false);

    assert.deepEqual(page.displaced, []);
});

test('filling their places again puts somebody else in them', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.markOut('date');
    page.takeOut(true);

    const on = ON(page, '2026-10-04');
    assert.ok(on.length >= 1, 'the place is covered');
    assert.equal(on.indexOf('p1'), -1, 'and never by the person who is not there');
});

// The choice is asked, never assumed: emptying and refilling are opposite
// answers, and either one picked for the editor is wrong half the time.
test('the two answers are opposite, and neither happens until one is picked', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.markOut('date');
    assert.equal(page.outScope, 'date');
    assert.deepEqual(ON(page, '2026-10-04'), ['p1'], 'nothing has happened yet');

    page.cancelOut();
    assert.equal(page.outScope, null);
    assert.deepEqual(ON(page, '2026-10-04'), ['p1']);
    assert.deepEqual(page.out, {});
});

test('being left out survives a re-draft — that is the point of recording it', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.markOut('rest');
    page.takeOut(false);

    assert.deepEqual(page.draftOptions().outOn('2026-10-04'), ['p1']);
    assert.deepEqual(page.draftOptions().outOn('2026-10-11'), ['p1']);
});

test('bringing somebody back clears every date they were out on', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.markOut('rest');
    page.takeOut(false);
    assert.equal(page.outNames.length, 1);
    assert.equal(page.outNames[0].dates, page.resolvedDates.length,
        '"the rest of the range" is the range, not just the drafted part of it');

    page.bringBack('p1', null);
    assert.deepEqual(page.out, {});
    assert.deepEqual(page.outNames, []);
});

// ── Somebody else instead ───────────────────────────────────────────────────

test('picking a replacement seats them and sends the other to Displaced', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.replaceWith('p2');

    assert.deepEqual(ON(page, '2026-10-04'), ['p2']);
    assert.deepEqual(page.displaced.map(d => d.personId), ['p1']);
});

// The editor is looking at a SEAT and wants to see who is in it now — following
// the person would leave them reading about somebody who is no longer there.
test('the panel stays on the place, not on the person who left it', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.replaceSearch = 'bob';
    page.replaceWith('p2');

    assert.equal(page.placement.personId, 'p2');
    assert.equal(page.replaceSearch, '', 'and the box is clear for the next one');
});

test('the search narrows who is offered, without hiding a warning', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.replaceSearch = 'bob';
    assert.deepEqual(page.placement.replacements.map(c => c.name), ['Bob Carter']);

    page.replaceSearch = 'zzz';
    assert.deepEqual(page.placement.replacements, []);
});

test('a nudge and an out list ride with the saved draft', () => {
    const box = {};
    const page = draftedPage(null, {
        localStorage: {
            setItem(k, v) { box[k] = v; },
            getItem(k) { return box[k] === undefined ? null : box[k]; },
            removeItem(k) { delete box[k]; },
        },
    });
    page.draft = { dates: [drafted('2026-10-04')] };
    page.buildGrid();
    page.nudges = { p1: 3 };
    page.out = { '2026-10-04': ['p2'] };

    page.remember();
    const kept = JSON.parse(box[page.savedKey]);

    assert.deepEqual(kept.nudges, { p1: 3 });
    assert.deepEqual(kept.out, { '2026-10-04': ['p2'] });
});

// ── The same panel, about a person rather than a place ──────────────────────

test('clicking somebody in the directory opens the panel about them', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.selectPerson('p2');

    assert.equal(page.placement.name, 'Bob Carter');
    assert.equal(page.placement.atPlace, false);
    assert.equal(page.placement.subtitle, 'Across the whole range');
});

// ⚠ NO PLACE, NOBODY TO SWAP OUT. Offering to replace a person who is not in
// anything would be a button with no seat to put the answer in.
test('a person opened from the directory is offered no swap', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });

    page.selectPerson('p2');
    assert.deepEqual(page.placement.replacements, []);
});

// A reading has to be taken somewhere, and for a person it is the start of the
// range — the same point the directory ranks by, so the two never disagree.
test('a person’s load reads the same in the panel as it does in the directory', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });
    page.nudgeBy('p2', 3);

    page.selectPerson('p2');

    assert.equal(page.placement.load, 3);
    assert.equal(page.placement.nudge, 3);
    assert.equal(page.loadForDirectory('p2'), 3);
});

test('a person can be nudged and taken out from the directory too', () => {
    const page = placedPage({
        '2026-10-11': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p2', recency: 2 }],
    });

    page.selectPerson('p2');
    page.markOut('rest');
    // No date of their own, so "the rest" is the whole range.
    assert.deepEqual(page.outDates, page.resolvedDates);
    page.takeOut(false);

    assert.equal(page.isOut('2026-10-04', 'p2'), true);
    assert.deepEqual(ON(page, '2026-10-11'), []);
});

test('discarding a draft takes the nudges and the out list with it', () => {
    const page = placedPage({
        '2026-10-04': [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 }],
    });
    page.nudgeBy('p1', 4);
    page.markOut('date');
    page.takeOut(false);
    assert.deepEqual(page.nudges, { p1: 4 });

    page.discard();

    // Neither writes a record anywhere else, so a discard that left them
    // behind would bias the next draft with numbers nobody can see.
    assert.deepEqual(page.nudges, {});
    assert.deepEqual(page.out, {});
    assert.deepEqual(page.displaced, []);
});

test('the panel no longer explains the runners-up, it offers to change them', () => {
    const html = readPage('auto-assign.html');

    assert.doesNotMatch(html, /Others considered/);
    assert.doesNotMatch(html, /Nothing this season/);
    assert.match(html, /Somebody else instead/);
    assert.match(html, /Carrying more than we know/);
    assert.doesNotMatch(html, /A new baby, a parent in hospital/);
    assert.match(html, /Out for the rest of the range/);
    // ⚠ The arrow is drawn INSIDE the box, over the last characters of the
    // longest option — "Children's Ministry" reads as "Children's Minist⌄".
    assert.doesNotMatch(html, /<select[^>]*\bpx-2\b/, 'every select needs room for its arrow');
    assert.match(html, /x-model="seedRole"[\s\S]{0,400}pr-7/);
    assert.match(html, /x-model="seedDate"[\s\S]{0,400}pr-7/);

    // A directory row does two things now: dragging puts them somewhere,
    // clicking asks about them.
    assert.match(html, /@click="selectPerson\(row\.personId\)"/);
    assert.match(html, /x-show="placement\.atPlace"[\s\S]{0,400}Somebody else instead/,
        'no place, nobody to swap out');
});

// ── Hover offers a trade; holding still turns it into a displace ────────────

// Two people, two Roles, one date — the setting for every trade.
function tradeablePage() {
    const page = draftedPage({
        series: [{ id: 'sunday_service', name: 'Sunday Service', roleSlugs: ['coffee', 'setup'] }],
        roleDefinitions: [
            { slug: 'coffee', name: 'Coffee', intensity: 1, slots: [{ id: 's1' }] },
            { slug: 'setup', name: 'Setup', intensity: 1, slots: [{ id: 's1' }] },
        ],
    });
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 },
            { roleSlug: 'setup', slotId: 's1', personId: 'p2', recency: 2 },
        ])],
    };
    page.buildGrid();

    const rowBySlug = slug => page.grid.roleRows.filter(r => r.slug === slug)[0];
    return {
        page: page,
        coffee: rowBySlug('coffee').cells[0].places[0],
        setup: rowBySlug('setup').cells[0].places[0],
    };
}

const from = place => ({ date: '2026-10-04', roleSlug: place.roleSlug, slotId: place.slotId });
const who = (page, slug) =>
    page.grid.roleRows.filter(r => r.slug === slug)[0].cells[0].places[0].card;

test('hovering somebody else’s place offers a trade', () => {
    const { page, coffee, setup } = tradeablePage();
    page.startDrag({}, 'p1', from(coffee), 'grid');

    page.dragOver('k', '2026-10-04', setup);

    assert.equal(page.intent, 'swap');
    assert.equal(page.aimCard.personId, 'p2', 'and names who would come back the other way');
});

test('letting go on the trade puts each of them in the other’s place', () => {
    const { page, coffee, setup } = tradeablePage();
    page.startDrag({}, 'p1', from(coffee), 'grid');
    page.dragOver('k', '2026-10-04', setup);

    page.dropOn('2026-10-04', setup);

    assert.equal(who(page, 'setup').personId, 'p1');
    assert.equal(who(page, 'coffee').personId, 'p2');
    assert.deepEqual(page.displaced, [], 'a trade puts nobody on the rail — that is the point');
});

// ⚠ THE GESTURE HAS TO TEACH ITSELF. Nothing tells an editor that holding
// still changes the offer except watching the offer change.
test('holding the card still turns the trade into a displace', () => {
    const { page, coffee, setup } = tradeablePage();
    page.startDrag({}, 'p1', from(coffee), 'grid');
    page.dragOver('k', '2026-10-04', setup);
    assert.equal(page.intent, 'swap');

    page.dwellElapsed();
    assert.equal(page.intent, 'displace');

    page.dropOn('2026-10-04', setup);
    assert.equal(who(page, 'setup').personId, 'p1');
    assert.equal(page.grid.roleRows.filter(r => r.slug === 'coffee')[0]
        .cells[0].places[0].filled, false, 'the place they left stays empty');
    assert.deepEqual(page.displaced.map(d => d.personId), ['p2']);
});

test('moving on to another place starts the hold again', () => {
    const { page, coffee, setup } = tradeablePage();
    page.startDrag({}, 'p1', from(coffee), 'grid');
    page.dragOver('k', '2026-10-04', setup);
    page.dwellElapsed();
    assert.equal(page.intent, 'displace');

    page.dragOver('elsewhere', '2026-10-04', setup);
    assert.equal(page.intent, 'swap', 'a fresh place is a fresh offer');
});

// ⚠ `dragleave` FIRES WHEN THE POINTER MOVES ONTO A CHILD, exactly like
// `mouseout`. Clear on every one of them and the hold restarts each time the
// pointer crosses the card inside the place — the offer never changes, however
// long it is held.
test('crossing the card inside a place does not restart the hold', () => {
    const { page, coffee, setup } = tradeablePage();
    page.startDrag({}, 'p1', from(coffee), 'grid');
    page.dragOver('k', '2026-10-04', setup);

    const inner = {};
    const cell = { contains: node => node === inner };
    page.dragOut({ currentTarget: cell, relatedTarget: inner });

    assert.equal(page.over, 'k', 'still over the same place');
    assert.equal(page.intent, 'swap', 'and still counting');

    page.dragOut({ currentTarget: cell, relatedTarget: {} });
    assert.equal(page.over, null, 'genuinely leaving still clears it');
    assert.equal(page.intent, null);
});

// There is nowhere to send the person turned out, so there is nothing to
// offer — the drop displaces and always did.
test('a card from the directory never offers a trade', () => {
    const { page, setup } = tradeablePage();
    page.startDrag({}, 'p9', null, 'directory');

    page.dragOver('k', '2026-10-04', setup);
    assert.equal(page.intent, 'displace');
});

test('an empty place is a plain move, with nothing to hold for', () => {
    const page = draftedPage();
    page.draft = { dates: [drafted('2026-10-04')] };
    page.buildGrid();
    page.startDrag({}, 'p1', null, 'directory');

    page.dragOver('k', '2026-10-04', page.grid.roleRows[0].cells[0].places[0]);
    assert.equal(page.intent, 'fill');
});

test('two places in one Role on one date can trade with each other', () => {
    const page = draftedPage();
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 },
            { roleSlug: 'coffee', slotId: 's2', personId: 'p2', recency: 2 },
        ])],
    };
    page.buildGrid();
    const places = page.grid.roleRows[0].cells[0].places;
    page.startDrag({}, 'p1', from(places[0]), 'grid');

    page.dragOver('k', '2026-10-04', places[1]);
    assert.equal(page.intent, 'swap', 'each of them still holds exactly one place after');
});

// ⚠ REFUSED, NOT CORRECTED — and the editor is told which of the two they are
// getting before they let go, so the same drop still does something sensible.
test('a trade that would sit somebody twice in one Role is offered as a displace', () => {
    const page = draftedPage();
    page.draft = {
        dates: [
            // p2 is already pouring at the second place on the 4th, so sending
            // them back there would have them in two spots on one morning.
            drafted('2026-10-04', [
                { roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 },
                { roleSlug: 'coffee', slotId: 's2', personId: 'p2', recency: 2 },
            ]),
            drafted('2026-10-11', [
                { roleSlug: 'coffee', slotId: 's1', personId: 'p2', recency: 2 },
            ]),
        ],
    };
    page.buildGrid();

    const fourth = page.grid.roleRows[0].cells[0].places[0];
    const eleventh = page.grid.roleRows[0].cells[1].places[0];
    page.startDrag({}, 'p1', from(fourth), 'grid');

    page.dragOver('k', '2026-10-11', eleventh);
    assert.equal(page.intent, 'displace');

    page.dropOn('2026-10-11', eleventh);
    assert.deepEqual(page.displaced.map(d => d.personId), ['p2']);
});

test('the line that runs out matches how long the hold actually is', () => {
    const html = readPage('auto-assign.html');
    const page = draftedPage();

    const css = /animation: aa-dwell-out (\d+)ms linear/.exec(html);
    assert.ok(css, 'the dwell has a line running out under it');
    assert.equal(Number(css[1]), page.DWELL_MS,
        'a line that finishes early or late is worse than no line');
});

test('the two outcomes are told apart before the card lands, not after', () => {
    const html = readPage('auto-assign.html');

    assert.match(html, /intent === 'swap'[\s\S]{0,200}Trades with/);
    assert.match(html, /intent === 'displace'[\s\S]{0,240}goes to Displaced/);
    assert.match(html, /isSwapOrigin\(cell\.date, place\) && aimCard/,
        'the other half of the trade is drawn where it would land');
});

// ── Measuring the window ────────────────────────────────────────────────────
//
// ⚠ A HIDDEN GRID HAS NO WIDTH. Measured while the setup step is still
// showing, the answer is zero by zero — and the untouched starting value says
// the grid fits entirely. Both symptoms at once: a window stretched across the
// whole strip, and a strip that will not drag.

test('the window is measured once the grid is actually on screen', () => {
    const page = draftedPage();
    page.draft = {
        dates: ['2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25'].map(d => drafted(d)),
    };
    page.buildGrid();

    // What the setup step offers: an element with no size at all.
    let width = 0;
    page.$refs = {
        scroller: {
            scrollLeft: 0, scrollTop: 0,
            get scrollWidth() { return width; },
            get clientWidth() { return width ? 500 : 0; },
        },
    };

    page.measureGrid();
    assert.equal(page.viewWidth, 1, 'nothing measurable, so nothing claimed');
    assert.equal(page.canScrub, false);

    width = 1000;                   // the draft view is up; the grid has width
    page.showDraft();

    assert.equal(page.view, 'draft');
    assert.equal(page.viewWidth, 0.5, 'half the range is visible');
    assert.equal(page.canScrub, true, 'and now the strip is a scrollbar');
});

// It hands the grid 320px or takes it away — most of a column.
test('shutting the directory re-measures the window', () => {
    const page = draftedPage();
    page.draft = { dates: ['2026-10-04', '2026-10-11'].map(d => drafted(d)) };
    page.buildGrid();

    let client = 500;
    page.$refs = {
        scroller: {
            scrollLeft: 0, scrollTop: 0, scrollWidth: 1000,
            get clientWidth() { return client; },
        },
    };
    page.showDraft();
    assert.equal(page.viewWidth, 0.5);

    client = 820;                   // the drawer shut and gave the width back
    page.togglePanel();
    assert.equal(page.viewWidth, 0.82);
});

// ── Dragging to the edge scrolls the grid ───────────────────────────────────

// The grid, and the box you can actually see it through. The scroller hangs
// 18px below the clip so its own scrollbar falls off the bottom.
function draggablePage() {
    const page = draftedPage();
    page.draft = {
        dates: ['2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25'].map(d => drafted(d)),
    };
    page.buildGrid();

    const scroller = {
        scrollLeft: 0, scrollTop: 0, scrollWidth: 1000, clientWidth: 500,
        getBoundingClientRect: () => ({ left: 100, right: 600, top: 200, bottom: 718 }),
    };
    const clip = { getBoundingClientRect: () => ({ left: 100, right: 600, top: 200, bottom: 700 }) };
    // The frozen Role column and date header, over the clip's top-left corner.
    const corner = { getBoundingClientRect: () => ({ left: 100, right: 290, top: 200, bottom: 240 }) };
    page.$refs = { scroller: scroller, clip: clip, corner: corner };
    page.onGridScroll(scroller);
    return { page, scroller };
}

test('carrying a card to the right edge scrolls the grid on', () => {
    const { page, scroller } = draggablePage();
    page.startDrag({}, 'p1', null, 'directory');

    page.edgeScrollAt({ clientX: 595, clientY: 450 });
    page.pullGrid();

    assert.ok(scroller.scrollLeft > 0, 'the far dates come to the card');
    assert.ok(page.viewLeft > 0, 'and the range window keeps up');
});

test('carrying a card to the bottom edge scrolls down to the Roles below', () => {
    const { page, scroller } = draggablePage();
    page.startDrag({}, 'p1', null, 'directory');

    page.edgeScrollAt({ clientX: 350, clientY: 695 });
    page.pullGrid();

    assert.ok(scroller.scrollTop > 0);
    assert.equal(scroller.scrollLeft, 0, 'and only down — the pointer was nowhere near a side');
});

// ⚠ MEASURED OFF THE CLIP, NOT THE SCROLLER. The scroller is deliberately
// taller than what you can see, so its bottom edge sits 18px below the screen
// where the pointer can never reach it.
test('the bottom edge is where the grid stops being visible', () => {
    const { page, scroller } = draggablePage();
    page.startDrag({}, 'p1', null, 'directory');

    // Inside the scroller's own box, below the clip's. Nothing is there.
    page.edgeScrollAt({ clientX: 350, clientY: 710 });
    page.pullGrid();
    assert.equal(scroller.scrollTop, 0, 'measuring the scroller would put the edge off screen');
});

// ⚠ THE LEFT EDGE IS THE ROLE COLUMN'S RIGHT EDGE. The Role names are frozen
// over the left of the grid, so an edge measured at the box would sit
// underneath them: to pull the grid left you would have to hover the one part
// of it that never moves.
test('the left edge is where the Role column ends, not where the grid starts', () => {
    const { page, scroller } = draggablePage();
    page.startDrag({}, 'p1', null, 'directory');
    scroller.scrollLeft = 400;

    page.edgeScrollAt({ clientX: 200, clientY: 450 });   // over the Role names
    page.pullGrid();
    assert.equal(scroller.scrollLeft, 400, 'the frozen column is not an edge');

    page.edgeScrollAt({ clientX: 300, clientY: 450 });   // just past them
    page.pullGrid();
    assert.ok(scroller.scrollLeft < 400, 'the first date comes back');
});

// Same defect on the other axis: the date header is frozen over the top.
test('the top edge is below the date header, not above it', () => {
    const { page, scroller } = draggablePage();
    page.startDrag({}, 'p1', null, 'directory');
    scroller.scrollTop = 300;

    page.edgeScrollAt({ clientX: 400, clientY: 210 });   // over the dates
    page.pullGrid();
    assert.equal(scroller.scrollTop, 300);

    page.edgeScrollAt({ clientX: 400, clientY: 250 });   // just below them
    page.pullGrid();
    assert.ok(scroller.scrollTop < 300);
});

test('nothing scrolls unless a card is actually in hand', () => {
    const { page, scroller } = draggablePage();

    page.edgeScrollAt({ clientX: 595, clientY: 695 });
    assert.equal(page.edgeAim, null, 'a pointer at the edge with nothing in hand is just a pointer');
    page.pullGrid();
    assert.equal(scroller.scrollLeft, 0);
    assert.equal(scroller.scrollTop, 0);
});

// ⚠ THE AIM IS WATCHED AT THE WHOLE DRAFT, NOT AT THE GRID. Watch only the
// grid and the last position it saw sticks: carry a card off the bottom into
// the displaced rail and it scrolls on with nobody asking.
test('carrying a card off the grid stops the pull', () => {
    const { page, scroller } = draggablePage();
    page.startDrag({}, 'p1', null, 'directory');

    page.edgeScrollAt({ clientX: 350, clientY: 695 });
    page.pullGrid();
    const got = scroller.scrollTop;
    assert.ok(got > 0);

    page.edgeScrollAt({ clientX: 350, clientY: 760 });   // down in the displaced rail
    page.pullGrid();
    assert.equal(scroller.scrollTop, got, 'it stopped where it was');
});

test('letting go stops the pull', () => {
    const { page, scroller } = draggablePage();
    page.startDrag({}, 'p1', null, 'directory');
    page.edgeScrollAt({ clientX: 595, clientY: 450 });

    page.endDrag();
    assert.equal(page.edgeAim, null);
    page.pullGrid();
    assert.equal(scroller.scrollLeft, 0);
});

test('the whole draft watches the drag, and the clip is what gets measured', () => {
    const html = readPage('auto-assign.html');

    assert.match(html,
        /x-show="view === 'draft'"[\s\S]{0,200}@dragover="edgeScrollAt\(\$event\)"/,
        'watched at the draft, so the aim is always where the pointer really is');
    assert.match(html, /@dragend="stopEdgeScroll\(\)" @drop="stopEdgeScroll\(\)"/);
    assert.match(html, /aa-scroll-clip[^>]*x-ref="clip"/,
        'the visible box, not the scroller that hangs below it');
});

// ── Folding the liturgy away ────────────────────────────────────────────────

test('the liturgy row folds, and the fold is remembered', () => {
    const box = {};
    const page = draftedPage(null, {
        localStorage: {
            setItem(k, v) { box[k] = v; },
            getItem(k) { return box[k] === undefined ? null : box[k]; },
            removeItem(k) { delete box[k]; },
        },
    });

    assert.equal(page.liturgyOpen, true, 'open until somebody folds it');
    page.toggleLiturgy();
    assert.equal(page.liturgyOpen, false);

    // An editor who folded it away to see the grid does not want it back every
    // time they draft.
    page.liturgyOpen = true;
    page.restoreLiturgyFold();
    assert.equal(page.liturgyOpen, false);
});

// ⚠ FOLDED, NOT HIDDEN. This row is here to explain an absence below it — a
// count would say nothing anybody can act on.
test('a folded liturgy cell still names who is tied up', () => {
    const page = draftedPage();

    assert.equal(page.liturgyLine({ holders: [{ name: 'Sam Crites' }] }), 'Sam Crites');
    assert.equal(
        page.liturgyLine({ holders: [{ name: 'Sam Crites' }, { name: 'Tony Baker Jr.' }] }),
        'Sam Crites, Tony Baker Jr.'
    );
    assert.equal(
        page.liturgyLine({ holders: [
            { name: 'Sam Crites' }, { name: 'Tony Baker Jr.' }, { name: 'Ian Riley' },
        ] }),
        'Sam Crites, Tony Baker Jr. +1',
        'names first, and the overflow counted — never just a number'
    );
    assert.equal(page.liturgyLine({ holders: [] }), '');
});

// ⚠ Both states stay in the DOM. Swapping them with x-if would tear one out
// and drop the other in, and there is nothing to animate between two elements
// that never coexist.
// A date is the unit an editor reads down, and four cards a column with
// nothing between them run together.
// ⚠ Put `max-w-container mx-auto` on the SCROLLING element and its scrollbar is
// drawn at that element's right edge — floating in the middle of a wide
// window with page either side of it.
test('the setup step scrolls at the window edge, and has room at the bottom', () => {
    const html = readPage('auto-assign.html');

    assert.match(html,
        /x-show="view === 'setup'" class="flex-grow min-h-0 overflow-auto w-full">/,
        'the scroller is full width; the centring is a layer in');
    assert.doesNotMatch(html,
        /x-show="view === 'setup'"[^>]*overflow-auto[^>]*max-w-container/,
        'centring the scroller itself is what inset the scrollbar');
    assert.match(html, /max-w-container mx-auto px-4 md:px-margin pt-md pb-20/,
        'and the last card is not flush against the bottom edge');
});

test('the columns are told apart by a rule and a wash, and the two line up', () => {
    const html = readPage('auto-assign.html');

    assert.match(html, /\.aa-cell, \.aa-head \{ border-right/);
    assert.match(html, /\.aa-col-alt \{ background/);
    // The header sets its own background to stay opaque while sticky, so the
    // wash has to beat it — or the column starts halfway down.
    assert.match(html, /\.aa-head\.aa-col-alt \{ background/);

    // Header and body must read the same column index, or the stripes stagger.
    assert.match(html, /:data-col="col\.index"\s*\n\s*:class="col\.index % 2 \? 'aa-col-alt'/);
    assert.match(html, /x-for="\(cell, ci\) in row\.cells"/);
    assert.match(html, /ci % 2 \? 'aa-col-alt'/);
});

test('the fold animates rather than snapping', () => {
    const html = readPage('auto-assign.html');

    assert.match(html, /\.aa-fold \{[\s\S]*?transition: max-height 240ms/,
        'a table cell has no height to animate, so the ceiling is what moves');
    assert.match(html, /\.aa-fold-open \{ max-height: 320px/);
    assert.match(html, /\.aa-chevron \{ transition: transform/, 'the arrow turns, it is not swapped');
    assert.doesNotMatch(html, /x-if="row\.kind === 'liturgy' && liturgyOpen"/,
        'x-if cannot animate — it removes the element');

    // Somebody who asked their computer to stop moving things still gets the
    // fold, just instantly.
    assert.match(html, /prefers-reduced-motion: reduce[\s\S]{0,160}transition: none/);
});

test('a browser that will not remember the fold does not break the page', () => {
    const page = draftedPage(null, {
        localStorage: {
            setItem() { throw new Error('quota'); },
            getItem() { throw new Error('denied'); },
            removeItem() { throw new Error('denied'); },
        },
    });

    assert.doesNotThrow(() => page.restoreLiturgyFold());
    assert.doesNotThrow(() => page.toggleLiturgy());
    assert.equal(page.liturgyOpen, false, 'the fold still works, it just is not kept');
});

// ── The directory drawer ────────────────────────────────────────────────────

test('the directory shuts like a drawer, and stays shut next time', () => {
    const box = {};
    const page = draftedPage(null, {
        localStorage: {
            setItem(k, v) { box[k] = v; },
            getItem(k) { return box[k] === undefined ? null : box[k]; },
            removeItem(k) { delete box[k]; },
        },
    });

    assert.equal(page.panelOpen, true, 'open until somebody shuts it');
    page.togglePanel();
    assert.equal(page.panelOpen, false);

    page.panelOpen = true;
    page.restorePanelDrawer();
    assert.equal(page.panelOpen, false, 'an editor who wanted the width back keeps it');
});

// ⚠ A shut drawer would swallow the answer, and the click would read as
// having done nothing at all.
test('asking why somebody is placed opens the drawer', () => {
    const page = draftedPage();
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 },
        ])],
    };
    page.buildGrid();
    page.panelOpen = false;

    page.selectPlace('2026-10-04', page.grid.roleRows[0].cells[0].places[0]);
    assert.equal(page.panelOpen, true);
});

// Only a deliberate toggle is remembered — otherwise one click on a card would
// quietly overwrite what the editor chose.
test('opening the drawer to explain a placement is not remembered', () => {
    const box = {};
    const page = draftedPage(null, {
        localStorage: {
            setItem(k, v) { box[k] = v; },
            getItem(k) { return box[k] === undefined ? null : box[k]; },
            removeItem(k) { delete box[k]; },
        },
    });
    page.draft = {
        dates: [drafted('2026-10-04', [
            { roleSlug: 'coffee', slotId: 's1', personId: 'p1', recency: 2 },
        ])],
    };
    page.buildGrid();

    page.togglePanel();
    page.selectPlace('2026-10-04', page.grid.roleRows[0].cells[0].places[0]);
    assert.equal(page.panelOpen, true, 'the answer is visible');

    page.restorePanelDrawer();
    assert.equal(page.panelOpen, false, 'but shut is still what they asked for');
});

test('the drawer slides, and a shut one cannot be tabbed into', () => {
    const html = readPage('auto-assign.html');

    assert.match(html, /\.aa-panel \{[\s\S]*?transition: width 240ms/);
    assert.match(html, /\.aa-panel-shut \{ width: 0; \}/);
    // The content keeps its own width, or the names re-wrap the whole way shut.
    assert.match(html, /\.aa-panel-body \{ width: 320px/);
    // Delayed out so the slide finishes, immediate in.
    assert.match(html, /\.aa-panel-shut \.aa-panel-body \{ visibility: hidden; transition: visibility 0s 240ms/);
    // The way back is where the way out was.
    assert.match(html, /x-show="!panelOpen"[\s\S]{0,300}Directory/);
});

test('a browser that will not remember the drawer does not break the page', () => {
    const page = draftedPage(null, {
        localStorage: {
            setItem() { throw new Error('quota'); },
            getItem() { throw new Error('denied'); },
            removeItem() { throw new Error('denied'); },
        },
    });

    assert.doesNotThrow(() => page.restorePanelDrawer());
    assert.doesNotThrow(() => page.togglePanel());
    assert.equal(page.panelOpen, false, 'the drawer still works, it just is not kept');
});

test('going back to setup drops the grid with the draft', () => {
    const page = draftedPage();
    page.draft = { dates: [drafted('2026-10-04')] };
    page.buildGrid();
    assert.ok(page.grid);

    page.backToSetup();
    assert.equal(page.grid, null);
    assert.equal(page.draft, null);
    assert.equal(page.view, 'setup');
});

test('the liturgical Roles are never drafted as fillable places', () => {
    const Roles = require('../public/roles-core.js');
    const page = loadComponent('auto-assign.js', 'autoAssignPage');

    const preacher = Roles.LITURGICAL_SLUGS[0];
    page.series = [{ id: 'sunday_service', name: 'Sunday Service', roleSlugs: [preacher, 'coffee'] }];
    page.seriesId = 'sunday_service';
    page.roleDefinitions = [{ slug: 'coffee', name: 'Coffee', slots: [{ id: 's1' }] }];

    assert.deepEqual(page.draftableRoles.map(r => r.slug), ['coffee'],
        'liturgy is fields on the Service that the printed booklet reads (ADR-0018 §2)');
});

// ── Emptying the ticked dates ─────────────────────────────────────────────────
//
// The one write on a screen that is otherwise deliberately read-only, and it
// sits an inch from the button that opens the draft room. Everything below is
// about the two of them not being mistaken for each other.

function recurringPageWith(occurrences, overrides) {
    const calls = [];
    const Store = Object.assign({}, require('../public/events-store.js'), {
        async clearRosters(db, seriesId, dates) {
            calls.push({ seriesId: seriesId, dates: dates });
            dates.forEach(d => { delete occurrences[d]; });
            return { dates: dates, assignments: 0 };
        },
        async loadSeriesWindow() { return occurrences; },
    });

    const page = loadComponent('recurring-events.js', 'recurringEventsPage', Object.assign({
        EventsStore: Store,
        DateUtils: Object.assign({}, require('../public/date-utils.js'), {
            todayStr: () => '2026-08-01',
        }),
        confirm: () => true,
    }, overrides || {}));

    page.seriesId = 'sunday_service';
    page.rank = 'editor';
    page.allDates = ['2026-08-09', '2026-08-16', '2026-08-23', '2026-08-30'];
    page.anchor = '2026-08-09';
    page.occurrences = occurrences;
    page._calls = calls;
    return page;
}

const ROSTERED_WINDOW = () => ({
    '2026-08-09': { assignments: [
        { roleSlug: 'coffee', slotId: 's1', personId: 'p1', state: 'confirmed' },
        { roleSlug: 'setup', slotId: 's1', personId: 'p2', state: 'pending' },
    ] },
    '2026-08-16': { assignments: [
        { roleSlug: 'coffee', slotId: 's1', personId: 'p1', state: 'pending' },
    ] },
    '2026-08-30': { assignments: [
        { roleSlug: 'coffee', slotId: 's1', personId: 'p3', state: 'pending' },
    ] },
});

test('emptying the ticked dates writes to those dates and no others', () => {
    // The button beside it sweeps the dates in between. This one must not, and
    // an editor an inch away from the wrong one has only the words to go on.
    const page = recurringPageWith(ROSTERED_WINDOW());
    page.selected = ['2026-08-09', '2026-08-30'];

    assert.strictEqual(page.draftLabel, 'Fill 4 dates', 'the sweep this is contrasted with is gone');
    assert.strictEqual(page.canWipe, true);

    return page.takeEverybodyOff().then(() => {
        assert.strictEqual(page._calls.length, 1);
        assert.strictEqual(page._calls[0].seriesId, 'sunday_service');
        assert.strictEqual(page._calls[0].dates.join(), '2026-08-09,2026-08-30');
        assert.strictEqual(page.selected.length, 0, 'left the ticks armed over dates that are now blank');
    });
});

test('the two buttons cannot both be called clearing', () => {
    // "Clear" unticks. The other one deletes a rota. They sit an inch apart on
    // one row, and sharing a word is how an editor loses eight Sundays reaching
    // for the tick.
    const html = readPage('recurring-events.html');
    const from = html.indexOf('clearSelection()');
    const panel = html.slice(from, html.indexOf('</div>', html.indexOf('takeEverybodyOff()', from)));

    assert.notStrictEqual(html.indexOf('takeEverybodyOff()'), -1, 'no way to empty the ticked dates');
    assert.strictEqual((panel.match(/>Clear</g) || []).length, 1,
        'two controls on the same row both read as clearing');

    // The label comes from the component, so the two places this button could
    // be drawn cannot word it differently — and so this assertion holds
    // wherever it is drawn.
    assert.match(panel, /x-text="wipeLabel"/, 'the emptying button hardcodes its own words');

    const page = loadComponent('recurring-events.js', 'recurringEventsPage');
    assert.doesNotMatch(page.wipeLabel, /clear/i, 'the emptying button borrows the unticking button\'s word');
    assert.match(page.wipeLabel, /off/, 'the emptying button does not say what it does');
});

test('a yes about to be un-said is put in the question, not discovered after', () => {
    const page = recurringPageWith(ROSTERED_WINDOW());
    page.selected = ['2026-08-09'];

    const asked = page.wipeQuestion;
    assert.match(asked, /2 people/, 'did not say how many people come off');
    assert.match(asked, /9 August/, 'did not name the date');
    assert.match(asked, /already said yes/, 'a confirmed person was taken off in silence');
    assert.match(asked, /cannot be undone/);
});

test('saying no to the question leaves the rota exactly where it was', () => {
    const page = recurringPageWith(ROSTERED_WINDOW(), { confirm: () => false });
    page.selected = ['2026-08-09'];

    return page.takeEverybodyOff().then(() => {
        assert.strictEqual(page._calls.length, 0, 'emptied the dates anyway');
        assert.strictEqual(page.selected.join(), '2026-08-09', 'threw away the ticks it did not act on');
    });
});

test('the past is not emptied, and the button says so rather than sitting dead', () => {
    const page = recurringPageWith(ROSTERED_WINDOW(), {
        DateUtils: Object.assign({}, require('../public/date-utils.js'), {
            todayStr: () => '2026-08-20',
        }),
    });
    page.selected = ['2026-08-09', '2026-08-16'];

    assert.strictEqual(page.canWipe, false);
    assert.match(page.wipeNote, /record of who served/, 'a dead button with no explanation on it');

    // Mixed: the reachable date goes, the past ones are named in the question.
    page.selected = ['2026-08-09', '2026-08-30'];
    assert.strictEqual(page.canWipe, true);
    assert.match(page.wipeQuestion, /left alone/, 'took a past date without saying so');

    return page.takeEverybodyOff().then(() => {
        assert.strictEqual(page._calls[0].dates.join(), '2026-08-30', 'rewrote history');
    });
});

test('ticking dates nobody is on offers nothing to do, and says which', () => {
    const page = recurringPageWith(ROSTERED_WINDOW());
    page.selected = ['2026-08-23'];

    assert.strictEqual(page.canWipe, false);
    assert.strictEqual(page.wipeNote, 'There is nobody on the dates you ticked.');
});

test('the note speaks only when the button will do less than the ticks say', () => {
    // A line repeating the count an inch to its left is noise, and noise is what
    // an editor learns to read past on the day it matters.
    const page = recurringPageWith(ROSTERED_WINDOW());

    page.selected = ['2026-08-09', '2026-08-16'];
    assert.strictEqual(page.wipeNote, '', 'said again what the panel already says');

    page.selected = ['2026-08-09', '2026-08-23'];
    assert.match(page.wipeNote, /would empty 1 date/, 'silently did less than was ticked');
    assert.match(page.wipeNote, /nobody on the other one/);
});

test('a failed emptying reloads the grid instead of claiming nothing happened', async () => {
    // The write goes date by date, so a failure half way through has really
    // emptied half. Saying "that did not work" would be a lie about the ones
    // that did.
    const occurrences = ROSTERED_WINDOW();
    let reloaded = 0;

    const Store = require('../public/events-store.js');
    const original = Store.clearRosters;
    const failing = Object.assign({}, Store, {
        async clearRosters() { throw new Error('permission-denied'); },
        async loadSeriesWindow() { reloaded++; return occurrences; },
    });

    const failed = loadComponent('recurring-events.js', 'recurringEventsPage', {
        EventsStore: failing,
        DateUtils: Object.assign({}, require('../public/date-utils.js'), { todayStr: () => '2026-08-01' }),
        confirm: () => true,
    });
    failed.seriesId = 'sunday_service';
    failed.allDates = ['2026-08-09'];
    failed.anchor = '2026-08-09';
    failed.occurrences = occurrences;
    failed.selected = ['2026-08-09'];

    await failed.takeEverybodyOff();

    assert.match(failed.error, /what is really stored/, 'claimed a clean failure it cannot know it had');
    assert.strictEqual(reloaded, 1, 'left the grid showing a rota that may already be gone');
    assert.strictEqual(failed.clearing, false, 'the button is stuck spinning');
    assert.strictEqual(Store.clearRosters, original, 'the real store was mutated by a test');
});

// ── The desktop's months, on a rail ───────────────────────────────────────────
//
// Paging used to swap the two months on show for two others. It now slides
// along a rail of months that are all already drawn — which is the only reason
// there is anything to slide. Everything below is about the rail staying honest
// about which months those are.

function railPage(overrides) {
    const page = loadComponent('away.js', 'awayPage', Object.assign({
        DateUtils: Object.assign({}, require('../public/date-utils.js'), {
            todayStr: () => '2026-08-04',
        }),
    }, overrides || {}));

    // Alpine's, in the browser. The rail is measured off the DOM, so a test
    // without one drives everything up to the scroll and stops there.
    const scrolled = [];
    page.$nextTick = fn => fn();
    page.$refs = {};   // no DOM, so `slide` measures nothing and stops
    page._scrolled = scrolled;
    page.anchor = { year: 2026, monthIndex: 7 };
    page.loadPlaces = async () => {};
    return page;
}

test('the rail starts on this month and has every month after it already drawn', () => {
    // Drawn, not fetched on arrival: a month that is not in the DOM cannot be
    // scrolled to, so the rail being ahead of the window is the whole trick.
    const page = railPage();

    assert.strictEqual(page.railMonths.length, 12);
    assert.strictEqual(page.railMonths[0].label, 'August 2026');
    assert.strictEqual(page.railIndex, 0, 'the window did not start at the near end');
    assert.strictEqual(page.onRail(0), true);
    assert.strictEqual(page.onRail(1), true, 'the second month on show is not on show');
    assert.strictEqual(page.onRail(2), false, 'a month off screen is reachable by keyboard');
});

test('the rail does not run back past this month', () => {
    // Away is a thing you say BEFORE (ADR-0023 §4), so a month that has been
    // holds nothing left to choose. It is also what keeps the scroll honest:
    // the rail only ever grows forwards, and appending cannot shift what is
    // already on screen.
    const page = railPage();

    assert.strictEqual(page.canGoBack, false, 'the back arrow is live with nothing behind it');
    return page.prevMonths().then(() => {
        assert.strictEqual(page.anchor.monthIndex, 7, 'paged back into a month that has been');
        assert.strictEqual(page.railMonths[0].label, 'August 2026', 'the rail grew backwards');
    });
});

test('paging forward moves the window along the rail, not the rail past the window', async () => {
    const page = railPage();

    await page.nextMonths();
    assert.strictEqual(page.railIndex, 1);
    assert.strictEqual(page.canGoBack, true);
    assert.strictEqual(page.railMonths[0].label, 'August 2026', 'the months already drawn were rebuilt');
    assert.strictEqual(page.onRail(0), false, 'the month scrolled past is still in the tab order');
    assert.strictEqual(page.onRail(1), true);

    await page.prevMonths();
    assert.strictEqual(page.railIndex, 0, 'going back did not undo going forward');
});

test('the rail grows before the window reaches its end, never after', async () => {
    // The month being slid to has to be in the DOM already — scrolling to
    // something that is not there yet is a jump, which is the thing this
    // replaced.
    const page = railPage();

    for (let i = 0; i < 10; i++) await page.nextMonths();

    assert.strictEqual(page.railIndex, 10);
    assert.ok(page.railMonths.length >= 12, 'the rail shrank');
    assert.ok(page.railMonths.length > page.railIndex + 1,
        'the window ran off the end of the rail it is supposed to slide along');
    assert.strictEqual(page.railMonths[page.railIndex].label, 'June 2027',
        'the rail and the window disagree about which month is on screen');
});

test('a clash is measured against the whole rail, not the pair on show', async () => {
    // Every month on the rail is drawn, so a serving dot that only appeared
    // once you scrolled to it would be a dot you could not plan around.
    const page = railPage();

    assert.strictEqual(page.lastMonth.year, 2027);
    assert.strictEqual(page.lastMonth.monthIndex, 6, 'the rail reaches further than the places read for it');

    await page.nextMonths();
    assert.strictEqual(page.lastMonth.monthIndex, 6, 'paging moved the reach, which is the rail\'s job');
});

test('the phone rides the same rail, one month wide', () => {
    // Two layouts, one state, ONE rail. The phone used to run four months on in
    // a vertical scroll of its own; it now pages the way the desktop pages, so
    // everything below this line is shared and there is no second notion of
    // which month you are looking at.
    const page = railPage({ MOSAIC_SHELL: 'mobile' });
    page.phone = true;

    assert.strictEqual(page.monthsShown, 1, 'the phone shows more than one month');
    assert.strictEqual(page.railMonths.length, 12, 'the phone has no rail to slide');
    assert.strictEqual(page.onRail(0), true);
    assert.strictEqual(page.onRail(1), false, 'a phone shows two months at once');

    // The reach is the rail's, not the window's — same as the desktop.
    assert.strictEqual(page.lastMonth.year, 2027);
    assert.strictEqual(page.lastMonth.monthIndex, 6);

    return page.nextMonths().then(() => {
        assert.strictEqual(page.railIndex, 1);
        assert.strictEqual(page.onRail(1), true, 'paging did not move what the phone is looking at');
    });
});

test('a swipe across the rail turns the page the way paper would', () => {
    const page = railPage();
    const drag = (dx, dy) => {
        page.swipeFrom({ changedTouches: [{ clientX: 200, clientY: 300 }] });
        page.swipeTo({ changedTouches: [{ clientX: 200 + dx, clientY: 300 + dy }] });
    };

    // Dragged LEFT, the months come from the right.
    drag(-90, 4);
    assert.strictEqual(page.railIndex, 1, 'swiping left did not move forward');
    drag(90, -4);
    assert.strictEqual(page.railIndex, 0, 'swiping right did not come back');

    // Nothing behind this month, so a swipe cannot go there either.
    drag(90, 0);
    assert.strictEqual(page.railIndex, 0, 'a swipe walked back past this month');
});

test('a scroll is not a swipe, and a nudge is not either', () => {
    // The gesture is read on release with nothing prevented, so a finger moving
    // down the page must not also turn the calendar — and a thumb resting on a
    // day must not turn it by a pixel.
    const page = railPage();
    const drag = (dx, dy) => {
        page.swipeFrom({ changedTouches: [{ clientX: 200, clientY: 300 }] });
        page.swipeTo({ changedTouches: [{ clientX: 200 + dx, clientY: 300 + dy }] });
    };

    drag(-20, 0);
    assert.strictEqual(page.railIndex, 0, 'a nudge shorter than a tap\'s slop turned the page');

    drag(-60, 200);
    assert.strictEqual(page.railIndex, 0, 'scrolling down the page turned the calendar sideways');

    // A touch that never started here (the finger came from somewhere else)
    // is not a swipe at all.
    page.swipe = null;
    page.swipeTo({ changedTouches: [{ clientX: 40, clientY: 300 }] });
    assert.strictEqual(page.railIndex, 0, 'a release with no matching press turned the page');
});

test('the rail is scrolled to, rather than having its months swapped', () => {
    // The markup half of the same promise. If the window were two slots whose
    // contents got replaced there would be nothing continuous to move, and no
    // amount of easing would make it slide.
    const html = readPage('away.html');

    assert.match(html, /x-ref="rail"/, 'nothing for the component to scroll');
    assert.match(html, /x-for="\(m, i\) in railMonths"/, 'the desktop still draws only the pair on show');
    assert.match(html, /:inert="!onRail\(i\)"/, 'every month on the rail is in the tab order');
    assert.match(html, /aw-rail-track/, 'the months are not laid out in one row');

    assert.match(html, /:style="railStyle"/, 'nothing moves the rail');

    // ⚠ ONE RAIL AT A TIME. Both layouts carry one and both name it `rail`, so
    // if the idle layout were merely hidden rather than absent, `$refs.rail`
    // could resolve to it — and inside a display:none block every offset reads
    // zero, so the calendar would silently stop sliding.
    assert.strictEqual((html.match(/x-ref="rail"/g) || []).length, 2,
        'the two layouts no longer carry one rail each');
    [/x-if="!loading && personId && !phone"/, /x-if="!loading && personId && phone"/].forEach(re => {
        assert.match(html, re, 'a layout block is shown rather than built, so both rails exist at once');
    });

    // The phone's calendar is swipeable; the desktop's has a mouse.
    assert.match(html, /@touchstart="swipeFrom\(\$event\)"/, 'the phone calendar cannot be swiped');
    assert.match(html, /touch-action:\s*pan-y/,
        'the rail takes vertical gestures too, so the page cannot be scrolled past it');
    assert.match(html, /prefers-reduced-motion[\s\S]{0,120}aw-rail-track/,
        'the slide is imposed on somebody who asked for less movement');
});

test('the phone keeps the calendar\'s actions, however many it grows', () => {
    // WHAT THIS DEFENDS, AND WHY IT CHANGED SHAPE (MS-187).
    //
    // It used to guard a wrapping rule. The actions lived in <main>, and a rule
    // written when there were two told them to share one line equally — which a
    // flex item cannot do below its own label, so the third hung off the right
    // edge of the phone and "New event" was unreachable. The fix was a wrap with
    // a half-line basis, and this test read that rule.
    //
    // The actions are now in the header, and the phone shell HIDES the page's
    // header wholesale to draw its own bar. That is a far worse version of the
    // same bug: not one button off the edge, but every button gone, on a page
    // that still looks like it works. So mobile-shell-header.js ADOPTS the
    // action row into its bar instead of hiding it with the header.
    //
    // The intent is unchanged: nothing anywhere assumes how many actions there
    // are. The new mechanism is count-agnostic by construction — a row of equal
    // 44px glyphs — rather than by a wrap rule that had to be got right.
    const html = readPage('calendar.html');

    const row = html.slice(html.indexOf('m-header__actions'), html.indexOf('m-header__rule'));
    const controls = row.match(/<(a|button)\b/g) || [];
    assert.ok(controls.length >= 2, 'the row this test is about is not there any more');
    assert.ok(controls.every((_, i) => /class="[^"]*\bm-btn\b/.test(row.split(/<(?:a|button)\b/)[i + 1] || '')),
        'an action carries no .m-btn, so the phone\'s icon-only rule does not reach it');

    // The adoption itself. Without this the actions are hidden with the header.
    const shell = readPage('mobile-shell-header.js');
    assert.match(shell, /querySelector\(["']\.m-header__actions["']\)/,
        'the shell no longer adopts the page\'s actions, so a phone loses every one of them');
    assert.match(shell, /row\.appendChild\(adopted\)/,
        'the actions are found but never put in the bar');
    assert.match(shell, /m-header--compact/,
        'the adopted actions have nothing collapsing them to glyphs, so their labels run off the bar');

    // No number is written down anywhere in the path that carries them.
    assert.doesNotMatch(shell, /adopted[\s\S]{0,200}\.(length|slice)\b/,
        'the adoption counts the actions, which is the trap the old rule fell into');
});

test('the phone gets the calendar, not three lines about it first', () => {
    // The standfirst was the only thing between the shell's header and the one
    // thing the screen is for. It is not deleted — a desktop has room for it,
    // and it is the sentence that says nobody has to approve any of this — but
    // on a phone the shell already writes "Away" above it and "Worth knowing"
    // repeats the lock chip word for word further down.
    const html = readPage('away.html');

    assert.match(html, /x-text="intro"/, 'the desktop lost the sentence that says nobody approves this');
    assert.match(html, /html\.shell-mobile \.aw-title-block \{ display: none/,
        'a phone still reads a standfirst before it can reach the calendar');
    assert.match(html, /class="aw-title-block/, 'nothing carries the class the rule selects on');
});

test('every rule in the Away stylesheet actually closes its comment', () => {
    // HOW THIS BROKE. A comment gained a paragraph and the `*/` ended up in the
    // middle of it, so everything after — including `overflow: hidden` on the
    // rail — was silently dropped. The page still rendered; it just stopped
    // clipping, and twelve months of calendar hung off the side of the phone.
    // Nothing else here can see a stylesheet, so nothing else could catch it.
    const html = readPage('away.html');
    const css = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'));

    let depth = 0;
    for (let i = 0; i < css.length - 1; i++) {
        if (css.startsWith('/*', i)) { depth++; i++; }
        else if (css.startsWith('*/', i)) { depth--; i++; }
        assert.ok(depth === 0 || depth === 1,
            'a comment closes twice or nests, around character ' + i);
    }
    assert.strictEqual(depth, 0, 'a comment is left open, so the rules after it never load');

    // And the rule that broke, specifically.
    assert.match(css, /\.aw-rail \{[^}]*overflow:\s*hidden/,
        'the rail does not clip, so the whole year of months shows');
});

test('the pinned tray carries its own safe-area inset', () => {
    // ⚠ A `position: fixed` box is laid against the VIEWPORT, so the body
    // padding mobile-shell.css uses to keep content clear of the home indicator
    // never reaches it. The tray had a flat 24px standing in for that — too
    // little on a phone that has an indicator, and 24px of nothing on every
    // phone and browser that does not. It now asks the device.
    const html = readPage('away.html');
    const css = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'));

    assert.match(css, /\.aw-tray \{[^}]*env\(safe-area-inset-bottom/,
        'the tray does not ask the device where the home indicator is');
    assert.match(html, /class="aw-tray fixed/, 'nothing carries the class the rule selects on');
    assert.doesNotMatch(html, /class="aw-tray fixed[^"]*\bpb-\d/,
        'a flat bottom padding is fighting the safe-area inset');

    // The scroll above it clears two different trays, because a clash adds a
    // whole panel to it. One number would either hide the last card behind the
    // warning or leave a hole under it.
    assert.match(html, /hasClash \? 'aw-tray-clearance-clash' : 'aw-tray-clearance'/,
        'the scroll clears one size of tray but the tray has two');
    ['aw-tray-clearance', 'aw-tray-clearance-clash'].forEach(name => {
        assert.match(css, new RegExp('\\.' + name + ' \\{[^}]*padding-bottom'),
            name + ' is used but never defined, so the tray covers the last card');
    });
});

// ── The Calendar's months, on a rail ──────────────────────────────────────────
//
// The same rail the Away screen runs on, and the same reason: paging used to
// swap one grid for another, so somebody reading across a month boundary lost
// what they had just been looking at. The difference here is that a month has
// EVENTS in it, which have to be fetched — so the rail's real cost is the load,
// and everything below is about that load covering what the rail draws.

function railedCalendar(rows) {
    const asked = [];
    const page = withAlpine(loadComponent('calendar.js', 'calendarPage', {
        EventsStore: Object.assign({}, require('../public/events-store.js'), {
            async loadCalendar(db, opts) { asked.push(opts); return rows || []; },
        }),
    }));
    page.personId = 'p1';
    page.today = '2026-08-05';
    page.month = '2026-08';
    page.railAnchor = '2026-06';
    page._asked = asked;
    return page;
}

test('the rail draws five months, with the one on screen in the middle', () => {
    const page = railedCalendar();

    assert.strictEqual(page.railMonths.map(m => m.month).join(),
        '2026-06,2026-07,2026-08,2026-09,2026-10');
    assert.strictEqual(page.railIndex, 2);
    assert.strictEqual(page.railMonths[2].label, 'August 2026');

    // Every month drawn has a grid of its own — that is what there is to slide.
    page.railMonths.forEach(m => {
        assert.ok(m.cells.length >= 35, m.month + ' was drawn without its days');
    });
});

test('every month on the rail is drawn, and only the one on screen is reachable', () => {
    // Five months of days are in the DOM. Without `inert` a keyboard would tab
    // through four months nobody can see.
    const page = railedCalendar();
    assert.strictEqual([0, 1, 2, 3, 4].map(i => page.onRail(i)).join(),
        'false,false,true,false,false');

    const html = readPage('calendar.html');
    assert.strictEqual((html.match(/:inert="!onRail\(i\)"/g) || []).length, 2,
        'a layout draws the rail without making the months off it inert');
});

test('the load covers the whole rail, not just the month on screen', async () => {
    // A month you can slide to but cannot see the contents of is the swap this
    // replaced, one frame later.
    const page = railedCalendar();
    await page.load();

    assert.deepStrictEqual({ from: page._asked[0].from, to: page._asked[0].to },
        { from: '2026-06-01', to: '2026-10-31' });
});

test('paging inside the rail slides without going back to the database', async () => {
    // The second thing the rail bought, after the animation. Five months are in
    // hand, so most presses cost nothing at all.
    const page = railedCalendar();
    await page.load();
    const reads = page._asked.length;

    await page.nextMonth();
    assert.strictEqual(page.month, '2026-09');
    assert.strictEqual(page.railIndex, 3, 'the window did not move along the rail');
    assert.strictEqual(page._asked.length, reads, 'a month already in hand was fetched again');

    await page.prevMonth();
    await page.prevMonth();
    assert.strictEqual(page.month, '2026-07');
    assert.strictEqual(page.railIndex, 1);
    assert.strictEqual(page._asked.length, reads, 'going back re-read months already drawn');
});

test('the rail re-centres before it runs out, and reads only what it grew into', async () => {
    // ⚠ RE-CENTRING KEEPS ONE MONTH SPARE ON THE SIDE BEING HEADED FOR, so the
    // month slid to is always already drawn and already loaded. Landing on the
    // last month of the rail and re-centring afterwards would mean sliding onto
    // an empty grid.
    const page = railedCalendar();
    await page.load();

    await page.nextMonth();   // 09, index 3
    await page.nextMonth();   // would be index 4 — re-centres first
    assert.strictEqual(page.month, '2026-10');
    assert.strictEqual(page.railIndex, 2, 'the month on screen is not back in the middle');
    assert.strictEqual(page.railMonths.map(m => m.month).join(),
        '2026-08,2026-09,2026-10,2026-11,2026-12');
    assert.deepStrictEqual({ from: page._asked[1].from, to: page._asked[1].to },
        { from: '2026-08-01', to: '2026-12-31' });
});

test('the way back appears once there is somewhere to come back from', () => {
    const page = railedCalendar();          // today is 2026-08-05, month is 2026-08

    assert.strictEqual(page.awayFromToday, false, 'a way back was offered from where it leads');
    page.month = '2026-09';
    assert.strictEqual(page.awayFromToday, true);
    page.month = '2026-07';
    assert.strictEqual(page.awayFromToday, true, 'the past is somewhere to come back from too');
});

test('both layouts carry a way back to today, and the phone shows its only once you are away', () => {
    // MOS-41: on the phone a day or a week off today counts as away, and
    // Today appears only then — before that it fights the switch for room.
    const html = readPage('calendar.html');
    const phoneAt = html.indexOf('class="cal-phone-only mt-md');
    const backs = [...html.matchAll(/goToToday\(\)/g)].map(m => m.index);

    assert.strictEqual(backs.length, 2, 'a layout is without a way back to today');
    // The desktop toolbar lives inside the month's own section, which comes
    // after the phone block in the page.
    const deskAt = html.indexOf('cal-desktop-only cal-toolbar');
    assert.ok(backs[0] > phoneAt && backs[0] < deskAt, 'the phone row has no way back');
    assert.ok(backs[1] > deskAt, 'the desktop toolbar has no way back');

    // Each is gated on the getter, so neither can be pressed to no effect.
    const phone = html.slice(backs[0] - 400, backs[0] + 400);
    const desktop = html.slice(backs[1] - 400, backs[1] + 400);
    assert.ok(/:disabled="!awayFromToday"/.test(desktop),
        'the desktop way back stays live on the month it goes to');
    assert.ok(/x-show="phoneAwayFromToday"/.test(phone),
        'the phone way back shows when it would do nothing');
    assert.ok(/m-btn__label">Today</.test(phone), 'the phone way back says Today');
});

test('opening the page puts the rail on this month, not on the first one drawn', async () => {
    // ⚠ THE RAIL DOES NOT START WHERE IT LOOKS LIKE IT SHOULD. This month is the
    // third of the five, so a rail left where it was built shows the month two
    // back — and the heading, the list and the "you" block all still say this
    // one. August written over a grid of June, with nothing to contradict it.
    const months = Array.from({ length: 5 }, (_, i) => ({ offsetLeft: i * 400 }));
    const page = withAlpine(loadComponent('calendar.js', 'calendarPage', {
        EventsStore: Object.assign({}, require('../public/events-store.js'), {
            async loadCalendar() { return []; },
            async loadVisibleSeries() { return []; },
        }),
        auth: { onAuthStateChanged(cb) { cb({ uid: 'u1' }); } },
        getUserData: async () => ({ personId: 'p1', permissionLevel: 'editor' }),
    }));
    page.$refs.monthRailWide = {
        offsetParent: {}, offsetWidth: 400, querySelectorAll: () => months,
    };
    page.month = '2026-08';

    await page.init();

    assert.strictEqual(page.railIndex, 2);
    assert.strictEqual(page.railShift, 800, 'the calendar opened on a month it was not showing');
    assert.strictEqual(page.railSnap, false, 'the easing was left off');
});

test('the easing stays off until the browser has actually drawn the re-anchoring', async () => {
    // ⚠ THE BUG THIS EXISTS FOR: re-centring turned the easing off and straight
    // back on again inside microtasks. The browser only decides what to animate
    // when it comes to draw, and by then the class had been and gone — so it
    // eased the SUM of the re-anchor and the step. That sum points backwards,
    // and the rail slid the wrong way on every other press.
    //
    // A frame callback runs BEFORE its frame is drawn, so one is not enough.
    const frames = [];
    const page = withAlpine(loadComponent('calendar.js', 'calendarPage', {
        EventsStore: Object.assign({}, require('../public/events-store.js'), {
            async loadCalendar() { return []; },
        }),
        requestAnimationFrame: fn => frames.push(fn),
    }));
    page.month = '2026-08';
    page.railAnchor = '2026-06';

    const done = page.recentreRail('2026-10');
    assert.strictEqual(page.railSnap, true, 'the easing was never turned off');
    assert.strictEqual(frames.length, 1, 'the release did not wait for a frame at all');

    frames.shift()();
    assert.strictEqual(page.railSnap, true,
        'the easing came back on inside the frame, before it was drawn');
    assert.strictEqual(frames.length, 1, 'the release waited for only one frame');

    frames.shift()();
    await done;
    assert.strictEqual(page.railSnap, false, 'the easing never came back');
});

test('a month too far to slide to is landed on, not slid to', async () => {
    // "Today" from six months away, or a date typed into the address bar. There
    // is nothing between here and there to slide past, so it rebuilds around
    // the target rather than animating through half a year.
    const page = railedCalendar();
    await page.load();

    await page.goToMonth('2027-03');

    assert.strictEqual(page.month, '2027-03');
    assert.strictEqual(page.railIndex, 2, 'a jump left the rail pointing somewhere else');
    assert.strictEqual(page.railMonths[2].month, '2027-03');
    assert.deepStrictEqual({ from: page._asked[1].from, to: page._asked[1].to },
        { from: '2027-01-01', to: '2027-05-31' });
});

test('the list and the "you" block still mean the month on screen, not the rail', async () => {
    // ⚠ THE ONE THING THE RAIL LOAD COULD HAVE BROKEN. `occurrences` holds five
    // months now, so anything meaning "this month" has to say so — or the list
    // shows five of them and "You in August" answers for the summer.
    const page = railedCalendar([
        { id: 'jul', date: '2026-07-12', name: 'Sunday Service', seriesId: 'sunday_service',
          assignments: [{ personId: 'p1', roleSlug: 'coffee', slotId: 's1', state: 'pending', label: 'Coffee' }] },
        { id: 'aug', date: '2026-08-09', name: 'Sunday Service', seriesId: 'sunday_service',
          assignments: [{ personId: 'p1', roleSlug: 'coffee', slotId: 's1', state: 'pending', label: 'Coffee' }] },
        { id: 'sep', date: '2026-09-06', name: 'Sunday Service', seriesId: 'sunday_service', assignments: [] },
    ]);
    await page.load();

    assert.strictEqual(page.occurrences.length, 3, 'the rail load did not bring the neighbours');
    assert.strictEqual(page.monthRows.map(o => o.id).join(), 'aug',
        'the month on screen took in its neighbours');
    assert.strictEqual(page.groups.flatMap(g => g.events.map(e => e.id)).join(), 'aug',
        'the list is showing five months');
    assert.strictEqual(page.myCommitments.map(c => c.date).join(), '2026-08-09',
        '"You in August" answered for July as well');
    assert.strictEqual(page.seriesFilters.map(f => f.count).join(), '1',
        'the Show filters counted months nobody is looking at');

    // But the GRIDS are built from everything, so a month waiting off to the
    // side already has its dots before you reach it.
    assert.ok(page.railMonths[1].cells.some(c => c.date === '2026-07-12' && c.events.length),
        'the month next door slides in empty and fills afterwards');
});

test('a swipe across the calendar turns the month the way paper would', async () => {
    const page = railedCalendar();
    await page.load();
    const drag = (dx, dy) => page.swipeFrom({ changedTouches: [{ clientX: 200, clientY: 300 }] })
        || page.swipeTo({ changedTouches: [{ clientX: 200 + dx, clientY: 300 + dy }] });

    await drag(-90, 4);
    assert.strictEqual(page.month, '2026-09', 'swiping left did not go forward');
    await drag(90, -4);
    assert.strictEqual(page.month, '2026-08', 'swiping right did not come back');

    // A scroll is not a swipe, and a nudge is not either.
    await drag(-20, 0);
    assert.strictEqual(page.month, '2026-08', 'a nudge inside the tap slop turned the month');
    await drag(-60, 200);
    assert.strictEqual(page.month, '2026-08', 'scrolling the page turned the month sideways');

    // A release with no matching press is not a gesture at all.
    page.swipe = null;
    await page.swipeTo({ changedTouches: [{ clientX: 40, clientY: 300 }] });
    assert.strictEqual(page.month, '2026-08');
});

test('the rail is slid by transform, and the phone can swipe it', () => {
    const html = readPage('calendar.html');

    assert.strictEqual((html.match(/x-ref="monthRail(Wide)?"/g) || []).length, 2,
        'the two layouts no longer carry one rail each');
    assert.strictEqual((html.match(/:style="railStyle"/g) || []).length, 2);
    assert.match(html, /@touchstart="swipeFrom\(\$event\)"/, 'the calendar cannot be swiped');

    const css = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'));
    assert.match(css, /\.cal-rail-months \{[^}]*overflow:\s*hidden/, 'the rail does not clip');
    assert.match(css, /\.cal-rail-months \{[^}]*touch-action:\s*pan-y/,
        'the rail takes vertical gestures, so the page cannot be scrolled past it');
    assert.match(css, /\.cal-rail-track \{[^}]*transition:\s*transform/, 'nothing eases the slide');
    assert.match(css, /cal-rail-snap \{ transition: none/,
        're-anchoring the rail glides sideways for no reason');
    assert.match(css, /prefers-reduced-motion[\s\S]{0,120}cal-rail-track/,
        'the slide is imposed on somebody who asked for less movement');
});

test('the rail is gated from a wrapper, and the two layouts do not share a ref', () => {
    // ⚠ TWO BUGS THE TESTS COULD NOT SEE, both found by opening the page.
    //
    // ONE REF, TWO RAILS. Both layouts carry a rail and both are always in the
    // DOM — they are swapped by a CSS class, not by `x-if`. Sharing a ref name
    // meant `$refs` kept whichever registered last, which was the desktop's,
    // and inside a display:none block every offset reads zero. The rail simply
    // never moved, silently.
    //
    // AND THE GATE GOES ON A WRAPPER. With `x-show="view === 'month'"` on the
    // rail element itself the directive stopped re-evaluating after the first
    // render — the strip was hidden at load (a phone starts on the list) and
    // never came back when you switched to Month, while every other binding on
    // the page kept reacting.
    const html = readPage('calendar.html');

    assert.match(html, /x-ref="monthRail"/, 'the phone rail lost its ref');
    assert.match(html, /x-ref="monthRailWide"/, 'the desktop rail lost its ref');
    assert.strictEqual((html.match(/x-ref="monthRail"/g) || []).length, 1,
        'both layouts answer to one ref again, so the slide measures the hidden one');

    const railTag = html.slice(html.indexOf('<div class="cal-rail-months" x-ref="monthRail"'),
        html.indexOf('>', html.indexOf('<div class="cal-rail-months" x-ref="monthRail"')));
    assert.doesNotMatch(railTag, /x-show/,
        'the gate is back on the rail element, where it stops re-evaluating');

    const page = loadComponent('calendar.js', 'calendarPage');
    assert.ok('rail' in page, 'nothing picks which of the two rails is the live one');
});

test('paging never blanks the calendar to fetch months nobody is looking at', () => {
    // REPORTED FROM THE PREVIEW: "every two slides it still does a hard
    // reload". Every other press re-centres the rail and reads the months it
    // has just grown into — and `load` set `loading`, which hides the whole
    // page behind a spinner. So the calendar vanished mid-slide and came back,
    // which is exactly what a page reloading itself looks like.
    //
    // The read is real and still happens. It just says nothing, because what is
    // on screen was already in hand before the press.
    const seen = [];
    const page = withAlpine(loadComponent('calendar.js', 'calendarPage', {
        EventsStore: Object.assign({}, require('../public/events-store.js'), {
            async loadCalendar() { seen.push('loading=' + page.loading); return []; },
        }),
    }));
    page.personId = 'p1';
    page.today = '2026-08-05';
    page.month = '2026-08';
    page.railAnchor = '2026-06';

    return page.load()
        .then(() => {
            assert.strictEqual(seen[0], 'loading=true', 'the first read draws nothing and says nothing');
            return page.nextMonth();          // inside the rail — no read at all
        })
        .then(() => {
            assert.strictEqual(seen.length, 1, 'a month already in hand was fetched again');
            return page.nextMonth();          // re-centres, so it tops up
        })
        .then(() => {
            assert.strictEqual(seen.length, 2, 'the rail grew without reading what it grew into');
            assert.strictEqual(seen[1], 'loading=false',
                'the calendar was hidden behind a spinner to fetch a month nobody had asked for');
            assert.strictEqual(page.loading, false);
        });
});

test('a quiet read that fails keeps the months already on screen', () => {
    // Emptying a calendar somebody is reading because the month after next
    // could not be fetched is a far worse answer than the sentence.
    let first = true;
    const page = withAlpine(loadComponent('calendar.js', 'calendarPage', {
        EventsStore: Object.assign({}, require('../public/events-store.js'), {
            async loadCalendar() {
                if (first) {
                    first = false;
                    return [{ id: 'a', date: '2026-08-09', name: 'Sunday Service', assignments: [] }];
                }
                const e = new Error('nope'); e.code = 'unavailable'; throw e;
            },
        }),
    }));
    page.personId = 'p1';
    page.today = '2026-08-05';
    page.month = '2026-08';
    page.railAnchor = '2026-06';

    return page.load()
        .then(() => page.nextMonth())
        .then(() => page.nextMonth())        // re-centres, tops up, fails
        .then(() => {
            assert.strictEqual(page.occurrences.length, 1, 'the calendar emptied itself over a failed top-up');
            assert.ok(page.error, 'it failed silently instead');
            assert.strictEqual(page.loading, false);
        });
});

test('paging in List leaves the rail right, not parked on the wrong month', () => {
    // ⚠ A HIDDEN RAIL MEASURES ZERO, AND ZERO IS A REAL ANSWER — it is the
    // first month drawn, two back from the one you are on. The arrows live in
    // the header row and work in List, where the grid is not laid out, so
    // paging there wrote a shift of nothing and you found out on switching to
    // Month: a heading saying September over a grid showing July.
    let measured = 0;
    const page = withAlpine(loadComponent('calendar.js', 'calendarPage', {
        EventsStore: Object.assign({}, require('../public/events-store.js'), {
            async loadCalendar() { return []; },
        }),
    }));
    page.personId = 'p1';
    page.today = '2026-08-05';
    page.month = '2026-08';
    page.railAnchor = '2026-06';
    page.view = 'list';
    page.railShift = 999;   // whatever it was left on

    // A rail that is in the DOM but not laid out — exactly what List gives.
    const hidden = { offsetParent: null, offsetWidth: 0, querySelectorAll: () => { measured++; return []; } };
    page.$refs = { monthRail: hidden, monthRailWide: hidden };
    page.phone = true;

    return page.nextMonth().then(() => {
        assert.strictEqual(page.month, '2026-09', 'the arrow did not turn the month');
        assert.strictEqual(page.railShift, 999,
            'a rail nobody can see was measured, and answered zero');
        assert.strictEqual(measured, 0, 'it went looking for months in a box with no layout');

        // And switching to Month is where it catches up.
        const laid = {
            offsetParent: {}, offsetWidth: 358,
            querySelectorAll: () => [{ offsetLeft: 0 }, { offsetLeft: 358 }, { offsetLeft: 716 },
                { offsetLeft: 1074 }, { offsetLeft: 1432 }],
        };
        page.$refs = { monthRail: laid, monthRailWide: laid };
        page.setView('month');

        assert.strictEqual(page.view, 'month');
        assert.strictEqual(page.railShift, 1074,
            'the grid came back showing a month the heading disagrees with');
    });
});

// ── x-show hides; it does not guard ───────────────────────────────────────────

test('nothing dereferences the very thing its x-show is checking for', () => {
    // REPORTED FROM THE LIVE SITE, as a console full of
    // "Cannot read properties of null (reading 'label')".
    //
    // `x-show` sets display:none. It does NOT stop the other directives on the
    // same element being evaluated — so `x-text="'You · ' + ev.mine.label"`
    // guarded by `x-show="ev.mine"` threw on every event you were not on. It
    // threw SILENTLY: Alpine swallows a failed expression and leaves the
    // element blank, which is exactly what a hidden element looks like, so
    // nothing on screen was wrong and nothing in this suite could see it.
    //
    // The fix is a ternary in the expression itself. This is the check that
    // says so, across every page rather than the one that reported it.
    const ATTR = /(x-show|x-text|x-html)\s*=\s*"([^"]*)"/g;
    const offenders = [];

    fs.readdirSync(PUBLIC).filter(f => f.endsWith('.html')).forEach(file => {
        const html = readPage(file);
        (html.match(/<[a-zA-Z][^>]*>/g) || []).forEach(tag => {
            const attrs = {};
            let m;
            ATTR.lastIndex = 0;
            while ((m = ATTR.exec(tag))) if (!(m[1] in attrs)) attrs[m[1]] = m[2];

            const guard = (attrs['x-show'] || '').trim();
            // Only a bare path can be read as "this thing exists". Anything with
            // an operator in it is already saying something more careful.
            if (!guard || !/^[\w$.]+$/.test(guard)) return;

            ['x-text', 'x-html'].forEach(key => {
                const expr = attrs[key];
                if (!expr) return;
                const reaches = new RegExp(guard.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\.');
                // Saying it again in the expression is the fix — a ternary, a
                // short-circuit, or optional chaining (which never reaches the
                // `.` this looks for, so it passes without being named).
                const guarded = new RegExp(
                    guard.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*(\\?|&&)');
                if (reaches.test(expr) && !guarded.test(expr)) {
                    offenders.push(file + ': x-show="' + guard + '" with ' + key + '="' + expr + '"');
                }
            });
        });
    });

    assert.deepStrictEqual(offenders, [],
        'x-show hides an element, it does not stop its own directives running:\n  ' +
        offenders.join('\n  '));
});

// ── The two lanes on the Recurring Events page ────────────────────────────────

test('a member is shown the events that repeat rather than a wall', () => {
    // This page used to answer a member with "this one is for editors". But
    // "what runs every week, and until when?" is an ordinary question for
    // anybody in the church, and the Calendar answers it a month at a time,
    // which is the wrong shape for a thing defined by its pattern.
    const page = loadComponent('recurring-events.js', 'recurringEventsPage');
    page.loading = false;

    page.rank = 'viewer';
    assert.ok(page.browsing, 'a viewer is walled out of the list of what repeats');
    assert.ok(!page.isEditor);

    page.rank = 'member';
    assert.ok(page.browsing);

    page.rank = 'editor';
    assert.ok(!page.browsing, 'an editor was sent down the read-only lane');

    // Signed out is a door, not a wall, and stays its own answer.
    page.rank = null;
    assert.ok(!page.browsing && page.signedOut);
});

test('the browse lane opens one event beside the list, not under it', async () => {
    // It was an accordion — rows that opened under themselves — because there
    // was no pane to open into. Since MS-229 both lanes are the same split:
    // list on the left, the one you picked on the right. So picking is a
    // SELECTION, and the read it fires is the one that matters here.
    const filters = [];
    const query = {
        where(field, op, value) { filters.push({ field, op, value }); return query; },
        async get() { return { docs: [] }; },
    };
    const fakeDb = { collection: () => query };

    const page = loadComponent('recurring-events.js', 'recurringEventsPage', { db: fakeDb });
    page.rank = 'member';
    page.personId = 'p1';
    page.series = [
        { id: 'midweek', name: 'Midweek', recurrence: { freq: 'weekly', weekday: 3, startDate: '2026-01-07' } },
    ];

    await page.pickSeries('midweek');
    assert.strictEqual(page.seriesId, 'midweek');
    assert.strictEqual(page.error, '', 'opening an event as a member failed the read');

    // ⚠ The member's read is constrained like every other. Unconstrained it does
    // not return fewer rows, it errors — and the error reads as "this event has
    // no dates", which is exactly what this lane exists to answer.
    assert.ok(filters.some(f => f.field === 'visibility' && f.op === 'in'),
        'the browse lane reads occurrences without naming a rung');

    // On a phone the pane IS the screen, so picking a row is a navigation and
    // the shell's arrow has somewhere to come back to.
    assert.strictEqual(page.phonePane, true, 'picking an event did not open it on a phone');
});

test('a member reaches Dates and a read-only Event, never a tab that writes', () => {
    // Since MS-287 both roles share one pane (MS-229's, which used to fork
    // into an editor's four tabs and a member's separate flat list). A
    // member's safety is no longer "a separate lane with no tab bar" — it is
    // that `tabs` never hands them an editor-only id.
    const page = loadComponent('recurring-events.js', 'recurringEventsPage');
    page.rank = 'member';
    // Loose deepEqual, not deepStrictEqual — `tabs` builds its list inside the
    // sandboxed component, so the array is a different realm's Array from the
    // literal on the right, and deepStrictEqual's prototype check would fail
    // on that alone. The same reason most array assertions in this file use
    // deepEqual against a loadComponent page.
    // Announcements is shared, the way The event is: a member reads the title
    // and the prose, and the write controls sit behind announcementTab().editable.
    assert.deepEqual(page.tabs.map(t => t.id), ['dates', 'event', 'printables', 'announcements'],
        'a member is offered a tab that writes');

    page.rank = 'editor';
    assert.deepEqual(page.tabs.map(t => t.id), ['dates', 'event', 'printables', 'announcements', 'rota', 'roles', 'who']);
});

test('the browse lane offers nothing that writes', () => {
    // Dates, The event, and Announcements are what a member can reach (proven
    // by the test above). Dates must carry nothing that writes at all; the Event tab
    // is SHARED with an editor, so its write controls are still in the
    // markup — they just have to sit behind their own `x-show="isEditor"`
    // (or `patternEditable`, which is isEditor under a different name),
    // never bare in a block a member reads too.
    const html = readPage('recurring-events.html');

    const datesTab = html.slice(html.indexOf("tab === 'dates'"), html.indexOf("tab === 'roles'"));
    [
        'takeEverybodyOff', 'draftHref', 'toggle(', 'clearSelection',
        'seriesDraft', 'setColour', 'setSeriesVisibility', 'askRemoveSeriesRole',
        'addPairRule', 'openPattern',
    ].forEach(control => {
        assert.ok(datesTab.indexOf(control) === -1,
            'the Dates tab offers ' + control + ', which a member may not do');
    });
    assert.ok(/dateHref\(/.test(datesTab), 'a member cannot reach a single date from Dates');

    const eventTab = html.slice(html.indexOf("tab === 'event'"), html.indexOf("tab === 'who'"));
    const editableFields = eventTab.match(/<div class="re-fields" x-show="isEditor">[\s\S]*?<\/div>\s*<\/div>/);
    assert.ok(editableFields, 'the Event tab\'s editable fields are not behind x-show="isEditor"');
    // MS-721: the typed fields save themselves (:value + editSeries), no x-model.
    [':value="seriesDraft.name"', ':value="seriesDraft.location"',
     ':value="seriesDraft.description"', 'saveSeriesTime(', 'saveSeriesDetails()']
        .forEach(control => {
            assert.ok(editableFields[0].indexOf(control) !== -1,
                'the Event tab lost its editable ' + control);
        });

    assert.match(eventTab, /class="re-swatches" x-show="isEditor"/,
        'the colour picker is offered to a member');
});

test('both roles land on Dates by default', async () => {
    // A member's old effective default was "Coming up", which is Dates now.
    // An editor's old default was Rota — changed on review of this ticket:
    // "what's next" should not need a grid read first, for either role.
    const Store = Object.assign({}, require('../public/events-store.js'), {
        async loadVisibleSeries() { return []; },
    });
    const fakeDb = {
        collection: () => ({
            get: async () => ({ docs: [] }),
            where: () => ({ get: async () => ({ docs: [] }) }),
        }),
    };

    const member = loadComponent('recurring-events.js', 'recurringEventsPage', {
        EventsStore: Store,
        auth: { onAuthStateChanged(cb) { cb({ uid: 'u1' }); } },
        getUserData: async () => ({ personId: 'p1', permissionLevel: 'member' }),
        db: fakeDb,
    });
    await member.init();
    assert.strictEqual(member.tab, 'dates');

    const editor = loadComponent('recurring-events.js', 'recurringEventsPage', {
        EventsStore: Store,
        auth: { onAuthStateChanged(cb) { cb({ uid: 'u2' }); } },
        getUserData: async () => ({ personId: 'p2', permissionLevel: 'editor' }),
        db: fakeDb,
    });
    await editor.init();
    assert.strictEqual(editor.tab, 'dates');
});

// ── The Dates tab reads "today forward", not wherever Rota is paged ──────────

test('the Dates tab stays anchored to today, however far the Rota tab has paged', () => {
    // "Scope matches today's member list: upcoming dates only, no
    // earlier/later paging" — the Rota tab's own `anchor` moves when an
    // editor pages it, and the Dates tab a member reads must not move with
    // it. Ten weekly dates, paged five along, prove the two windows differ.
    const page = loadComponent('recurring-events.js', 'recurringEventsPage', {
        DateUtils: Object.assign({}, require('../public/date-utils.js'), {
            todayStr: () => '2026-08-01',
        }),
    });
    page.rank = 'editor';
    page.allDates = ['2026-08-02', '2026-08-09', '2026-08-16', '2026-08-23',
        '2026-08-30', '2026-09-06', '2026-09-13', '2026-09-20', '2026-09-27', '2026-10-04'];

    assert.deepEqual(page.upcomingDates, page.allDates.slice(0, 8),
        'the Dates tab is not the first 8 dates from today');

    // An editor pages the Rota tab five dates along.
    page.anchor = '2026-09-06';
    assert.deepEqual(page.dates, page.allDates.slice(5),
        'the Rota window did not move the way paging is supposed to move it');

    // The Dates tab is unmoved.
    assert.deepEqual(page.upcomingDates, page.allDates.slice(0, 8),
        'paging the Rota tab moved the Dates tab too');
});

test('a member never triggers the Rota tab\'s own read', () => {
    // Rota is editor-only now (MS-287) — a member has no tab that shows it,
    // so `choose` must not spend a read on it either.
    const reads = [];
    const Store = Object.assign({}, require('../public/events-store.js'), {
        async loadSeriesWindow(db, seriesId, opts) { reads.push(opts); return {}; },
    });
    const page = loadComponent('recurring-events.js', 'recurringEventsPage', {
        EventsStore: Store,
        DateUtils: Object.assign({}, require('../public/date-utils.js'), {
            todayStr: () => '2026-08-01',
        }),
    });
    page.rank = 'member';
    page.series = [{ id: 'midweek', name: 'Midweek', recurrence: { freq: 'weekly', weekday: 3, startDate: '2026-08-05' } }];

    return page.choose('midweek').then(() => {
        assert.strictEqual(reads.length, 1, 'a member triggered more than the Dates tab\'s one read');
    });
});

// ── Where "back" goes ─────────────────────────────────────────────────────────

test('a series goes back to the list of what repeats, a date to the Calendar', () => {
    // A pattern has no chip on the Calendar — the Calendar draws dates — so a
    // series is only ever reached from the Recurring Events list. Sending it
    // back to the Calendar ended the journey somewhere that could not show the
    // thing just left.
    const series = loadComponent('calendar-event.js', 'eventDetailPage',
        { location: { search: '?series=midweek', href: '' } });
    assert.strictEqual(series.backHref, 'recurring-events.html?series=midweek');
    assert.strictEqual(series.backLabel, 'Recurring events');

    const date = loadComponent('calendar-event.js', 'eventDetailPage',
        { location: { search: '?id=midweek_2026-07-15', href: '' } });
    assert.strictEqual(date.backHref, 'calendar.html', 'one date belongs to the Calendar');
    assert.strictEqual(date.backSentence, 'Back to the calendar');

    // Making an event that REPEATS is a journey that starts on that list too —
    // `?repeats=1` is the list's own doing.
    const making = loadComponent('calendar-event.js', 'eventDetailPage',
        { location: { search: '?new=1&repeats=1', href: '' } });
    assert.strictEqual(making.backHref, 'recurring-events.html');

    const makingOne = loadComponent('calendar-event.js', 'eventDetailPage',
        { location: { search: '?new=1', href: '' } });
    assert.strictEqual(makingOne.backHref, 'calendar.html');
});

test('the Event page says the way back once, and every exit reads it', () => {
    // The header arrow and the create form's Cancel. (It was three until MS-229
    // took the series body off this page.) A hard-coded literal is a chance for
    // one exit to keep pointing at the Calendar after the others moved.
    const html = readPage('calendar-event.html');
    const hardCoded = (html.match(/href="calendar\.html"/g) || []).length;
    assert.strictEqual(hardCoded, 0,
        'a way out of the Event page still points at the Calendar whatever it is showing');
    const bound = (html.match(/:href="backHref"/g) || []).length;
    assert.ok(bound >= 2,
        'not every way out of the Event page reads the same answer (found ' + bound + ')');
});

// ── A Files tab that reads as empty when it is not ───────────────────────────
//
// Occurrences are sparse, and the rule on both subcollections reads the
// OCCURRENCE's stamped visibility. An EMPTY query succeeds — no document is
// returned for the rule to judge — but the moment there is one file the whole
// query is refused. That refusal used to be swallowed into an empty list, so a
// tab full of files drew as an empty one, and only creating a new document
// (which writes the date) brought the old ones back.

// Linked Resources read beside the files and are refused with them (one rule,
// held identical by firestore-event-visibility-rules.test.js); these tests are
// about the files, so the links read empty unless a test says otherwise.
function filesStore(overrides) {
    return Object.assign({}, require('../public/events-store.js'),
        { async loadResourceLinks() { return []; } }, overrides);
}

function refusal() {
    const e = new Error('Missing or insufficient permissions.');
    e.code = 'permission-denied';
    return e;
}

test('a Files tab refused because the date was never written repairs itself', async () => {
    let written = 0;
    const Store = filesStore({
        async loadAttachments() {
            if (!written) throw refusal();
            return [{ id: 'a1', name: 'Flyer.pdf' }];
        },
        async loadEventDocuments() {
            if (!written) throw refusal();
            return [{ id: 'd1', title: 'Agenda' }];
        },
        async ensureOccurrenceDocument() { written++; return true; },
    });

    const page = loadComponent('calendar-event.js', 'eventDetailPage', { EventsStore: Store, db: {} });
    page.rank = 'editor';

    await page.loadFilesTab({
        id: 'app_grid_2026-09-03', seriesId: 'app_grid', date: '2026-09-03', stored: false,
    });

    assert.strictEqual(written, 1, 'the date was never written, so the files stayed hidden');
    assert.strictEqual(page.attachments.length, 1);
    assert.strictEqual(page.documents.length, 1);
    assert.strictEqual(page.filesError, '');
});

test('a date that already exists is never written to just because a read failed', async () => {
    // A stored date whose files are refused is a real refusal. Writing it would
    // restamp an Event nobody asked us to touch.
    let written = 0;
    const Store = filesStore({
        async loadAttachments() { throw refusal(); },
        async loadEventDocuments() { throw refusal(); },
        async ensureOccurrenceDocument() { written++; return true; },
    });

    const page = loadComponent('calendar-event.js', 'eventDetailPage', { EventsStore: Store, db: {} });
    page.rank = 'editor';

    await page.loadFilesTab({ id: 'app_grid_2026-09-03', stored: true });

    assert.strictEqual(written, 0);
    assert.match(page.filesError, /could not be read/i);
});

test('a member who is refused is told, not shown an empty tab', async () => {
    // Only an editor may write the date, so there is nothing to repair — but
    // "nothing here" would be a lie, and the reason nobody could report this
    // bug precisely.
    let written = 0;
    const Store = filesStore({
        async loadAttachments() { throw refusal(); },
        async loadEventDocuments() { throw refusal(); },
        async ensureOccurrenceDocument() { written++; return true; },
    });

    const page = loadComponent('calendar-event.js', 'eventDetailPage', { EventsStore: Store, db: {} });
    page.rank = 'member';

    await page.loadFilesTab({ id: 'app_grid_2026-09-03', stored: false });

    assert.strictEqual(written, 0, 'a member must never write the date');
    // The component lives in a vm sandbox, so its [] is a different realm's
    // Array and deepStrictEqual refuses it on the prototype.
    assert.strictEqual(page.attachments.length, 0);
    assert.strictEqual(page.documents.length, 0);
    assert.match(page.filesError, /could not be read/i);
});

test('a Files tab that reads cleanly says nothing at all', async () => {
    const Store = filesStore({
        async loadAttachments() { return []; },
        async loadEventDocuments() { return [{ id: 'd1', title: 'Agenda' }]; },
        async ensureOccurrenceDocument() { throw new Error('must not be called'); },
    });

    const page = loadComponent('calendar-event.js', 'eventDetailPage', { EventsStore: Store, db: {} });
    page.rank = 'editor';

    await page.loadFilesTab({ id: 'app_grid_2026-09-03', stored: false });

    assert.strictEqual(page.filesError, '');
    assert.strictEqual(page.documents.length, 1);
});

// ── Resources linked to a date, and named in its words ───────────────────────

const LIBRARY = [
    { id: 'r1', kind: 'file', name: 'Romans study notes', storagePath: 'resources/r1/notes.pdf',
      contentType: 'application/pdf', size: 2048, folderId: 'f1' },
    { id: 'r2', kind: 'link', name: 'Sign-up sheet', url: 'https://docs.google.com/document/d/x' },
];

/**
 * @param {string} rank
 * @param {Array<{id: string}>} links
 * @param {Array<Array<*>>} writes
 */
function resourcesPageWith(rank, links, writes) {
    const Store = filesStore({
        async loadAttachments() { return []; },
        async loadEventDocuments() { return []; },
        async loadResourceLinks() { return links; },
        async ensureOccurrenceDocument() { return false; },
        /** @param {any} db @param {string} occurrenceId @param {string} resourceId @param {any} record */
        async linkResource(db, occurrenceId, resourceId, record) {
            writes.push(['link', occurrenceId, resourceId, record.linkedBy]);
        },
        /** @param {any} db @param {string} occurrenceId @param {string} resourceId */
        async unlinkResource(db, occurrenceId, resourceId) {
            writes.push(['unlink', occurrenceId, resourceId]);
        },
    });
    const Library = {
        async listResources() { return LIBRARY; },
        async listFolders() { return [{ id: 'f1', name: 'Bible studies', isFolder: true }]; },
    };
    const page = loadComponent('calendar-event.js', 'eventDetailPage',
        { EventsStore: Store, ResourcesStore: Library, db: {},
          location: { search: '?id=midweek_2026-07-15', href: 'https://m.app/calendar-event.html?id=midweek_2026-07-15' } });
    page.rank = rank;
    page.uid = 'u1';
    page.occurrence = { id: 'midweek_2026-07-15', seriesId: 'midweek', date: '2026-07-15', stored: true };
    return page;
}

test('a Resource linked to a date is listed by the library\'s name for it, with where it is filed', async () => {
    const page = resourcesPageWith('member', [{ id: 'r1' }], []);
    await page.loadFilesTab(page.occurrence);
    assert.strictEqual(page.linkedResources.length, 1);
    assert.strictEqual(page.linkedResources[0].resource.name, 'Romans study notes');
    assert.match(page.resourceMeta(page.linkedResources[0].resource), /Bible studies/);
});

test('a viewer, whom the library refuses, is not shown a link they could not open', async () => {
    const page = resourcesPageWith('viewer', [{ id: 'r1' }], []);
    await page.loadFilesTab(page.occurrence);
    assert.strictEqual(page.libraryRead, false, 'the library was read for an account it refuses');
    assert.strictEqual(page.linkedResources.length, 0);
});

test('a link to a deleted Resource is shown to an editor, who can remove it, and to nobody else', async () => {
    const editor = resourcesPageWith('editor', [{ id: 'gone' }], []);
    await editor.loadFilesTab(editor.occurrence);
    assert.strictEqual(editor.linkedResources.length, 1);
    assert.strictEqual(editor.linkedResources[0].resource, null);

    const member = resourcesPageWith('member', [{ id: 'gone' }], []);
    await member.loadFilesTab(member.occurrence);
    assert.strictEqual(member.linkedResources.length, 0);
});

test('an editor links a Resource to the date by its id, and the picker stops offering it', async () => {
    /** @type {Array<Array<*>>} */
    const writes = [];
    const page = resourcesPageWith('editor', [], writes);
    await page.loadFilesTab(page.occurrence);
    page.startResourcePicker('files');
    assert.strictEqual(page.pickableResources.length, 2);
    await page.pickResource(LIBRARY[0]);
    assert.deepStrictEqual(writes, [['link', 'midweek_2026-07-15', 'r1', 'u1']]);
    assert.strictEqual(page.resourcePicker, null);
    page.startResourcePicker('files');
    assert.deepStrictEqual(page.pickableResources.map(/** @param {any} r */ r => r.id), ['r2']);

    await page.unlinkResource(page.linkedResources[0]);
    assert.deepStrictEqual(writes[1], ['unlink', 'midweek_2026-07-15', 'r1']);
    assert.strictEqual(page.linkedResources.length, 0);
});

test('a Resource\'s address in a description reads as its name; any other address stays itself', async () => {
    const page = resourcesPageWith('member', [], []);
    await page.loadFilesTab(page.occurrence);
    const parts = page.describedParts(
        'Read https://m.app/resources.html?open=r1 first. Zoom: https://zoom.us/j/1');
    const links = parts.filter(/** @param {any} p */ p => p.kind !== 'text');
    assert.strictEqual(links[0].text, 'Romans study notes');
    assert.strictEqual(links[1].text, 'https://zoom.us/j/1');
});

test('a Resource the reader cannot see is not named in a description, only pointed at', () => {
    const page = resourcesPageWith('viewer', [], []);
    const [, link] = page.describedParts('See https://m.app/resources.html?open=r1');
    assert.strictEqual(link.text, 'a file in Resources');
    assert.strictEqual(link.resource, null);
});

test('picking a Resource for the description adds its full address to this date\'s words', async () => {
    const page = resourcesPageWith('editor', [], []);
    await page.loadFilesTab(page.occurrence);
    page.occurrenceDraft.description = 'Bring a Bible.';
    page.saveOccurrenceDetails = async () => {};
    page.startResourcePicker('description');
    await page.pickResource(LIBRARY[0]);
    assert.strictEqual(page.occurrenceDraft.description,
        'Bring a Bible.\nhttps://m.app/resources.html?open=r1');
});

// ── Event Details are live (MS-720, ADR 0081) ────────────────────────────────

function liveDetailsPage(opts) {
    const o = opts || {};
    const writes = [];
    let onNext = null;
    const fakeDb = {
        collection: name => ({
            doc: id => ({
                path: name + '/' + id,
                async get() { return { exists: true, id, data: () => ({ date: '2026-09-20' }) }; },
                async set(data) {
                    if (o.fail) throw new Error('Missing or insufficient permissions.');
                    writes.push({ path: name + '/' + id, data });
                },
            }),
        }),
    };
    const timers = [];
    const page = loadComponent('calendar-event.js', 'eventDetailPage', {
        db: fakeDb,
        LiveFields: require('../public/live-fields-core.js'),
        MosaicLiveRead: { watch: (ref, fn) => { onNext = fn; return () => { onNext = null; }; } },
        setTimeout: (fn) => { timers.push(fn); return timers.length; },
        clearTimeout: () => {},
    });
    page.rank = o.rank || 'editor';
    if (o.account) page.account = o.account;
    page.occurrence = Object.assign(
        { id: 'harvest', seriesId: null, date: '2026-09-20', name: 'Harvest', location: 'Hall' },
        o.occurrence || {});
    page.startOccurrenceDraft();
    return { page, writes, remote: (data, pending) => onNext && onNext({
        exists: true, data: () => data, metadata: { hasPendingWrites: !!pending },
    }) };
}

test('MS-720: the details panel has no Save button — it saves itself, with a chip and Retry', () => {
    const flat = readPage('calendar-event.html').replace(/\s+/g, ' ');
    assert.strictEqual(flat.indexOf('>Save details<'), -1, 'the one-off panel still has a Save button');
    assert.ok(flat.indexOf('x-show="canEditDetails && isOneOff"') !== -1);
    assert.ok(flat.indexOf('data-live-chip') !== -1);
    assert.ok(flat.indexOf('data-live-retry') !== -1, 'a failed save has no Retry');
    assert.ok(flat.indexOf('x-model="occurrenceDraft.') === -1, 'a box still edits a draft that never saves itself');
    ['name', 'date', 'time', 'endDate', 'location', 'description'].forEach(f => {
        assert.ok(flat.indexOf(`editDetail('${f}', $event.target.value)`) !== -1, f + ' does not save itself');
        assert.ok(flat.indexOf(`revertDetail('${f}')`) !== -1, f + ' has no Escape');
    });
    const html = readPage('calendar-event.html');
    assert.ok(html.indexOf('src="live-fields-core.js"') !== -1);
    assert.ok(html.indexOf('src="live-read.js"') !== -1);
});

test('MS-720: an edit saves only the changed field, once flushed (blur/Enter)', async () => {
    const { page, writes } = liveDetailsPage();
    assert.ok(page.liveDetails, 'an editor got no live controller');
    page.editDetail('location', 'Barn');
    assert.strictEqual(page.detailsChip, 'unsaved');
    await page.saveOccurrenceDetails();
    assert.deepStrictEqual(writes.map(w => w.path), ['event_occurrences/harvest']);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(writes[0].data)), { location: 'Barn' });
    assert.strictEqual(page.detailsChip, 'saved');
    assert.strictEqual(page.occurrence.location, 'Barn');
});

test('MS-720: a refused save says Not saved and keeps the typing', async () => {
    const { page } = liveDetailsPage({ fail: true });
    page.editDetail('name', 'Harvest Supper');
    await page.saveOccurrenceDetails();
    assert.strictEqual(page.detailsChip, 'failed');
    assert.match(page.detailsError, /insufficient permissions/);
    assert.strictEqual(page.occurrenceDraft.name, 'Harvest Supper');
});

test('MS-720: an empty name or a backwards span does not save', async () => {
    const { page, writes } = liveDetailsPage();
    page.editDetail('name', '  ');
    await page.saveOccurrenceDetails();
    page.editDetail('name', 'Harvest');
    page.editDetail('endDate', '2026-09-01');
    await page.saveOccurrenceDetails();
    assert.strictEqual(writes.length, 0);
    assert.strictEqual(page.detailsChip, 'unsaved');
});

test('MS-720: Escape puts back what was stored', () => {
    const { page } = liveDetailsPage();
    page.editDetail('name', 'Oops');
    page.revertDetail('name');
    assert.strictEqual(page.occurrenceDraft.name, 'Harvest');
    assert.strictEqual(page.detailsChip, 'saved');
});

test('MS-720: another editor\'s change lands in an untouched box, not in one being typed in', () => {
    const { page, remote } = liveDetailsPage();
    page.editDetail('name', 'Mine');
    remote({ name: 'Theirs', location: 'Barn', date: '2026-09-20' });
    assert.strictEqual(page.occurrenceDraft.name, 'Mine');
    assert.strictEqual(page.occurrenceDraft.location, 'Barn');
    remote({ name: 'Echo', location: 'Echo' }, true);
    assert.strictEqual(page.occurrenceDraft.location, 'Barn', 'our own echo was adopted');
});

test('MS-720: the boxes are offered only where firestore.rules let the write land', () => {
    const Levels = require('../public/account-levels-core.js');
    const member = Levels.buildPresetPermissions(Levels.PRESET_MEMBER);
    const custom = (key) => ({ permissionLevel: 'member', accountLevelId: 'level_custom_x',
        permissions: Object.assign({}, member, { [key]: true }) });

    assert.strictEqual(liveDetailsPage({ rank: 'editor' }).page.canEditDetails, true);
    assert.strictEqual(liveDetailsPage({ rank: 'elder' }).page.canEditDetails, true);
    assert.strictEqual(liveDetailsPage({ rank: 'member' }).page.canEditDetails, false);
    assert.strictEqual(liveDetailsPage({ rank: 'viewer' }).page.canEditDetails, false);
    // Editor ladder on the page, but the rules ask calendar.events.edit or
    // an editor level name: Roles Manager alone is not enough.
    const roles = liveDetailsPage({ rank: 'member', account: custom('roles.manager.edit') }).page;
    assert.strictEqual(roles.canEditDetails, false);
    assert.strictEqual(roles.liveDetails, null);
});

test('MS-720: a Roles-only or Files-only host starts no live details (no extra listener)', () => {
    for (const cfg of [{ rolesOnly: true }, { filesOnly: true }]) {
        let watched = 0;
        const page = loadComponent('calendar-event.js', 'eventDetailPage', {
            LiveFields: require('../public/live-fields-core.js'),
            MosaicLiveRead: { watch: () => { watched++; return () => {}; } },
            db: { collection: () => ({ doc: () => ({}) }) },
        }, cfg);
        page.rank = 'editor';
        page.occurrence = { id: 'sunday_service_2026-10-11', seriesId: 'sunday_service', date: '2026-10-11' };
        page.startOccurrenceDraft();
        assert.strictEqual(page.liveDetails, null, JSON.stringify(cfg));
        assert.strictEqual(watched, 0, JSON.stringify(cfg));
    }
});

// ── Recurring events: Details are live (MS-721, ADR 0081) ───────────────────

function liveSeriesPage(opts) {
    const o = opts || {};
    const writes = [];
    let onNext = null;
    const fakeDb = {
        collection: name => ({
            doc: id => ({
                path: name + '/' + id,
                async set(data) {
                    if (o.fail) throw new Error('Missing or insufficient permissions.');
                    writes.push({ path: name + '/' + id, data: JSON.parse(JSON.stringify(data)) });
                },
            }),
        }),
    };
    const page = loadComponent('recurring-events.js', 'recurringEventsPage', {
        db: fakeDb,
        LiveFields: require('../public/live-fields-core.js'),
        MosaicLiveRead: { watch: (ref, fn) => { onNext = fn; return () => { onNext = null; }; } },
    });
    page.rank = o.rank || 'editor';
    if (o.account) page.account = o.account;
    page.series = [Object.assign({ id: o.id || 'midweek', name: 'Midweek', location: 'Hall', description: '' })];
    page.seriesId = o.id || 'midweek';
    page.startSeriesDraft();
    return { page, writes, remote: (data, pending) => onNext && onNext({
        exists: true, data: () => data, metadata: { hasPendingWrites: !!pending } }) };
}

test('MS-721: the series Details save themselves — no Save button, a chip and Retry', () => {
    const html = readPage('recurring-events.html');
    assert.strictEqual(html.indexOf('Save details'), -1);
    assert.ok(html.indexOf('data-live-chip') !== -1 && html.indexOf('data-live-retry') !== -1);
    assert.strictEqual(html.indexOf('x-model="seriesDraft.'), -1);
    ['name', 'location', 'description'].forEach(f => {
        assert.ok(html.indexOf(`editSeries('${f}', $event.target.value)`) !== -1, f);
        assert.ok(html.indexOf(`revertSeries('${f}')`) !== -1, f);
    });
    assert.ok(html.indexOf('src="live-fields-core.js"') !== -1 && html.indexOf('src="live-read.js"') !== -1);
});

test('MS-721: a series edit writes only the changed field and the row follows', async () => {
    const { page, writes } = liveSeriesPage();
    page.editSeries('location', 'Barn');
    assert.strictEqual(page.seriesChip, 'unsaved');
    await page.saveSeriesDetails();
    assert.deepStrictEqual(writes, [{ path: 'events/midweek', data: { location: 'Barn' } }]);
    assert.strictEqual(page.seriesChip, 'saved');
    assert.strictEqual(page.chosen.location, 'Barn');
});

test('MS-721: a refused series save says Not saved and keeps the typing', async () => {
    const { page } = liveSeriesPage({ fail: true });
    page.editSeries('name', 'Midweek Gathering');
    await page.saveSeriesDetails();
    assert.strictEqual(page.seriesChip, 'failed');
    assert.strictEqual(page.seriesDraft.name, 'Midweek Gathering');
});

test('MS-721: an empty series name does not save; Escape reverts', async () => {
    const { page, writes } = liveSeriesPage();
    page.editSeries('name', ' ');
    await page.saveSeriesDetails();
    assert.strictEqual(writes.length, 0);
    page.revertSeries('name');
    assert.strictEqual(page.seriesDraft.name, 'Midweek');
    assert.strictEqual(page.seriesChip, 'saved');
});

test('MS-721: the Sunday Service never sends its name', () => {
    const { page } = liveSeriesPage({ id: 'sunday_service' });
    page.editSeries('name', 'Renamed');
    assert.strictEqual(page.liveSeries.dirtyFields().length, 0);
});

test('MS-721: another editor\'s series change lands in untouched boxes only', () => {
    const { page, remote } = liveSeriesPage();
    page.editSeries('name', 'Mine');
    remote({ name: 'Theirs', location: 'Barn' });
    assert.strictEqual(page.seriesDraft.name, 'Mine');
    assert.strictEqual(page.seriesDraft.location, 'Barn');
    assert.strictEqual(page.chosen.location, 'Barn');
});

test('MS-721: Recurring events editor mode matches the rules (calendar.events.edit or editor names)', () => {
    const Levels = require('../public/account-levels-core.js');
    const member = Levels.buildPresetPermissions(Levels.PRESET_MEMBER);
    for (const [rank, want] of [['editor', true], ['elder', true], ['pastoral_assistant', true], ['member', false], ['viewer', false]]) {
        assert.strictEqual(liveSeriesPage({ rank }).page.isEditor, want, rank);
    }
    const rolesOnly = { permissionLevel: 'member', permissions: Object.assign({}, member, { 'roles.manager.edit': true }) };
    const p = liveSeriesPage({ rank: 'member', account: rolesOnly }).page;
    assert.strictEqual(p.isEditor, false, 'Roles Manager alone cannot write events');
    assert.strictEqual(p.liveSeries, null);
});

// ── MS-721 lead call: the calendar key alone offers editing ─────────────────

test('MS-721: a Member level holding only calendar.events.edit is offered the Event writes', () => {
    const Levels = require('../public/account-levels-core.js');
    const member = Levels.buildPresetPermissions(Levels.PRESET_MEMBER);
    const keyOnly = { permissionLevel: 'member', accountLevelId: 'level_custom_x',
        permissions: Object.assign({}, member, { 'calendar.events.edit': true }) };
    const plain = { permissionLevel: 'member', accountLevelId: 'level_custom_y',
        permissions: Object.assign({}, member) };

    const page = liveDetailsPage({ rank: 'member', account: keyOnly }).page;
    page.occurrence = { id: 'harvest', seriesId: null, date: '2026-09-20' };
    page.series = null;
    assert.strictEqual(page.editsEvent, true);
    assert.strictEqual(page.canEditDetails, true);
    assert.strictEqual(page.canManageAttachments, true);
    assert.strictEqual(page.canDelete, true);
    // The roster lanes need the editor READS, so they stay on the ladder; a
    // printable's member toggle is the printables key's.
    assert.strictEqual(page.isEditor, false);
    assert.strictEqual(page.canEditPrintables, false);

    const none = liveDetailsPage({ rank: 'member', account: plain }).page;
    assert.strictEqual(none.editsEvent, false);
    assert.strictEqual(none.canEditDetails, false);
    assert.strictEqual(none.canManageAttachments, false);

    const re = liveSeriesPage({ rank: 'member', account: keyOnly }).page;
    assert.strictEqual(re.isEditor, true, 'the key is what the rule asks for');
    assert.ok(re.liveSeries, 'the Details go live for the key holder');
    assert.strictEqual(re.editorLanes, false, 'the rota and directory need editor reads');
    assert.strictEqual(re.canEditPrintables, false);
    const ed = liveSeriesPage({ rank: 'editor' }).page;
    assert.strictEqual(ed.editorLanes, true);
});

// ── Away reaches every roster surface (Dec 2026 incident) ─────────────────────
//
// ⚠ THE BUG THESE EXIST FOR. Somebody marked themselves away for 13 December
// and still ended up on that Sunday's Coffee rota. Nothing refused it, and
// nothing said so: the Order of Service page never loaded the Away store, so
// its picker believed nobody was ever away; the roster's own warnings never
// asked about Away on any page; and the Auto-assign draft that came after
// kept the place with no warning on the grid. Each of these pins one hole.

test('the Event roster warns when somebody stands on a date they said they are away', () => {
    const Roles = require('../public/roles-core.js');
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';
    page.occurrence = { id: 'sunday_service_2026-12-13', date: '2026-12-13' };
    const COFFEE = { slug: 'coffee', name: 'Coffee', slots: [{ id: 's1' }] };
    page.roleDefinitions = [COFFEE];
    page.series = runBy({ id: 'sunday_service', roleSlugs: ['coffee'] }, [COFFEE]);
    page.people = [{ id: 'jh', name: 'Jonathan Harris' }];
    page.assignments = [{ personId: 'jh', roleSlug: 'coffee', slotId: 's1', state: 'pending' }];

    page.awayPersonIds = [];
    assert.deepStrictEqual(page.rosterWarnings, [], 'fixture: nobody away, nothing to warn');

    page.awayPersonIds = ['jh'];
    const reasons = page.rosterWarnings.map((/** @type {any} */ w) => w.reason);
    assert.ok(reasons.includes(Roles.REASONS.AWAY),
        'standing over their own Away must warn; got ' + JSON.stringify(reasons));
});

test('the Event page says so when it could not read who is away', async () => {
    // A picker that cannot read Away and stays quiet is exactly a picker that
    // believes nobody is away. It must say it does not know.
    const page = loadComponent('calendar-event.js', 'eventDetailPage', {
        AwayStore: { loadStretchesOn: async () => { throw new Error('offline'); } },
    });
    page.rank = 'editor';
    page.occurrence = { id: 'x', date: '2026-12-13' };
    await page.loadAway();
    assert.strictEqual(page.awayUnknown, true);
});

test('Auto-assign refuses to draft when it cannot read who is away', async () => {
    const page = draftedPage({}, {
        AwayStore: { loadAwayBetween: async () => { throw new Error('index missing'); } },
    });
    page.rank = 'editor';
    page.loadForDraft = async () => {};
    await page.runDraft();

    assert.strictEqual(page.draft, null, 'a draft was made without knowing who is away');
    assert.match(page.error, /away/i);
});

test('Auto-assign drafts once it has read who is away, and seats nobody over it', async () => {
    const page = draftedPage({}, {
        AwayStore: { loadAwayBetween: async () => ({ '2026-10-04': ['p1'] }) },
    });
    page.rank = 'editor';
    page.loadForDraft = async () => {};
    await page.runDraft();

    assert.ok(page.draft, page.error);
    const first = page.draft.dates.find((/** @type {any} */ d) => d.date === '2026-10-04');
    assert.ok(!first.seats.some((/** @type {any} */ s) => s.personId === 'p1'), 'drafted over their own word');
});

test('a redraw is refused until who is away has been read', () => {
    // A draft resumed from the browser, or one whose Away read failed, must not
    // be redrawn on the assumption that nobody is away.
    const page = draftedPage();
    const before = { dates: [drafted('2026-10-04'), drafted('2026-10-11')] };
    page.draft = before;
    page.awayByDate = null;

    page.redraftAll();
    assert.strictEqual(page.draft, before, 'redrawn without knowing who is away');
    assert.match(page.error, /away/i);
});

test('a draft picked back up from the browser reads who is away before it is offered', async () => {
    let asked = 0;
    const Saved = require('../public/auto-assign-saved-core.js');
    /** @type {Record<string, string>} */
    const kept = {};
    const page = draftedPage({}, {
        AwayStore: { loadAwayBetween: async () => { asked++; return {}; } },
        localStorage: {
            getItem: (/** @type {string} */ k) => (k in kept ? kept[k] : null),
            setItem: (/** @type {string} */ k, /** @type {*} */ v) => { kept[k] = String(v); },
            removeItem: (/** @type {string} */ k) => { delete kept[k]; },
        },
    });
    page.loadForDraft = async () => {};
    Saved.save(page.storage, page.savedKey, Saved.pack({ dates: [] }, page.savedContext()));
    await page.offerStored();
    assert.ok(asked > 0, 'a resumed draft would be redrawn blind');
});

test('somebody away on a date shows as a problem on the draft, so it cannot be accepted unlooked', () => {
    // A place they already hold stays theirs (ADR-0023 §4) — but the grid has
    // to say so, and the editor has to see it before accepting.
    const page = draftedPage();
    page.awayByDate = { '2026-10-04': ['p1'] };
    page.draft = {
        dates: [
            drafted('2026-10-04', [{ roleSlug: 'coffee', slotId: 's1', personId: 'p1', held: true, state: 'pending' }]),
            drafted('2026-10-11'), drafted('2026-10-18'), drafted('2026-10-25'),
        ],
    };
    page.buildGrid();

    assert.ok(page.problemCount >= 1, 'an away holder raised no problem');
    assert.strictEqual(page.mustLookFirst, true);
});

// ── Away on liturgical places (Dec 2026) ──────────────────────────────────────
test('the Event page liturgy picker leads with somebody being away', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.rank = 'editor';
    page.occurrence = { id: 'sunday_service_2027-01-03', date: '2027-01-03', seriesId: 'sunday_service' };
    page.people = [{ id: 'jh', name: 'Jonathan Harris' }, { id: 'sc', name: 'Sam Crites' }];
    page.liturgyService = { preacherId: 'jh', preacher: 'Jonathan Harris' };
    page.awayPersonIds = ['jh'];
    page.awayStretchBy = { jh: { personId: 'jh', start: '2027-01-03', end: '2027-01-03', authorPersonId: 'jh' } };
    page.liturgyPicker = { open: true, place: { roleSlug: 'preacher' }, query: '' };

    const byId = Object.fromEntries(page.liturgyCandidates.map((/** @type {any} */ c) => [c.personId, c.warning]));
    assert.match(byId.jh, /Jonathan said they're away/);
    assert.strictEqual(byId.sc, '');
    // And on the filled place, not only while picking.
    assert.match(page.liturgyPlaceWarning({ roleSlug: 'preacher', personId: 'jh' }), /said they're away/);
    assert.strictEqual(page.liturgyPlaceWarning({ roleSlug: 'preacher', personId: null }), '');
});

test('a liturgy card on the draft warns when its person is away that Sunday', () => {
    const page = draftedPage();
    page.awayByDate = { '2026-10-04': ['p1'] };
    page.draft = { dates: [drafted('2026-10-04'), drafted('2026-10-11')] };
    assert.match(page.liturgyWarning('2026-10-04', { roleSlug: 'preacher' }, 'p1') || '', /away/i);
    assert.strictEqual(page.liturgyWarning('2026-10-11', { roleSlug: 'preacher' }, 'p1'), null);
});

test('a draft whose only problem is on the liturgy can still be looked at, then accepted', () => {
    const page = draftedPage();
    page.focusDate = () => {};
    page.grid = {
        roleRows: [{ cells: [{ date: '2026-10-04', places: [{ filled: true, card: { personId: 'p2', warning: null } }] }] }],
        liturgyRows: [{ cells: [{ date: '2026-10-04', places: [{ filled: true, liturgy: true, card: { personId: 'p1', warning: 'Said they are away that day' } }] }] }],
        columns: [{ date: '2026-10-04', index: 0, problems: 1, empty: 0 }],
        rows: [],
    };
    assert.ok(page.firstProblem && page.firstProblem.liturgy, 'the liturgy problem is unreachable');
    page.liturgyOpen = false;
    page.goToProblems();
    assert.strictEqual(page.seenProblems, true, 'the editor could never get past "look first"');
    assert.strictEqual(page.liturgyOpen, true);
});

// ── The full-page Calendar ───────────────────────────────────────────────────

/** @param {any[]} occurrences @param {string} rank */
function calendarWith(occurrences, rank) {
    const page = withAlpine(loadComponent('calendar.js', 'calendarPage'));
    Object.assign(page, { rank, account: null, today: '2026-12-15', month: '2026-12',
        people: [{ id: 'p1', name: 'Miriam Cole' }], occurrences });
    return page;
}
const DECLINED = { id: 'a', date: '2027-01-03', name: 'Sunday Service', declinedCount: 1, needsAttention: true,
    assignments: [{ personId: 'p1', roleSlug: 'sound', state: 'declined' }] };

test('needs sorting is an editor\'s list, and a member is shown none of it', () => {
    assert.strictEqual(calendarWith([DECLINED], 'member').needsSorting.length, 0);
    // Next month's counts too: it is the same job whichever month is up.
    const page = calendarWith([DECLINED], 'editor');
    assert.strictEqual(page.needsSorting.length, 1);
    assert.strictEqual(page.sortingLabel, '1 needs sorting');
});

test('a past date asks "Did they serve?" on its own row without counting as needing sorting', () => {
    const gone = { id: 'g', date: '2026-12-13', isPast: true, assignments: [
        { personId: 'p1', roleSlug: 'sound', state: 'pending' },
        { personId: 'p1', roleSlug: 'kids', state: 'declined' },
    ] };
    const page = calendarWith([gone, DECLINED], 'editor');
    assert.strictEqual(page.sortingLabel, '1 needs sorting');
    assert.strictEqual(page.asksIfServed(gone), true);
    assert.strictEqual(page.asksIfServed(DECLINED), false);
    assert.strictEqual(calendarWith([gone], 'member').asksIfServed(gone), false);
});

test('the List starts at this week, with the weeks before it folded away', () => {
    const on = (/** @type {string} */ date) => ({ id: date, date, name: 'Sunday Service', assignments: [] });
    const page = calendarWith(['2026-12-06', '2026-12-13', '2026-12-20'].map(on), 'member');
    const dates = () => Array.from(page.listGroups).flatMap(g => Array.from(g.events, e => e.date));

    assert.deepStrictEqual(dates(), ['2026-12-13', '2026-12-20']);
    assert.strictEqual(page.earlierRows.length, 1);
    page.showEarlier = true;
    assert.deepStrictEqual(dates(), ['2026-12-06', '2026-12-13', '2026-12-20']);
});

// ── Answering from the Event page on a phone (MOS-41) ─────────────────────────

test('the Event page answers your own place through the same callable, and undoes a failed one', async () => {
    /** @type {Array<any>} */
    const calls = [];
    let fail = false;
    const firebase = {
        functions: () => ({
            httpsCallable: (/** @type {string} */ name) => async (/** @type {any} */ data) => {
                calls.push({ name, data });
                if (fail) throw new Error('offline');
            },
        }),
    };
    const page = loadComponent('calendar-event.js', 'eventDetailPage', { firebase });
    page.personId = 'p_mo';
    page.occurrence = { id: 'midweek_2099-07-15', date: '2099-07-15' };
    page.assignments = [
        { personId: 'p_mo', roleSlug: 'coffee', slotId: 's1', state: 'pending' },
        { personId: 'p_ada', roleSlug: 'coffee', slotId: 's2', state: 'pending' },
    ];
    assert.ok(page.canAnswerMine, 'an unanswered place ahead can be answered');

    await page.answerMine('confirmed');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(calls[0])), { name: 'answerAssignment', data: {
        occurrenceId: 'midweek_2099-07-15', roleSlug: 'coffee', slotId: 's1', oneOffId: null, state: 'confirmed',
    } });
    assert.strictEqual(page.myAssignment.state, 'confirmed');
    assert.strictEqual(page.assignments[1].state, 'pending', 'somebody else’s place moved');
    assert.ok(!page.canAnswerMine, 'an answered place still asks');

    // A failure puts the place back the way it was and says so.
    page.assignments = [{ personId: 'p_mo', roleSlug: 'coffee', slotId: 's1', state: 'pending' }];
    fail = true;
    await page.answerMine('declined');
    assert.strictEqual(page.myAssignment.state, 'pending');
    assert.ok(page.answerError, 'a failed answer said nothing');
});

test('a past date does not ask for an answer', () => {
    const page = loadComponent('calendar-event.js', 'eventDetailPage');
    page.personId = 'p_mo';
    page.occurrence = { id: 'x', date: '2000-01-02' };
    page.assignments = [{ personId: 'p_mo', roleSlug: 'coffee', slotId: 's1', state: 'pending' }];
    assert.ok(!page.canAnswerMine);
});

test('a member’s Event page reads the Role’s name, not its slug (MOS-41)', async () => {
    // The Role Definitions were loaded for editors only, so a member's own
    // part read "coffee". `roles` is member-readable.
    const db = {
        collection: (/** @type {string} */ name) => ({
            get: async () => ({
                docs: name === 'roles' ? [{ id: 'coffee', data: () => ({ slug: 'coffee', name: 'Coffee' }) }] : [],
            }),
        }),
    };
    const page = loadComponent('calendar-event.js', 'eventDetailPage', { db });
    assert.strictEqual(page.roleName('coffee'), 'coffee');
    await page.loadRoleNames();
    assert.strictEqual(page.roleName('coffee'), 'Coffee');
});
