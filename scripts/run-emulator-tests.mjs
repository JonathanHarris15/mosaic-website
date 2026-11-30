// Run the emulator-backed tests (MS-217).
//
// ⚠ NOT NAMED test-*. `node --test` claims any file called test-something and
// runs it as a test — which this is not, it is the runner. Under the old name
// (scripts/test-emulator.mjs) plain `npm test` executed it, found no Java, and
// failed the suite, while every real emulator test two directories over was
// skipping politely for want of FIRESTORE_EMULATOR_HOST.
//
// The Firestore emulator is a Java program, and a machine that has a JDK often
// has it somewhere other than the PATH — Homebrew keeps its `openjdk` keg-only,
// Windows buries it under Program Files, and Android Studio ships its own
// runtime on both and tells nobody. Rather than making every developer export
// JAVA_HOME by hand, this looks in the usual places for the platform it is on
// and puts whichever it finds on the PATH for the child process only.
//
// Everything else is `firebase emulators:exec`, which starts the emulators,
// sets FIRESTORE_EMULATOR_HOST and friends for the command, and shuts down
// afterwards. The project id is a throwaway `demo-` one: that tells both the
// SDK and the emulator that no credentials exist, so a slip cannot write test
// data into the church's real database.
//
// Three things this has to do on Windows that it does not on a Mac or in CI,
// each of which once made the suite fail silently or for the wrong reason:
//
//   1. Start firebase-tools WITHOUT npx. On Windows `npx` is `npx.cmd`, which
//      spawn() cannot run without a shell; it came back with status null and
//      the runner exited 1 having printed nothing. Running firebase-tools'
//      own entry point under this same node needs neither npx nor a shell.
//
//   2. Put the REAL java first on the PATH. Oracle's installer puts a launcher
//      at C:\Program Files\Common Files\Oracle\Java\javapath\java.exe that
//      starts the real java as its own child. firebase-tools stops the
//      emulator by killing the process it started — the launcher — and on
//      Windows that does not take the child with it. The real java lived on
//      holding 8080, and the next run failed with "port taken". Asking java
//      for its own java.home and putting that bin first means firebase-tools
//      starts, and later kills, the real thing.
//
//   3. Check the ports first and sweep up after. A port that is taken before
//      the run is named with the process holding it, and left alone — it is
//      somebody else's. During the run the runner writes down every process
//      descended from the firebase-tools it started; any of those still alive
//      after the run is this run's own leak, and is killed. Nothing else is.

