/**
 * Run the full E2E suite against one dev server.
 *
 * `npm run test:e2e` used to invoke Playwright twice, and Playwright starts and stops the
 * dev server it launches itself — so every run paid two cold `vite dev` starts, each one
 * behind `predev` (dependency guard + icon generation). Starting the server here and
 * leaving it up means the second pass reuses it through `webServer.reuseExistingServer`.
 *
 * The two passes stay separate invocations on purpose. The serial `chromium` project owns
 * the shared gbtest channel and must run alone; `chromium-ui` never touches it and can run
 * several files at once.
 *
 * Usage: `node scripts/e2e-run.mjs [--serial-only] [--ui-only] [--workers=N] [playwright args]`
 *
 * Anything else on the command line goes to the Playwright passes as it is, so
 * `--grep "name"` or a spec path narrows the run. A pass the filter leaves empty
 * is skipped, and a filter that matches no test at all fails the run.
 */
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import path from 'path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = 'src-svelte/e2e/playwright.config.ts';
const APP_URL = process.env.GB_APP_URL ?? 'http://localhost:8001/';

/** Specs that never touch the shared channel, and therefore run concurrently. */
// 4 is the measured ceiling for this lane: every connected page pays its own connect
// round-trip, so 6 workers gave the same wall. Repeating the lane (--repeat-each) checks the
// isolation rule in playwright.config.ts, not machine load.
const UI_WORKERS = Number(process.env.GB_E2E_UI_WORKERS ?? 4);

/**
 * Split the command line into this script's own options and the arguments for
 * Playwright.
 *
 * The worker count belongs to the parallel pass alone: handed to the serial pass
 * it would run the shared-channel specs side by side. It is read in both spellings,
 * `--workers=N` and `--workers N`, and as `-j`. The project is this script's choice,
 * so a `--project` from the caller is refused instead of being added to it.
 */
function parseArgs(argv) {
    const out = { serialOnly: false, uiOnly: false, workers: undefined, playwright: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--serial-only') out.serialOnly = true;
        else if (a === '--ui-only') out.uiOnly = true;
        else if (a.startsWith('--workers=') || a.startsWith('-j=')) out.workers = a.slice(a.indexOf('=') + 1);
        else if (a === '--workers' || a === '-j') out.workers = argv[++i];
        else if (a === '--project' || a.startsWith('--project=')) {
            console.error('e2e-run: the project is chosen here, use --serial-only or --ui-only instead of --project');
            process.exit(2);
        } else out.playwright.push(a);
    }
    return out;
}

const { serialOnly, uiOnly, workers: workersArg, playwright: playwrightArgs } = parseArgs(process.argv.slice(2));
const uiWorkers = workersArg ? Number(workersArg) : UI_WORKERS;

/** Start `npm run dev` in its own process group so the whole tree can be stopped at once. */
function startDevServer() {
    const child = spawn('npm', ['run', 'dev'], {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
        env: { ...process.env },
    });
    child.stdout.pipe(process.stdout);
    child.stderr.pipe(process.stderr);
    // `subprocess.exited` is not present here (verified on this Node), so the exit
    // event is turned into the promise the cleanup waits on.
    child.exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
    return child;
}

/** True when something already answers at the app URL — a developer's own dev server. */
async function serverIsUp() {
    try {
        const res = await fetch(APP_URL, { signal: AbortSignal.timeout(2000) });
        return res.ok || res.status === 304;
    } catch {
        return false;
    }
}

/** Wait for the server we started to answer, so Playwright reuses it instead of starting its own. */
async function waitForDevServer(maxMs = 120_000) {
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
        if (await serverIsUp()) return;
        await delay(250);
    }
    throw new Error(`dev server did not answer at ${APP_URL} within ${maxMs / 1000}s`);
}

/**
 * Stop only the server this script started, and wait for it to actually go.
 *
 * A detached child is its own process group, so `vite` and whatever `predev` left behind are
 * both reached by the group signal. SIGKILL follows if SIGTERM is ignored — a dev server that
 * outlives the run would hold port 8001 and be reused by the next run.
 */
async function stopDevServer(child) {
    if (!child || child.exitCode !== null) return;
    const kill = (signal) => {
        try {
            process.kill(-child.pid, signal);
        } catch {
            child.kill(signal);
        }
    };
    kill('SIGTERM');
    const gone = await Promise.race([
        child.exited.then(() => true),
        delay(5000).then(() => false),
    ]);
    if (!gone) kill('SIGKILL');
}

/**
 * How many tests each project would run with the caller's filter.
 *
 * A filter usually matches tests in one of the two projects only, and Playwright
 * fails a pass that selects nothing. Listing first lets the run skip the empty
 * pass, while a typo in a filter or a spec path still fails the run instead of
 * passing with nothing tested. Listing starts no server and takes about a second.
 */
function countTests(projects, extraArgs) {
    return new Promise((resolve) => {
        const args = ['playwright', 'test', '--config', CONFIG, '--list', '--pass-with-no-tests', ...projects.map((p) => `--project=${p}`), ...extraArgs];
        const child = spawn('npx', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
        let out = '';
        child.stdout.on('data', (chunk) => { out += chunk; });
        child.on('close', (code) => {
            if (code !== 0) {
                process.stdout.write(out);
                resolve({ code: code ?? 1, counts: {} });
                return;
            }
            const counts = Object.fromEntries(projects.map((p) => [p, 0]));
            for (const line of out.split('\n')) {
                const m = /^\s*\[([^\]]+)\] › /.exec(line);
                if (m && m[1] in counts) counts[m[1]] += 1;
            }
            resolve({ code: 0, counts });
        });
    });
}

/** One Playwright pass; returns its exit code and keeps its output on the terminal. */
function runPass(project, extraArgs, env) {
    return new Promise((resolve) => {
        // `--project` takes a list, so written apart from its value it would take
        // a spec path that follows it for one more project name.
        const child = spawn('npx', ['playwright', 'test', '--config', CONFIG, `--project=${project}`, ...extraArgs], {
            cwd: ROOT,
            stdio: 'inherit',
            env: { ...process.env, ...env },
        });
        child.on('close', (code) => resolve(code ?? 1));
    });
}

// The passes this run asks for, and with a filter only those it leaves tests in.
let runSerial = !uiOnly;
let runUi = !serialOnly;
if (playwrightArgs.length > 0) {
    const lanes = [runSerial && 'chromium', runUi && 'chromium-ui'].filter(Boolean);
    const { code, counts } = await countTests(lanes, playwrightArgs);
    if (code !== 0) process.exit(code);
    if (lanes.every((p) => counts[p] === 0)) {
        console.error(`e2e-run: no test matches ${playwrightArgs.join(' ')} in ${lanes.join(' or ')}`);
        process.exit(1);
    }
    runSerial = runSerial && counts.chromium > 0;
    runUi = runUi && counts['chromium-ui'] > 0;
}

// A developer's own `npm run dev` is reused rather than competed with: this script only
// starts a server when nothing answers at the app URL, and only stops the one it started.
const alreadyRunning = await serverIsUp();
const devServer = alreadyRunning ? null : startDevServer();
let failure = 0;
try {
    if (!alreadyRunning) await waitForDevServer();
    if (runSerial) {
        failure = await runPass('chromium', playwrightArgs, {});
    }
    if (runUi && failure === 0) {
        failure = await runPass('chromium-ui', ['--workers', String(uiWorkers), ...playwrightArgs], {
            E2E_HTML_REPORT: '../../playwright-report-ui',
        });
    }
} finally {
    if (!alreadyRunning) await stopDevServer(devServer);
}

process.exit(failure);
