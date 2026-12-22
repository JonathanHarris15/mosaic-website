const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const Home = require('../public/home-dashboard-core.js');
const Liturgy = require('../public/liturgy-order-core.js');

function hymn(name, id) {
    return { name: name, id: id || '' };
}

function fullLiturgy(overrides) {
    const liturgy = {
        callToWorship: 'Come',
        callToConfession: 'Confess',
        assuranceOfPardon: 'Pardon',
        scriptureReading: 'Psalm 23',
        sermon: 'Psalm 23',
        benediction: 'Go',
        preparatoryHymn: hymn('A', '1'),
        hymn1: hymn('B', '2'),
        hymn2: hymn('C', '3'),
        hymnMid1: hymn('D', '4'),
        hymnMid2: hymn('E', '5'),
        hymnEnd1: hymn('F', '6'),
        hymnEnd2: hymn('G', '7'),
    };
    return Object.assign(liturgy, overrides || {});
}

test('a finished Sunday is every field set', () => {
    const ready = Home.readiness({
        theme: 'The Lord Is My Shepherd',
        keyVerse: 'Psalm 23:1',
        serviceLeader: 'Mark',
        musicLeader: 'Hannah',
        preacher: 'Daniel',
        liturgy: fullLiturgy(),
    });
    assert.equal(ready.notReady, false);
    assert.equal(ready.set, ready.total);
    assert.equal(ready.fraction, ready.set + ' of ' + ready.total + ' set');
    assert.equal(ready.short, '');
});

test('a blank theme or key verse keeps a Sunday from being finished', () => {
    const rest = {
        serviceLeader: 'Mark',
        musicLeader: 'Hannah',
        preacher: 'Daniel',
        liturgy: fullLiturgy(),
    };
    const neither = Home.readiness(rest);
    assert.equal(neither.notReady, true);
    assert.deepEqual(neither.blanks, ['Theme', 'Key Verse']);
    assert.equal(neither.short, 'Theme and Key Verse are blank');
    assert.deepEqual(Home.checklist(rest).slice(0, 2).map(function (item) { return item.key; }),
        ['theme', 'keyVerse'], 'they lead, as they do on the page');

    const noVerse = Home.readiness(Object.assign({ theme: 'The God Who Raises Up' }, rest));
    assert.deepEqual(noVerse.blanks, ['Key Verse']);
    assert.equal(noVerse.short, 'Key Verse is blank');
    assert.equal(noVerse.total, neither.total);
    assert.equal(noVerse.set, neither.set + 1);

    const noTheme = Home.readiness(Object.assign({ keyVerse: 'John 3:16' }, rest));
    assert.deepEqual(noTheme.blanks, ['Theme']);

    const both = Home.readiness(Object.assign({ theme: 'The God Who Raises Up', keyVerse: 'John 3:16' }, rest));
    assert.equal(both.notReady, false);
    assert.equal(both.set, both.total);
});

test('blank fields are named, and an unlinked hymn is not called blank', () => {
    const liturgy = fullLiturgy({
        benediction: '',
        hymnEnd2: { name: '' },
        hymn1: hymn('Amazing Grace', ''),
    });
    const ready = Home.readiness({
        theme: 'The Lord Is My Shepherd',
        keyVerse: 'Psalm 23:1',
        serviceLeader: 'Mark',
        musicLeader: 'Hannah',
        preacher: 'Daniel',
        liturgy: liturgy,
    });
    assert.equal(ready.notReady, true);
    assert.ok(ready.blanks.indexOf('Benediction') !== -1);
    assert.ok(ready.blanks.indexOf('Closing Hymn') !== -1);
    assert.deepEqual(ready.literals, ['Hymn of Praise']);
    assert.match(ready.short, /Closing Hymn and Benediction are blank/);
    assert.match(ready.short, /1 hymn is not linked to the book/);
    assert.equal(ready.set, ready.total - ready.blanks.length - ready.literals.length);
});

