const { test } = require('node:test');
const assert = require('node:assert');

const Typed = require('../public/sunday-typed-core.js');

test('empty content is blank and normalise fills every leaf', () => {
    const e = Typed.empty();
    assert.equal(Typed.isBlank(e), true);
    assert.deepEqual(e.mosaicKids.summary, []);
    assert.deepEqual(e.announcements, []);
    const n = Typed.normalise({ pastoralPrayer: { nation: '  Kenya  ' }, announcements: null });
    assert.equal(n.pastoralPrayer.nation, 'Kenya');
    assert.equal(n.pastoralPrayer.capital, '');
    assert.deepEqual(n.announcements, []);
});

test('fromService reads typedContent on that Sunday only', () => {
    const a = {
        typedContent: {
            pastoralPrayer: { nation: 'Kenya', capital: 'Nairobi' },
            mosaicKids: { lessonTitle: 'The Lost Sheep' },
            announcements: [{ title: 'Picnic', content: 'Bring a plate' }],
        },
    };
    const b = {
        typedContent: {
            pastoralPrayer: { nation: 'Japan', capital: 'Tokyo' },
            mosaicKids: { lessonTitle: 'Jonah' },
            announcements: [{ title: 'Choir', content: 'Thursday' }],
        },
    };
    const rowA = Typed.toRow(Typed.fromService(a), '2026-09-06');
    const rowB = Typed.toRow(Typed.fromService(b), '2026-09-13');
    assert.equal(rowA.prayerNation, 'Kenya');
    assert.equal(rowA.kidsLessonTitle, 'The Lost Sheep');
    assert.match(rowA.announcements, /Picnic/);
    assert.equal(rowB.prayerNation, 'Japan');
    assert.equal(rowB.kidsLessonTitle, 'Jonah');
    assert.ok(!rowB.announcements.includes('Picnic'), 'Sunday A must not leak onto Sunday B');
    assert.ok(!rowA.announcements.includes('Choir'), 'Sunday B must not leak onto Sunday A');
});

test('fromService reads the booklet record and ignores the week guide', () => {
    const v2 = {
        guide: {
            format: 'v2',
            values: {
                pp_nation: 'Kenya', pp_capital: 'Nairobi',
                kids_lesson_title: 'The Lost Sheep',
                announcements: [{ title: 'Picnic', content: 'Park' }],
            },
        },
        typedContent: { pastoralPrayer: { nation: 'Uganda' } },
    };
    const row = Typed.toRow(Typed.fromService(v2));
    assert.equal(row.prayerNation, 'Uganda');
    assert.equal(row.prayerCapital, '');
    assert.equal(row.kidsLessonTitle, '');
    assert.equal(row.announcements, '');

    const legacy = {
        guide: {
            elements: [
                { type: 'pastoral_prayer', nation: 'Ghana', capital: 'Accra' },
                { type: 'kids_section', lessonTitle: 'David', lessonVerse: '1 Sam 17', summary: ['A giant'], questions: ['Who?'] },
                { type: 'announcements', items: [{ title: 'Meal', content: 'After' }] },
            ],
        },
    };
    const leg = Typed.toRow(Typed.fromService(legacy));
    assert.equal(leg.prayerNation, '');
    assert.equal(leg.kidsLessonTitle, '');
    assert.equal(leg.announcements, '');
});

test('draft round-trips and empty page assets are not invented', () => {
    const content = Typed.fromDraft({
        prayerNation: 'Kenya',
        prayerPrompts: 'Pray for churches\nPray for leaders',
        kidsSummary: 'Point one\nPoint two',
        announcements: [{ title: 'Picnic', content: 'Saturday' }, { title: '', content: '' }],
    });
    assert.deepEqual(content.pastoralPrayer.prompts, ['Pray for churches', 'Pray for leaders']);
    assert.equal(content.announcements.length, 1);
    const draft = Typed.toDraft(content);
    assert.equal(draft.prayerNation, 'Kenya');
    assert.equal(Typed.fromDraft(draft).pastoralPrayer.nation, 'Kenya');
    assert.equal(Typed.fromService(null).pastoralPrayer.countryImage, '');
});

test('https country-map paste round-trips onto typedContent', () => {
    const url = 'https://firebasestorage.googleapis.com/v0/b/app/o/sunday_typed%2F2026-09-06%2Fcountry_map%2Fmap.png?alt=media';
    const content = Typed.fromDraft({ prayerNation: 'Kenya', prayerCountryImage: url });
    assert.equal(content.pastoralPrayer.countryImage, url);
    assert.equal(Typed.countryImageWriteError(url), '');
    assert.equal(Typed.assertCountryImageWritable(url), url);
    const row = Typed.toRow(content);
    assert.equal(row.prayerCountryImage, url);
    const draft = Typed.toDraft(content);
    assert.equal(draft.prayerCountryImage, url);
    assert.equal(Typed.fromDraft(draft).pastoralPrayer.countryImage, url);
});

