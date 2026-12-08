// Pastoral Prayer Core — the one place that knows how "who was prayed for, and
// when" is stored, updated, and read back.
//
// Being prayed for is recorded twice, on purpose:
//
//   1. THE HISTORY. `people/{id}/pastoral_prayer_history/{serviceDate}` — one
//      doc per Sunday a person was a subject. The doc ID *is* the service date,
//      which is what lets a save address the exact record it means to add or
//      remove without a query. Anything that copies these docs (a merge, a
//      schedule shift) has to carry that ID across or the record is stranded:
//      still counted, but no longer addressable.
//
//   2. THE CACHE. `people/{id}.lastPastoralPrayerDate` — the newest date in the
//      history, denormalized onto the Person so the rotation and the people
//      lists can rank hundreds of members without reading a subcollection each.
//
// The cache is derived; the history is the truth. Four surfaces used to
// recompute the cache by hand and none of them agreed — two wrote `null` for
// "never" and two wrote `'0000-00-00'`, and the Order of Service editor read
// the history *before* committing the write it was supposed to be reading, so
// the person you had just put down for Sunday came back still overdue. Those
// answers live here now, once.
//
// "Never prayed for" is `null`. `'0000-00-00'` is legacy and is normalized away
// on read, so old records keep working until the repair script has run.
//
// Loaded as a classic <script> before the page scripts; IIFE exposes only
// window.PastoralPrayerCore. Also module.exports for Node tests.
(function (global) {
    'use strict';

    const HISTORY_COLLECTION = 'pastoral_prayer_history';

    // The sentinel two of the old write paths used for "never prayed for". Never
    // written now — only recognised, so data already carrying it reads right.
    const LEGACY_NEVER = '0000-00-00';

    const isDateStr = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

    // A stored `lastPastoralPrayerDate` as this module means it: a real service
    // date, or `null` for never. Anything else — the legacy sentinel, an empty
    // string, a Timestamp somebody wrote by hand — reads as never rather than
    // sorting to the top of the rotation as a date from the year zero.
    function normalizeDate(value) {
        if (!isDateStr(value) || value === LEGACY_NEVER) return null;
        return value;
    }

    // True when this person has ever been a pastoral-prayer subject.
    function wasPrayedFor(value) {
        return normalizeDate(value) !== null;
    }

    // The doc ID for a history record. The ID is the date, so the same Sunday
    // can never be recorded twice for one person and a removal can address the
    // record directly.
    function historyDocId(serviceDate) {
        return isDateStr(serviceDate) ? serviceDate : null;
    }

    // The stored shape of a history record. `createdAt` is added by the caller,
    // which is the only side that has a server timestamp to hand.
    function historyRecord(serviceDate) {
        return { serviceDate: serviceDate };
    }

    // The newest date in a set of history dates, or null if there are none.
    // Dates are 'YYYY-MM-DD' strings and compare lexicographically, which is
    // valid because the format sorts chronologically.
    //
    // Future dates count. A Sunday six weeks out is already a commitment to pray
    // for that person, so the rotation must stop offering them — which is why
    // this is the newest date and not the newest *past* date.
    function latestDate(dates) {
        let latest = null;
        (dates || []).forEach(d => {
            const date = normalizeDate(d);
            if (date && (latest === null || date > latest)) latest = date;
        });
        return latest;
    }

    // What `lastPastoralPrayerDate` should become once this save lands: the
    // person's existing history dates, with `serviceDate` added or taken away
    // according to whether they are a subject of that service after the edit.
    //
    // This is what lets the cache be written in the same batch as the history
    // change instead of after it. Reading the history and hoping it already
    // reflects an uncommitted batch is what broke the editor.
    function nextLastPrayerDate(existingDates, serviceDate, isSubject) {
        const dates = (existingDates || []).map(normalizeDate).filter(Boolean)
            .filter(d => d !== serviceDate);
        if (isSubject && isDateStr(serviceDate)) dates.push(serviceDate);
        return latestDate(dates);
    }

    // The one label every surface shows for "when were they last prayed for".
    function lastPrayedLabel(value) {
        const date = normalizeDate(value);
        return date ? `Last: ${date}` : 'Never prayed for';
    }

    // Lexicographic sort key for prayer rotation lists. Missing and legacy
    // sentinel dates sort together as "never prayed for".
    function rotationSortKey(value) {
        return normalizeDate(value) || LEGACY_NEVER;
    }

    // Subjects on a Sunday. Prefer `subjectIds` (requesting-prayer slots).
    // The older prayerMaleId / prayerFemaleId shape is still read so the
    // repair script can rebuild history from Sundays that never had order slots.
    function subjectIds(sunday) {
        const ids = [];
        const push = (id) => {
            if (typeof id === 'string' && id && ids.indexOf(id) === -1) ids.push(id);
        };
        if (sunday && Array.isArray(sunday.subjectIds)) {
            sunday.subjectIds.forEach(push);
        }
        push(sunday && sunday.prayerMaleId);
        push(sunday && sunday.prayerFemaleId);
        return ids;
    }

    // Every subject on either Sunday, once. The calendar and the decision both
    // need this list before they read history.
    function pastoralSubjectIds(loadedSunday, savedSunday) {
        return subjectIds(loadedSunday).concat(subjectIds(savedSunday))
            .filter((id, index, all) => all.indexOf(id) === index);
    }

    // A stored Service document: nested liturgy, or a slot left under the old
    // dotted field name. Names are for the repair log; the ids are what the
    // decision uses. Historical Sundays still carry prayerMale / prayerFemale.
    function subjectsFromStoredService(date, data) {
        const raw = data || {};
        const liturgy = (raw.liturgy && typeof raw.liturgy === 'object') ? raw.liturgy : {};
        const slot = (field) => {
            let value = liturgy[field];
            if (!value && raw['liturgy.' + field]) value = raw['liturgy.' + field];
            if (!value || typeof value !== 'object') return { id: null, name: '' };
            const id = (typeof value.id === 'string' && value.id) ? value.id : null;
            return { id: id, name: value.name || '' };
        };
        const male = slot('prayerMale');
        const female = slot('prayerFemale');
        const ids = [];
        const names = {};
        [male, female].forEach((person) => {
            if (!person.id) return;
            if (ids.indexOf(person.id) === -1) ids.push(person.id);
            if (person.name) names[person.id] = person.name;
        });
        return {
            date: date,
            subjectIds: ids,
            subjectNames: names,
            prayerMaleId: male.id,
            prayerMaleName: male.name,
            prayerFemaleId: female.id,
            prayerFemaleName: female.name,
        };
    }

    // What a person's stored history says, read from the docs themselves.
    // Every record written since ADR-0022 has the Sunday as its doc id, but
    // the older ones have a random id and carry the Sunday only in
    // `serviceDate`. Read the field first, so both kinds count — taking the id
    // as the date made an older record invisible, and a save that then took
    // the person off a Sunday wiped their cached date while the record stayed.
    //
    // `docs` are `{ id, serviceDate }`. Returns the dates, and the doc ids
    // holding each date, which is what a removal has to delete.
    function readHistoryDocs(docs) {
        const dates = [];
        const idsByDate = {};
        (docs || []).forEach(doc => {
            const date = normalizeDate((doc && doc.serviceDate) || (doc && doc.id));
            if (!date) return;
            if (!idsByDate[date]) {
                idsByDate[date] = [];
                dates.push(date);
            }
            idsByDate[date].push(doc.id);
        });
        return { dates: dates, idsByDate: idsByDate };
    }

    function storedDates(historyByPerson, personId) {
        const raw = historyByPerson && historyByPerson[personId];
        if (!Array.isArray(raw)) return [];
        return raw.map(normalizeDate).filter(Boolean);
    }

    // Who gains a history doc, who loses one, and what each cached date becomes,
    // for the Sunday a save is about to write (`savedSunday`) compared with the
    // Sunday that was on the page when editing started (`loadedSunday`).
    //
    // `historyByPerson` maps a person id to the service dates already stored.
    // The doc id is that date, so a date in the list means the doc exists and
    // must be left alone — an existing record keeps the time it was first
    // written. A subject on the saved Sunday whose date is missing still gets
    // the doc, even when their id did not change. A subject who was on the
    // loaded Sunday and is not on the saved one loses that date.
    //
    // The cached date is the newest stored date after that add or remove.
    // A Sunday still ahead counts.
    function decidePastoralPrayerSave(loadedSunday, savedSunday, historyByPerson) {
        const serviceDate = historyDocId(savedSunday && savedSunday.date);
        if (!serviceDate) return { records: [], caches: [] };

        const loaded = subjectIds(loadedSunday);
        const saved = subjectIds(savedSunday);
        const people = pastoralSubjectIds(loadedSunday, savedSunday);
        people.sort();

        const records = [];
        const caches = [];
        people.forEach(personId => {
            const dates = storedDates(historyByPerson, personId);
            const hasSunday = dates.indexOf(serviceDate) !== -1;
            const isSubject = saved.indexOf(personId) !== -1;
            const wasSubject = loaded.indexOf(personId) !== -1;
            let change = null;
            if (isSubject && !hasSunday) change = 'add';
            else if (!isSubject && wasSubject) change = 'remove';
            if (!change) return;
            records.push({ personId: personId, serviceDate: serviceDate, change: change });
            caches.push({
                personId: personId,
                lastPastoralPrayerDate: nextLastPrayerDate(dates, serviceDate, isSubject),
            });
        });
        return { records: records, caches: caches };
    }

    // Person ids the history read still has to cover before the save can decide.
    function unreadSubjectIds(loadedSunday, savedSunday, historyByPerson) {
        return pastoralSubjectIds(loadedSunday, savedSunday)
            .filter(id => !historyByPerson || !Object.prototype.hasOwnProperty.call(historyByPerson, id));
    }

    // Read stored history, then take the Sunday as it stands. A subject chosen
    // while that read was in flight is on the Sunday returned here, and their
    // history has been read, so the Service write and the history write name
    // the same people. A subject chosen during the last read is not taken —
    // the page still has them as unsaved, and the next save writes them.
    //
    // `loadLive` returns `{ date, subjectIds }` for the Sunday on the page
    // right now. `readHistory(personIds)` resolves to
    // `{ [personId]: serviceDate[] }`.
    async function takeSundayAfterHistoryRead(loadedSunday, loadLive, readHistory) {
        const stored = {};
        let chosen = null;
        for (let pass = 0; pass < 4; pass++) {
            const live = loadLive();
            const missing = unreadSubjectIds(loadedSunday, live, stored);
            if (missing.length === 0) {
                chosen = live;
                break;
            }
            Object.assign(stored, await readHistory(missing));
        }
        if (!chosen) {
            chosen = loadLive();
            const missing = unreadSubjectIds(loadedSunday, chosen, stored);
            if (missing.length) Object.assign(stored, await readHistory(missing));
        }
        const saved = chosen || {};
        return {
            savedSunday: {
                date: (loadedSunday && loadedSunday.date) || saved.date || null,
                subjectIds: subjectIds(saved),
            },
            historyByPerson: stored,
        };
    }

    // Put the decision into one batch: history doc and cached date together.
    // `people` is the people collection. `createdAt` is the server timestamp
    // for a new history doc; an existing doc is not rewritten, so the time it
    // was first written stays. `storedIds` is `{ [personId]: idsByDate }` from
    // readHistoryDocs: a removal also deletes an older record filed under
    // another id, or the person would keep a record the cache no longer counts.
    function writePastoralPrayerDecision(batch, people, decision, createdAt, storedIds) {
        (decision.records || []).forEach(record => {
            const history = people.doc(record.personId).collection(HISTORY_COLLECTION);
            const dateId = historyDocId(record.serviceDate);
            if (record.change === 'add') {
                const data = historyRecord(record.serviceDate);
                if (createdAt !== undefined) data.createdAt = createdAt;
                batch.set(history.doc(dateId), data);
            } else if (record.change === 'remove') {
                batch.delete(history.doc(dateId));
                const byDate = (storedIds && storedIds[record.personId]) || {};
                (byDate[record.serviceDate] || [])
                    .filter(id => id !== dateId)
                    .forEach(id => batch.delete(history.doc(id)));
            }
        });
        (decision.caches || []).forEach(cache => {
            batch.update(people.doc(cache.personId), {
                lastPastoralPrayerDate: cache.lastPastoralPrayerDate,
            });
        });
    }

    // History docs a repair should create from Service slots, and the cached
    // date each of those people should then hold. A slot that already has a
    // history doc is not a create. A Sunday still ahead is included. The
    // cached date is the newest date once every create for that person is in.
    function planPastoralPrayerRepair(services, historyByPerson) {
        const adds = [];
        (services || []).forEach(service => {
            const sunday = {
                date: service.date,
                subjectIds: Array.isArray(service.subjectIds)
                    ? service.subjectIds.slice()
                    : subjectIds(service),
            };
            const names = Object.assign({}, service.subjectNames || {});
            if (service.prayerMaleId) {
                names[service.prayerMaleId] = service.prayerMaleName || names[service.prayerMaleId] || '';
            }
            if (service.prayerFemaleId) {
                names[service.prayerFemaleId] = service.prayerFemaleName || names[service.prayerFemaleId] || '';
            }
            const decision = decidePastoralPrayerSave(sunday, sunday, historyByPerson);
            decision.records.forEach(record => {
                if (record.change !== 'add') return;
                adds.push({
                    personId: record.personId,
                    name: names[record.personId] || '',
                    serviceDate: record.serviceDate,
                });
            });
        });

        const addedDates = {};
        adds.forEach(add => {
            (addedDates[add.personId] = addedDates[add.personId] || []).push(add.serviceDate);
        });
        const caches = Object.keys(addedDates).sort().map(personId => ({
            personId: personId,
            lastPastoralPrayerDate: latestDate(
                storedDates(historyByPerson, personId).concat(addedDates[personId])),
        }));
        return { adds: adds, caches: caches };
    }

    // The one-off move of older history records onto their date ids, so the
    // stored data matches the rule the rest of this module states. `docs` are
    // `{ personId, id, data }`. A record already on its date id is left alone.
    // A legacy record whose Sunday already has a record for that person is a
    // duplicate and is dropped; otherwise it moves, fields and all. A record
    // with no readable date is reported, never guessed at.
    function planHistoryRekey(docs) {
        const moves = [];
        const drops = [];
        const unreadable = [];
        const taken = {};
        const key = (personId, date) => personId + '/' + date;
        const dateOf = doc => normalizeDate((doc.data && doc.data.serviceDate) || doc.id);
        (docs || []).forEach(doc => {
            const date = dateOf(doc);
            if (date && doc.id === date) taken[key(doc.personId, date)] = true;
        });
        (docs || []).forEach(doc => {
            const date = dateOf(doc);
            if (!date) {
                unreadable.push({ personId: doc.personId, id: doc.id });
                return;
            }
            if (doc.id === date) return;
            if (taken[key(doc.personId, date)]) {
                drops.push({ personId: doc.personId, id: doc.id, serviceDate: date });
                return;
            }
            taken[key(doc.personId, date)] = true;
            moves.push({
                personId: doc.personId,
                fromId: doc.id,
                toId: date,
                data: Object.assign({}, doc.data, { serviceDate: date }),
            });
        });
        return { moves: moves, drops: drops, unreadable: unreadable };
    }

    const PastoralPrayerCore = {
        HISTORY_COLLECTION,
        LEGACY_NEVER,
        normalizeDate,
        wasPrayedFor,
        historyDocId,
        historyRecord,
        latestDate,
        nextLastPrayerDate,
        lastPrayedLabel,
        rotationSortKey,
        decidePastoralPrayerSave,
        pastoralSubjectIds,
        subjectsFromStoredService,
        takeSundayAfterHistoryRead,
        readHistoryDocs,
        writePastoralPrayerDecision,
        planPastoralPrayerRepair,
        planHistoryRekey,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = PastoralPrayerCore;
    }
    if (global) {
        global.PastoralPrayerCore = PastoralPrayerCore;
    }
})(typeof window !== 'undefined' ? window : null);