test('a people element counts once somebody is on it; the order says which hymns are asked', () => {
    const withBaptism = Home.checklist({ liturgy: { baptism: [{ name: 'Ada' }] } });
    const labels = withBaptism.map(function (item) { return item.label; });
    assert.ok(labels.indexOf('Baptism') !== -1);
    assert.ok(labels.indexOf('Second Hymn of Praise') !== -1, 'Standard still asks for the second praise hymn');

    const without = Home.checklist({ liturgy: {} });
    const plain = without.map(function (item) { return item.label; });
    assert.ok(plain.indexOf('Second Hymn of Praise') !== -1);
    assert.ok(plain.indexOf('Baptism') === -1, 'a Sunday with nobody to baptise is not short of a baptism');

    const catalog = Liturgy.addOrder(Liturgy.standardCatalog(), { name: 'Baptism Sunday', copyFrom: 'standard' });
    const trimmed = Liturgy.removeFromOrder(Liturgy.removeFromOrder(catalog.catalog, catalog.order.id, 'hymn2'), catalog.order.id, 'hymnMid1');
    const baptismSunday = Home.checklist({ liturgyOrderId: catalog.order.id, liturgy: { baptism: [{ name: 'Ada' }] } }, trimmed);
    const asked = baptismSunday.map(function (item) { return item.label; });
    assert.ok(asked.indexOf('Second Hymn of Praise') === -1);
    assert.ok(asked.indexOf('Hymn of Assurance') === -1);
    assert.ok(asked.indexOf('Baptism') !== -1);
});

test('a scripture reading is set when the reference is filled', () => {
    const made = Liturgy.placeKind(Liturgy.standardCatalog(), 'standard', 'scripture', 0);
    const id = made.element.id;
    const blank = Home.checklist({ liturgy: {} }, made.catalog).find(function (item) { return item.key === id; });
    assert.equal(blank.state, 'blank');
    const set = Home.checklist({ liturgy: { [id]: 'Isaiah 40:1-11' } }, made.catalog)
        .find(function (item) { return item.key === id; });
    assert.equal(set.state, 'set');
});

test('a prayer is scored only for what the order asked', () => {
    const plain = Liturgy.placeKind(Liturgy.standardCatalog(), 'standard', 'prayer', 0, { name: 'Opening Prayer' });
    assert.equal(
        Home.checklist({}, plain.catalog).find(function (item) { return item.key === plain.element.id; }),
        undefined,
        'the service leader prays it, so the Sunday has nothing to fill'
    );

    const marked = Liturgy.updateElement(plain.catalog, plain.element.id, { prayedByOther: true });
    const id = plain.element.id;
    assert.equal(
        Home.checklist({}, marked).find(function (item) { return item.key === id; }),
        undefined,
        'allowing someone else to pray it does not add a slot'
    );
    const emptyLeaderItem = Home.checklist({ carriedBy: { [id]: { name: '', id: null } } }, marked)
        .find(function (item) { return item.key === id && item.part === 'leader'; });
    assert.equal(emptyLeaderItem.state, 'blank', 'an empty prayer leader is unset');

    const el = Liturgy.elementById(marked, id);
    assert.equal(Home.prayerLeaderTally({}, el), null);
    assert.equal(
        Home.prayerLeaderTally({ carriedBy: { [id]: { name: '', id: null } } }, el),
        'blank'
    );
    assert.equal(
        Home.prayerLeaderTally({ carriedBy: { [id]: { id: 'p1', name: 'Ada' } } }, el),
        'set'
    );

    const added = Home.checklist({
        carriedBy: { [id]: { name: '', id: null } },
    }, marked).filter(function (item) { return item.key === id; });
    assert.equal(added.length, 1);
    assert.equal(added[0].part, 'leader');
    assert.equal(added[0].state, 'blank');
    assert.equal(added[0].label, 'Opening Prayer');

    const named = Home.checklist({ carriedBy: { [id]: { id: 'p1', name: 'Ada' } } }, marked)
        .filter(function (item) { return item.key === id; });
    assert.equal(named.length, 1);
    assert.equal(named[0].state, 'set');

    const both = Liturgy.updateElement(marked, id, { requests: { count: 1, who: 'either' } });
    const requestsOnly = Home.checklist({}, both).filter(function (item) { return item.key === id; });
    assert.equal(requestsOnly.length, 1);
    assert.equal(requestsOnly[0].state, 'blank');
    assert.equal(requestsOnly[0].part, undefined);

    const leaderNamed = Home.checklist({ carriedBy: { [id]: { id: 'p1', name: 'Ada' } } }, both)
        .filter(function (item) { return item.key === id; });
    assert.deepEqual(leaderNamed.map(function (item) { return item.state; }), ['blank', 'set']);
    assert.equal(leaderNamed[1].part, 'leader');
    assert.equal(leaderNamed[1].label, 'Opening Prayer leader');

    const full = Home.checklist({
        carriedBy: { [id]: { id: 'p1', name: 'Ada' } },
        liturgy: { [id]: [{ id: 'p2', name: 'Owen' }] },
    }, both).filter(function (item) { return item.key === id; });
    assert.deepEqual(full.map(function (item) { return item.state; }), ['set', 'set']);

    const emptyLeader = Home.checklist({
        carriedBy: { [id]: { name: '', id: null } },
        liturgy: { [id]: [{ id: 'p2', name: 'Owen' }] },
    }, both).filter(function (item) { return item.key === id; });
    assert.deepEqual(emptyLeader.map(function (item) { return item.state; }), ['set', 'blank']);
});