test('an upload writes a Storage path URL, not a data URL', () => {
    const date = '2026-09-06';
    const path = Typed.countryMapStoragePath(date, 'map_kenya.png');
    assert.equal(path, 'sunday_typed/2026-09-06/country_map/map_kenya.png');
    const stored = 'https://firebasestorage.googleapis.com/v0/b/x/o/' + encodeURIComponent(path);
    assert.ok(!Typed.isDataUrl(stored));
    assert.equal(Typed.isHttpsUrl(stored), true);
    assert.equal(Typed.countryImageWriteError(stored), '');
    const content = Typed.fromDraft({ prayerCountryImage: stored });
    assert.equal(content.pastoralPrayer.countryImage, stored);
    assert.ok(!content.pastoralPrayer.countryImage.startsWith('data:'));
});

test('oversized country-map data URLs and uploads are refused before write', () => {
    const huge = 'data:image/png;base64,' + 'A'.repeat(Typed.MAX_DATA_URL_BYTES + 1);
    assert.equal(Typed.countryImageWriteError(huge), Typed.OVERSIZE_DATA_URL_MSG);
    assert.throws(() => Typed.assertCountryImageWritable(huge), (err) => {
        assert.equal(err.code, 'country-map-size');
        assert.equal(err.message, Typed.OVERSIZE_DATA_URL_MSG);
        return true;
    });
    const small = 'data:image/png;base64,iVBORw0KGgo=';
    assert.equal(Typed.countryImageWriteError(small), '');
    const bigPng = { type: 'image/png', size: Typed.MAX_UPLOAD_BYTES + 1, name: 'map.png' };
    assert.equal(Typed.fileUploadError(bigPng), '');
    assert.equal(Typed.fileNeedsPrepare(bigPng), true);
    const heic = { type: '', size: 12000, name: 'map.HEIC' };
    assert.equal(Typed.fileUploadError(heic), '');
    assert.equal(Typed.fileNeedsPrepare(heic), true);
    assert.equal(Typed.fileUploadError({ type: 'application/pdf', size: 12, name: 'map.pdf' }), 'The country map must be an image.');
    assert.equal(Typed.fileUploadError({ type: 'image/jpeg', size: 12000, name: 'map.jpg' }), '');
    assert.equal(Typed.fileNeedsPrepare({ type: 'image/jpeg', size: 12000, name: 'map.jpg' }), false);
    assert.match(Typed.countryImageWriteError('http://example.com/map.png'), /https/);
});

test('the printable view uploads the country map to Storage and guards the write', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const view = fs.readFileSync(path.join(__dirname, '../public/printable-view.js'), 'utf8');
    const store = fs.readFileSync(path.join(__dirname, '../public/printable-link-store.js'), 'utf8');
    assert.match(view, /countryMapStoragePath/);
    assert.match(view, /assertCountryImageWritable/);
    assert.match(store, /getDownloadURL/);
    assert.doesNotMatch(view, /readAsDataURL/,
        'file upload must not write a data URL into the Sunday record');
    assert.doesNotMatch(store, /readAsDataURL/);
});

// Past Sundays panel on the Announcements tab: an earlier Sunday's typed
// announcements, read off its occurrence fill-ins, so one can be copied
// into this Sunday.
test('announcementsInInputs reads the guide this Sunday uses first', () => {
    const inputs = {
        guideB: { legacy_announcements: 'Other\nNot this one' },
        guideA: { legacy_announcements: 'Picnic\nBring a plate\n\nChoir' },
    };
    assert.deepEqual(Typed.announcementsInInputs(inputs, 'guideA'), [
        { title: 'Picnic', content: 'Bring a plate' },
        { title: 'Choir', content: '' },
    ]);
});

test('announcementsInInputs falls back to another guide that week used', () => {
    const inputs = {
        oldGuide: { legacy_announcements: 'Picnic\nBring a plate' },
        guideA: { legacy_kidsQuestions: 'Why?' },
    };
    assert.deepEqual(Typed.announcementsInInputs(inputs, 'guideA'), [
        { title: 'Picnic', content: 'Bring a plate' },
    ]);
});

test('announcementsInInputs is empty for a Sunday with nothing typed', () => {
    assert.deepEqual(Typed.announcementsInInputs(null, 'guideA'), []);
    assert.deepEqual(Typed.announcementsInInputs({}, 'guideA'), []);
    assert.deepEqual(Typed.announcementsInInputs({ guideA: { legacy_announcements: '  ' } }, 'guideA'), []);
});

test('hasAnnouncement matches on trimmed title and body', () => {
    const list = [{ title: 'Picnic ', content: 'Bring a plate' }];
    assert.equal(Typed.hasAnnouncement(list, { title: 'Picnic', content: ' Bring a plate' }), true);
    assert.equal(Typed.hasAnnouncement(list, { title: 'Picnic', content: 'Bring a drink' }), false);
    assert.equal(Typed.hasAnnouncement([], { title: 'Picnic', content: '' }), false);
});
