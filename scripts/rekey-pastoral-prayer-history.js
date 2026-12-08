/**
 * @fileoverview Move older pastoral-prayer history records onto their date ids.
 *
 * ADR-0022: a history record's doc id is its Sunday. Records written before
 * that rule have a random id and carry the Sunday only in `serviceDate`. The
 * Order of Service editor addressed records by id, could not see those, and
 * wiped a person's cached `lastPastoralPrayerDate` when it took them off a
 * Sunday while their record stayed (Haddon, 2026-12). This copies each such
 * record to `people/{id}/pastoral_prayer_history/{serviceDate}`, fields and
 * all, and deletes the old one. A legacy record whose Sunday already has a
 * date-id record is a duplicate and is only deleted. Dates do not change, so
 * the cached dates do not either; run sync-pastoral-prayer-dates.js after if
 * you want that checked.
 *
 * Dry-run is the default and writes nothing. `--commit` writes. The church
 * project also needs `--i-mean-prod`, the same refusal as the other scripts.
 *
 *   node scripts/rekey-pastoral-prayer-history.js --project mosaic-hymn-database --i-mean-prod
 *   node scripts/rekey-pastoral-prayer-history.js --project mosaic-hymn-database --i-mean-prod --commit
 */

const Core = require('../public/pastoral-prayer-core.js');

/** @typedef {import('../public/pastoral-prayer-core.js').RekeyPlan} RekeyPlan */
/** @typedef {import('../public/pastoral-prayer-core.js').HistoryDoc} HistoryDoc */
/** @typedef {{ kind: 'set' | 'delete', ref: any, data?: any }} BatchOp */

/** @param {string[]} argv */
function wantsApply(argv) {
    return (argv || []).includes('--commit');
}

/** @param {RekeyPlan} plan @returns {string[]} */
function formatPlan(plan) {
    return [].concat(
        (plan.moves || []).map(m => `move ${m.personId} ${m.fromId} -> ${m.toId}`),
        (plan.drops || []).map(d => `drop ${d.personId} ${d.id} (duplicate of ${d.serviceDate})`),
        (plan.unreadable || []).map(u => `skip ${u.personId} ${u.id} (no readable date)`));
}

// Each move is a set then a delete in the same batch, so a record is never
// lost between the two. Callers pass an explicit apply.
/** @param {any} db @param {RekeyPlan} plan */
async function applyPlan(db, plan) {
    /** @param {string} personId */
    const history = (personId) => db.collection('people').doc(personId)
        .collection(Core.HISTORY_COLLECTION);
    /** @type {BatchOp[][]} */
    const ops = [];
    (plan.moves || []).forEach(m => {
        ops.push([
            { kind: 'set', ref: history(m.personId).doc(m.toId), data: m.data },
            { kind: 'delete', ref: history(m.personId).doc(m.fromId) },
        ]);
    });
    (plan.drops || []).forEach(d => {
        ops.push([{ kind: 'delete', ref: history(d.personId).doc(d.id) }]);
    });
    const pairsPerBatch = 200;
    for (let i = 0; i < ops.length; i += pairsPerBatch) {
        const batch = db.batch();
        ops.slice(i, i + pairsPerBatch).forEach(group => group.forEach(op => {
            if (op.kind === 'set') batch.set(op.ref, op.data);
            else batch.delete(op.ref);
        }));
        await batch.commit();
    }
}

// `write` is only called when apply is true. Dry-run returns the plan.
/**
 * @param {HistoryDoc[]} docs
 * @param {{ apply?: boolean, write: (plan: RekeyPlan) => (void | Promise<void>) }} options
 */
async function rekeyFromDocs(docs, options) {
    const apply = !!(options && options.apply);
    const plan = Core.planHistoryRekey(docs);
    if (!apply) return { wrote: false, plan: plan };
    await options.write(plan);
    return { wrote: true, plan: plan };
}

module.exports = { wantsApply, formatPlan, applyPlan, rekeyFromDocs };

if (require.main === module) {
    const admin = require('firebase-admin');
    const {requireProject} = require('./firebase-project');
    const {serviceAccount} = require('./service-account');

    const projectId = requireProject(process.argv);
    const apply = wantsApply(process.argv);

    admin.initializeApp({
        credential: admin.credential.cert(serviceAccount()),
        projectId: projectId,
    });
    const db = admin.firestore();

    (async () => {
        const snap = await db.collectionGroup(Core.HISTORY_COLLECTION).get();
        /** @type {HistoryDoc[]} */
        const docs = [];
        snap.forEach((/** @type {any} */ doc) => {
            docs.push({ personId: doc.ref.parent.parent.id, id: doc.id, data: doc.data() });
        });

        const result = await rekeyFromDocs(docs, {
            apply: apply,
            write: (plan) => applyPlan(db, plan),
        });
        const p = result.plan;
        console.log(`${docs.length} history record(s) on ${projectId}: ` +
            `${p.moves.length} to move, ${p.drops.length} duplicate(s) to drop, ` +
            `${p.unreadable.length} unreadable.`);
        formatPlan(p).forEach(line => console.log('  ' + line));

        if (!result.wrote) {
            console.log('Dry run — nothing written. Pass --commit to write.');
            process.exit(0);
        }
        console.log('Applied.');
        process.exit(0);
    })().catch(err => {
        console.error(err);
        process.exit(1);
    });
}
