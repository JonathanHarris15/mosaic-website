// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/event-announcement-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// Event Announcement — what may be written on an event, and who would be told.
//
// An editor writes a title, a short piece of plain prose, and exactly one way
// of going out: printed in the Sunday service guide, or told to people who
// carry every chosen tag. This module accepts a draft or refuses it, and it
// answers who matches those tags today. Nothing is stored here, and nobody
// is told. The pages and the save path call this rather than restating the
// rules (MS-621, MS-630).
//
// Loaded as a classic <script> (window.EventAnnouncementCore) and exported
// for Node tests.

(function (global) {
    'use strict';

    const TITLE_MAX = 120;
    const PROSE_MAX = 2000;
    const INACTIVE_TAG_ID = 'Inactive';
    const WORDS = 'announcements';
    // How the announcement goes out — the way, when, and the tags. Not a
    // plan: a plan is an Assignment. Kept apart from the words because
    // whoever can read the words must not read who would be told.
    const GOING_OUT = 'announcement_going_out';

    // Church-local clock, the same window the prayer texts use: 8:00am
    // inclusive, 8:00pm exclusive. A time here is a clock face, not an
    // instant — America/Chicago is which clock, and the window is the hours.
    const OPEN_MINUTES = 8 * 60;
    const CLOSE_MINUTES = 20 * 60;

    const PRINTED = 'printed';
    const TOLD = 'told';

    // Fill-ins: words in a printed announcement's prose that each Sunday
    // fills from the event's date it is announcing. Stored as plain tokens
    // in the prose, so the words stay plain text. `onDate` reads "today" when
    // the event is on the Sunday the guide is handed out, and "on <date>"
    // otherwise. An editor can fill or replace one for a single Sunday; a
    // replaced date replaces `onDate` too.
    const FILL_INS = [
        { key: 'date', token: '{date}', label: 'Date' },
        { key: 'onDate', token: '{on date}', label: 'On date' },
        { key: 'time', token: '{time}', label: 'Time' },
        { key: 'place', token: '{place}', label: 'Place' },
    ];
    const FILL_IN_PATTERN = /\{\s*(date|on\s+date|time|place)\s*\}/gi;
    const FILL_IN_MISSING = 'TBA';
    const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
        'August', 'September', 'October', 'November', 'December'];

    /**
     * @typedef {{ text?: string, fillIn?: string, label?: string,
     *   value?: string, missing?: boolean, typed?: boolean }} FillInPart
     * @typedef {{ date?: string, time?: string, place?: string }} Fills
     * @typedef {{ date: string, onDate: string, time: string, place: string,
     *   typed: Record<string, boolean> }} FillInValues
     */

    /** @param {string} word */
    function fillInKeyOf(word) {
        const clean = String(word).toLowerCase().replace(/\s+/g, ' ');
        return clean === 'on date' ? 'onDate' : clean;
    }

    /** @param {string} key */
    function fillInLabel(key) {
        const found = FILL_INS.filter(item => item.key === key)[0];
        return found ? found.label : key;
    }

    // The prose cut into text and fill-ins, in order.
    /** @param {unknown} prose @returns {FillInPart[]} */
    function fillInParts(prose) {
        const text = String(prose == null ? '' : prose);
        /** @type {FillInPart[]} */
        const parts = [];
        let last = 0;
        text.replace(FILL_IN_PATTERN, (/** @type {string} */ match, /** @type {string} */ word, /** @type {number} */ at) => {
            if (at > last) parts.push({ text: text.slice(last, at) });
            const key = fillInKeyOf(word);
            parts.push({ fillIn: key, label: fillInLabel(key) });
            last = at + match.length;
            return match;
        });
        if (last < text.length) parts.push({ text: text.slice(last) });
        return parts;
    }

    /** @param {unknown} prose */
    function hasFillIns(prose) {
        return fillInParts(prose).some(part => part.fillIn);
    }

    // "Sunday, January 4" — a date is a calendar day, not an instant.
    /** @param {unknown} date */
    function spokenDate(date) {
        if (!isDate(date)) return '';
        const parts = trimmed(date).split('-').map(Number);
        const day = new Date(parts[0], parts[1] - 1, parts[2]);
        return DAY_NAMES[day.getDay()] + ', ' + MONTH_NAMES[parts[1] - 1] + ' ' + parts[2];
    }

    // "4:30 pm", the way the event pages say a time.
    /** @param {unknown} time */
    function spokenTime(time) {
        const minutes = minutesOf(time);
        if (minutes == null) return '';
        const hour = Math.floor(minutes / 60);
        const minute = minutes % 60;
        const twelve = hour % 12 === 0 ? 12 : hour % 12;
        return twelve + ':' + String(minute).padStart(2, '0') + (hour < 12 ? ' am' : ' pm');
    }

    // What each fill-in reads on one Sunday. `fills` is what an editor typed
    // for that Sunday; a blank one is not typed. A value nobody knows is ''.
    /**
     * @param {{ sunday?: string, date?: string, time?: string, place?: string, fills?: Fills | null }} [spec]
     * @returns {FillInValues}
     */
    function fillInValues(spec) {
        const input = spec || {};
        const fills = input.fills && typeof input.fills === 'object' ? input.fills : {};
        const typedDate = trimmed(fills.date);
        const typedTime = trimmed(fills.time);
        const typedPlace = trimmed(fills.place);
        const date = typedDate || spokenDate(input.date);
        let onDate = '';
        if (typedDate) onDate = 'on ' + typedDate;
        else if (isDate(input.date) && trimmed(input.date) === trimmed(input.sunday)) onDate = 'today';
        else if (date) onDate = 'on ' + date;
        return {
            date: date,
            onDate: onDate,
            time: typedTime || spokenTime(input.time),
            place: typedPlace || trimmed(input.place),
            typed: {
                date: !!typedDate,
                onDate: !!typedDate,
                time: !!typedTime,
                place: !!typedPlace,
            },
        };
    }

    // The parts with each fill-in's value beside it, for a page that shows
    // which words came from where.
    /** @param {unknown} prose @param {FillInValues} values @returns {FillInPart[]} */
    function filledParts(prose, values) {
        const v = values || {};
        return fillInParts(prose).map(part => {
            if (!part.fillIn) return part;
            const key = /** @type {'date' | 'onDate' | 'time' | 'place'} */ (part.fillIn);
            const value = v[key] || '';
            return {
                fillIn: part.fillIn,
                label: part.label,
                value: value,
                missing: !value,
                typed: !!(v.typed && v.typed[key]),
            };
        });
    }

    // The words as printed. A fill-in nobody knows reads TBA.
    /** @param {unknown} prose @param {FillInValues} values */
    function filledProse(prose, values) {
        return filledParts(prose, values).map(part => {
            if (!part.fillIn) return part.text;
            return part.value || FILL_IN_MISSING;
        }).join('');
    }

    // Only what an editor actually typed, keyed by the fill-in it replaces.
    // `onDate` follows `date`, so it is never stored on its own.
    /** @param {Record<string, unknown> | null | undefined} fills @returns {Fills} */
    function cleanFills(fills) {
        /** @type {Record<string, string>} */
        const out = {};
        /** @type {Record<string, unknown>} */
        const input = fills && typeof fills === 'object' ? fills : {};
        ['date', 'time', 'place'].forEach(key => {
            const value = trimmed(input[key]);
            if (value) out[key] = value.slice(0, TITLE_MAX);
        });
        return out;
    }

    function refusal(message) {
        return { ok: false, refusal: message };
    }

    function trimmed(value) {
        return String(value == null ? '' : value).trim();
    }

    // A whole number, or null. A fraction, a blank, and anything that is not
    // a number are not whole numbers. Numeric strings from a field are.
    function wholeNumber(value) {
        if (typeof value === 'boolean' || value == null) return null;
        if (typeof value === 'string' && value.trim() === '') return null;
        const n = typeof value === 'number' ? value : Number(String(value).trim());
        if (!Number.isFinite(n) || !Number.isInteger(n)) return null;
        return n;
    }

    function minutesOf(time) {
        const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed(time));
        if (!match) return null;
        const hour = Number(match[1]);
        const minute = Number(match[2]);
        if (hour > 23 || minute > 59) return null;
        return hour * 60 + minute;
    }

    function timeAllowed(time) {
        const minutes = minutesOf(time);
        return minutes != null && minutes >= OPEN_MINUTES && minutes < CLOSE_MINUTES;
    }

    function clockFace(time) {
        const minutes = minutesOf(time);
        const hour = Math.floor(minutes / 60);
        const minute = minutes % 60;
        return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
    }

    function isDate(value) {
        return /^\d{4}-\d{2}-\d{2}$/.test(trimmed(value));
    }

    function unique(ids) {
        const out = [];
        (ids || []).forEach(id => {
            const clean = trimmed(id);
            if (clean && out.indexOf(clean) === -1) out.push(clean);
        });
        return out;
    }

    // Tags already saved that this editor cannot see stay. The ones
    // they can see are whatever they left chosen. A printed announcement
    // never calls this — a print stores no tags.
    function tagsKept(draft) {
        const visible = new Set(unique(draft.visibleTagIds));
        const chosen = unique(draft.tagIds).filter(id => visible.has(id));
        const saved = unique(draft.savedTagIds);
        const keptPrivate = saved.filter(id => !visible.has(id));
        return chosen.concat(keptPrivate);
    }

    function acceptWords(draft) {
        const title = trimmed(draft.title);
        const prose = trimmed(draft.prose);
        if (!title) return refusal('An announcement needs a title.');
        if (!prose) return refusal('An announcement needs its prose.');
        if (title.length > TITLE_MAX) {
            return refusal('A title is at most 120 characters.');
        }
        if (prose.length > PROSE_MAX) {
            return refusal('Prose is at most 2,000 characters.');
        }
        return { title, prose };
    }

    function acceptPrinted(draft) {
        const weeks = wholeNumber(draft.weeks);
        if (weeks == null || weeks < 1) {
            return refusal('Printed weeks are a whole number of 1 or more.');
        }
        return { way: PRINTED, weeks };
    }

    const TIME_REFUSAL = 'A tell is from 8:00am up to but not including 8:00pm.';

    function acceptOneOffTell(draft) {
        // Days-before belongs to a repeating event. A one-off names dates.
        const dates = Array.isArray(draft.dates) ? draft.dates : [];
        if (!dates.length) {
            return refusal('A one-off tell needs at least one date.');
        }
        const seen = new Set();
        const kept = [];
        for (let i = 0; i < dates.length; i++) {
            const when = dates[i] || {};
            const date = trimmed(when.date);
            if (!isDate(date)) return refusal('A tell needs a real date.');
            if (seen.has(date)) return refusal('The same date cannot be told twice.');
            if (!timeAllowed(when.time)) return refusal(TIME_REFUSAL);
            seen.add(date);
            kept.push({ date, time: clockFace(when.time) });
        }
        return { way: TOLD, dates: kept };
    }

    function acceptRepeatingTell(draft) {
        const dates = Array.isArray(draft.dates) ? draft.dates : [];
        if (dates.length) {
            return refusal('A repeating event is not told on a calendar date.');
        }
        const daysBefore = wholeNumber(draft.daysBefore);
        if (daysBefore == null || daysBefore < 0) {
            return refusal('Days before each occurrence are a whole number, 0 or more.');
        }
        if (!timeAllowed(draft.time)) return refusal(TIME_REFUSAL);
        return { way: TOLD, daysBefore, time: clockFace(draft.time) };
    }

    function accept(draft) {
        const input = draft || {};
        const words = acceptWords(input);
        if (words.ok === false) return words;

        if (input.way !== PRINTED && input.way !== TOLD) {
            return refusal('An announcement is printed or told, not both.');
        }
        if (input.way === TOLD && hasFillIns(input.prose)) {
            return refusal('Fill-ins like {date} are for printed announcements. Write the words out for a tell.');
        }
        if (input.eventKind !== 'one-off' && input.eventKind !== 'repeating') {
            return refusal('An announcement belongs to a one-off or a repeating event.');
        }

        let goingOut;
        if (input.way === PRINTED) {
            goingOut = acceptPrinted(input);
        } else if (input.eventKind === 'repeating') {
            goingOut = acceptRepeatingTell(input);
        } else {
            goingOut = acceptOneOffTell(input);
        }
        if (goingOut.ok === false) return goingOut;

        const announcement = {
            title: words.title,
            prose: words.prose,
            way: goingOut.way,
        };
        if (goingOut.way === PRINTED) {
            announcement.weeks = goingOut.weeks;
        } else {
            const tagIds = tagsKept(input);
            if (!tagIds.length) {
                return refusal('A tell needs at least one tag. An empty filter is not everyone.');
            }
            announcement.tagIds = tagIds;
            if (goingOut.dates) announcement.dates = goingOut.dates;
            if (goingOut.daysBefore != null) {
                announcement.daysBefore = goingOut.daysBefore;
                announcement.time = goingOut.time;
            }
        }
        return { ok: true, announcement };
    }

    // The directory's membership test, restated so this module stays free of
    // the shepherding model. Inactive is `membership.inactive`, or the status
    // value that flag replaced. Same two questions ShepherdingCore asks.
    function isInactiveMembership(membership) {
        if (!membership) return false;
        return !!membership.inactive;
    }

    function carriesEvery(person, tagIds) {
        const tags = (person && person.tags) || [];
        return tagIds.every(id => tags.indexOf(id) !== -1);
    }

    // Who matches today. What is saved is the tag ids; this list is not
    // saved. Hidden people are omitted, and the result does not say how many.
    function whoWouldBeTold(spec) {
        const input = spec || {};
        const tagIds = unique(input.tagIds);
        if (!tagIds.length) return { names: [] };
        const inactiveChosen = tagIds.indexOf(INACTIVE_TAG_ID) !== -1;
        const names = (input.people || []).filter(person => {
            if (!carriesEvery(person, tagIds)) return false;
            if (isInactiveMembership(person && person.membership) && !inactiveChosen) return false;
            if (person && person.hidden && !input.viewerMaySeeHidden) return false;
            return true;
        }).map(person => person && person.name).filter(name => !!name);
        names.sort((a, b) => String(a).localeCompare(String(b)));
        return { names };
    }

    function tagsTheEditorMayPick(tags, options) {
        const maySee = !!(options && options.viewerMaySeeHiddenTags);
        return (tags || []).filter(tag => maySee || !(tag && tag.hiddenFromOthers));
    }

    function tagsAsShown(tagIds, visibleTags) {
        const byId = {};
        (visibleTags || []).forEach(tag => {
            if (tag && tag.id) byId[tag.id] = tag;
        });
        return unique(tagIds).map(id => {
            const tag = byId[id];
            if (!tag) return { id, name: 'Private', private: true };
            return { id, name: tag.name || 'Private', private: false };
        });
    }

    function whereAnnouncementsLive(place) {
        const kind = place && place.kind;
        if (kind === 'repeating') {
            return { on: 'series', writable: !place.onDate };
        }
        return { on: 'occurrence', writable: true };
    }

    function whatTheTabShows(spec) {
        const input = spec || {};
        const editor = !!input.isEditor;
        if (input.surface === 'date') {
            const seriesId = input.seriesId;
            return {
                editable: false,
                showsGoingOut: false,
                seriesHref: editor && seriesId
                    ? 'recurring-events.html?series=' + encodeURIComponent(seriesId) + '&tab=announcements'
                    : null,
            };
        }
        // Locked protects the liturgical Roles. It does not apply here, so a
        // locked series is not consulted.
        return {
            editable: editor,
            showsGoingOut: editor,
            seriesHref: null,
        };
    }

    function nextOrder(announcements) {
        const orders = (announcements || []).map(item => {
            const n = wholeNumber(item && item.order);
            return n == null ? 0 : n;
        });
        if (!orders.length) return 0;
        return Math.max.apply(null, orders) + 1;
    }

    function withoutAnnouncement(announcements, id) {
        return (announcements || []).filter(item => item && item.id !== id);
    }

    function recordsOf(announcement, order) {
        const item = announcement || {};
        const words = {
            title: item.title,
            prose: item.prose,
            order: order,
        };
        const goingOut = { way: item.way };
        if (item.way === PRINTED) {
            goingOut.weeks = item.weeks;
        } else {
            goingOut.tagIds = (item.tagIds || []).slice();
            if (item.dates) goingOut.dates = item.dates.map(when => ({ date: when.date, time: when.time }));
            if (item.daysBefore != null) {
                goingOut.daysBefore = item.daysBefore;
                goingOut.time = item.time;
            }
        }
        return { words, goingOut };
    }

    // Join a stored pair back into the announcement an editor edits. With no
    // record of how it goes out, only the words come back — that is what a
    // member is allowed to see.
    function joined(id, words, goingOut) {
        const w = words || {};
        const announcement = {
            id: id,
            title: w.title || '',
            prose: w.prose || '',
            order: w.order,
        };
        if (!goingOut) return announcement;
        announcement.way = goingOut.way;
        if (goingOut.way === PRINTED) announcement.weeks = goingOut.weeks;
        if (goingOut.dates) announcement.dates = goingOut.dates;
        if (goingOut.daysBefore != null) announcement.daysBefore = goingOut.daysBefore;
        if (goingOut.time) announcement.time = goingOut.time;
        if (goingOut.tagIds) announcement.tagIds = goingOut.tagIds.slice();
        return announcement;
    }

    const EventAnnouncementCore = {
        TITLE_MAX,
        PROSE_MAX,
        INACTIVE_TAG_ID,
        WORDS,
        GOING_OUT,
        PRINTED,
        TOLD,
        FILL_INS,
        FILL_IN_MISSING,
        fillInParts,
        hasFillIns,
        spokenDate,
        spokenTime,
        fillInValues,
        filledParts,
        filledProse,
        cleanFills,
        accept,
        tagsKept,
        whoWouldBeTold,
        tagsTheEditorMayPick,
        tagsAsShown,
        whereAnnouncementsLive,
        whatTheTabShows,
        nextOrder,
        withoutAnnouncement,
        recordsOf,
        joined,
        isInactiveMembership,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = EventAnnouncementCore;
    }
    if (global) {
        global.EventAnnouncementCore = EventAnnouncementCore;
    }
})(typeof window !== 'undefined' ? window : null);