test('MS-808 — optional prayer leaders stay out of N of M until one is added', () => {
    const praise = Liturgy.placeKind(Liturgy.standardCatalog(), 'standard', 'prayer', 0, {
        name: 'Prayer of Praise',
        prayedByOther: true,
    });
    const confession = Liturgy.placeKind(praise.catalog, 'standard', 'prayer', 1, {
        name: 'Prayer of Confession',
        prayedByOther: true,
    });
    const catalog = confession.catalog;
    const praiseId = praise.element.id;
    const confessionId = confession.element.id;
    const finished = {
        theme: 'The Lord Is My Shepherd',
        keyVerse: 'Psalm 23:1',
        serviceLeader: 'Mark',
        musicLeader: 'Hannah',
        preacher: 'Daniel',
        liturgy: fullLiturgy(),
    };
    const base = Home.readiness(finished);
    assert.equal(base.notReady, false);

    const open = Home.readiness(finished, catalog);
    assert.equal(open.total, base.total, 'may-on and no alternate is excluded');
    assert.equal(open.set, base.set);
    assert.equal(open.fraction, open.set + ' of ' + open.total + ' set');

    const oneEmpty = Home.readiness(Object.assign({}, finished, {
        carriedBy: { [praiseId]: { name: '', id: null } },
    }), catalog);
    assert.equal(oneEmpty.total, base.total + 1);
    assert.equal(oneEmpty.set, base.set);
    assert.ok(oneEmpty.blanks.indexOf('Prayer of Praise') !== -1);
    assert.equal(oneEmpty.fraction, oneEmpty.set + ' of ' + oneEmpty.total + ' set');

    const oneFilled = Home.readiness(Object.assign({}, finished, {
        carriedBy: { [praiseId]: { id: 'p1', name: 'Ada' } },
    }), catalog);
    assert.equal(oneFilled.total, base.total + 1);
    assert.equal(oneFilled.set, base.set + 1);
    assert.equal(oneFilled.blanks.indexOf('Prayer of Praise'), -1);

    const twoEmpty = Home.readiness(Object.assign({}, finished, {
        carriedBy: {
            [praiseId]: { name: '', id: null },
            [confessionId]: { name: '', id: null },
        },
    }), catalog);
    assert.equal(twoEmpty.total, base.total + 2);
    assert.equal(twoEmpty.set, base.set);

    const twoFilled = Home.readiness(Object.assign({}, finished, {
        carriedBy: {
            [praiseId]: { id: 'p1', name: 'Ada' },
            [confessionId]: { id: 'p2', name: 'Owen' },
        },
    }), catalog);
    assert.equal(twoFilled.total, base.total + 2);
    assert.equal(twoFilled.set, base.set + 2);
    assert.equal(twoFilled.notReady, false);
    assert.equal(twoFilled.fraction, twoFilled.set + ' of ' + twoFilled.total + ' set');
});

