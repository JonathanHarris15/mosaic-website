/**
 * @fileoverview MOS-23 — add the finance keys to saved permission maps.
 *
 * ⚠ WHY A NEW KEY NEEDS A BACKFILL AT ALL. ADR-0082: once a permission map
 * has been saved on users/{uid}, that map is the whole answer, and a level
 * name does not override it. So the day the finance keys join the catalog,
 * every account holding a saved map answers `false` to them: elders would
 * not see totals and members would not see the published report. The
 * presets carry the keys from this release on; this script carries them to
 * the maps already written. Super admins need nothing: system.super_admin
 * already opens every key.
 *
 * Same narrow shape as MS-693 (resources.edit). An account is touched only
 * when its saved map is EXACTLY its own builtin preset on every non-finance
 * key and holds no finance key yet. A custom level, a hand-tweaked map and a
 * legacy account with no map are skips. finance.full is never written: no
 * preset but super admin carries it, so it is only ever ticked by a person.
 *
 * Usage:
 *   node scripts/backfill-finance-keys.js \
 *       --project mosaic-hymn-database --i-mean-prod
 *   node scripts/backfill-finance-keys.js \
 *       --project mosaic-hymn-database --i-mean-prod --commit
 *   node scripts/backfill-finance-keys.js \
 *       --project mosaic-hymn-database --i-mean-prod \
 *       --revert docs/ops/mos-23-finance-keys-before-<stamp>.json
 *   ...same --revert... --commit
 *
 * Dry run is the default. `--commit` against the church project also needs
 * `--i-mean-prod`. Snapshots land in docs/ops/.
 */

const fs = require('fs');
const path = require('path');

const Catalog = require('../public/permission-catalog.js');
const Levels = require('../public/account-levels-core.js');

const KEYS = Object.freeze(['finance.reports', 'finance.member_report']);
const FINANCE_KEYS = Object.freeze(
    Catalog.PERMISSION_KEYS.filter((k) => k.startsWith('finance.')));

/** @param {string[]} argv */
function committing(argv) {
    return argv.includes('--commit');
}

/**
 * @param {string[]} argv
 * @param {string} name
 */
function flagValue(argv, name) {
    const at = argv.indexOf(name);
    if (at < 0) return null;
    const value = argv[at + 1];
    if (!value || value.startsWith('--')) return null;
    return value;
}

/** @param {string[]} argv */
function willWrite(argv) {
    return committing(argv) && argv.includes('--i-mean-prod');
}

/** @param {string[]} argv */
function allowedProject(argv) {
    return require('./firebase-project').requireProject(argv, {
        hardcoded: 'mosaic-hymn-database',
    });
}

/** @param {any} user */
function hasSavedMap(user) {
    return !!(user && user.permissions && typeof user.permissions === 'object'
        && !Array.isArray(user.permissions));
}

/**
 * True when `perms` matches `expected` on every catalog key but finance.*.
 * @param {Record<string, boolean>} perms the stored map
 * @param {Record<string, boolean>} expected the preset the account claims to be
 * @return {boolean} whether the only differences are finance keys
 */
function equalsPresetExceptFinance(perms, expected) {
    if (!perms || !expected) return false;
    for (const k of Catalog.PERMISSION_KEYS) {
        if (FINANCE_KEYS.includes(k)) continue;
        if ((perms[k] === true) !== (expected[k] === true)) return false;
    }
    return true;
}

/**
 * The finance keys to switch on for one user, or null to leave them alone.
 * @param {any} user users/{uid} data
 * @param {(preset: string) => Record<string, boolean>} [presetFor] buildPresetPermissions (injected in tests)
 * @return {?{preset: string, keys: string[]}}
 */
function planForUser(user, presetFor) {
    const build = presetFor || Levels.buildPresetPermissions;
    if (!hasSavedMap(user)) return null;
    if (user.permissions['system.super_admin'] === true) return null;

    const preset = Levels.presetKeyFromAccountLevelId(user.accountLevelId);
    if (!preset) return null;

    // Somebody already decided this account's finance access by hand.
    if (FINANCE_KEYS.some((k) => user.permissions[k] === true)) return null;

    const expected = build(preset);
    if (!equalsPresetExceptFinance(user.permissions, expected)) return null;

    const keys = KEYS.filter((k) => expected[k] === true);
    if (!keys.length) return null;
    return {preset, keys};
}

/**
 * @param {string|undefined} name
 * @param {string|undefined} email
 */
function initials(name, email) {
    const src = (name || '').trim();
    if (src) return src.split(/\s+/).map((w) => w[0]).join('').toUpperCase().slice(0, 3);
    const local = (email || '').split('@')[0];
    return local ? local.slice(0, 2).toUpperCase() : '??';
}

function stamp() {
    return new Date().toISOString().replace(/[:.]/g, '-');
}

/**
 * Firestore treats dots in an update key as path separators, and every
 * catalog key has one. FieldPath keeps `finance.reports` as ONE field name
 * instead of nesting `{ finance: { reports } }` beside the real flat key.
 * @param {*} firestore the admin.firestore namespace
 * @param {string} key a catalog key
 * @return {*} a FieldPath
 */
