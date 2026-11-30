// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/service-involvement-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Service Involvement Core — who served at a Sunday, as a pure function of the
// Service document (MS-16, ADR-0018 §1).
//
// Two jobs, both of which the save path used to do inline:
//
//   1. WHO. Given a stored Service, the full set of Involvement records that
//      should exist for it. `service-builder` used to derive this by diffing the
//      previous save against the current one and writing the difference. That
//      works, but it means the answer to "who served on this Sunday" only exists
//      as the accumulated result of every edit ever made, and nothing can check
//      it. Stated as a set, it can be.
//
//   2. WHEN. A record is the fact that somebody served, so it is not written
//      until the date has passed. Assigning a preacher for a Sunday six weeks
//      out used to count as serving immediately, which is the bug ADR-0018 §1
//      named and fixed for Assignments and never fixed here.
//
// This module reads the SAVED shape — `preacherId`, `musicHelpers` — not the
// editor's working shape, so the scheduled conversion job and the editor both
// ask the same question of the same document and get the same answer.
//
// Pastoral prayer is deliberately absent. `liturgy.prayerMale` / `prayerFemale`
// write a `pastoral_prayer` record on the same save, but that records someone
// being prayed FOR, not serving: it drives `lastPastoralPrayerDate` for the
// prayer rotation, and fairness never reads it.