import { spawn, spawnSync, execFile, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';

const PROJECT_ID = 'demo-mosaic-ms20';
const EMULATORS = ['firestore', 'storage', 'auth'];
const WINDOWS = process.platform === 'win32';

// ── Java ────────────────────────────────────────────────────────────────────

/** A java that runs: `java` on the PATH, or the first JDK in the usual places. */
function anyJava() {
    try {
        execFileSync('java', ['-version'], { stdio: 'ignore' });
        return 'java';
    } catch { /* keep looking */ }

    const candidates = [];

    // JAVA_HOME, wherever it points, on either platform.
    if (process.env.JAVA_HOME) candidates.push(path.join(process.env.JAVA_HOME, 'bin'));

    if (WINDOWS) {
        // The two places a JDK lands on Windows, newest first, plus Android
        // Studio's bundled runtime — the same fair bet as on a Mac, since
        // this repo builds a Capacitor app.
        for (const base of [
            'C:\\Program Files\\Java',
            'C:\\Program Files\\Eclipse Adoptium',
            path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Eclipse Adoptium'),
        ]) {
            if (!base || !existsSync(base)) continue;
            readdirSync(base).sort().reverse()
                .forEach(name => candidates.push(path.join(base, name, 'bin')));
        }
        candidates.push('C:\\Program Files\\Android\\Android Studio\\jbr\\bin');
    } else {
        // Homebrew's openjdk, any version, newest first.
        for (const base of ['/opt/homebrew/opt', '/usr/local/opt']) {
            if (!existsSync(base)) continue;
            readdirSync(base)
                .filter(name => name.startsWith('openjdk'))
                .sort()
                .reverse()
                .forEach(name => candidates.push(path.join(base, name, 'bin')));
        }

        // The runtimes a system JDK install leaves behind.
        const vms = '/Library/Java/JavaVirtualMachines';
        if (existsSync(vms)) {
            readdirSync(vms).forEach(name =>
                candidates.push(path.join(vms, name, 'Contents/Home/bin')));
        }

        candidates.push('/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin');
    }

    const exe = WINDOWS ? 'java.exe' : 'java';
    const found = candidates.find(dir => existsSync(path.join(dir, exe)));
    if (!found) {
        console.error(
            'No Java runtime found, and the Firestore emulator needs one.\n' +
            'Install it with:  ' + (WINDOWS
                ? 'winget install EclipseAdoptium.Temurin.21.JDK'
                : 'brew install openjdk'));
        process.exit(1);
    }
    return path.join(found, exe);
}

/**
 * The bin directory of the JDK that `java` really is. Not where the `java`
 * on the PATH lives — that may be a launcher (see 2. above) — but java.home as
 * the running JVM reports it.
 */
function realJavaBinDir(java) {
    // ⚠ -XshowSettings prints to STDERR, and execFileSync returns only stdout.
    const run = spawnSync(java, ['-XshowSettings:properties', '-version'], { encoding: 'utf8' });
    const out = String(run.stderr || '') + String(run.stdout || '');
    const home = /^\s*java\.home = (.+)$/m.exec(out)?.[1]?.trim();
    if (home && existsSync(path.join(home, 'bin'))) return path.join(home, 'bin');
    // An old JVM that will not say; fall back to wherever we found it.
    return java === 'java' ? null : path.dirname(java);
}

// ── Ports ───────────────────────────────────────────────────────────────────

/** The fixed ports firebase.json gives the emulators this run starts. */
function emulatorPorts() {
    const config = JSON.parse(readFileSync('firebase.json', 'utf8')).emulators || {};
    return EMULATORS.map(name => ({ name, port: config[name]?.port })).filter(e => e.port);
}

/** Whether something is already listening on 127.0.0.1:port. */
function portTaken(port) {
    return new Promise(resolve => {
        const server = net.createServer();
        server.once('error', () => resolve(true));
        server.once('listening', () => server.close(() => resolve(false)));
        server.listen(port, '127.0.0.1');
    });
}

/**
 * Windows only: the process listening on each port, with its start time and
 * command line. One PowerShell call for all of them.
 * @return {Array<{port:number,pid:number,name:string,started:number,command:string}>}
 */
function windowsListeners(ports) {
    const script =
        `$ports = @(${ports.join(',')}); ` +
        'Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | ' +
        'Where-Object { $ports -contains $_.LocalPort } | ForEach-Object { ' +
        '$p = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)"; ' +
        '[pscustomobject]@{ port = $_.LocalPort; pid = $_.OwningProcess; name = $p.Name; ' +
        'started = if ($p) { [DateTimeOffset]::new($p.CreationDate).ToUnixTimeMilliseconds() } else { 0 }; ' +
        'command = $p.CommandLine } } | ConvertTo-Json -Compress';
    try {
        const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        if (!out) return [];
        const parsed = JSON.parse(out);
        return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
        return [];
    }
}

/** Refuse to start if an emulator port is taken, naming what holds it. */
async function checkPortsFree(ports) {
    const taken = [];
    for (const e of ports) if (await portTaken(e.port)) taken.push(e);
    if (!taken.length) return;

    console.error('Cannot start the emulators: these ports are already in use.\n');
    const owners = WINDOWS ? windowsListeners(taken.map(e => e.port)) : [];
    for (const e of taken) {
        const owner = owners.find(o => o.port === e.port);
        console.error(`  ${e.port} (${e.name})` + (owner
            ? ` — PID ${owner.pid} ${owner.name}: ${String(owner.command || '').slice(0, 160)}`
            : ''));
    }
    console.error('\nUsually that is another emulator, left running by an earlier run or ' +
        'started by hand. This script did not start it, so it will not stop it. Stop it ' +
        'yourself, then run again:\n' + (WINDOWS
        ? '  taskkill /PID <pid> /T /F'
        : '  lsof -i :<port>   then   kill <pid>'));
    process.exit(1);
}

// ── The process tree (Windows) ──────────────────────────────────────────────
//
// What firebase-tools leaves behind is an orphan: its parent is gone, so once
// the run is over nothing links it to this run any more. So the tree is written
// down WHILE it is still a tree — every few seconds, every process descended
// from the firebase-tools this script started — and anything on that list
// still alive at the end is this run's leak. Nothing else is ever killed.

/** Every process: pid, parent pid, start time. Windows only. */
function processTable() {
    const script =
        'Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ ' +
        'pid = $_.ProcessId; ppid = $_.ParentProcessId; ' +
        'started = [DateTimeOffset]::new($_.CreationDate).ToUnixTimeMilliseconds(); ' +
        'name = $_.Name } } | ConvertTo-Json -Compress';
    return new Promise(resolve => {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
            { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }, (err, out) => {
                if (err) return resolve([]);
                try { resolve(JSON.parse(out)); } catch { resolve([]); }
            });
    });
}