test('a person event is unfinished until the person is named', () => {
    const made = Liturgy.placeKind(Liturgy.standardCatalog(), 'standard', 'person', 0, { name: 'Reader' });
    const id = made.element.id;
    const blank = Home.checklist({ liturgy: {} }, made.catalog).find(function (item) { return item.key === id; });
    assert.equal(blank.state, 'blank');
    const named = Home.checklist({ liturgy: { [id]: { id: 'p1', name: 'A Reader' } } }, made.catalog)
        .find(function (item) { return item.key === id; });
    assert.equal(named.state, 'set');
    assert.equal(named.label, 'Reader');
});

test('MS-796 — irregular legacy fields are ignored; readiness uses the liturgy order', () => {
    const svc = {
        isIrregular: true,
        irregularElements: [{ key: 'Litany', type: 'text', value: 'x' }],
        liturgyOrderId: 'standard',
        preacher: 'Ada Example',
        theme: 'Shown',
        liturgy: { sermon: 'John 1' },
    };
    const ready = Home.readiness(svc);
    assert.ok(ready.total > 0);
    assert.ok(ready.fraction.includes(' of '));
    assert.equal(Home.glance(svc).theme, 'Shown');
});

test('dotted top-level keys are dropped on read', () => {
    const svc = Home.normalizeService({
        preacher: 'Daniel',
        'liturgy.sermon': 'Psalm 23',
        liturgy: { callToWorship: 'Come' },
    });
    assert.equal(svc.liturgy.sermon, undefined);
    assert.equal(svc.liturgy.callToWorship, 'Come');
    assert.equal(svc.preacher, 'Daniel');
});

test('the glance lifts the theme out and keeps the other facts', () => {
    const added = Liturgy.addElement(Liturgy.standardCatalog(), {
        name: 'Pastoral Prayer',
        kind: 'prayer',
        requests: { people: [{ who: 'either' }] },
    });
    const catalog = Liturgy.addToOrder(added.catalog, 'standard', added.element.id);
    const liturgy = {
        sermon: 'Psalm 23',
        baptism: [{ name: 'Ada' }],
    };
    liturgy[added.element.id] = [{ id: 'p-owen', name: 'Owen' }];
    const view = Home.glance({
        theme: 'The Lord Is My Shepherd',
        preacher: 'Daniel',
        serviceLeader: 'Mark',
        musicLeader: 'Hannah',
        hasBaptism: true,
        liturgy: liturgy,
    }, catalog);
    assert.equal(view.theme, 'The Lord Is My Shepherd');
    assert.equal(view.sermon, 'Psalm 23');
    assert.deepEqual(view.pairs.map(function (pair) { return pair.k; }),
        ['Sermon', 'Preacher', 'Service Leader', 'Music Leader', 'Pastoral Prayer']);
    assert.equal(view.baptism, 'Ada');
});

test('the date reads day then month', () => {
    assert.equal(Home.dayMonth('2026-10-11', '2026-10-05'), '11 October');
    assert.equal(Home.dayMonth('2027-01-03', '2026-10-05'), '3 January 2027');
    assert.equal(Home.shortDay('2026-10-18'), '18 Oct');
});

test('only an editor and above is asked to fix the blanks', () => {
    assert.equal(Home.canFixService('editor'), true);
    assert.equal(Home.canFixService('elder'), true);
    assert.equal(Home.canFixService('admin'), true);
    assert.equal(Home.canFixService('super_admin'), true);
    assert.equal(Home.canFixService('member'), false);
    assert.equal(Home.canFixService('viewer'), false);
});

test('this week names the next event and counts the rest', () => {
    const strip = Home.weekStrip([
        { date: '2026-10-04', name: 'Already happened', time: '10:00' },
        { date: '2026-10-06', name: "Elders' Meeting", time: '19:00' },
        { date: '2026-10-07', name: 'Youth Night', time: '18:30' },
        { date: '2026-10-09', name: 'Cancelled', time: '09:00', cancelled: true },
        { date: '2026-10-12', name: 'Next week', time: '10:00' },
    ], '2026-10-05');
    assert.equal(strip.name, "Elders' Meeting");
    assert.equal(strip.when, 'Tue 7pm');
    assert.equal(strip.more, 1);
});

