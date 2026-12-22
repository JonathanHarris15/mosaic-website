const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// Service Analytics — who may open it.
//
// The page reads the WHOLE history of the church's services and turns it into
// who has served, how often, and when they last did. That is a planning tool
// for the people who staff Sundays, and a different thing from a member reading
// the rota. Editors and above.
//
// ⚠ It is a DOOR, and these tests cannot pretend it is more than that. There
// is a lock behind it now — MS-197 closed `people` and `involvement` to
// signed-in accounts (ADR-0031) — but the door and the lock are set at
// different heights: the page is editors-and-above, the collections are anyone
// with an account. So a member who types the URL is stopped by this screen and
// by nothing else, and what it must get exactly right is that the refusal
// lands BEFORE the read. A page that assembles the history and then hides it
// has already handed it to the browser.
//
// (`services` stays world-readable — the congregant-facing Service Guide is on
// the other side of it.)

const PUBLIC = path.join(__dirname, '..', 'public');
const Levels = require('../public/account-levels-core.js');

function account(preset, extra) {
    const id = Levels.BUILTIN_LEVEL_IDS[preset];
    if (!id) return Object.assign({ accountLevelId: null, permissions: {} }, extra || {});
    return Object.assign({}, Levels.userWriteFromLevel(id), extra || {});
}

// Enough of a Firestore to get through a load, and a record of everything it
// was asked for — which is the assertion, not the data.
function fakeDb(reads) {
    const empty = {
        size: 0,
        docs: [],
        forEach() {},
        get: async () => empty,
    };
    return {
        collection(name) {
            reads.push(name);
            return Object.assign({}, empty, {
                doc: () => ({ collection: () => empty, get: async () => empty }),
            });
        },
        collectionGroup(name) {
            reads.push(name);
            return empty;
        },
    };
}

// Open the page as somebody, and run the auth callback its init() registers.
async function open(permissionLevel) {
    // Read at module-evaluation time (top-level `const { chaptersNamed }
    // = ScriptureReference`), so this has to be set before the import, not after.
    global.ScriptureReference = require('../public/scripture-reference-core.js');
    global.AccessCore = require('../public/access-core.js');
    const { analyticsPage } = await import('../public/analytics.js');

    const reads = [];
    global.db = fakeDb(reads);
    global.getUserData = async () => account(permissionLevel);
    // Both ship as plain <script>s on the page, so they are globals here too.
    global.ServiceInvolvementCore = require('../public/service-involvement-core.js');
    global.PastoralPrayerCore = { HISTORY_COLLECTION: 'pastoral_prayer_history' };
    global.BIBLE_DATA = { Genesis: 50 };

    let callback = null;
    global.auth = { onAuthStateChanged(fn) { callback = fn; } };

    const page = analyticsPage();
    page.init();
    assert.ok(callback, 'the page never waited for auth to settle');
    await callback({ uid: 'u1' });

    return { page, reads };
}

test('a viewer and a member are refused Service Analytics', async () => {
    for (const level of ['viewer', 'member']) {
        const { page } = await open(level);
        assert.strictEqual(page.refused, true, level + ' was shown the analytics');
        assert.strictEqual(page.loading, false,
            level + ' was left on a loading screen that will never finish');
    }
});

// ⚠ The whole point. Refusing after the fetch would still have assembled every
// person's serving history in the browser and merely declined to draw it.
test('a refused reader triggers no read at all', async () => {
    const { reads } = await open('member');
    assert.deepStrictEqual(reads, [],
        'the history was fetched for somebody who is not allowed to see it');
});

test('an unknown permission level is refused rather than let through', async () => {
    for (const level of [undefined, null, '', 'nonsense']) {
        const { page } = await open(level);
        assert.strictEqual(page.refused, true, String(level) + ' reached the analytics');
    }
});

test('editors and above still get the analytics', async () => {
    for (const level of ['editor', 'admin', 'elder', 'super_admin']) {
        const { page, reads } = await open(level);
        assert.strictEqual(page.refused, false, level + ' was refused the analytics');
        assert.ok(reads.includes('services'),
            level + ' reached the page without it reading the services');
    }
});

// ── The way in ────────────────────────────────────────────────────────────────

test('Service Analytics is not a home dashboard tile', () => {
    const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
    const cards = html.slice(0, html.indexOf('<script>'));
    assert.ok(cards.indexOf('analytics.html') === -1,
        'the Service Analytics card is still in the page for everyone');

    const nav = fs.readFileSync(path.join(PUBLIC, 'dashboard-nav.js'), 'utf8');
    assert.ok(nav.indexOf("key: 'service-analytics'") === -1,
        'service-analytics is still registered on the home dashboard');
    assert.match(html, /DashboardNav\.injectGatedCards/,
        'the dashboard injects gated cards from the shared registry');
});

test('the shepherd desk links editors to Service Analytics', () => {
    const html = fs.readFileSync(path.join(PUBLIC, 'shepherding-dashboard.html'), 'utf8');
    assert.match(html, /href="analytics\.html"[\s\S]*class="shep-insights"/,
        'the Insights strip must link to analytics');
    assert.match(html, /x-show="canReadEditor"/,
        'the Insights strip must follow the editor gate');
    assert.match(html, /shep-insights__kicker[\s\S]*Insights/,
        'the strip label is Insights, not a fifth place tile');
});

