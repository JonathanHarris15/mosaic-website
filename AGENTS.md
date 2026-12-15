# mosaic-website — agent notes

Firebase-hosted church app. Static frontend in `public/`, Cloud Functions in `functions/`, domain language in `CONTEXT.md`, tracker setup and board rules in `CLAUDE.md`. Product tickets are **MOS-*** in Notion; older **MS-*** keys are from the retired Jira board. Cursor Cloud skills live in `.cursor/skills/` ([mattpocock/skills](https://github.com/mattpocock/skills) engineering + productivity packs, Mosaic overlays in `.cursor/skills/MOSAIC-CONVENTIONS.md` and `.cursor/skills/SOURCE.md`). The Cursor ticket skills (`plan-ticket`, `create-epic`, `to-prd`, `to-issues`, `implement`) still describe Jira: where they do, `docs/agents/issue-tracker.md` wins.

Do not edit `firestore.rules` or `storage.rules` unless the ticket is explicitly about those rules. Do not deploy from this box (`firebase deploy` / `npm run deploy --prefix functions`). Hosting + `publicForm` + `answerLink` + `onAttendanceCreated` + `syncAccountRankToPerson` + `sendPrayerRequestNow` + `mcp` + `firestore:rules` ship via GitHub Actions `.github/workflows/firebase-deploy.yml` (`workflow_dispatch` or push to `main`). That workflow pins `--project mosaic-hymn-database` and refuses to ship when `public/firebase-config.js` names another project (`scripts/check-firebase-deploy.js`). Do not point it back at `.firebaserc` `default`. Standing `--only` set: `docs/ops/ms-545-functions-deploy-set.md`. Do not commit secrets. Do not set App Check to enforce in that workflow.

The ghost is the one exception, and only through `.github/workflows/firebase-deploy-ghost.yml`. That job deploys `mosaic-manager-ghost` on **push to `ghost-main`** or **`workflow_dispatch`**, uses the `FIREBASE_SERVICE_ACCOUNT_GHOST` secret, and refuses a key whose `project_id` is anything else. Agents may run `gh workflow run "Deploy Firebase ghost" --ref <branch> -f dry_run=true`. They still must not `firebase deploy` from the box, must not put the church service account in that secret, and must not aim the church workflow at the ghost. A synthetic congregation is `node scripts/seed-ghost.js --project mosaic-manager-ghost` (add `--commit` to write). It refuses `mosaic-hymn-database` even with `--i-mean-prod`.

**ghost-main (design sandbox):** UI redesign and experimental work targets **`ghost-main` PRs only** — branch off `ghost-main`, merge into `ghost-main`, never merge `ghost-main` into `main`. Production changes still land via normal MOS-* PRs to `main`. On the ghost site use **fictional data only**. See `docs/ops/ghost-main.md` (live app: https://mosaic-manager-ghost.web.app ).

## Another church

Build the tool another church can use, and another case of the same kind. Ordinary variation is the test: a different pamphlet, a different event, a different congregation. This church is one use of the tool. A path that only fits the case in front of you is the wrong shape. Name the general thing, and let this church be one example of it.

The same test applies to every convention in `docs/design/design-language.md`. A heading, a field list, or a workflow that another page or another church would have to special-case is not a convention.

## Cursor Cloud

Cloud agents start from a checkout of this repo. Dependencies are **not** in git. There are two npm packages, each with its own lockfile:

| Tree | Lockfile | What it is for |
| --- | --- | --- |
| repo root | `package-lock.json` | unit tests (`node --test`), Tailwind, Capacitor, Firebase CLI |
| `functions/` | `functions/package-lock.json` | Cloud Functions (Node **22**), ESLint |

`.cursor/environment.json` runs `.cursor/install.sh` on Build. That script is idempotent: it always `npm ci`s both trees from the lockfiles and does not start servers. Re-running it on a warm disk is expected.

If install has not run in this session:

```bash
bash .cursor/install.sh
```

Equivalent by hand:

```bash
npm ci --no-audit --no-fund
npm ci --prefix functions --no-audit --no-fund
```

Do **not** `npm install` without a reason — that rewrites lockfiles. Do not `npm ci` in `build/tiptap/` unless you are rebuilding the vendored editor (`npm run vendor:tiptap`).

### Verify before you claim done

These are the real scripts. Use them; do not invent aliases.

```bash
npm test                          # root: node --test  (unit suite in test/)
npm run lint --prefix functions   # functions/: Google eslint, flat config off
```

PR CI (`.github/workflows/pr-ci.yml`) runs those two, plus `npm run check:rules`, plus the quality ratchet (`npm run check:types`, `npm run check:eslint`, `npm run check:knip`) after `npm ci` on both trees, on Node **22** (the `functions.engines` version, since MS-683). That is the runtime the functions actually deploy on, and `test/functions-node-runtime.test.js` fails if `engines.node`, any workflow's `node-version`, or a `runtime` key in `firebase.json` drift apart. It also fails 90 days before the runtime's Firebase decommission date — Node 20's was 2026-10-30 and nothing blocked on it, which is why that test exists (`docs/ops/ms-683-node-22-runtime.md`).

The quality ratchet (`quality-baseline.json`, `scripts/quality-ratchet.mjs`) fails when a tsc, eslint, or knip count goes up. Lower a number in that file to the new count. Do not raise one. `tsc` is `strict` with `checkJs` (see the comment in `tsconfig.json`).

`npm test` is the default unit gate. It does **not** start emulators. Tests under `test/emulator/` skip unless `FIRESTORE_EMULATOR_HOST` is set (they `require('firebase-admin')` at load; that module comes from the root `npm ci`).

Both commands are green on `main` after MS-543 / PR #65 (`npm test` exit 0, `npm run lint --prefix functions` exit 0). The old red baseline (~59 unit failures, ~366 eslint errors) is history — see `docs/ops/ms-543-ci-baseline-inventory.md`, which landed with #65. Do not treat that inventory as current, and do not re-open the pay-down in an unrelated PR.

CI exists so every PR runs the same two commands. Do **not** mass-reformat functions or weaken eslint to keep lint green. Quote what you ran and what failed.

### Real package scripts (root `package.json`)

| Script | What it actually runs |
| --- | --- |
| `npm test` | `node --test` — unit tests in `test/` |
| `npm run test:emulator` | `node scripts/run-emulator-tests.mjs` — needs Java; runs in PR CI (Emulator tests job). Refuses if an emulator port is taken and names the holder |
| `npm run check:design` | token + component build `--check`, then drift/component checks `--strict` |
| `npm run check:types` | `tsc --strict --checkJs`, ratchet against `quality-baseline.json` |
| `npm run check:eslint` | correctness eslint for `public/`, `scripts/`, `test/` (not `functions/`) |
| `npm run check:knip` | knip dead files, exports, and dependencies, same ratchet |
| `npm run check:quality` | all three ratchet checks |
| `npm run build:css` | Tailwind → `public/mosaic.css` |
| `npm run watch:css` | same, `--watch` (long-running; use a terminal, never `install`) |
| `npm run build:tokens` | `node scripts/build-design-tokens.mjs` |
| `npm run build:components` | `node scripts/build-design-components.mjs` |
| `npm run check:design-drift` | `node scripts/check-design-drift.mjs` |
| `npm run check:design-components` | `node scripts/check-design-components.mjs` |
| `npm run fix:design-drift` | `node scripts/fix-design-drift.mjs` |
| `npm run compare:design-tokens` | `node scripts/compare-design-tokens.mjs` |
| `npm run vendor` | vendor JS + fonts into `public/` |
| `npm run vendor:tiptap` | install + build `build/tiptap` → `public/vendor/tiptap/` |
| `npm run sync` | `build:css` then `cap sync` |
| `npm run mobile:build` | `node scripts/mobile-build.mjs` |

### Real package scripts (`functions/package.json`)

| Script | What it actually runs |
| --- | --- |
| `npm run lint --prefix functions` | `ESLINT_USE_FLAT_CONFIG=false eslint .` (Google config; ignores `functions/shared/**`) |
| `npm run serve --prefix functions` | `firebase emulators:start --only functions` |
| `npm start --prefix functions` | functions shell (interactive — not for Cloud) |
| `npm run deploy --prefix functions` | **do not run** from an agent |
| `npm run logs --prefix functions` | live function logs — needs Firebase auth |

Root `npm run check:eslint` is the correctness lint for pages, scripts, and tests. `functions/` keeps its own `npm run lint` (Google style). The functions script turns flat config off so ESLint 8 does not pick up the root `eslint.config.mjs`.

### Local emulators (optional, not install)

`firebase.json` emulator ports: Hosting **5005**, Functions **5001**, Firestore **8080**, Auth **9099**, UI **4000**. Start with `firebase emulators:start` from the repo root after both `npm ci`s. Needs Java for Firestore. Use a demo project id (`demo-…`) so a slip cannot write the church database.

`.cursor/environment.json` lists those ports so Cloud can forward them if you start the emulator. It does **not** start it — a foreground emulator belongs in a terminal, not in `install`.

### Shared modules

One authored copy of the pure domain modules lives in `public/`. `node scripts/sync-shared-to-functions.js` copies them into `functions/shared/` (also a functions `predeploy` hook). `test/functions-shared-sync.test.js` fails if the copy is stale. After editing an authored module, run the sync script and keep `npm test` green.

### Docs to read first

- `CONTEXT.md` — domain language. Use those words.
- `docs/design/design-language.md` — the style guide: page recipes and the rules a page follows. Use the `m-*` classes. When a page change settles a choice another page could follow, add that convention here in the same change.
- `CLAUDE.md` — Notion board (`MOS`, To Plan → Done). A ticket right of To Plan needs a PRD.
- `.cursor/skills/` — mattpocock skills + Mosaic ticket skills (`plan-ticket`, `implement`, `grill-with-docs`, `to-spec`, …). See `README.md` and `MOSAIC-CONVENTIONS.md` there.
- `docs/agents/` — issue tracker, triage labels, domain doc rules for skills.
- `GEMINI.md` — stack sketch (Firebase, Node 22 functions, emulator ports).
- `docs/adr/` — decisions already made. Do not re-litigate them in a feature PR.

### Jev smoke test (hosted UI)

Always-applied rule: `.cursor/rules/smoke-test.mdc`. Procedure: `.cursor/skills/jev-smoke-test/SKILL.md`.

Any PR that changes user-visible surfaces **must** run fastbrowse/Jev smoke tests (emulator or preview) before ready-for-review and again after the last fix commit. Document results in the PR **Smoke test** section.

### PRs

Use `.github/PULL_REQUEST_TEMPLATE.md`. Fill **Ticket (`MOS-*`)**, **AC**, **test evidence**, **Smoke test**, **risk**, **No legacy** (`.cursor/rules/no-legacy.mdc`), **preview URL** (or `n/a`), then tick **Ready for Maintain**. Maintain is the Cursor review pass; do not tick it on an empty template.

Preview, when the PR changes a hosted surface, is a Firebase Hosting preview channel on `mosaic-hymn-database`. Infra-only PRs: `n/a`.
