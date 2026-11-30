/**
 * @fileoverview Backfill: seed "last used / times used" for hymns, scripture
 * references, and people-in-serving-roles from history that already exists.
 *
 * The live counts (functions/index.js: updateOrderOfServiceUsageStats,
 * updateRoleUsageStats, updatePastoralPrayerUsageStats) only start
 * accumulating from the moment they're deployed. Everything scheduled
 * before that point needs to be counted once, here — using the SAME logic
 * the triggers use (UsageStatsCore.usageOf + tallyUsage, read through each
 * Sunday's own Liturgy Order; UsageStatsCore.roleStatKey), so the backfill
 * and the live triggers can never compute a different answer for the same
 * data. Also the repair: run it whenever the stored numbers are suspect.
 *
 * Three independent passes, each a full recompute (not an increment) so a
 * second run is idempotent. Hymns and scripture are compared against what
 * is on record first; every one that is wrong is listed, and only those are
 * written (only with `--commit`; without it the list is all it does). The live trigger recounts the
 * same way (functions/liturgy-usage.js), so after one run the two agree:
 *   1. hymns/{hymnId}.times_played / .last_played_date — from every
 *      services/{date} doc's liturgy.
 *   2. scripture_usage/{reference} — same pass, same docs.
 *   3. people/{personId}.roleStats / .pastoralPrayerStats — from every
 *      person's existing involvement and pastoral_prayer_history
 *      subcollections.
 *
 * Run:  node scripts/backfill-usage-stats.js --project mosaic-hymn-database --i-mean-prod [--commit]
 */

const admin = require('firebase-admin');
const UsageStatsCore = require('../public/usage-stats-core.js');
const LiturgyOrderCore = require('../public/liturgy-order-core.js');

const FIREBASE_PROJECT_ID = 'mosaic-hymn-database';
const BATCH_SIZE = 400;

// Read-only unless told otherwise, like every other prod script here.
const DRY_RUN = !process.argv.includes('--commit');

const { serviceAccount } = require('./service-account.js');

admin.initializeApp({
    credential: admin.credential.cert(serviceAccount()),
    projectId: FIREBASE_PROJECT_ID,
});

const db = admin.firestore();

// Folds one serving record into an in-memory {count, lastUsed} map.
function fold(map, key, date) {
    const bucket = map[key] || (map[key] = { count: 0, lastUsed: null });
    bucket.count += 1;
    if (!bucket.lastUsed || date > bucket.lastUsed) bucket.lastUsed = date;
}

async function computeHymnAndScriptureUsage() {
    const [snap, orders] = await Promise.all([
        db.collection('services').get(),
        db.collection(LiturgyOrderCore.COLLECTIONS.orders).get(),
    ]);
    const catalog = LiturgyOrderCore.catalogFrom({
        orders: orders.docs.map(d => Object.assign({}, d.data(), { id: d.id })),
    });
    const { hymns, references } = UsageStatsCore.tallyUsage(snap.docs.map(doc => ({
        date: doc.id,
        usage: UsageStatsCore.usageOf(doc.data(), LiturgyOrderCore.elementsFor(doc.data(), catalog)),
    })));
    return { hymnUsage: hymns, scriptureUsage: references, serviceCount: snap.size };
}

async function computePeopleUsage() {
    const [involvementSnap, historySnap] = await Promise.all([
        db.collectionGroup('involvement').get(),
        db.collectionGroup('pastoral_prayer_history').get(),
    ]);

    // personId -> { roleKey -> {count, lastUsed} }
    const roleStatsByPerson = {};
    involvementSnap.forEach(doc => {
        const personId = doc.ref.parent.parent.id;
        const record = doc.data();
        const key = UsageStatsCore.roleStatKey(
            record.type, record.metadata && record.metadata.prayer_type);
        if (!key) return;
        const perPerson = roleStatsByPerson[personId] || (roleStatsByPerson[personId] = {});
        if (record.serviceDate) fold(perPerson, key, record.serviceDate);
    });

    // personId -> count. lastUsed is read from the person's existing
    // lastPastoralPrayerDate cache (pastoral-prayer-core.js already keeps
    // that correct) rather than recomputed here.
    const prayerCountByPerson = {};
    historySnap.forEach(doc => {
        const personId = doc.ref.parent.parent.id;
        prayerCountByPerson[personId] = (prayerCountByPerson[personId] || 0) + 1;
    });

    const personIds = new Set([
        ...Object.keys(roleStatsByPerson),
        ...Object.keys(prayerCountByPerson),
    ]);

    return { roleStatsByPerson, prayerCountByPerson, personIds };
}

// hymnId -> name, filled in by changesAgainstRecord('hymns', ...) so the
// report can say which hymn rather than print a doc id.
const hymnNames = {};

