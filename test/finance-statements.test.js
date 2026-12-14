const {test} = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');

// MOS-34 — the Year-end statements callable, `financeStatements`, and the PDF
// it draws. Firestore and Storage are faked; the PDF is real, and read back
// as text. Every name, address and amount is made up.

const {financeStatements, pdfPath} = require('../functions/finance-statements.js');
const {fakeDb} = require('./fixtures/fake-firestore.js');
const {pdfText} = require('./fixtures/pdf-text.js');

const TREASURER = {accountLevelId: 'level_custom_finance', permissions: {'core.sign_in': true, 'finance.full': true}};
const ELDER = {accountLevelId: 'level_custom_reports', permissions: {'core.sign_in': true, 'finance.reports': true}};

/** @param {Partial<*>} r */
const gift = (r) => Object.assign({direction: 'in', kind: 'gift', source: 'check', fundId: 'general', imported: false, feeCents: 0}, r);

/** @param {Record<string, *>} [extra] */
function church(extra) {
    return fakeDb(Object.assign({
        'users/u1': TREASURER,
        'users/u2': ELDER,
        'finance_settings/statementTemplate': {church: 'Grace Hill Church', churchAddress: '200 Main Street\nSpringfield, TX 77000'},
        'finance_funds/fund-benev': {name: 'Member Benevolence', closed: false},
        'finance_givers/gReyes': {kind: 'couple', name: 'Tom & Mary Reyes', address: '14 Elm Court\nBryan, TX 77801', personIds: ['p1', 'p2'], mergedInto: null},
        'finance_givers/gAda': {kind: 'person', name: 'Ada Lindqvist', address: '', personIds: [], mergedInto: null},
        'finance_givers/gHarbor': {kind: 'organization', name: 'Harbor Fellowship', address: '', personIds: [], mergedInto: null},
        'finance_ledger/r1': gift({giverId: 'gReyes', date: '2027-03-07', grossCents: 25000}),
        'finance_ledger/r2': gift({giverId: 'gReyes', date: '2027-01-10', grossCents: 25000}),
        'finance_ledger/r3': gift({giverId: 'gReyes', date: '2027-12-31', grossCents: 5000, fundId: 'fund-benev', source: 'stripe', feeCents: 175}),
        'finance_ledger/r4': gift({giverId: 'gAda', date: '2027-06-01', grossCents: 10000}),
        'finance_ledger/r5': gift({giverId: null, source: 'cash', date: '2027-06-01', grossCents: 4000}),
        'finance_ledger/r6': gift({giverId: 'gHarbor', kind: 'registration', date: '2027-04-01', grossCents: 15000}),
        'finance_ledger/r7': gift({giverId: 'gAda', date: '2026-12-31', grossCents: 77700}),
    }, extra || {}));
}

function fakeFiles() {
    /** @type {Map<string, {bytes: Uint8Array, type: string}>} */
    const kept = new Map();
    return {
        kept,
        save: async (/** @type {string} */ p, /** @type {Uint8Array} */ bytes, /** @type {string} */ type) => { kept.set(p, {bytes, type}); },
        read: async (/** @type {string} */ p) => (kept.has(p) ? /** @type {*} */ (kept.get(p)).bytes : null),
        remove: async (/** @type {string} */ p) => { kept.delete(p); },
    };
}

const NOW = () => new Date('2028-01-12T15:00:00Z');
/** @param {*} db @param {*} files @param {*} data @param {*} [uid] */
const call = (db, files, data, uid) => financeStatements(/** @type {*} */ ({db, files, now: NOW}), {uid: uid || 'u1'}, data);

test('only finance.full may call it', async () => {
    const db = church();
    const files = fakeFiles();
    await assert.rejects(financeStatements(/** @type {*} */ ({db, files}), null, {action: 'generate', year: 2027}), {code: 'unauthenticated'});
    await assert.rejects(call(db, files, {action: 'generate', year: 2027}, 'u2'), {code: 'permission-denied'});
    await assert.rejects(call(db, files, {action: 'post'}), {code: 'invalid-argument'});
    await assert.rejects(call(db, files, {action: 'generate', year: 'last'}), {code: 'invalid-argument'});
});

