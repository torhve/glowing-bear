# Glowing Bear Svelte — Agent Guide

Browser frontend for WeeChat IRC via WebSockets — **no backend**. Client-side SvelteKit 3.x + Svelte 5 + TypeScript (strict) + Tailwind CSS v4. Wrapped in Tauri 2.x for desktop. Includes basic PWA via SvelteKit's service worker at `src-svelte/src/service-worker/index.ts` (fetch-through, no caching). Talks to WeeChat over two relay transports: the 4.10.1+ `api` relay (REST + WebSocket) and the legacy `weechat` WebSocket protocol (WeeChat >= 3.x). The buffer hdata `id` (LONGLONG) exists only in WeeChat 4.3+ and is treated as optional.

## Writing

Do not add a section for a new feature: git, the code and the tests already record it. Add one only for a rule a later agent could otherwise break, as one paragraph naming the owner file, the rule, and the doc or test holding the measured evidence, with the long explanation in `docs/` and a pointer here. The same rule covers a plan's docs step: do not restate the code, and delete the history and measurements that no longer hold.

## Project Structure

Source code in `src-svelte/src/` has `components/`, `lib/`, `lib/api/`, `lib/stores/`, `routes/`, and `service-worker/` (own `tsconfig.json` extending `$app/tsconfig/service-worker`, excluded from the root tsconfig). SvelteKit 3 has no `svelte.config.js` — all Kit config lives in the `sveltekit({...})` plugin options in `vite.config.ts`. Other root config files: `package.json`, `vitest.config.ts`, `eslint.config.js`, `tsconfig.json`, `tsconfig.app.json`. Static assets in `static/`; the icon set (`static/*.png`, `*.ico`, `*.icns`) and `static/manifest.webmanifest` are generated from `static/glowing-bear.svg` by `npm run generate-icons` / `npm run generate-icns` (wired into `predev`, `prebuild` and `pretauri*`) and are gitignored — never commit them. Test suites in `src-svelte/test/unit/` and `src-svelte/e2e/specs/`. Gbtest environment in `test/fixtures/gbtest/`. Live-verified WeeChat API evidence in `src-svelte/test/fixtures/api-dossier/`.

- **`lib/stores/`** — Reactive state (buffers, connection, settings, theme, handlers)
- **`lib/`** — Core utilities (types, linkTokens, weechat protocol, notifications, etc.)
- **`lib/utils/`** — Helper utilities (bufferTooltip, crypto, mediaExtensions, etc.)
- **`components/`** — UI components (chat, buffers, nicklist, modals, shared UI)
- **`routes/`** — SvelteKit routes (+layout, +page, 404)
- **`lib/api/`** — WeeChat Relay API transport (auth, endpoint, session, orchestrator, validation, store reducers)

### Live API evidence (`src-svelte/test/fixtures/api-dossier/`)

The API surface is not guessed: `api-dossier/README.md` records what a real WeeChat 4.10.1 relay returns (endpoint shapes, error codes, unsupported endpoints, auth negotiation, freshness events), with probe scripts under `probes/` and captured frames under `frames/` and `raw/`. Read it before changing anything in `lib/api/` — it lists the traps (404 endpoints, `lines_free` overriding `lines` on free buffers, buffer reuse for `/grep`, `infolist` being unsupported).

### Relay transports (dual protocol)

The app is a **dual-protocol client**. `connectionManager.ts` chooses one transport per connection profile (`host:port:tls`): `api` when the address answers the API probe, `legacy` otherwise; settings can pin `protocol: "api" | "legacy" | "auto"`. The choice is cached per profile and holds only what a session proved, so reconnects do not re-probe; the rules and where each is tested are in `docs/relay-protocol-choice.md`, `test/unit/transport-choice-recovery.test.ts` and `e2e/specs/Dual-protocol.test.ts`.

- Exactly one transport is active per connection. Never add a mid-connection fallback: a failed API connection must not silently switch to legacy, and a legacy connection must not be re-tried over the API.

- gbtest runs both relays on separate ports (API 9010, legacy 9001) so both transports are exercised; E2E connects to one or the other, never both at once.

