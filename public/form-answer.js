// The page somebody answers a form on (MS-371).
//
// ⚠ THIS PAGE TALKS TO ONE CLOUD FUNCTION AND NOTHING ELSE. No Firestore
// client is loaded (see the comment in form-answer.html), so the acceptance
// criterion "makes no direct Firestore call when signed out" is met by
// construction rather than by remembering. ADR-0051.
//
// It runs for somebody who may have no account, no history with this church,
// and no intention of getting either. Everything it does has to work in that
// case first, and be an improvement in the others.

(function () {
    'use strict';

    // ⚠ A BLANK PAGE IS THE WORST FAILURE THIS PAGE HAS, because it cannot tell
    // anybody anything — not the stranger looking at it, and not whoever has to
    // work out why. Anything thrown before or during boot unhides a plain block
    // that owes nothing to Alpine, and takes x-cloak off the body so the page
    // is visible enough to say so.
    function fatal(why) {
        try {
            document.body.removeAttribute('x-cloak');
            var main = document.getElementById('answer-main');
            var box = document.getElementById('fatal');
            var line = document.getElementById('fatal-why');
            if (line) line.textContent = why || 'Something went wrong before the page could load.';
            if (box) box.hidden = false;
            if (main) main.style.display = 'none';
        } catch (ignored) { /* there is nothing left to try */ }
    }
    window.addEventListener('error', function (e) { fatal(e && e.message); });
    window.addEventListener('unhandledrejection', function (e) {
        var r = e && e.reason;
        if (window.MosaicAppCheck && window.MosaicAppCheck.isTokenFailure(r)) return;
        fatal((r && r.message) || String(r || ''));
    });

    // This page deliberately does not load auth.js — that module calls
    // firebase.firestore() and brings the whole signed-in UI with it, neither
    // of which belongs on a stranger's page. The web config still has to be
    // the one copy in firebase-config.js (the form app, which is a different
    // Firebase web app than the church pages). The key is public by design.
    const firebaseConfig = window.MosaicFirebaseProject && window.MosaicFirebaseProject.form;
    if (!firebaseConfig || !firebaseConfig.projectId) {
        throw new Error('firebase-config.js must load before form-answer.js');
    }

    // ── App Check ────────────────────────────────────────────────────────────
    //
    // The browser collects a token proving it is running this website, so that
    // `publicForm` can refuse anything without one. Invisible to whoever is
    // filling the form in — no "tick to prove you are human", because a waiver
    // is already friction and a second hurdle loses people.
    //
    // ⚠ `mode` HAS TO AGREE WITH PUBLIC_FORM_APP_CHECK_MODE ON THE SERVER.
    // Monitor here and enforce there still collects tokens (safe). Enforce
    // there and off here refuses everybody. Platform enforceAppCheck stays
    // false in every mode so the handler can log. The reasons and the
    // break-glass steps are in app-check-config.js and
    // docs/ops/ms-508-app-check-break-glass.md.
    //
    // Token paths (MS-535) live in app-check-client.js so they can be tested
    // without Firebase: live HTTPS uses the Enterprise site key; localhost
    // arms the debug-token exchange before activate(); the phone shell hops
    // this same page onto liveOrigin. The hop is not a second door.
    // Hop BEFORE initializeApp so the WebView does not start Firebase (and
    // reCAPTCHA) on an origin that cannot attest, then abandon it.
    const AppCheck = window.MosaicAppCheck;
    const appCheckCfg = (AppCheck && AppCheck.configFrom(window)) || window.MOSAIC_APP_CHECK || {};
    if (AppCheck && AppCheck.hopIfNeeded(location, appCheckCfg, window).hopped) {
        return;
    }

    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);

    if (AppCheck) {
        AppCheck.prepareDebugToken(window, location, appCheckCfg);
        AppCheck.activate(firebase, appCheckCfg, document, console);
    } else {
        console.warn(
            'app-check-client.js did not load, so App Check cannot start. ' +
            'Public forms will be refused once the door demands a token.');
    }

    const fns = firebase.app().functions('us-central1');

    // ⚠ NOTHING ON THIS PAGE IS ALLOWED TO WAIT FOR EVER.
    //
    // The worst bug this page has had was not a crash — it was a wait. App
    // Check failed to start in a way that left the callable waiting on a token
    // that never arrived, so the page sat on its spinner with no error, no
    // rejection and nothing to report. From the outside that is a blank page,
    // and it took days to find precisely because nothing had gone "wrong".
    //
    // So every wait here has an end. A page that gives up and says so can be
    // retried by whoever is looking at it; a page that hangs cannot, and it
    // tells whoever is debugging it nothing at all. The cause of the next hang
    // will be different — the symptom will not be silent.
    function withTimeout(promise, ms, what) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(what)), ms);
            promise.then(
                v => { clearTimeout(timer); resolve(v); },
                e => { clearTimeout(timer); reject(e); });
        });
    }

    const CALL_TIMEOUT = 20000;   // a slow phone on mobile data, and then some
    const AUTH_TIMEOUT = 8000;    // longer than a session ever takes to rehydrate

    // The form's id, from /f/<token> or ?f=<token>. Both work: the rewrite
    // gives the pretty one, and the query string is what a copied link from an
    // older build looks like.
    function formIdFromLocation() {
        const path = String(location.pathname || '');
        const m = path.match(/\/f\/([A-Za-z0-9]+)\/?$/);
        if (m) return m[1];
        return new URLSearchParams(location.search).get('f') || '';
    }

    // Redraw a photo small enough to go through the form (MS-391).
    //
    // ⚠ WHITE UNDERNEATH BEFORE ANYTHING IS DRAWN. A PNG with see-through
    // parts painted onto a fresh canvas and saved as JPEG comes out with BLACK
    // wherever it was clear — a signature on a transparent background becomes
    // a black box. White is what the same picture would look like printed.
    //
    // The canvas work lives on this page rather than in forms-core.js because
    // it needs a browser; every judgment it makes — what to redraw, how big,
    // whether the result was worth keeping — is in the model and tested there.
    // The Form Document page cannot upload at all yet; when it can, this lifts
    // out into a module the two of them share.
    function shrinkImage(file, plan) {
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => {
                try {
                    const fit = window.FormsCore.fittedSize(
                        img.naturalWidth, img.naturalHeight, plan.maxEdge);
                    const canvas = document.createElement('canvas');
                    canvas.width = fit.width;
                    canvas.height = fit.height;
                    const ctx = canvas.getContext('2d');
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, fit.width, fit.height);
                    ctx.drawImage(img, 0, 0, fit.width, fit.height);
                    canvas.toBlob(blob => {
                        URL.revokeObjectURL(url);
                        if (!blob) { reject(new Error('the photo could not be redrawn')); return; }
                        resolve(new File(
                            [blob],
                            window.FormsCore.renamedFor(file.name, plan.type),
                            { type: plan.type }));
                    }, plan.type, plan.quality);
                } catch (e) {
                    URL.revokeObjectURL(url);
                    reject(e);
                }
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                reject(new Error('the photo could not be opened'));
            };
            img.src = url;
        });
    }

    // HEIC becomes a JPEG first — a canvas cannot open it outside Safari —
    // and a redraw that is still over the form's cap is taken down the
    // intake ladder rather than refused.
    function prepareFormFile(file, plan) {
        const intake = window.ImageIntake;
        const decoded = (plan.convert && intake)
            ? intake.ensureCanvasFile(file)
            : Promise.resolve(file);
        return decoded.then(source => {
            const stillBig = source.size > window.FormsCore.SHRINK_OVER_BYTES;
            if (plan.convert && !stillBig) return source;
            return shrinkImage(source, plan).then(smaller => {
                if (smaller.size <= window.FormsCore.MAX_UPLOAD_BYTES) return smaller;
                if (!intake) return smaller;
                return intake.compressUnder(smaller, window.FormsCore.MAX_UPLOAD_BYTES);
            });
        });
    }

    window.answerPage = function answerPage() {
        const page = {
            state: 'loading',
            form: { title: '', description: '', questions: [], ballot: false, promise: '' },
            answers: {},
            was: {},
            // What has been typed into each Directory Person picker, and who
            // each one may offer.
            //
            // ⚠ THE LISTS ARRIVE FROM THE SERVER, ALREADY NARROWED. This page
            // has no Firestore at all — that is ADR-0051, and it is the whole
            // reason a stranger can answer a form safely. So the picker cannot
            // read the directory, and does not: `publicForm` sends the people
            // each question may offer along with the questions themselves.
            //
            // That is also the stronger version. People a scope excludes are
            // never sent, so a tag's membership cannot be read out of a network
            // response by somebody who was only shown a search box.
            personQueries: {},
            pickerPeople: {},
            // Whether the picker may offer to add somebody who is not in the
            // directory yet. ⚠ THE SERVER DECIDES THIS AND SENDS IT. A page
            // that worked it out from a rank it had read for itself would be
            // a page claiming its own permission; the door checks again on the
            // way through, and this only decides whether to draw the row.
            canAddPerson: false,
            // The bytes waiting to go with the submission, question id →
            // {name, contentType, size, dataBase64}. Held here rather than
            // uploaded as they are chosen, because a file and the answer it
            // belongs to are accepted or refused together.
            files: {},
            fileFaults: {},
            shrinking: {},
            missing: [],
            problem: '',
            afterword: '',
            sending: false,
            closedTitle: '',
            closedLine: '',
            answeredWhen: '',
            answeredNote: '',
            whoami: 'College Station',

            get missingIds() { return this.missing.map(m => m.id); },

            // A "select all that apply" answer is a list, and it has to already
            // be one before the first box is ticked — x-model on a checkbox
            // group pushes into an array and does not make one.
            readyFor(questions) {
                (questions || []).forEach(q => {
                    if (q.type === 'choice_many' && !Array.isArray(this.answers[q.id])) {
                        this.answers[q.id] = [];
                    }
                });
            },

            // Questions are numbered by how many questions came before them, not
            // by position — a heading in the middle must not make question 4
            // into question 5.
            numberFor(index) {
                const qs = this.form.questions || [];
                let n = 0;
                for (let i = 0; i <= index && i < qs.length; i += 1) {
                    if (qs[i] && qs[i].type !== 'section') n += 1;
                }
                return n;
            },

            // ── The three that reach outside the form (MS-390) ───────────────

            // Search within what the server already decided this question may
            // offer. The scope was applied there; this only narrows by name.
            personChoices(q) {
                const typed = String(this.personQueries[q.id] || '').trim().toLowerCase();
                if (!typed) return [];
                return (this.pickerPeople[q.id] || [])
                    .filter(p => String(p.name || '').toLowerCase().includes(typed))
                    .slice(0, 8);
            },

            // The id is the answer; the name rides along so the Response stays
            // readable after somebody is renamed or removed from the directory.
            pickPerson(q, person) {
                if (!person) { this.answers[q.id] = null; return; }
                this.answers[q.id] = { personId: person.id, name: person.name };
                this.personQueries[q.id] = '';
            },

            addPerson(q) {
                this.openNewPerson(q, this.personQueries[q.id]);
            },

            // ⚠ THROUGH THE SAME DOOR AS EVERYTHING ELSE ON THIS PAGE. There is
            // no Firestore here (ADR-0051) and there is not about to be one for
            // this: the callable checks who is asking, and refuses anybody who
            // is not an editor. A browser saying it is an editor is not a
            // permission, which is why `canAddPerson` above only draws a row.
            async createPerson(details) {
                const res = await withTimeout(
                    fns.httpsCallable('publicForm')({
                        op: 'addPerson', formId: this.formId, person: details,
                    }),
                    CALL_TIMEOUT,
                    'the server did not answer in time');
                const data = (res && res.data) || {};
                if (!data.ok || !data.person) {
                    throw new Error(data.message || 'They could not be added.');
                }
                // Into every picker's list, so the one they were added from can
                // find them and so a second question can offer them too.
                Object.keys(this.pickerPeople).forEach(id => {
                    this.pickerPeople[id] = (this.pickerPeople[id] || []).concat([data.person]);
                });
                return data.person;
            },

            // ⚠ The size is checked HERE only as a courtesy. The function
            // checks it again, because on a public form this page is one we do
            // not control. What this buys is that nobody waits through an
            // upload to be told no.
            //
            // A photo off a phone arrives at 8 or 12MB and the cap is 5, so a
            // straight check would refuse most of them — and the person holding
            // the phone has no way to make it smaller. So a big photo is
            // redrawn first (MS-391) and only what redrawing cannot save is
            // refused.
            onFileChosen(q, ev) {
                const file = ev && ev.target && ev.target.files && ev.target.files[0];
                this.fileFaults[q.id] = '';
                if (!file) return;

                const plan = window.FormsCore.shrinkPlan(file);
                if (!plan.shrink) { this.takeFile(q, file); return; }

                this.shrinking[q.id] = true;
                prepareFormFile(file, plan).then(smaller => {
                    this.shrinking[q.id] = false;
                    const keep = window.FormsCore.keepPrepared(file.size, smaller.size, plan);
                    this.takeFile(q, keep ? smaller : file);
                }).catch(() => {
                    // ⚠ A photo we could not redraw is still a photo they
                    // chose. Fall back to the original and let the size check
                    // decide — a browser that cannot do canvas work must not
                    // become a form nobody can answer.
                    this.shrinking[q.id] = false;
                    this.takeFile(q, file);
                });
            },

            // The file that is actually going, whether or not it was redrawn.
            takeFile(q, file) {
                const fault = window.FormsCore.uploadFault(file);
                if (fault) { this.fileFaults[q.id] = fault; return; }

                const reader = new FileReader();
                reader.onload = () => {
                    // A data: URL is "<meta>,<base64>"; only the second half is
                    // the file.
                    const base64 = String(reader.result || '').split(',')[1] || '';
                    this.files[q.id] = {
                        name: file.name,
                        contentType: file.type || 'application/octet-stream',
                        size: file.size,
                        dataBase64: base64,
                    };
                    // What the control shows. The stored answer is written by
                    // the server once the bytes have actually landed.
                    this.answers[q.id] = { name: file.name, size: file.size };
                };
                reader.onerror = () => {
                    this.fileFaults[q.id] = 'That file could not be read. Try choosing it again.';
                };
                reader.readAsDataURL(file);
            },

            uploadFault(q) { return this.fileFaults[q.id] || ''; },

            // Redrawing a big photo takes a second or two on an old phone, and
            // a control that sat there saying nothing would look broken.
            busyWith(q) {
                return this.shrinking[q.id] ? window.FormsCore.COMPRESSING_MESSAGE : '';
            },

            // Forget a chosen file. Both the bytes waiting to go and what the
            // control shows, or the page would say a file is attached when
            // nothing would be sent.
            clearUpload(q) {
                delete this.files[q.id];
                this.answers[q.id] = null;
                this.fileFaults[q.id] = '';
            },

            // Owed to the shared question markup: was this option what they
            // answered last time? Only a form with One Response Each ever has a
            // last time; everywhere else this is false and nothing is marked.
            saidBefore(q, opt) {
                if (this.state !== 'answered') return false;
                const said = this.was[q.id];
                return Array.isArray(said) ? said.includes(opt) : said === opt;
            },

            // The points a linear scale runs between, for the row of buttons.
            scalePoints(q) {
                return window.FormsCore.scalePoints(q && q.scale);
            },

            get missingLine() {
                if (!this.missing.length) return '';
                return this.missing.map(m => m.text).join(' · ');
            },

            get countLine() {
                // Headings are not questions and must not be counted as any —
                // "9 questions" on a form with four and five headings is a
                // promise the form does not keep.
                const qs = (this.form.questions || []).filter(q => q.type !== 'section');
                const need = qs.filter(q => q.required).length;
                const n = qs.length + (qs.length === 1 ? ' question' : ' questions');
                // ⚠ No time estimate. The design offered "About 2 minutes"; a
                // guess presented as a fact is wrong often enough to make the
                // church look careless, and it buys nothing a count does not.
                return need ? `${n} · ${need} needed` : n;
            },

            get sendLabel() {
                if (this.sending) return 'Sending…';
                if (this.state === 'answered') return 'Update my answer';
                if (this.form.ballot) return 'Send my answers anonymously';
                return 'Send my answers';
            },

            get thanks() {
                // Personalised only where the form records who answered AND we
                // actually know them. Fishing a name out of an answer would be
                // wrong the first time somebody typed a nickname.
                return this.myName ? `Thank you, ${this.myName}.` : 'Thank you.';
            },

            get canShare() {
                return typeof navigator !== 'undefined' && !!navigator.share;
            },

            // ── Who this will be filed under ─────────────────────────────────
            //
            // ⚠ ONLY WHERE THE ANSWER IS TIED TO AN ACCOUNT. A public form
            // knows nobody, and showing a name on one would claim something
            // untrue about where the answer goes.
            //
            // The reason it is shown at all is the shared phone. A link
            // arrives by text, somebody opens it on the family iPad, and the
            // account signed in is whoever used it last. An answer filed under
            // the wrong name is worse than no answer: on a one-each form it
            // also spends somebody else's turn, and on a ballot it spends
            // their vote.
            get identifies() {
                return !!(this.form && (this.form.attribution || this.form.ballot));
            },

            get whoLabel() {
                // A ballot records THAT you answered and never what you said,
                // so "answering as" would overstate it — and not overstating
                // it is the entire promise this page makes (ADR-0052).
                return this.form.ballot ? 'Signed in as' : 'Answering as';
            },

            get whoName() {
                return this.myName || this.myEmail || 'this account';
            },

            async switchAccount() {
                // ⚠ SIGN OUT FIRST. The sign-in page sends anybody already
                // signed in straight back where they came from, so without
                // this the button looks like it does nothing at all.
                try {
                    await firebase.auth().signOut();
                } catch (e) {
                    // Going to the sign-in page regardless — it can ask again
                    // there, and stranding somebody here helps nobody.
                    console.warn('Sign out failed, going to sign in anyway:', e && e.message);
                }
                location.href = this.signInHref;
            },

            get signInHref() {
                // Absolute for the same reason every asset path is: at
                // /f/<token> a relative 'login.html' resolves to /f/login.html,
                // which the rewrite answers with this page again.
                return '/login.html?next=' + encodeURIComponent(location.pathname + location.search);
            },

            myName: '',
            myEmail: '',

            async load() {
                const formId = formIdFromLocation();
                if (!formId) { this.state = 'notfound'; return; }
                this.formId = formId;

                // Wait for auth to settle before asking. Asking first would
                // read a members-only form as signed-out for anybody whose
                // session had not yet rehydrated — they would be told to sign
                // in while already signed in.
                // ⚠ AND IF AUTH NEVER SETTLES, CARRY ON AS SIGNED OUT. The
                // worst that costs a member is being shown the sign-in door
                // they can already open. Waiting instead costs everybody the
                // whole page.
                await withTimeout(new Promise(resolve => {
                    const stop = firebase.auth().onAuthStateChanged(u => {
                        this.myName = (u && u.displayName) || '';
                        // The email is the fallback name. Plenty of
                        // accounts have never set a display name, and
                        // "Answering as" followed by nothing is worse
                        // than no line at all.
                        this.myEmail = (u && u.email) || '';
                        stop();
                        resolve();
                    });
                }), AUTH_TIMEOUT, 'auth never settled').catch(e => {
                    console.warn('Carrying on signed out:', e && e.message);
                });

                await this.ask({ op: 'fetch', formId: formId }, true);
            },

            async submit() {
                if (this.sending) return;
                this.sending = true;
                this.problem = '';
                this.missing = [];
                await this.ask({
                    op: 'submit',
                    formId: this.formId,
                    answers: this.answers,
                    files: this.files,
                }, false);
                this.sending = false;
            },

            async ask(payload, isFetch) {
                try {
                    const res = await withTimeout(
                        fns.httpsCallable('publicForm')(payload),
                        CALL_TIMEOUT,
                        'the server did not answer in time');
                    this.settle(res.data || {}, isFetch);
                } catch (e) {
                    // ⚠ WHAT THEY TYPED STAYS ON THE SCREEN. A network that
                    // dropped mid-send is the one moment somebody has already
                    // done the work, and a page that clears itself here is a
                    // page they do not come back to.
                    // The underlying message goes to the console for whoever
                    // is diagnosing, never onto the page — "internal" and an
                    // App Check rejection mean nothing to somebody trying to
                    // sign up for a bible study.
                    console.error('publicForm failed:', e && (e.code || ''), e && e.message);
                    this.problem = isFetch ?
                        'This did not load. Check your connection and try again.' :
                        'That did not send. Nothing has been lost — try again.';
                    if (isFetch) this.state = 'error';
                }
            },

            settle(data, isFetch) {
                if (data.ok && isFetch) {
                    this.form = data.view || this.form;
                    this.readyFor(this.form.questions);
                    this.pickerPeople = data.people || {};
                    this.canAddPerson = data.mayAddPeople === true;
                    this.state = 'open';
                    return;
                }
                if (data.ok) {
                    this.afterword = data.afterword || '';
                    this.state = 'submitted';
                    return;
                }

                switch (data.code) {
                    case 'not-found':
                        this.state = 'notfound';
                        return;
                    case 'sign-in-required':
                        this.state = 'signin';
                        return;
                    case 'permission-denied':
                        this.state = 'denied';
                        return;
                    case 'closed':
                        this.closedTitle = data.title || 'This form is closed.';
                        this.closedLine = data.closedOn ?
                            `It closed on ${this.pretty(data.closedOn)}.` :
                            'It is no longer taking answers.';
                        this.state = 'closed';
                        return;
                    case 'incomplete':
                        this.missing = data.missing || [];
                        this.problem = data.message || 'Some questions still need an answer.';
                        return;
                    case 'unanswerable':
                        // An answer that is there and does not fit — the same
                        // questions get marked, because to the person filling
                        // it in "you missed this" and "that will not do" are
                        // the same job: look here again.
                        this.missing = data.missing || [];
                        this.problem = data.message || 'Some answers do not fit their questions.';
                        return;
                    case 'already-answered':
                        // Only a ballot reaches this. An attributed one-each
                        // form hands the answer back instead — ADR-0052.
                        this.problem = data.message;
                        return;
                    default:
                        this.problem = data.message || 'That did not work.';
                }
            },

            pretty(dateStr) {
                const parts = String(dateStr).split('-');
                if (parts.length !== 3) return dateStr;
                const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
                return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
            },

            share() {
                if (!this.canShare) return;
                navigator.share({ title: this.form.title, url: location.href }).catch(() => {});
            },
        };
        // The new-person card brings its own fields and its own Save; this page
        // brings the door it writes through (createPerson, above).
        return Object.assign(page, NewPersonCard.state());
    };
})();