test('generate: one PDF for each giver with a gift that year, and none for anyone else', async () => {
    const db = church();
    const files = fakeFiles();
    const reply = await call(db, files, {action: 'generate', year: 2027});
    assert.deepEqual(reply, {made: 2, removed: 0});
    assert.deepEqual([...files.kept.keys()].sort(), [pdfPath(2027, 'gAda'), pdfPath(2027, 'gReyes')]);
    assert.equal(/** @type {*} */ (files.kept.get(pdfPath(2027, 'gAda'))).type, 'application/pdf');
    const rec = db.store.get('finance_statements/2027_gReyes');
    assert.equal(rec.year, 2027);
    assert.equal(rec.totalCents, 55000);
    assert.deepEqual(rec.giftIds, ['r2', 'r1', 'r3']);
    assert.equal(rec.generatedBy, 'u1');
    assert.equal(rec.fileName, '2027 Giving Statement - Tom & Mary Reyes.pdf');
});

test('the PDF has every gift by date, the total, the IRS line and the letter\'s words, addressed to the couple', async () => {
    const db = church();
    const files = fakeFiles();
    await call(db, files, {action: 'generate', year: 2027});
    const text = pdfText(/** @type {*} */ (files.kept.get(pdfPath(2027, 'gReyes'))).bytes);
    const all = text.join('\n');
    assert.equal(text[0], 'Tom & Mary Reyes');
    assert.equal(text[1], '14 Elm Court');
    assert.ok(text.includes('Notice: For Tax Purposes'));
    assert.match(text.join(' '), /We thank God for you\. Your gifts to Grace Hill Church throughout 2027/);
    assert.match(all, /Our records show that you gave \$550\.00\./);
    const dates = text.filter((t) => /^\d\d\/\d\d\/2027$/.test(t));
    assert.deepEqual(dates, ['01/10/2027', '03/07/2027', '12/31/2027']);
    assert.ok(text.includes('$50.00'), 'gross: what they gave, not what reached the bank');
    assert.ok(text.includes('Member Benevolence'), 'a gift outside General shows its fund');
    assert.ok(text.includes('$550.00'));
    const prose = text.join(' ');
    assert.match(prose, /did not receive any goods or services in return for any of these contributions other than intangible religious benefits/);
    assert.match(all, /Sincerely,\nGrace Hill Church\n200 Main Street/);
});

test('changing a gift after generating makes the record stale; regenerating that giver brings it back in line', async () => {
    const Statement = require('../public/statement-core.js');
    const db = church();
    const files = fakeFiles();
    await call(db, files, {action: 'generate', year: 2027});
    db.store.set('finance_ledger/r4', Object.assign({}, db.store.get('finance_ledger/r4'), {grossCents: 12000}));
    const ada = () => Statement.statements(2027, [{id: 'gAda', name: 'Ada Lindqvist'}],
        [...db.store.entries()].filter(([k]) => k.startsWith('finance_ledger/')).map(([k, v]) => Object.assign({id: k.split('/')[1]}, v)))[0];
    assert.equal(Statement.stateOf(db.store.get('finance_statements/2027_gAda'), ada()), 'correct');
    const before = db.store.get('finance_statements/2027_gReyes').generatedAt;
    const reply = await call(db, files, {action: 'generate', year: 2027, giverIds: ['gAda']});
    assert.deepEqual(reply, {made: 1, removed: 0});
    assert.equal(Statement.stateOf(db.store.get('finance_statements/2027_gAda'), ada()), 'made');
    assert.equal(db.store.get('finance_statements/2027_gReyes').generatedAt, before, 'only the named giver was redone');
});

test('a giver whose gifts are all gone loses their statement on the next whole-year run', async () => {
    const db = church();
    const files = fakeFiles();
    await call(db, files, {action: 'generate', year: 2027});
    db.store.delete('finance_ledger/r4');
    assert.deepEqual(await call(db, files, {action: 'generate', year: 2027}), {made: 1, removed: 1});
    assert.equal(db.store.get('finance_statements/2027_gAda'), undefined);
    assert.ok(!files.kept.has(pdfPath(2027, 'gAda')));
});

test('a template that has lost {gifts} stops the run rather than making statements with no gifts on them', async () => {
    const db = church({'finance_settings/statementTemplate': {body: 'Dear {name}, thanks.'}});
    await assert.rejects(call(db, fakeFiles(), {action: 'generate', year: 2027}), {code: 'failed-precondition'});
});