// Every doc in `collection` whose stored count/date differs from what the
// services actually hold. A doc the services never mention is owed a zero —
// without this, a hymn taken off the only Sunday it was ever on would keep
// its old count forever, because a pass that only writes what it found
// never visits it. Docs the services mention but that don't exist are
// left alone for hymns (a deleted hymn must not come back empty), and
// created for scripture, whose docs exist only to hold these counts.
async function changesAgainstRecord(collection, computed, countField, dateField) {
    const snap = await db.collection(collection).get();
    const changes = [];
    const seen = new Set();
    snap.forEach(doc => {
        seen.add(doc.id);
        const data = doc.data();
        if (collection === 'hymns') hymnNames[doc.id] = data.hymn_name;
        const want = computed[doc.id] || { count: 0, lastUsed: null };
        const had = { count: data[countField] || 0, lastUsed: data[dateField] || null };
        if (had.count !== want.count || had.lastUsed !== want.lastUsed) {
            changes.push({ id: doc.id, had, ...want });
        }
    });
    if (collection !== 'hymns') {
        Object.entries(computed).forEach(([id, want]) => {
            if (!seen.has(id)) changes.push({ id, had: { count: 0, lastUsed: null }, ...want });
        });
    }
    return changes;
}

function reportChanges(label, changes, nameOf) {
    console.log(`  ${label}: ${changes.length} on record are wrong.`);
    changes
        .slice()
        .sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id)))
        .forEach(c => console.log(
            `    ${nameOf(c.id)}: ${c.had.count}× last ${c.had.lastUsed || '—'}` +
            `  →  ${c.count}× last ${c.lastUsed || '—'}`));
}

async function writeInBatches(entries, applyToBatch) {
    let written = 0;
    for (let i = 0; i < entries.length; i += BATCH_SIZE) {
        const batch = db.batch();
        entries.slice(i, i + BATCH_SIZE).forEach(entry => applyToBatch(batch, entry));
        await batch.commit();
        written += Math.min(BATCH_SIZE, entries.length - i);
        console.log(`  ${written}/${entries.length}`);
    }
    return written;
}

async function run() {
    console.log('Computing hymn and scripture usage from services...' +
        (DRY_RUN ? ' (dry run)' : ''));
    const { hymnUsage, scriptureUsage, serviceCount } = await computeHymnAndScriptureUsage();
    console.log(`  ${serviceCount} services scanned, ` +
        `${Object.keys(hymnUsage).length} hymns, ` +
        `${Object.keys(scriptureUsage).length} scripture references.`);

    console.log('Computing people usage from involvement and pastoral prayer history...');
    const { roleStatsByPerson, prayerCountByPerson, personIds } = await computePeopleUsage();
    console.log(`  ${personIds.size} people carry serving or pastoral-prayer history.`);

    console.log('Comparing against what is on record...');
    const hymnChanges = await changesAgainstRecord(
        'hymns', hymnUsage, 'times_played', 'last_played_date');
    const scriptureChanges = await changesAgainstRecord(
        'scripture_usage', scriptureUsage, 'count', 'lastUsed');
    reportChanges('Hymns', hymnChanges, id => hymnNames[id] || id);
    reportChanges('Scripture references', scriptureChanges, id => id);

    if (DRY_RUN) {
        console.log('Dry run: no writes made. Add --commit to write.');
        return;
    }

    console.log('Writing hymn usage...');
    await writeInBatches(hymnChanges, (batch, change) => {
        batch.update(db.collection('hymns').doc(change.id), {
            times_played: change.count,
            last_played_date: change.lastUsed,
        });
    });

    console.log('Writing scripture usage...');
    await writeInBatches(scriptureChanges, (batch, change) => {
        batch.set(db.collection('scripture_usage').doc(change.id), {
            reference: change.id,
            count: change.count,
            lastUsed: change.lastUsed,
        }, { merge: true });
    });

    console.log('Writing people usage...');
    const personRefs = Array.from(personIds).map(id => db.collection('people').doc(id));
    const personDocs = await Promise.all(personRefs.map(ref => ref.get()));
    // A person can be deleted while their involvement/pastoral_prayer_history
    // subcollection records survive underneath them (subcollections don't
    // cascade-delete) — update() on a doc that no longer exists fails the
    // whole batch it's in, atomically, so this has to filter them out rather
    // than let one deleted person sink everyone batched alongside them.
    const missing = personDocs.filter(snap => !snap.exists);
    if (missing.length) {
        console.log(`  skipping ${missing.length} deleted people with orphaned history: ` +
            missing.map(s => s.id).join(', '));
    }
    const entries = personDocs.filter(snap => snap.exists).map(snap => ({
        id: snap.id,
        lastPastoralPrayerDate: snap.data().lastPastoralPrayerDate || null,
    }));
    await writeInBatches(entries, (batch, entry) => {
        const prayerCount = prayerCountByPerson[entry.id] || 0;
        batch.update(db.collection('people').doc(entry.id), {
            roleStats: roleStatsByPerson[entry.id] || {},
            pastoralPrayerStats: { count: prayerCount, lastUsed: entry.lastPastoralPrayerDate },
        });
    });

    console.log('Backfill complete.');
}

run()
    .then(() => process.exit(0))
    .catch(err => {
        console.error(err);
        process.exit(1);
    });