test('a week with nothing ahead says nothing', () => {
    assert.equal(Home.weekStrip([
        { date: '2026-10-04', name: 'Past', time: '10:00' },
    ], '2026-10-05'), null);
});

test('commitments name two ahead, and a cover ask is said as one', () => {
    const strip = Home.commitmentsStrip([
        { label: 'Reader', date: '2026-10-11' },
        { label: 'Nursery', date: '2026-10-18', coverAsked: true },
        { label: 'Welcome', date: '2026-10-25' },
    ]);
    assert.equal(strip.length, 2);
    assert.deepEqual(strip[0], { label: 'Reader', text: 'on 11 Oct' });
    assert.deepEqual(strip[1], { label: 'Nursery', text: 'cover asked for 18 Oct' });
});

test('This Sunday keeps its height and Your Places is what scrolls (MS-807)', () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    const sundayRule = html.slice(html.indexOf('.dash-sunday {'), html.indexOf('.dash-sunday__when'));
    assert.match(sundayRule, /flex:\s*0 0 auto/);
    assert.match(sundayRule, /min-height:\s*min-content/);
    assert.match(sundayRule, /overflow:\s*hidden/);
    const restRule = html.slice(html.indexOf('.dash-rest {'), html.indexOf('.dash-places-head'));
    assert.match(restRule, /flex:\s*1 1 auto/);
    assert.match(restRule, /min-height:\s*0/);
    assert.match(restRule, /overflow-y:\s*auto/);
    const sunday = html.indexOf('id="sunday-glance"');
    const sundayEnd = html.indexOf('</section>', sunday);
    const rest = html.indexOf('class="dash-rest"');
    const tiles = html.indexOf('id="nav-cards-grid"');
    const strips = html.indexOf('id="dash-strips"');
    const restEnd = html.indexOf('</main>');
    assert.ok(sunday !== -1 && sundayEnd !== -1 && rest !== -1);
    assert.ok(sundayEnd < rest, 'This Sunday sits above the places scroller');
    assert.ok(rest < tiles && tiles < strips && strips < restEnd);
    assert.ok(!html.slice(sunday, sundayEnd).includes('dash-rest'));
});

test('the home page is the Sunday-first door', () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    assert.match(html, /class="dash-sunday"/);
    assert.match(html, /id="sunday-glance"/);
    assert.match(html, /home-dashboard-core\.js/);
    assert.match(html, /id="dash-commitments"/);
    assert.match(html, /\.dash-strip\[hidden\] \{ display: none; \}/);
    assert.match(html, /\.dash-strips\[hidden\] \{ display: none; \}/);
    assert.match(html, /position: fixed; inset: 0/);
    assert.match(html, /id="dash-week"/);
    assert.match(html, /class="dash-ambient"/);
    assert.match(html, /class="dash-ambient__cursor-hex"/);
    assert.match(html, /shadowTau = 0\.08/);
    assert.match(html, /opacity="0\.14"/);
    assert.doesNotMatch(html, /dash-ambient__cursor-ring/);
    assert.match(html, /set\(layers\.a, 14\)/);
    assert.match(html, /set\(layers\.dot, 8\)/);
    assert.match(html, /\.dash-ambient__cursor \{ display: none; \}/);
    assert.match(html, /data-card-key="hymn-directory"/);
    assert.match(html, /id="nav-cards-grid"/);
    assert.match(html, /id="service-notice"/);
    const phone = fs.readFileSync(path.join(__dirname, '../public/mobile/app.js'), 'utf8');
    assert.match(phone, /This Sunday/);
    assert.match(phone, /Not ready/);
});

test('7:00 is 7pm and 7:30 stays', () => {
    assert.equal(Home.compactTime('19:00'), '7pm');
    assert.equal(Home.compactTime('07:30'), '7:30am');
    assert.equal(Home.compactTime('00:00'), '12am');
    assert.equal(Home.compactTime(''), '');
});