- Evidence rule: any claim about a relay endpoint, response shape or error code in code comments and docs must come from a live probe recorded in `api-dossier/`, not from the REST docs alone — the docs and the 4.10.1 relay disagree in places.

### WeeChat Formatting (npm workspace)

`packages/weechat-format` (`@glowingbear/weechat-format`) is the authoritative decoder for WeeChat's inline chat color/attribute controls, following WeeChat 4.10.1 semantics. It is dependency-free, has its own strict `tsconfig.json`, Vitest config and benchmark, and is built by its `prepare` script during `npm install`/`npm ci` (the app imports its `dist/`, so a missing `dist/` breaks the app build). Spec: `packages/weechat-format/docs/format.md`.

`src-svelte/src/lib/weechat-colors.ts` is the application **adapter** over it and is the only application-side formatter. It contains no WeeChat color grammar of its own: it converts mIRC formatting into WeeChat controls (mirroring WeeChat's `irc_color_decode()`), maps the library's symbolic styles onto `RichTextPart` and the CSS class vocabulary (`cwf-`/`cwb-`, `cof-`/`cob-`, `cef-`/`ceb-`, `coa-`, `a-*`/`a-no-*`), and keeps `richText2Str()` as a diagnostic. Callers (`lib/weechat.ts`, `lib/stores/models.ts`) are unchanged, so the API and legacy relay paths share one decoder.

- Deliberate departures from upstream are recorded in `packages/weechat-format/docs/behavior-differences.md`; `test/differential.test.ts` locks every divergence it covers to that ledger, so a new undocumented difference — or a documented one that disappeared — fails the suite. The ledger covers the cases the suite exercises, not every possible input.
- The tracked record of scanner-vs-renderer divergence is `packages/weechat-format/oracle/divergences.json`: three rules, each with upstream line ranges and one example whose scanner and library extents are both recorded. `test/oracle.test.ts` always checks, from that ledger alone, that every example still diverges in the library by the recorded extents and that a documented divergence cannot excuse a later one.
- A stronger check is a local, untracked tool: `oracle/weechat_color_scan.c` vendors `gui_color_code_size()` and `gui_color_attr_get_flag()` verbatim from WeeChat 4.10.1, `npm run oracle:weechat-format` compiles it (needs `cc`) over a 13,928-input ASCII corpus and writes `oracle/corpus.txt` + `oracle/weechat-oracle.txt`, and `test/oracle.test.ts` then fails unless every library-vs-scanner difference is one of the ledger's rules (and unless each rule still occurs). Those three files are generated evidence, gitignored on purpose — the repo carries the conclusion, not ~700 KB of evidence. Regenerate when the scanner, the generator or the corpus changes; regeneration is idempotent and re-pins the sha256 header, so that check only catches an oracle left stale beside an edited scanner. Re-vendoring a deleted scanner is a manual step: the ledger's upstream line ranges say where the scanner came from, not every wrapper byte. The oracle covers consumption only, not style application.
- Visible color/attribute rendering is covered by `src-svelte/e2e/specs/MessageColors.test.ts` (serial project: it sends channel messages).

### Chat scroll ownership

`src-svelte/src/lib/chatViewport.ts` is the sole owner of every application chat scroll write — `ChatView.svelte` renders and projects the model, and no component writes `scrollTop` or calls `scrollIntoView` on the chat container. Read `docs/chat-scroll-ownership.md` before changing chat scroll behaviour: it records the transition policy, intent provenance, the measured reason each constant has its value, and the parts that look like oversights but are deliberate.

### Chat history depth

`BufferData.historyLimit` is the only depth cursor a buffer has. It starts screen-derived (`maxBufferLines`, clamped 200–1000) and a widening page — a reader paging upward, the reader's explicit control, or the page gate hunting for a line worth showing in a buffer that renders nothing — raises it one doubling toward `HISTORY_LINE_CEILING = 4096`, which is WeeChat's own `history.max_buffer_lines_number` (live probe: a channel planted with 6 000 lines can only ever return 4 096).

- **A widening page asks for exactly the cap it just raised.** Both relays answer a lines request as "the newest N raw lines", and the legacy transport *replaces* the window a page is answered with and trims it to the cap on arrival. A page deeper than the cap therefore loses its oldest lines first — and on a smart-filtered channel the oldest lines are the only visible ones. `runHistoryPage` states the widened cap and the page size as one number so this is a rule, not a coincidence of the smallest page (100) and the smallest cap (200).
- **`displayed: 0` lines are never stored and must never be charged for cap space.** Counting them spent the retention budget on lines that were never pushed and dropped real conversation; see the 2026-10-28 note in `docs/perf-ui-2026-10.md` for the measurement.
- **`historySearchIsOver(buffer)` is the single stop condition.** The gate returns `'none'` on it and `runHistoryPage` refuses a widening page on it. Past the ceiling both relays answer the identical window, which is the request storm this path exists to avoid (measured 2 825 identical `last_line(-100)` requests on one channel).
- **Accepted cost, and its exact scope:** the gate may ratchet a buffer to the ceiling with no reader involved. The cursor is per-buffer (`BufferData.historyLimit`, grown only for the buffer named) and is cleared only where the buffer itself is cleared — buffer replacement in `handlers.ts`, `updateBufferDeep`, and the `/grep` buffer clear in `InputBar.svelte` — so it survives a relay reconnect. The row/DOM/heap/latency numbers in the perf note are reader-driven measurements; what was measured live for the automatic hunt is request counts.
- **Known limitation of the stop condition:** while a buffer sits in the exhausted state it renders nothing, the gate offers no page, and `ChatView` shows no history control. Removing the filter on the WeeChat side does not re-open the hunt from the client; the state ends when that buffer is cleared or reopened.
- Coverage: `test/unit/hidden-window-paging.test.ts`, `test/unit/history-page-runner.test.ts`, `test/unit/history-limit-growth.test.ts`, `e2e/specs/History-filteredWindow.test.ts` (both relays, counts the windows actually put on the wire), `e2e/specs/History-requestDiscipline.test.ts`.
### Web release artifact

`scripts/package-web.mjs` turns the built site into what a self-hosting user downloads: `npm run package:web` → `dist/glowing-bear-web-<version>.zip` plus `SHA256SUMS`, which `release-web.yml` attaches to the GitHub release beside the Tauri bundles. `release-web.yml` and `deploy-pages.yml` both get their `build/` from `.github/workflows/_build-web.yml`, so the zip a user downloads and the site Pages serves come from one build definition.

The rule a later edit can break: the release zip is built with `BASE_PATH` unset and Pages with `BASE_PATH=/glowing-bear`, and that difference is not a flag the zip can absorb later. Kit bakes the served address into the built files. Measured against that zip with a plain static server and stated in its `README-DEPLOY.txt`: `index.html` names its assets relative to its own directory (`./_app/immutable/...`), so it serves from the origin root and from a directory root whose address ends with a slash — served as `/bear` without the slash it paints a connect form whose 14 bundles all 404, a dead app that looks alive. `404.html` names them from the root (`/_app/immutable/...`), so the fallback for an unknown path works only where the site owns the origin root, at any depth. A host under a prefix therefore needs its own `BASE_PATH` build, which is why the release ships one zip and not two.

Never write a root-absolute path to a shipped file in `src/`: hand it to `asset()` from `$app/paths`. The two notification assets did until `notifications.ts` was fixed, and the failure was invisible locally — `/assets/audio/sonar.mp3` and `/glowing_bear_128x128.png` resolve at the origin root, so they work when you run the build from `build/` and 404 on the Pages deployment. Owner: `src-svelte/test/unit/notification-asset-paths.test.ts` pins the resolved URL for both deployments; `test/unit/mocks/app-paths.ts` is the `$app/paths` stub, and `asset()` there returns a document-relative `./x` because that is what the built app emits — measured as `src="./glowing-bear.svg"` in the root build and in the `BASE_PATH=/glowing-bear` build alike. A test must resolve such a URL against `document.baseURI` to see the base; a stub that returned an absolute path would let a test assert a string no build ever produces.

`scripts/package-web.mjs` reads the served address back out of `build/404.html` and refuses to package a build answering to another address than the zip claims (`--base-path` states the claim; default is the origin root). Keep that refusal: a prefixed build left in `build/` packages as a release zip that looks fine and 404s its own fallback, and it happened that way in the session that added the check.

## Commands

```bash
npm run dev                    # Dev server (localhost:8001)
npm run build                  # Production build (static output to build/)
npm run package:web            # build/ → dist/: release zip + SHA256SUMS
npm run check                  # svelte-check
npm run check:tests            # tsc over every `src-svelte/test/unit` file (only `perf/` and `prof/` are excluded — `npm run test:perf` is its own gate)
npm run lint                   # eslint src-svelte/src src-svelte/test src-svelte/e2e
npm test                       # Vitest unit tests (runs `svelte-kit sync` first)
npm run test:perf               # Perf benches (test/unit/perf/*.bench.ts) — NOT part of `npm test`
npm run sync                   # Regenerate Kit 3's node_modules/$app tsconfig shims
npm run test:weechat-format    # Standalone formatter package tests (packages/weechat-format)
npm run check:weechat-format   # Formatter package typecheck
npm run bench:weechat-format   # Formatter throughput benchmark + linear-scaling guard
npm run smoke:weechat-format   # Build + consumer/packaging smoke test
npm run oracle:weechat-format  # Regenerate the local WeeChat consumption oracle from the vendored scanner (needs cc; re-vendor the scanner by hand if it is missing; artifacts untracked)
npm run audit:deps             # RustSec + npm advisory report over both lockfiles; reachability is decided by a dry-run `cargo update` in a copy. Exits 1 only on a fix the package manager could actually take, 2 if the audit could not complete
npm run test:e2e               # Full E2E in one Playwright process, one dev server: serial channel specs, then parallel UI-only specs. `--serial-only` / `--ui-only` run one lane; GB_E2E_UI_WORKERS sets UI concurrency
npm run test:e2e:serial -- --grep "X" # Targeted E2E (channel-dependent specs)
npm run test:e2e:ui -- --grep "X"     # Targeted E2E (UI-only specs)
npm run irc:start / irc:stop   # Manual gbtest IRC server
npm run wc5:start / wc5:stop  # Optional WeeChat 5 relay (newer API contract)
npm run wc5:build            # Build a pinned WeeChat 5 headless relay from upstream source
npm run wc5:probe            # Endpoint matrix against the WeeChat 5 relay
npm run tauri                 # Tauri CLI (uses @tauri-apps/cli)
npm run tauri:dev             # Tauri desktop dev mode
npm run tauri:build           # Tauri desktop production build
```

gbtest runs whatever `weechat-headless` is on PATH; the start script pins no
binary. Probes record the WeeChat version they measured. A local gbtest run
proves the 4.10 contract only when its recorded version says 4.10 — against a
different binary it cannot reveal a relay-side change.
`wc5:start` runs a
second WeeChat 5 relay on port 9011 sharing gbtest's IRC server under the nick
`testuser5`; `Weechat5Relay.test.ts` asserts the newer line shape against it. It
is optional: with no WeeChat 5 binary (`GB_WEECHAT5_BIN`, or `weechat5-headless`
on PATH) the fixture exits 2, global-setup logs it, and those specs skip — never
fail. Never let a 4.10.1 binary satisfy this fixture; the start script refuses a
binary that does not report 5.x for exactly that reason.

`wc5:build` produces that binary from a pinned upstream commit (upstream has no
v5.0.0 tag; the 5.0 line is `main` at 5.0.0-dev). `.github/workflows/weechat5-
contract.yml` runs that build plus the two relay probes on a schedule and on
push/PR: it guards the wire shape the API transport reads, not how the app
renders it (that E2E needs both fixture relays at once and is local-only), and a
pinned ref cannot detect new upstream changes — dispatch it with an explicit ref
before moving the pin.

Kit 3 writes generated tsconfig shims to `node_modules/$app/` (`tsconfig.json`,
`tsconfig/service-worker.json`, `types/`), and the root `tsconfig.json` plus
`src-svelte/src/service-worker/tsconfig.json` extend them. `npm install` wipes that
directory, which breaks `npm test` (rolldown: `Could not resolve 'node:module'` /
"Tsconfig not found"), `svelte-check` and the service-worker typecheck. `postinstall`,
`pretest` and `precheck` run `svelte-kit sync` so it regenerates automatically; run
`npm run sync` by hand if a tool still reports a missing tsconfig (direct tool calls and
`npm ci --ignore-scripts` bypass these hooks). The hook needs devDependencies: `npm ci
--omit=dev` would skip Kit and fail `postinstall`.

## Code Style (CRITICAL)

### Svelte 5 Runes

- **Never use `$:`** — compiles to `$effect.pre`, causes `$effect_orphan` errors during event handlers
- Use `$state`, `$derived`, `$effect`, `$props()` (NOT `export let`)
- `.svelte` templates: `$storeName` (e.g. `$settings`, `$buffers`)
- `.ts` files: `const val = get(storeName)` via `import { get } from 'svelte/store'`

### Store subscriptions in effects

To prevent effects from re-running on every store update, use `get(store)` inside `$effect`:

```ts
$effect(() => {
    const settings = get(settings);
    const unsub = someSource.subscribe((value) => {
        /* handle */
    });
    return () => unsub(); // cleanup on re-run
});
```

Do NOT initialize `$state` with a store value if you also subscribe to it in an effect — the `$state` initialization creates an unwanted reactive dependency that causes the effect to re-run on every store change.

Use `untrack()` from `svelte` to read a value inside `$effect` without creating a reactive dependency:

```ts
$effect(() => {
    const staticVal = untrack(() => get(settings)); // won't re-trigger effect
    // ...
});
```

### Reactivity

**Writable stores** (`writable()`) require immutable updates. Read via `get(store)`, mutate copy, then `store.set(copy)`. Spread pattern: `buffers.set({ ...get(buffers) })` or `buffers.update(...)`.

**`$state` proxies** support in-place mutation — `.push()`, `.splice()`, direct property assignment all trigger reactivity via Svelte 5's proxy mechanism. Use mutation for local `$state` arrays/objects; use immutable updates for writable stores.

**{#if} blocks after async boundaries do NOT reliably trigger.** Workaround: push placeholder items synchronously before `await`, update in-place after. For modals: render unconditionally, control visibility via `.showPopover()/.hidePopover()`.

### Components

- `$props()` for props, `$state`/`$derived` for mutable/computed state
- Import icons per-icon: `import X from '@lucide/svelte/icons/x'` — never barrel
- Add `data-testid` on interactive elements for E2E tests
- Use Tailwind semantic colors (`bg-panel`, `text-text`, `bg-surface-raised`, etc.)
- Use Svelte 5 event handler syntax (`onclick`, `oninput`, `onscroll`, etc.) — never `on:click` (Svelte 4)

### Security

The codebase avoids `{@html}` entirely. For messages and topics, use the `<LinkifiedText>` component which internally calls `tokenizeAndCodify()` from `$lib/linkTokens`. This tokenizes URLs and backtick code blocks into safe tokens rendered natively by Svelte, eliminating XSS surface area.

### Function Comments

Every non-trivial function needs a brief and terse comment above it explaining intent.

### Sync Phase (never timer-based)

`models.ts` exposes `beginSyncPhase()` / `endSyncPhase(generation?)` / `isSyncing()`.
The sync phase is the window in which WeeChat's hotlist counts are about to become
authoritative for a connection; while it is open, real-time lines are not tallied locally
as unread because the baseline already accounts for them.

- Owned by the connection init in `connectionManager.ts`: opened at the start of the
  attempt (before any request, so it covers replayed lines), closed after *that attempt's*
  hotlist baseline has been applied, in its `catch`, and unconditionally by
  `resetAllState()` on disconnect.
- `beginSyncPhase()` returns a generation token and `endSyncPhase(generation)` ignores a
  token that is no longer current, so a superseded connect attempt or a periodic hotlist
  poll cannot close a newer connection's phase. State-applying steps in init re-check
  `connectionGeneration` before mutating, so an obsolete response cannot overwrite a
  newer connection's buffers or hotlist.
- The phase must end only on a protocol event (baseline applied, init failure,
  disconnect). Never add a time-based exit: a quiet period is not evidence of a
  completed sync and would count late history as unread.
- Read-boundary resolution is a separate per-buffer lifecycle (`readBoundaryKnown`,
  `readBoundaryId`, `pendingReadBoundaryUnread`, `setReadBoundary`,
  `resolvePendingReadBoundary`). Never gate it on the global sync flag.

## Tauri Desktop

Wrapped in Tauri 2.x for desktop distribution. `TauriTitlebar.svelte` draws the titlebar on Windows and keeps the place for the native window buttons on macOS. Window API access via `$lib/tauriWindow`. Tauri config in `src-tauri/tauri.conf.json`.


## Testing Framework

**Unit tests (`src-svelte/test/unit/*.test.ts`)** — pure functions, stores, protocol, utilities. Mock stores via `vi.mock('$lib/stores/models')`, read with `get(store)`.

**E2E tests (`src-svelte/e2e/specs/*.test.ts`)** — UI components, user flows. gbtest auto-started by Playwright's `globalSetup` (port check on relay 9001, IRC 6667, control 16667). Gbtest persists across runs, so specs do not rebuild the channel, the PM or the relay — but `globalTeardown` closes every buffer whose name starts with a test prefix (`irc.gbtest.#gb…`, `#core-clear-probe`, `exec.exec.`), which means **a channel a spec joins is disposable and must never be expected to survive a run**. `/part` does not remove a buffer, and a mask closes nothing (measured), so specs that join channels close them by exact name in `afterAll`. A spec must also name the buffer it types a command into: at app start the active buffer is `core.weechat`, where WeeChat refuses channel commands. Dev server auto-started by Playwright's `webServer` config.

E2E runs in two passes inside **one Playwright process with one dev server** (`scripts/e2e-run.mjs`, wired as `npm run test:e2e`): the `chromium` project (channel-state-dependent specs, `workers: 1`, serial against the shared gbtest `#glowing-bear` state), then the `chromium-ui` project (UI-only specs, `workers: 4`, `fullyParallel: true`). `--serial-only` / `--ui-only` run one lane; `GB_E2E_UI_WORKERS` sets UI concurrency. Run the suite through that script rather than invoking Playwright per project: it reuses a dev server you already have running, and shuts down the one it started. The UI lane is connect-bound — each connected page pays its own ~0.55 s connect round-trip — so 4 workers is the measured ceiling. New specs land in the serial project by default; only add a file to `UI_ONLY_SPECS` in `playwright.config.ts` if it never writes channel state and never asserts channel-derived content (message rows, nicks, unread badges).


### Writing E2E Tests

- Import and call `setupEffectOrphanFilter(page)` from `../helpers/pageerror` in every test file to suppress harmless Svelte `$effect_orphan` warnings
- Add `data-testid` attributes on interactive elements
- Use `waitForAppReady(page)` after `page.goto()`
- Serial tests need `test.describe.configure({ mode: 'serial' })`
- Helpers available in `src-svelte/e2e/helpers/`: `connection.ts` (connect, disconnect, reconnect, settings, `clearSettingsBeforeLoad`), `buffers.ts` (switch, wait), `irc-control.ts` (IRC server control), `settings.ts`, `pageerror.ts`, `timing.ts` (dev-only product-timeout scale)
- **No fixed sleeps in specs** — `page.waitForTimeout` is banned by `no-restricted-syntax` in `eslint.config.js`. Wait for the condition the test depends on: `waits.ts` (`waitForChatSettled`, `waitForRowCount`, `waitForUnreadAtLeast`, `waitForNoUnread`, `waitForSizeStable`, `waitForBotNickApplied`), `input.ts` (`expectInputFocused`, `waitForInputValue`, `waitForInputCaret`, `resetInputState`), or an `expect.poll`. A genuinely time-based wait — IRC/relay send pacing, a product timing window — needs an `eslint-disable-next-line` naming what it paces.
- **A spec that waits on a product timeout shortens it and asserts the shortened number.** `timing.ts`'s `installFastTiming(page)` sets `window.__gbE2eTimingScale = 0.2` in an init script that runs before the app's first module; `connectionLifecycle.ts` multiplies `RECONNECT_BACKOFF`, `HANDSHAKE_TIMEOUT_MS`, `HANDSHAKE_PROBE_TIMEOUT_MS` and `FOCUS_RECONNECT_THRESHOLD_MS` by it, and uses the shipped values outside dev mode. Assert the claim against `fastMs(10_000)`, not `10_000`: the shipped constant is what the product waits, not what the page under test waits. The override never ships.
- **Reset settings before load, not after.** `clearSettingsBeforeLoad(page)` removes `gb-settings` in an init script that clears once per page, so the app boots on the connect form in a single load instead of `goto → removeItem → reload`, which boots the app twice. An init script runs on every navigation, so a spec that writes settings and then reloads must not clear again.
- **The dev-server address is written once, in `src-svelte/e2e/appUrl.ts`.** `webServer.url`, `use.baseURL`, `createConnectedPage`'s first navigation and the failure-path dev-server probe all read `APP_URL`. The probe is the line in a harness failure that separates a dev server that died (which reloads every open page) from an app that dropped its own session, so a second hard-coded address can make that discriminator lie. A spec's own `page.goto('http://localhost:8001/')` is fine: it names the page the spec opens, not the server's address.
- `waitForChatSettled()` reads `window.__chatFollowState()` from `ChatView.svelte`, a test-only view of the existing follow-pin state (no extra timer, no behavior change). It returns once the pin loop is inactive, no view frames are pending and the settle deadline has passed, then after 300 ms continuously quiet — the window in which a late pin or a missed auto-scroll would have surfaced.
- **A mutation probe names the test it expects to fail, and the run selects that test.** Serial mode skips the rest of a file once a test fails, so a whole-file `N failed / M passed` summary is not coverage evidence — a test after the first failure never executed. Select the target with `--grep '<exact test title>'` and quote the failing assertion's measured numbers.
- **Depth a spec manufactures should belong to that spec.** Planting lines into `#glowing-bear` hands that depth to every later spec in the same worker, which is coupling a green run cannot see. `helpers/spec-chat-channel.ts` joins a run-unique `#gbown…` channel and closes it by exact name (`/part` leaves the buffer on this relay); `globalTeardown`'s `irc.gbtest.#gb` mask is the backstop, not the cleanup.
- **Depth and row counts a spec reads are arranged the same way.** A fresh fixture leaves `#glowing-bear` holding four lines and the sidebar three buffers, and the app's retained window starts at 200 lines (`maxBufferLines` in `models.ts`). A spec that counts dialog rows, or that pages upward, therefore joins the buffers it asserts on and proves the arrangement before it asserts: fill a `#gbown…` channel and wait for the fetch-more control it is about to click. Paging widens the retained window for one buffer, so every test that pages fills a channel of its own — otherwise the earlier test's pages leave the later one with nothing to fetch. Owners: `ReadMarker-fetchMoreLines.test.ts` (`openPagedChannel`), `BufferList.test.ts` (arrow-navigation group).
- **A counted assertion needs an arranged baseline.** Before asserting an unread count, a badge number or a row count, arrange that the spec's own message is the only candidate: read the buffer, prove the count is zero, then send and assert exactly that. Joining a channel is not a clean baseline — the fixture bot greets every join (`'Well met!'`, `test/irc-server/IRCServer.ts`), which is how `BufferHotlist-mobile` read `(2)` where it asserted `(1)`, and how `BufferList-pm`'s badge spec once passed without sending the message it claimed to test.
- **A buffer named in an assertion is arranged, not inherited.** WeeChat fixes a query buffer's name when it creates it — the peer's nick at that moment — and does not rename it when the peer later changes nick (measured: bot renamed, the change confirmed by a channel line carrying the new prefix, PM sent under the new nick, and the sidebar still holding the row named for the *old* nick). Specs were split between waiting for `gbbot` and for `gbbot2` on one shared buffer whose name the first spec of the run happened to choose, so a green run recorded an ordering accident. `spec-chat-channel.ts`'s `openSpecPrivateBuffer` / `closeSpecPrivateBuffer` (over `relay-admin.ts`'s `closeFixtureQueryBuffers`) make the name the spec's own; `globalTeardown` clears query buffers so no run inherits one.
- **A harness failure says what the app was doing.** `e2e/helpers/appState.ts` appends the screen, sidebar rows, the page-activity trace and the test-only connection lifecycle ring (`src/lib/connectionDebugLog.ts`, inert unless the harness installs it) to `switchToBuffer` / `waitForBuffer` failures, with each ring entry timed against the moment the state was read. "0 rows and no lifecycle event after `status:connected`" is a lost session; "rows present under another name" is an arrangement problem. `Harness-connectionLifecycle.test.ts` keeps the ring honest.
- **Never edit `src-svelte/src` while an E2E pass is running, and never blame the app for the failure it causes.** Vite turns a changed module into a *page reload* (`[vite] (ssr) page reload …`), which lands on whichever spec is mid-action: the click's element detaches, the app instance restarts, and — because the harness does not save the relay password — the reloaded page comes back on the connect form with an empty sidebar. Measured: touching two `src/lib` modules during `BufferList-pm --repeat-each=8` produced exactly the historical flake (`no sidebar row named "gbbot2" … rows present: (none)`, `status:connected` 21.8 s earlier, 0 rows), while a control run and a run with `npx svelte-kit sync` fired twice mid-run were both 40/40 green — `sync` regenerates the `$app` tsconfig shims and does **not** reload the page. A spec must not be repaired by reconnecting after such a reload: that would also mask a genuine session loss. `createConnectedPage` instead attaches a harness-side navigation witness (`appState.ts`, `page.on('framenavigated')`), whose entries are appended to every `switchToBuffer`/`waitForBuffer` failure — a second navigation to the URL the page was already on, seconds before the failure, names the reload as the cause rather than the app.
- **Docs edits cannot disturb a pass; `src` edits and builds can.** `vite.config.ts` keeps markdown and `docs/**` out of the dev watch graph, and nothing imports markdown. A changed `src` module becomes a page reload for whichever spec is mid-action, and `npm run build` / `npm run tauri build` regenerate the `static/` icon set through `prebuild` / `pretauribuild` — a public-dir change that reloads every open page. Never run a build concurrently with a spec pass.
- **A fixture nick is arranged state, and status lines depend on it.** WeeChat renders a `JOIN`/`PART` line only for the nick the fixture bot currently holds, so a spec that plants status lines under a hardcoded nick must pin that nick itself (`irc.botNick` plus `waitForBotNickApplied` to prove the rename landed), and `globalTeardown` restores the fixture's own `gbbot`. Measured with a scratch probe: with the bot left renamed to `gbbot2` by an earlier spec, 12 of `ReadMarker-unreadBadge`'s 18 planted markers never reached the chat (45 rows) and the file failed 3/3 when run alone; renaming the bot to `gbbot` first landed all 18 (64 rows). It passed inside the serial prefix only because a spec before it happened to rename the bot back — a green full run cannot see that coupling, so **a spec that fails when run alone is a finding, not a harness nuisance**: run the file by itself when it is cheap to do so.
- **A planted status line can empty the shared channel's nicklist.** Raw `JOIN`/`PART` lines are honoured by WeeChat, so a spec that plants `PART` lines to get status rows also removes that nick from `#glowing-bear` for every later spec: measured after `ReadMarker-unreadBadge` ran, the legacy transport's nicklist held only `testuser` and `testuser5`, and `Dual-protocol`'s nick completion produced no replacement (`Received: "gbb"`) — 3/3 when selected, because the fixture carries that state across runs. A spec that plants those lines puts the bot back in `afterAll` and proves it with `irc.channelMembers()`; `Dual-protocol` joins before completing; `globalTeardown` rejoins and reads membership back.

### Test Rules

- **Test user-visible behavior, not implementation details.** DOM output, UI state, user flows.
- **Prefer user-facing locators.** `getByRole()`/`getByText()` first. `data-testid` only when no semantic role or stable text fits.

## Git

Do not push.

## Legacy AngularJS Code

The original AngularJS application is preserved in `src-angular/`. Do not modify it. The active development target is the Svelte version.
