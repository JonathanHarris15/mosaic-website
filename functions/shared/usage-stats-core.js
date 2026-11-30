// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/usage-stats-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Usage Stats Core — which hymns and scripture references a Sunday uses,
// which ones a save changed, and what key a Person's cached serving stats
// live under.
//
// Pure logic only, so it can be COPIED into functions/shared (functions/
// deploys as its own bundle and cannot require across into public/ — see
// scripts/sync-shared-to-functions.js) and required directly from Node
// scripts (scripts/backfill-usage-stats.js) without pulling in Firestore or
// the DOM. The Cloud Function trigger (functions/liturgy-usage.js) and the
// repair script both count with `usageOf` + `tallyUsage`, so a hymn's count
// can never come out differently depending on which one computed it.
//
// ⚠ A SUNDAY USES WHAT ITS ORDER SHOWS, NOT EVERY KEY UNDER `liturgy`. The
// caller passes the Sunday's order elements (LiturgyOrderCore.elementsFor).
// When the congregation redid its Standard order (ADR-0080) the hymns moved
// to new ids (`hymn`, `hymn2`…`hymn7`) and the old keys (`hymn1`,
// `hymnMid2`…) stayed behind on the document, unseen and never edited
// again. Counting a fixed list of key names counted those stale leftovers
// and missed the hymns actually sung.
//
// Irregular services move this content into `irregularElements` instead,
// so their hymns/scripture are not counted here — future work.
(function (global) {
    'use strict';

    // A hymn slot's registry id, or null for an empty slot or a freehand name
    // never matched to a hymn doc — there is nothing to attach a count to.
    function hymnIdOf(slot) {
        return (slot && typeof slot === 'object' && slot.id) ? slot.id : null;
    }

    // A scripture slot's reference, trimmed, or null if blank.
    //
    // ⚠ Also null if it holds a "/". Each reference's count lives at
    // scripture_usage/{reference}, and Firestore reads a slash in a doc id
    // as a path separator — `Isaiah 53: /John 10` throws, and took a whole
    // repair run down with it. Such a reading can't be stored, so it isn't
    // counted, by the trigger or the repair alike.
    function scriptureRefOf(slot) {
        const ref = typeof slot === 'string' ? slot.trim() : '';
        return ref && ref.indexOf('/') === -1 ? ref : null;
    }

    // Every hymn id and scripture reference one Sunday uses, one entry per
    // slot — a hymn in two slots is listed twice and counts twice.
    // `elements` is the Sunday's order ({id, kind} each).
    function usageOf(service, elements) {
        const liturgy = (service && service.liturgy) || {};
        const hymnIds = [];
        const references = [];
        (service ? elements || [] : []).forEach(el => {
            if (el.kind === 'hymn') {
                const id = hymnIdOf(liturgy[el.id]);
                if (id) hymnIds.push(id);
            } else if (el.kind === 'scripture') {
                const ref = scriptureRefOf(liturgy[el.id]);
                if (ref) references.push(ref);
            }
        });
        return { hymnIds, references };
    }

    function tallies(list) {
        const counts = new Map();
        list.forEach(key => counts.set(key, (counts.get(key) || 0) + 1));
        return counts;
    }

    // Keys whose number of slots differs between two lists.
    function differing(beforeList, afterList) {
        const before = tallies(beforeList);
        const after = tallies(afterList);
        const keys = new Set([...before.keys(), ...after.keys()]);
        return [...keys].filter(key => (before.get(key) || 0) !== (after.get(key) || 0));
    }

    // The hymns and references whose count on this Sunday changed with one
    // save — the ones whose cached stats need recounting. Takes each side's
    // usageOf, so a save that switches the Sunday's order is judged by what
    // each order showed.
    function changedUsage(beforeUsage, afterUsage) {
        const before = beforeUsage || { hymnIds: [], references: [] };
        const after = afterUsage || { hymnIds: [], references: [] };
        return {
            hymnIds: differing(before.hymnIds, after.hymnIds),
            references: differing(before.references, after.references),
        };
    }

    // [{date, usage}] → {hymns, references}, each a map of key →
    // {count, lastUsed}. "Last used" is the latest date with a slot holding it.
    function tallyUsage(entries) {
        const hymns = {};
        const references = {};
        const fold = (map, key, date) => {
            const bucket = map[key] || (map[key] = { count: 0, lastUsed: null });
            bucket.count += 1;
            if (!bucket.lastUsed || date > bucket.lastUsed) bucket.lastUsed = date;
        };
        (entries || []).forEach(({ date, usage }) => {
            usage.hymnIds.forEach(id => fold(hymns, id, date));
            usage.references.forEach(ref => fold(references, ref, date));
        });
        return { hymns, references };
    }

    // The key a serving record's stats are cached under, on
    // `people/{personId}.roleStats`. Mirrors service-involvement-core.js's
    // SERVING_FIELDS slugs — `prayer` needs `prayer_type` to tell "Prayer
    // (Praise)" and "Prayer (Confession)" apart, everything else doesn't.
    // Returns null for a record with no type (nothing to key it by).
    function roleStatKey(type, prayerType) {
        if (!type) return null;
        return prayerType ? `${type}_${prayerType}` : type;
    }

    const UsageStatsCore = {
        usageOf,
        changedUsage,
        tallyUsage,
        roleStatKey,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = UsageStatsCore;
    }
    if (global) {
        global.UsageStatsCore = UsageStatsCore;
    }
})(typeof window !== 'undefined' ? window : null);