(function (global) {
    'use strict';

    const Liturgy = (typeof require !== 'undefined') ?
        require('./liturgy-order-core.js') :
        (global && global.LiturgyOrderCore);

    const CANONICAL_PRAYER_SLOTS = Object.freeze([
        { elementId: 'prayerOfPraise', prayerType: 'praise' },
        { elementId: 'prayerOfConfession', prayerType: 'confession' },
    ]);

    function catalogFrom(/** @type {any} */ catalog) {
        return Liturgy ? Liturgy.catalogFrom(catalog) : { elements: [], orders: [] };
    }

    function carrierAt(/** @type {any} */ service, /** @type {any} */ elementId) {
        const carried = (service && service.carriedBy) || {};
        const ref = carried[elementId];
        if (!ref || typeof ref !== 'object') return { id: null, name: '' };
        return { id: ref.id || null, name: String(ref.name || '').trim() };
    }

    function prayerTypeForElement(/** @type {any} */ el) {
        if (!el || el.kind !== 'prayer') return null;
        const id = String(el.id || '');
        const name = String(el.name || '').toLowerCase();
        if (id === 'prayerOfConfession' || name.includes('confession')) return 'confession';
        if (id === 'prayerOfPraise' || name.includes('praise')) return 'praise';
        return null;
    }

    /** Prayer leaders from `carriedBy` only (MS-771: no legacy top-level fields). */
    function prayerCarriedByInvolvement(/** @type {any} */ service, /** @type {any} */ catalog) {
        const doc = service || {};
        const records = [];
        const pushCarrier = (/** @type {any} */ elementId, /** @type {any} */ prayerType) => {
            const carrier = carrierAt(doc, elementId);
            if (!carrier.id) return;
            records.push({
                personId: carrier.id,
                type: 'prayer',
                metadata: { prayer_type: prayerType },
            });
        };
        if (Liturgy) {
            const cat = catalogFrom(catalog);
            const order = Liturgy.orderFor(doc, cat);
            Liturgy.elementsOf(order, cat).forEach((/** @type {any} */ el) => {
                if (!el || el.kind !== 'prayer' || !el.prayedByOther) return;
                const prayerType = prayerTypeForElement(el);
                if (!prayerType) return;
                pushCarrier(el.id, prayerType);
            });
        }
        CANONICAL_PRAYER_SLOTS.forEach((slot) => {
            pushCarrier(slot.elementId, slot.prayerType);
        });
        const seen = new Set();
        return records.filter((rec) => {
            const key = rec.metadata.prayer_type + ':' + rec.personId;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    }

    // Field → Role slug. The id field is what makes somebody a Person the app can
    // credit; the name beside it may be a visiting speaker typed in by hand, who
    // is nobody to credit.
    //
    const SERVING_FIELDS = Object.freeze([
        { idField: 'serviceLeaderId', slug: 'service_leader' },
        { idField: 'musicLeaderId', slug: 'worship_leader' },
        { idField: 'preacherId', slug: 'preacher' },
        { idField: 'elementsId', slug: 'elements' },
        { idField: 'otherId', slug: 'other' },
        // Music helpers are a list of { name, id }, not a single field.
        { idField: 'musicHelpers', slug: 'worship_helper', list: true },
    ].map(Object.freeze));

    // Every slug a Service save can write. `elements` and `other` are serving but
    // are NOT liturgical Roles — they predate the Role model and are not part of
    // the printed liturgy, so they are not in `RolesCore.LITURGICAL_SLUGS` and
    // must not be tidied into it.
    const SERVING_SLUGS = Object.freeze(
        [...new Set([...SERVING_FIELDS.map(f => f.slug), 'prayer'])]
    );

    const isDateStr = (/** @type {any} */ v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

    // ── Who served ───────────────────────────────────────────────────────────

    // The full set of Involvement records a stored Service should produce, in
    // field order. A name with no id is not a Person and is skipped — the same
    // rule `EventsOccurrenceCore.liturgicalHolders` applies, for the same reason.
    function servingInvolvement(/** @type {any} */ service, /** @type {any} */ catalog) {
        const doc = service || {};
        const records = [];

        SERVING_FIELDS.forEach(f => {
            const ids = f.list
                ? (Array.isArray(doc[f.idField]) ? doc[f.idField] : []).map((/** @type {any} */ h) => h && h.id)
                : [doc[f.idField]];

            ids.filter(Boolean).forEach((/** @type {any} */ personId) => {
                const record = { personId: personId, type: f.slug };
                if (f.metadata) record.metadata = Object.assign({}, f.metadata);
                records.push(record);
            });
        });

        prayerCarriedByInvolvement(doc, catalog).forEach((rec) => records.push(rec));

        return records;
    }

    // ── The id a record is written under ─────────────────────────────────────
    //
    // Deterministic, so a second conversion run overwrites rather than making a
    // duplicate. The old auto-id (`collection('involvement').doc()`) meant the
    // same fact written twice was two rows, and a serve log that double-counts
    // sends fairness away from exactly the people it should be sending toward.
    //
    // Keyed by date + slug + prayer type, and NOT by person: the record already
    // lives under `people/{id}/involvement`, so the person is the path.
    function involvementId(/** @type {any} */ date, /** @type {any} */ record) {
        if (!isDateStr(date) || !record || !record.type) return null;
        const parts = [date, record.type];
        const prayerType = record.metadata && record.metadata.prayer_type;
        if (prayerType) parts.push(prayerType);
        return parts.join('_');
    }

    // ── When it is written ───────────────────────────────────────────────────
    //
    // `today` is passed in rather than read from the clock, so this stays pure
    // and so the caller is forced to decide whose today it is. Callers use the
    // church's timezone: a Sunday is over when it is over at the church, not
    // when it is over wherever the server happens to be running.
    function hasPassed(/** @type {any} */ date, /** @type {any} */ today) {
        if (!isDateStr(date) || !isDateStr(today)) return false;
        return date < today;
    }

    // The records that should exist for this Service AS AT `today` — the set
    // once the date has passed, and nothing before it. This is the whole of the
    // timing rule, in one place, for both the editor and the scheduled job.
    function involvementAsAt(/** @type {any} */ service, /** @type {any} */ date, /** @type {any} */ today) {
        return hasPassed(date, today) ? servingInvolvement(service) : [];
    }

    // ── Reconciling what exists with what should ─────────────────────────────
    //
    // Returns what to write and what to delete to make the stored records match
    // the desired set. A record that is already right is neither.
    //
    // This is what lets the editor stop diffing against its own previous save:
    // the Service document is the truth, and the records are made to agree.
    //
    // Keyed by PERSON and id together, never id alone. A record lives at
    // `people/{personId}/involvement/{id}`, so the person is part of its address
    // — and the two Music Helpers on a Sunday share the `worship_helper` slug and
    // therefore share an id. Keying by id alone collapses them into one and the
    // helper that loses is never credited for a Sunday they actually played.
    const keyOf = (/** @type {any} */ record) => (
        record && record.id && record.personId
            ? record.personId + '/' + record.id
            : null
    );

    function reconcile(/** @type {any} */ desired, /** @type {any} */ existing) {
        const want = new Map();
        (desired || []).forEach((/** @type {any} */ r) => {
            const key = keyOf(r);
            if (key) want.set(key, r);
        });

        const have = new Map();
        (existing || []).forEach((/** @type {any} */ r) => {
            const key = keyOf(r);
            if (key) have.set(key, r);
        });

        const write = [];
        want.forEach((record, key) => {
            if (!have.has(key)) write.push(record);
        });

        const remove = [];
        have.forEach((record, key) => {
            if (!want.has(key)) remove.push(record);
        });

        return { write: write, remove: remove };
    }

    // Every desired record, stamped with the id it will be written under. The
    // shape both the editor and the scheduled job hand to `reconcile`.
    function desiredFor(/** @type {any} */ service, /** @type {any} */ date, /** @type {any} */ today) {
        return involvementAsAt(service, date, today).map(r => Object.assign({
            id: involvementId(date, r),
            serviceDate: date,
        }, r));
    }

    // ── What a save does to the serve records (MS-831) ────────────────────────
    //
    // The Order of Service's rules, stated once so every door that sets the
    // liturgy keeps serve history the same way. `before` and `after` are the
    // Sunday in its SAVED shape either side of the save.
    //
    //   A Sunday that has PASSED: a single Role whose person changed loses the
    //   old person's record and gains the new one's; Music Helpers as a set;
    //   each prayer kind (praise, confession) the same as a single Role.
    //
    //   A Sunday STILL AHEAD owes nothing yet (ADR-0018 §1), and anything
    //   already recorded for it is a record of something that has not
    //   happened — so every single Role's old and new person, and every helper
    //   either side, has any record for that Sunday removed. The Sunday is
    //   stamped `involvementDeferred` and the nightly job pays it once it has
    //   been. Prayer is synced as on a past Sunday, as the Order of Service
    //   always has.
    //
    // Returns the records to remove ({ personId, type, metadata? } — every
    // record of that person, type and prayer kind on that Sunday) and to add,
    // removals first.
    /** @type {Array<any>} */
    const SINGLE_SERVING = SERVING_FIELDS.filter((/** @type {any} */ f) => !f.list);
    const PRAYER_KINDS = Object.freeze(['praise', 'confession']);

    function serveRecordChanges(/** @type {any} */ before, /** @type {any} */ after, /** @type {any} */ options) {
        const o = options || {};
        const was = before || {};
        const now = after || {};
        const remove = [];
        const add = [];
        const out = (/** @type {any} */ list, /** @type {any} */ personId, /** @type {any} */ type, /** @type {any} */ metadata) => {
            const rec = { personId: personId, type: type };
            if (metadata) rec.metadata = metadata;
            list.push(rec);
        };

        SINGLE_SERVING.forEach(f => {
            const oldId = was[f.idField] || null;
            const newId = now[f.idField] || null;
            if (o.passed) {
                if (oldId === newId) return;
                if (oldId) out(remove, oldId, f.slug);
                if (newId) out(add, newId, f.slug);
            } else {
                if (oldId) out(remove, oldId, f.slug);
                if (newId && newId !== oldId) out(remove, newId, f.slug);
            }
        });

        const helperIds = (/** @type {any} */ doc) => new Set((Array.isArray(doc.musicHelpers) ? doc.musicHelpers : [])
            .map((/** @type {any} */ h) => h && h.id).filter(Boolean));
        const oldHelpers = helperIds(was);
        const newHelpers = helperIds(now);
        if (o.passed) {
            [...oldHelpers].filter(id => !newHelpers.has(id)).forEach(id => out(remove, id, 'worship_helper'));
            [...newHelpers].filter(id => !oldHelpers.has(id)).forEach(id => out(add, id, 'worship_helper'));
        } else {
            new Set([...oldHelpers, ...newHelpers]).forEach(id => out(remove, id, 'worship_helper'));
        }

        const prayers = (/** @type {any} */ doc) => prayerCarriedByInvolvement(doc, o.catalog || null);
        const oldPrayers = prayers(was);
        const newPrayers = prayers(now);
        const leaderOf = (/** @type {any} */ list, /** @type {any} */ kind) => (list.find((/** @type {any} */ r) => r.metadata && r.metadata.prayer_type === kind) || {}).personId || null;
        PRAYER_KINDS.forEach(kind => {
            const oldId = leaderOf(oldPrayers, kind);
            const newId = leaderOf(newPrayers, kind);
            if (oldId === newId) return;
            if (oldId) out(remove, oldId, 'prayer', { prayer_type: kind });
            if (newId) out(add, newId, 'prayer', { prayer_type: kind });
        });

        return { remove: remove, add: add, deferred: !o.passed };
    }

    const ServiceInvolvementCore = {
        SERVING_FIELDS,
        SERVING_SLUGS,
        prayerCarriedByInvolvement,
        servingInvolvement,
        involvementId,
        hasPassed,
        involvementAsAt,
        desiredFor,
        reconcile,
        serveRecordChanges,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = ServiceInvolvementCore;
    }
    if (global) {
        global.ServiceInvolvementCore = ServiceInvolvementCore;
    }
})(typeof window !== 'undefined' ? window : null);