/** Watches the tree under `rootPid`; `.sweep()` kills what outlived the run. */
function treeWatcher(rootPid) {
    if (!WINDOWS) return { sweep: async () => {} };

    // pid → { started, name }. The start time guards against a pid that the
    // OS has handed to some unrelated process since.
    const seen = new Map();
    let busy = false;
    const record = async () => {
        if (busy) return;
        busy = true;
        const table = await processTable();
        busy = false;
        const children = new Map();
        for (const p of table) {
            if (!children.has(p.ppid)) children.set(p.ppid, []);
            children.get(p.ppid).push(p);
        }
        const root = table.find(p => p.pid === rootPid);
        const queue = root ? [root] : [];
        while (queue.length) {
            const p = queue.shift();
            // A pid can be its own "parent" after reuse; never walk above the
            // root's start time, or the tree could adopt an older process.
            if (root && p.started < root.started) continue;
            if (p !== root) seen.set(p.pid, { started: p.started, name: p.name });
            for (const c of children.get(p.pid) || []) queue.push(c);
        }
    };
    record();
    const timer = setInterval(record, 2000);

    return {
        async sweep() {
            clearInterval(timer);
            // A console host goes when the process it serves does.
            for (const [pid, info] of seen) if (/^conhost\.exe$/i.test(info.name)) seen.delete(pid);
            if (!seen.size) return;

            // firebase-tools can exit a moment before its emulators finish
            // stopping. Give them a few seconds to go on their own.
            let left = [];
            for (let wait = 0; wait < 10; wait++) {
                const alive = await processTable();
                left = [...seen].filter(([pid, info]) =>
                    alive.some(p => p.pid === pid && p.started === info.started));
                if (!left.length) return;
                await new Promise(done => setTimeout(done, 500));
            }
            for (const [pid, info] of left) {
                console.log(`Stopping ${info.name} (PID ${pid}), left running by the emulators.`);
                try {
                    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
                } catch { /* already gone */ }
            }
        },
    };
}

// ── Run ─────────────────────────────────────────────────────────────────────

const javaBin = realJavaBinDir(anyJava());
const env = Object.assign({}, process.env);
if (javaBin) {
    env.PATH = javaBin + path.delimiter + env.PATH;
    console.log('Using the Java runtime at ' + javaBin);
}

const ports = emulatorPorts();
await checkPortsFree(ports);

// ⚠ ONE FILE AT A TIME. `node --test` runs test FILES in parallel by default,
// and every suite here wipes the database between tests. Two of them running
// together wipe each other's fixtures mid-test, and the failures land in
// whichever suite was unlucky rather than the one that caused them — which is
// exactly how this was found: MS-20's suite went red the day MS-190's was added,
// having not been touched.
const inner = 'node --test --test-concurrency=1 ' +
    (process.argv.slice(2).join(' ') || 'test/emulator/*.test.js');

const firebaseCli = createRequire(import.meta.url).resolve('firebase-tools/lib/bin/firebase.js');
const child = spawn(process.execPath, [
    firebaseCli, 'emulators:exec',
    '--only', EMULATORS.join(','),
    '--project', PROJECT_ID,
    inner,
], { stdio: 'inherit', env });
const tree = treeWatcher(child.pid);

// Ctrl+C reaches every process in the console, the emulators included; this
// one waits for firebase-tools to wind down, then sweeps, rather than dying
// first and leaving whatever it leaves.
process.on('SIGINT', () => {});

const status = await new Promise(resolve => {
    child.once('error', err => {
        console.error('Could not start firebase-tools (' + firebaseCli + '): ' + err.message);
        resolve(1);
    });
    child.once('exit', (code, signal) => {
        if (code === null) console.error('firebase-tools was stopped by ' + signal + '.');
        resolve(code === null ? 1 : code);
    });
});

await tree.sweep();
process.exit(status);
