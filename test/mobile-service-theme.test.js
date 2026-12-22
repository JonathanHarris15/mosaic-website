// A Sunday nobody has written a theme for has no theme. The phone used to hand
// every screen the words "(no theme)" as if they were one, so the calendar
// card read a themeless Sunday as complete and Home had to un-pick the
// placeholder before showing or scoring it.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { h, Fragment } = require('preact');
/** @type {any} */
const render = require('preact-render-to-string');
const htm = require('../public/vendor/htm-3.1.1.umd.js');
const Home = require('../public/home-dashboard-core.js');

const PUBLIC = path.join(__dirname, '..', 'public');
/** @type {any} */
const world = global;

// The phone's reading of one stored service document.
const mapService = (function () {
    const src = fs.readFileSync(path.join(PUBLIC, 'mobile', 'data.js'), 'utf8');
    const body = src.slice(src.indexOf('function litField'), src.indexOf('function loadServices'));
    return new Function(body + '; return mapService;')();
})();

/**
 * @param {string} id
 * @param {Record<string, any>} fields
 */
function stored(id, fields) {
    return mapService({ id: id, data() { return fields; } });
}

/** @param {number} n */
function pad(n) { return n < 10 ? '0' + n : String(n); }

// The calendar lists Sundays from today on, so the Sunday under test is the
// coming one, keyed the way the screen keys its cards (local time).
function comingSunday() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + ((7 - d.getDay()) % 7 || 7));
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

/** @param {{ answers: Map<any, any>, view?: string }} opts */
function phone(opts) {
    world.window = world;
    world.HomeDashboard = Home;
    // Whoever is looking may fix the Sunday, so Home shows them the tally.
    world.AccessCore = Object.assign({}, require('../public/access-core.js'), { canFixSundayService: () => true });
    world.M = {
        h,
        Fragment,
        html: htm.bind(h),
        hooks: {
            useState: (/** @type {any} */ v) => [v === 'List' && opts.view ? opts.view : v, () => {}],
            useEffect: () => {},
        },
        Ic: (/** @type {string} */ name) => h('i', { 'data-icon': name }),
        useAsync: (/** @type {any} */ load) => ({ loading: false, error: null, data: opts.answers.get(load) || null }),
        ui: {},
        data: {
            DESTINATIONS: [],
            canSee: () => true,
            getServices: async () => [],
            getNextService: async () => null,
            getLiturgyCatalog: async () => null,
            onUser: () => () => {},
            signIn: async () => {},
            signOut: async () => {},
        },
    };
    ['ui.js', 'destinations.js', 'screens-content.js', 'app.js'].forEach(function (file) {
        const at = require.resolve('../public/mobile/' + file);
        delete require.cache[at];
        require(at);
    });
    return world.M;
}

/**
 * @param {any[]} services
 * @param {string} [view]
 */
function calendar(services, view) {
    const answers = new Map();
    const M = phone({ answers: answers, view: view });
    answers.set(M.data.getServices, services);
    return render(h(M.SCREENS.calendar, { nav() {}, openMenu() {}, user: null }));
}

/**
 * @param {string} page
 * @param {string} date
 */
function card(page, date) {
    const from = page.indexOf('id="cal-d-' + date + '"');
    assert.ok(from !== -1, 'the calendar did not show ' + date);
    const next = page.indexOf('id="cal-d-', from + 1);
    return page.slice(from, next === -1 ? page.length : next);
}

test('a Sunday with no stored theme reaches the phone with an empty theme', () => {
    assert.strictEqual(stored('2026-10-11', {}).theme, '');
    assert.strictEqual(stored('2026-10-11', { theme: '   ' }).theme, '');
    assert.strictEqual(stored('2026-10-11', { theme: ' Grace ' }).theme, 'Grace');
    // `title` is not a Service Theme: nothing writes one on a service, and the
    // desktop home, the Service Editor and the tally never read it.
    assert.strictEqual(stored('2026-10-11', { title: 'An old title' }).theme, '');
});

test('the calendar card does not call a Sunday complete without a theme', () => {
    const date = comingSunday();
    const people = { preacher: 'Daniel', serviceLeader: 'Mark' };

    const bare = card(calendar([stored(date, people)]), date);
    assert.match(bare, /Incomplete/);
    assert.match(bare, /\(no theme\)/, 'the card names the gap itself');

    const blank = card(calendar([stored(date, Object.assign({ theme: '  ' }, people))]), date);
    assert.match(blank, /Incomplete/);

    const themed = card(calendar([stored(date, Object.assign({ theme: 'Grace' }, people))]), date);
    assert.match(themed, /Grace/);
    assert.doesNotMatch(themed, /Incomplete/);
    assert.doesNotMatch(themed, /\(no theme\)/);
});

test('the calendar table leaves a missing theme as a dash, like every other blank', () => {
    const date = comingSunday();
    const row = card(calendar([stored(date, { preacher: 'Daniel' })], 'Table'), date);
    assert.doesNotMatch(row, /\(no theme\)/);
    assert.match(row, /<td[^>]*>—<\/td><td[^>]*>—<\/td><td[^>]*>Daniel<\/td>/);
});

test('the phone home shows and scores the theme the desktop home does', () => {
    const date = comingSunday();
    const doc = { preacher: 'Daniel', serviceLeader: 'Mark', liturgy: { sermon: 'Psalm 23' } };

    function home(/** @type {Record<string, any>} */ fields) {
        const answers = new Map();
        const M = phone({ answers: answers });
        answers.set(M.data.getNextService, stored(date, fields));
        return render(h(M.SCREENS.home, { nav() {}, openMenu() {}, user: { uid: 'u1' } }));
    }

    const desktop = Home.readiness(doc);
    assert.ok(desktop.blanks.indexOf('Theme') !== -1);
    const bare = home(doc);
    assert.doesNotMatch(bare, /\(no theme\)/);
    assert.ok(bare.indexOf('Not ready</b> · ' + desktop.short) !== -1,
        'the phone home counts different blanks from the desktop home');

    const withTheme = Object.assign({ theme: 'Grace' }, doc);
    const themed = home(withTheme);
    assert.match(themed, /Grace · Psalm 23/);
    assert.ok(themed.indexOf('Not ready</b> · ' + Home.readiness(withTheme).short) !== -1);
    assert.notEqual(Home.readiness(withTheme).short, desktop.short);
});