test('preview: one statement, not kept, from an edited template not yet saved', async () => {
    const db = church();
    const files = fakeFiles();
    const reply = await call(db, files, {action: 'preview', year: 2027, giverId: 'gAda',
        template: {body: 'Dear {name},\n\n{gifts}\n\nNo goods or services were given.', church: 'Grace Hill Church'}});
    assert.equal(reply.fileName, '2027 Giving Statement - Ada Lindqvist.pdf');
    const text = pdfText(Buffer.from(reply.pdf, 'base64'));
    assert.equal(text[0], 'Dear Ada Lindqvist,');
    assert.ok(text.includes('06/01/2027'));
    assert.ok(!text.some((t) => /2026/.test(t)), 'last year\'s gift is not on it');
    assert.equal(files.kept.size, 0);
    assert.equal(db.store.get('finance_statements/2027_gAda'), undefined);
    await assert.rejects(call(db, files, {action: 'preview', year: 2027, giverId: 'gHarbor'}), {code: 'not-found'});
    await assert.rejects(call(db, files, {action: 'preview', year: 2027, template: {body: 'No list'}}), {code: 'invalid-argument'});
});

test('zip: every kept statement in one file, named for the giver', async () => {
    const db = church();
    const files = fakeFiles();
    await assert.rejects(call(db, files, {action: 'zip', year: 2027}), {code: 'failed-precondition'});
    await call(db, files, {action: 'generate', year: 2027});
    const reply = await call(db, files, {action: 'zip', year: 2027});
    assert.equal(reply.count, 2);
    assert.equal(reply.fileName, '2027 Giving Statements.zip');
    const zip = Buffer.from(/** @type {*} */ (files.kept.get(reply.path)).bytes);
    // Read the central directory back: names, sizes and checksums.
    const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    assert.equal(zip.readUInt16LE(end + 10), 2);
    let at = zip.readUInt32LE(end + 16);
    const names = [];
    for (let i = 0; i < 2; i++) {
        const size = zip.readUInt32LE(at + 20);
        const crc = zip.readUInt32LE(at + 16);
        const nameLen = zip.readUInt16LE(at + 28);
        const name = zip.subarray(at + 46, at + 46 + nameLen).toString('utf8');
        const local = zip.readUInt32LE(at + 42);
        const dataAt = local + 30 + zip.readUInt16LE(local + 26);
        assert.equal(zlib.crc32(zip.subarray(dataAt, dataAt + size)), crc);
        names.push(name);
        at += 46 + nameLen;
    }
    assert.deepEqual(names, ['2027 Giving Statement - Ada Lindqvist.pdf', '2027 Giving Statement - Tom & Mary Reyes.pdf']);
});

test('logo: a PNG is kept and drawn at the top of the letter; something else is refused', async () => {
    const fs = require('fs');
    const path = require('path');
    const db = church();
    const files = fakeFiles();
    await assert.rejects(call(db, files, {action: 'logo', data: 'aGVsbG8=', type: 'image/gif'}), {code: 'invalid-argument'});
    await assert.rejects(call(db, files, {action: 'logo', data: 'aGVsbG8=', type: 'image/png'}), {code: 'invalid-argument'});
    const png = fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'mosaic-icon.png')).toString('base64');
    const reply = await call(db, files, {action: 'logo', data: png, type: 'image/png', name: 'logo.png'});
    assert.deepEqual(reply.logo, {type: 'image/png', name: 'logo.png'});
    assert.equal(db.store.get('finance_settings/statementTemplate').church, 'Grace Hill Church', 'the letter\'s words are kept');
    const preview = await call(db, files, {action: 'preview', year: 2027, giverId: 'gAda'});
    assert.match(Buffer.from(preview.pdf, 'base64').toString('latin1'), /\/Subtype \/Image/);
    await call(db, files, {action: 'logo', data: null});
    assert.equal(db.store.get('finance_settings/statementTemplate').logo, null);
});

// Finance audit: one church name. Church details in Settings print on the
// letter; a preview's draft can't change them.
test('the letter prints the church name and address from Church details in Settings', async () => {
    const db = church({'finance_settings/main': {churchName: 'Harbor Hill Church', churchAddress: '1 Bay Road\nPort Lavaca, TX 77979'}});
    const files = fakeFiles();
    const reply = await call(db, files, {action: 'preview', year: 2027, giverId: 'gAda',
        template: {body: 'Dear {name}, from {church}.\n\n{gifts}\n\nNo goods or services were given.', church: 'Typed In A Draft'}});
    const text = pdfText(Buffer.from(reply.pdf, 'base64')).join(' ');
    assert.match(text, /Harbor Hill Church/);
    assert.doesNotMatch(text, /Grace Hill|Typed In A Draft/);
});
