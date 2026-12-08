const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'public');
const builder = fs.readFileSync(path.join(PUBLIC, 'service-builder.js'), 'utf8');
const calendar = fs.readFileSync(path.join(PUBLIC, 'service-calendar.js'), 'utf8');

function sliceBetween(src, start, end) {
    const from = src.indexOf(start);
    const to = src.indexOf(end, from);
    assert.ok(from > -1 && to > from, `missing ${start}`);
    return src.slice(from, to);
}

test('the Order of Service save decides pastoral prayer from the Sunday it writes', () => {
    const save = sliceBetween(builder, 'async save(manual = false)', 'watchForChanges()');
    assert.match(save, /takeSundayAfterHistoryRead/);
    assert.match(save, /decidePastoralPrayerSave/);
    assert.match(save, /writePastoralPrayerDecision/);
    assert.match(save, /flattenServiceForSave\(frozenService\)/);
    assert.match(save, /pastoralSunday\(/);
    assert.match(builder, /subjectIds/);
    const commit = save.indexOf('await batch.commit()');
    const recorded = save.indexOf('this.originalService = serviceSnapshot(frozenService)');
    assert.ok(commit > -1 && recorded > commit,
        'already-saved is the Sunday that was written, not a later edit');
    assert.ok(!save.includes('this.originalService = serviceSnapshot(this.service)'),
        'a subject chosen during the commit must not be marked saved');
});

test('the calendar no longer edits pastoral prayer subjects inline', () => {
    const save = sliceBetween(calendar, 'async savePersonSelection()', 'promptAddPerson(name, callback)');
    assert.doesNotMatch(save, /decidePastoralPrayerSave/);
    assert.doesNotMatch(save, /prayerMale/);
    assert.doesNotMatch(save, /prayerFemale/);
    assert.doesNotMatch(calendar, /Male Being Prayed For/);
    assert.match(calendar, /Requesting-prayer subjects are filled on the Order of Service/);
});

test('the Order of Service reads history by serviceDate and deletes legacy records on removal', () => {
    const read = sliceBetween(builder, 'async _readPastoralHistories(personIds)', '\n        }\n    };');
    assert.match(read, /PastoralPrayerCore\.readHistoryDocs\(/);
    assert.doesNotMatch(read, /snap\.docs\.map\(doc => doc\.id\)/,
        'a legacy record has a random id; the id is not its date');
    const save = sliceBetween(builder, 'async save(manual = false)', 'watchForChanges()');
    assert.match(save, /writePastoralPrayerDecision\([\s\S]*?this\._pastoralHistoryIds\)/);
});