test('the page draws nothing but the refusal when it refuses', () => {
    const html = fs.readFileSync(path.join(PUBLIC, 'analytics.html'), 'utf8');

    // The tab bar, the panels, and the loading card are each gated, so a refused
    // reader cannot be left with a stray control from a screen they were told
    // they may not see.
    assert.match(html, /x-show="!loading && !refused"/, 'the tab bar ignores a refusal');
    assert.match(html, /x-if="!loading && !refused"/, 'the panels ignore a refusal');
    assert.match(html, /x-if="refused"/, 'a refused reader is shown a blank page');
});

// ── Involvements not yet happened are excluded ─────────────────────────────────

test('involvements for future dates and today are not counted in analytics', async () => {
    global.ScriptureReference = require('../public/scripture-reference-core.js');
    global.AccessCore = require('../public/access-core.js');
    global.ServiceInvolvementCore = require('../public/service-involvement-core.js');
    global.PastoralPrayerCore = { HISTORY_COLLECTION: 'pastoral_prayer_history', normalizeDate: d => d };
    global.BIBLE_DATA = { Genesis: 50 };

    const { analyticsPage } = await import('../public/analytics.js');

    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    // Compute past date, today date, and future date
    const pastDate = '2020-01-05';
    const futureDate = '2099-01-04';

    const mockServices = [
        {
            id: pastDate,
            data: () => ({
                serviceLeader: 'Alice Past',
                preacher: 'Bob Past',
                musicHelpers: [{ name: 'Charlie Helper' }],
            }),
        },
        {
            id: todayStr,
            data: () => ({
                serviceLeader: 'Dave Today',
                preacher: 'Eve Today',
            }),
        },
        {
            id: futureDate,
            data: () => ({
                serviceLeader: 'Frank Future',
                preacher: 'Grace Future',
            }),
        },
    ];

    const mockPeople = [
        {
            id: 'p1',
            data: () => ({ name: 'Alice Past', totalInvolvements: 10 }), // totalInvolvements in DB may be stale/include future
        },
        {
            id: 'p2',
            data: () => ({ name: 'Frank Future', totalInvolvements: 5 }), // has not actually served in the past
        },
        {
            id: 'p3',
            data: () => ({ name: 'Dave Today', totalInvolvements: 1 }), // today's service has not passed
        },
    ];

    const mockDb = {
        collection(name) {
            if (name === 'services') {
                return {
                    size: mockServices.length,
                    get: async () => ({
                        size: mockServices.length,
                        forEach: fn => mockServices.forEach(fn),
                    }),
                };
            }
            if (name === 'people') {
                return {
                    get: async () => ({
                        docs: mockPeople,
                    }),
                    doc(personId) {
                        return {
                            collection(sub) {
                                if (sub === 'involvement') {
                                    return {
                                        orderBy() {
                                            return {
                                                limit() {
                                                    return {
                                                        get: async () => ({
                                                            docs: [
                                                                { id: 'inv_future', data: () => ({ serviceDate: futureDate, type: 'preacher' }) },
                                                                { id: 'inv_today', data: () => ({ serviceDate: todayStr, type: 'preacher' }) },
                                                                { id: 'inv_past', data: () => ({ serviceDate: pastDate, type: 'preacher' }) },
                                                            ],
                                                        }),
                                                    };
                                                },
                                            };
                                        },
                                    };
                                }
                                return { get: async () => ({ docs: [] }) };
                            },
                        };
                    },
                };
            }
            return {
                get: async () => ({ size: 0, docs: [], forEach() {} }),
                doc: () => ({ get: async () => ({ exists: false }) }),
            };
        },
        collectionGroup() {
            return {
                get: async () => ({ docs: [], forEach() {} }),
            };
        },
    };

    global.db = mockDb;
    global.getUserData = async () => account('editor');
    let callback = null;
    global.auth = { onAuthStateChanged(fn) { callback = fn; } };

    const page = analyticsPage();
    page.init();
    await callback({ uid: 'editor1' });

    // Verify roleAnalytics only counted the past service
    assert.ok(page.roleAnalytics['Alice Past'], 'Alice Past should be in roleAnalytics');
    assert.strictEqual(page.roleAnalytics['Alice Past'].roles.service_leader, 1);
    assert.strictEqual(page.roleAnalytics['Frank Future'], undefined, 'Frank Future must not be in roleAnalytics');
    assert.strictEqual(page.roleAnalytics['Dave Today'], undefined, 'Dave Today must not be in roleAnalytics');

    // Verify people list has totalInvolvements based only on past services
    const alice = page.people.find(p => p.name === 'Alice Past');
    const frank = page.people.find(p => p.name === 'Frank Future');
    const dave = page.people.find(p => p.name === 'Dave Today');

    assert.strictEqual(alice.totalInvolvements, 1, 'Alice should have 1 past involvement');
    assert.strictEqual(frank.totalInvolvements, 0, 'Frank should have 0 past involvements');
    assert.strictEqual(dave.totalInvolvements, 0, 'Dave should have 0 past involvements');

    // Verify filteredPeople only shows people with past involvements > 0
    const filteredNames = page.filteredPeople.map(p => p.name);
    assert.ok(filteredNames.includes('Alice Past'));
    assert.ok(!filteredNames.includes('Frank Future'), 'Frank Future must not be marked as involved');
    assert.ok(!filteredNames.includes('Dave Today'), 'Dave Today must not be marked as involved');

    // Verify selectPerson filters out future/today involvement records
    await page.selectPerson(frank);
    assert.strictEqual(page.personInvolvement.length, 1, 'Only the past involvement record should remain');
    assert.strictEqual(page.personInvolvement[0].serviceDate, pastDate);
});