function permissionFieldPath(firestore, key) {
    return new firestore.FieldPath('permissions', key);
}

/**
 * @param {string} kind
 * @param {string} at
 */
function snapshotPath(kind, at) {
    return path.join(
        __dirname, '..', 'docs', 'ops',
        `mos-23-finance-keys-${kind}-${at}.json`);
}

/** @param {string} file */
function loadRevert(file) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data || !Array.isArray(data.accounts) || data.ticket !== 'MOS-23') {
        throw new Error('Not a MOS-23 finance-keys snapshot.');
    }
    return data;
}

module.exports = {
    KEYS,
    FINANCE_KEYS,
    committing,
    willWrite,
    allowedProject,
    planForUser,
    equalsPresetExceptFinance,
    permissionFieldPath,
    initials,
};

if (require.main === module) {
    (async () => {
        const projectId = allowedProject(process.argv);
        const COMMIT = willWrite(process.argv);
        if (committing(process.argv) && !COMMIT) {
            throw new Error('--commit against the church also needs --i-mean-prod.');
        }
        const revertFile = flagValue(process.argv, '--revert');

        const admin = require('firebase-admin');
        admin.initializeApp({
            credential: admin.credential.applicationDefault(),
            projectId,
        });
        const db = admin.firestore();

        // Each row: one account, and for each key the value before and after.
        /** @type {Array<{uid: string, initials: string, accountLevelId: ?string, changes: Array<{key: string, before: boolean, after: boolean}>}>} */
        const rows = [];
        if (revertFile) {
            const snap = loadRevert(revertFile);
            for (const acct of snap.accounts) {
                const doc = await db.collection('users').doc(acct.uid).get();
                if (!doc.exists) {
                    throw new Error(`Revert target users/${acct.uid} is gone.`);
                }
                const data = doc.data() || {};
                const perms = data.permissions || {};
                rows.push({
                    uid: acct.uid,
                    initials: initials(data.name || data.displayName, data.email),
                    accountLevelId: data.accountLevelId || null,
                    changes: acct.changes.map((/** @type {any} */ c) => ({
                        key: c.key, before: perms[c.key] === true, after: c.before,
                    })),
                });
            }
        } else {
            const users = await db.collection('users').get();
            for (const doc of users.docs) {
                const data = doc.data() || {};
                const plan = planForUser(data);
                if (!plan) continue;
                rows.push({
                    uid: doc.id,
                    initials: initials(data.name || data.displayName, data.email),
                    accountLevelId: data.accountLevelId || null,
                    changes: plan.keys.map((key) => ({
                        key, before: data.permissions[key] === true, after: true,
                    })),
                });
            }
        }

        const mode = revertFile ? 'REVERT' : 'BACKFILL';
        console.log(`${COMMIT ? 'COMMIT' : 'DRY RUN'} ${mode} — ${projectId}`);
        console.log(`accounts: ${rows.length}`);
        for (const row of rows) {
            const what = row.changes
                .map((c) => `${c.key}: ${c.before} -> ${c.after}`).join(', ');
            console.log(`  ${row.initials} ${row.uid.slice(0, 8)}…  ${what}`);
        }

        if (!rows.length) {
            console.log('Nothing to write.');
            return;
        }

        const at = stamp();
        const beforePath = snapshotPath('before', at);
        const afterPath = snapshotPath('after', at);
        const payload = (/** @type {string} */ kind) => ({
            ticket: 'MOS-23',
            project: projectId,
            at,
            mode,
            kind,
            accounts: rows.map((r) => ({
                uid: r.uid,
                accountLevelId: r.accountLevelId,
                changes: r.changes,
            })),
        });
        fs.mkdirSync(path.dirname(beforePath), {recursive: true});
        fs.writeFileSync(beforePath, JSON.stringify(payload('before'), null, 2) + '\n');
        fs.writeFileSync(afterPath, JSON.stringify(payload('after'), null, 2) + '\n');
        console.log(`before: ${path.relative(path.join(__dirname, '..'), beforePath)}`);
        console.log(`after:  ${path.relative(path.join(__dirname, '..'), afterPath)}`);

        if (!COMMIT) {
            console.log('No writes. Re-run with --i-mean-prod --commit to apply.');
            return;
        }

        const batch = db.batch();
        for (const row of rows) {
            /** @type {any[]} */
            const args = [];
            for (const c of row.changes) {
                args.push(permissionFieldPath(admin.firestore, c.key), c.after);
            }
            const update = /** @type {any} */ (batch.update).bind(batch);
            update(db.collection('users').doc(row.uid), ...args);
        }
        await batch.commit();
        console.log(`Wrote ${rows.length} user(s).`);
        const root = path.join(__dirname, '..');
        console.log(
            'Revert: node scripts/backfill-finance-keys.js ' +
            `--project ${projectId} --i-mean-prod --revert ${path.relative(root, beforePath)} --commit`);
    })().catch((e) => {
        console.error(e.message || e);
        process.exit(1);
    });
}
