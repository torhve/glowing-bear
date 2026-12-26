import { test, expect } from '@playwright/test';
import { execSync } from 'node:child_process';
import { connectToWeechat, connectLegacyToWeechat, waitForAppReady, waitForTransport, setSettings, disconnect, clearSettingsBeforeLoad, failWebSocketAttempts, restoreWebSocket } from '../helpers/connection';

import { waitForBuffer, switchToBuffer } from '../helpers/buffers';
import { fillInput } from '../helpers/input';
import { irc } from '../helpers/irc-control';
import { setupEffectOrphanFilter } from '../helpers/pageerror';
import { installFastTiming } from '../helpers/timing';
import { openSettings } from '../helpers/settings';

// Dual-protocol transport selection, tested against the two REAL relays the
// gbtest fixture runs on one WeeChat instance:
//   9001 — legacy WebSocket relay (the fallback path)
//   9010 — API relay (WeeChat >= 4.10.1)
// No transport mocking: every test exercises the actual wire protocol.

test.describe.configure({ mode: 'serial' });

// WeeChat version running under gbtest (system weechat-headless).
function gbWeechatVersion(): string {
    return execSync('weechat-headless --version', { encoding: 'utf8' }).trim();
}

async function freshPage(browser: import('@playwright/test').Browser) {
    const page = await browser.newPage();
    setupEffectOrphanFilter(page);
    // Every recovery claim in this file is about WHICH transport comes back, not
    // about how long the ladder waits before trying. The shipped 30s/10s/3s waits
    // belong to the unit suite's fake timers; helpers/timing.ts shortens them here
    // so a recovery assertion is not 30 seconds of wall clock per case.
    await installFastTiming(page);

    await clearSettingsBeforeLoad(page);
    await page.goto('http://localhost:8001/');
    await waitForAppReady(page);
    await expect(page.getByTestId('host-input')).toBeVisible({ timeout: 10000 });
    return page;
}

async function connectExpectError(page: import('@playwright/test').Page, port: string) {
    await fillInput(page, 'host-input', 'localhost');
    await fillInput(page, 'port-input', port);
    await fillInput(page, 'password-input', 'testpassword123');
    await page.getByTestId('connect-button').click();
    await expect(page.getByTestId('error-message').first()).toBeVisible({ timeout: 25000 });
    // The failed attempt must not leave a phantom connection behind.
    await expect(page.getByTestId('chat-view')).not.toBeVisible();
}

test.describe('Dual-protocol transport selection', () => {
    test('auto-detection picks the API relay on the API port', async ({ browser }) => {
        const page = await freshPage(browser);
        await connectToWeechat(page, '9010');
        await waitForTransport(page, 'api');
        await page.close();
    });

    test('auto-detection falls back to legacy on the legacy port', async ({ browser }) => {
        const page = await freshPage(browser);
        // No protocol override: the handshake probe gets no HTTP answer from
        // the legacy relay, times out, and the legacy path takes over.
        await connectToWeechat(page, '9001');
        await waitForTransport(page, 'legacy', 30000);
        await page.close();
    });

    test('legacy transport receives channel messages', async ({ browser }) => {
        const page = await freshPage(browser);
        await connectLegacyToWeechat(page);
        await waitForBuffer(page, '#glowing-bear');
        await switchToBuffer(page, '#glowing-bear');
        await expect(page.getByTestId('topic-bar')).toBeVisible({ timeout: 5000 });

        const text = `legacy-wire-${Date.now()}`;
        await irc.sendMessage('#glowing-bear', text);
        await expect(page.getByText(text).first()).toBeVisible({ timeout: 20000 });
        await page.close();
    });

    test('legacy transport sends messages and recalls input history', async ({ browser }) => {
        const page = await freshPage(browser);
        await connectLegacyToWeechat(page);
        await waitForBuffer(page, '#glowing-bear');
        await switchToBuffer(page, '#glowing-bear');
        await expect(page.getByTestId('topic-bar')).toBeVisible({ timeout: 5000 });

        const text = `legacy-send-${Date.now()}`;
        const input = page.getByTestId('message-input');
        await input.focus();
        await page.evaluate((t) => {
            const el = document.querySelector('[data-testid="message-input"]') as HTMLTextAreaElement;
            el.value = t;
            el.dispatchEvent(new Event('input', { bubbles: true }));
        }, text);
        await input.press('Enter');

        // The echo comes back over the legacy wire, not the REST event stream.
        await expect(page.getByText(text).first()).toBeVisible({ timeout: 20000 });

        // ArrowUp recalls the sent line from per-buffer input history.
        await input.fill('');
        await input.press('ArrowUp');
        await expect(input).toHaveValue(text, { timeout: 5000 });
        await page.close();
    });

    test('legacy transport completes nicks client-side', async ({ browser }) => {
        const page = await freshPage(browser);
        await connectLegacyToWeechat(page);
        // The completion below completes against the fixture bot's nick, so that nick is arranged
        // here instead of inherited. Measured with the bot absent from the channel — which a spec
        // that plants real `PART` lines does to the shared channel — the legacy nicklist held only
        // `testuser` and `testuser5`, and the completion left the input at the typed prefix.
        await irc.botJoin('#glowing-bear');
        await waitForBuffer(page, '#glowing-bear');
        await switchToBuffer(page, '#glowing-bear');
        await page.getByTestId('nicklist').locator('[data-testid="nick-item"]').filter({ hasText: 'gbb' })
            .first().waitFor({ state: 'visible', timeout: 10000 });

        // The legacy handshake populates wconfig in bulk (the API path has no
        // config endpoint); client-side completion reads nick_completer from it.
        const configKeys = await page.evaluate(() => {
            // +page exposes __wconfig as the store initially and as the plain
            // snapshot object once its effect has run; handle both shapes.
            const w = (window as any).__wconfig;
            if (typeof w?.subscribe === 'function') {
                let value: Record<string, unknown> | undefined;
                const unsub = w.subscribe((v: Record<string, unknown>) => { value = v; });
                unsub();
                return Object.keys(value ?? {}).length;
            }
            return Object.keys(w ?? {}).length;
        });
        expect(configKeys).toBeGreaterThan(0);

        const input = page.getByTestId('message-input');
        await input.focus();
        await page.evaluate(() => {
            const el = document.querySelector('[data-testid="message-input"]') as HTMLTextAreaElement;
            el.value = 'gbb';
            el.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await input.press('Tab');

        await expect(async () => {
            const val = await input.inputValue();
            expect(val).toMatch(/^gbbot2?:/);
        }).toPass({ timeout: 8000 });
        await page.close();
    });

    test('api override fails cleanly against the legacy relay', async ({ browser }) => {
        const page = await freshPage(browser);
        await setSettings(page, { protocol: 'api' });
        await connectExpectError(page, '9001');
        await page.close();
    });

    test('legacy override fails cleanly against the API relay', async ({ browser }) => {
        const page = await freshPage(browser);
        await setSettings(page, { protocol: 'legacy' });
        await connectExpectError(page, '9010');
        await page.close();
    });

    // The trap the reporter hit: a pin is set in Settings, the connection fails,
    // and the only screen left is the connection form — which has no protocol
    // control, because the settings modal belongs to the chat shell this attempt
    // never produced. Before, the way out was editing localStorage by hand.
    // These two specs are the way out, each against the real relay the pin got
    // wrong, and each finishing on a working connection rather than on a message.
    test('a pinned API failure offers the way back and recovers onto legacy', async ({ browser }) => {
        const page = await freshPage(browser);
        await setSettings(page, { protocol: 'api' });
        await connectExpectError(page, '9001');

        await expect(page.getByTestId('protocol-recovery-auto')).toBeVisible();
        await expect(page.getByTestId('protocol-recovery-other')).toBeVisible();
        // Explained once. The generic "unable to reach" block is the same failure
        // read less honestly, and it would sit on top of this one.
        await expect(page.locator('[data-error-type="server-unreachable"]')).toHaveCount(0);

        await page.getByTestId('protocol-recovery-auto').click();
        await page.getByTestId('chat-view').waitFor({ state: 'visible', timeout: 60_000 });
        await waitForTransport(page, 'legacy');
        // The button says "switch", and it means it: this is the setting the next
        // page load will use, not a one-off override for this attempt.
        const stored = await page.evaluate(
            () => JSON.parse(localStorage.getItem('gb-settings') ?? '{}').protocol);
        expect(stored).toBe('auto');
        await page.close();
    });

    test('a pinned legacy failure offers the other relay and recovers onto the API', async ({ browser }) => {
        const page = await freshPage(browser);
        await setSettings(page, { protocol: 'legacy' });
        await connectExpectError(page, '9010');

        // The other-relay button, not Auto: the reporter's own case is an address
        // that speaks the other protocol, and that is the one thing this screen can
        // actually fix.
        await page.getByTestId('protocol-recovery-other').click();
        await page.getByTestId('chat-view').waitFor({ state: 'visible', timeout: 60_000 });
        await waitForTransport(page, 'api');
        const stored = await page.evaluate(
            () => JSON.parse(localStorage.getItem('gb-settings') ?? '{}').protocol);
        expect(stored).toBe('api');
        await page.close();
    });

    test('legacy transport survives a dropped socket and reconnects on legacy', async ({ browser }) => {
        test.setTimeout(120_000); // 3s probe + immediate retry + reconnect + wire check
        const page = await freshPage(browser);
        await connectToWeechat(page, '9001'); // auto → legacy
        // Set autoconnect after the form submitted its own settings — the
        // connect form writes the full settings object on submit.
        await setSettings(page, { autoconnect: true });
        await waitForTransport(page, 'legacy', 30000);
        await waitForBuffer(page, '#glowing-bear');
        await switchToBuffer(page, '#glowing-bear');

        // Simulate a dropped wire: close the live legacy socket with a
        // non-normal code so the auto-reconnect path engages. The first
        // The first retry is immediate, so the wait windows below must exceed
        // the handshake, not a backoff step.
        await page.evaluate(() => {
            const ws = (window as any).__getWs?.();
            if (ws) ws.close(3000, 'test drop');
        });

        // The profile cache must reconnect on the same transport without
        // re-probing, and the legacy wire must work again afterwards.
        await waitForTransport(page, 'legacy', 60000);
        const text = `legacy-reconnect-${Date.now()}`;
        await irc.sendMessage('#glowing-bear', text);
        await expect(page.getByText(text).first()).toBeVisible({ timeout: 25000 });
        await page.close();
    });

    test('api transport survives a dropped socket and reconnects on api', async ({ browser }) => {
        test.setTimeout(120_000); // immediate API retry + reconnect + wire check
        const page = await freshPage(browser);
        await connectToWeechat(page, '9010'); // auto → api
        await setSettings(page, { autoconnect: true });
        await waitForTransport(page, 'api', 30000);
        await waitForBuffer(page, '#glowing-bear');
        await switchToBuffer(page, '#glowing-bear');

        // The API analogue of the legacy drop above: close the live API socket
        // with a non-normal code so the auto-reconnect path engages. API backoff
        // The first retry is immediate, so the windows below must exceed the
        // handshake, not a backoff step.
        await page.evaluate(() => {
            const socket = (window as any).__getSession?.()?.getSocket?.();
            if (socket) socket.close(3000, 'test drop');
        });

        // waitForTransport only reports 'api' when a live ApiSession exists, so
        // this poll cannot pass until a NEW session is up — and it cannot pass on
        // a legacy fallback. The wire check then proves the recovered session
        // really carries traffic, not just a socket object.
        await waitForTransport(page, 'api', 60000);
        const text = `api-reconnect-${Date.now()}`;
        await irc.sendMessage('#glowing-bear', text);
        await expect(page.getByText(text).first()).toBeVisible({ timeout: 25000 });
        await page.close();
    });

    test('settings footer shows WeeChat + Relay API versions on the API transport', async ({ browser }) => {
        const page = await freshPage(browser);
        await connectToWeechat(page, '9010');
        await waitForTransport(page, 'api');
        await openSettings(page);
        const versionLine = page.locator('.settings-version');
        await expect(versionLine).toContainText(`WeeChat ${gbWeechatVersion()}`);
        // The Relay API version must be a real version number, not just a label.
        await expect(versionLine).toHaveText(/Relay API \d+\.\d+\.\d+/);
        await page.close();
    });

    test('settings footer shows WeeChat version on the legacy transport', async ({ browser }) => {
        const page = await freshPage(browser);
        await connectLegacyToWeechat(page);
        await openSettings(page);
        const versionLine = page.locator('.settings-version');
        await expect(versionLine).toContainText(`WeeChat ${gbWeechatVersion()}`);
        await expect(versionLine).toContainText('legacy WebSocket');
        await page.close();
    });

    test('explicit disconnect clears the transport profile for re-detection', async ({ browser }) => {
        const page = await freshPage(browser);
        await connectToWeechat(page, '9010'); // auto → api
        await waitForTransport(page, 'api');
        await disconnect(page);
        // Same host, legacy port: the cleared profile must re-detect and fall
        // back to legacy instead of reusing the cached API choice.
        await connectToWeechat(page, '9001');
        await waitForTransport(page, 'legacy', 30000);
        await page.close();
    });

    test('switching transport does not leave the other transport armed', async ({ browser }) => {
        // "Exactly one transport is active per connection" is a stated rule, and
        // connect() was the hole in it: it never touched the transport it was not
        // selecting. Measured before the fix — legacy session on 9001, socket
        // dropped (arming an immediate retry), Edit connection, connect to a different
        // address over the API transport, clean session — and 34 s later BOTH
        // __getWs() and __getSession() were live. The legacy timer had fired and
        // opened a socket to the old relay beside the new session. Nothing on
        // screen reported it.
        const page = await freshPage(browser);
        await connectLegacyToWeechat(page);
        await waitForTransport(page, 'legacy', 30000);
        // After connecting: the Connect button writes autoconnect itself.
        await setSettings(page, { autoconnect: true });

        // Hold the relay down: the first retry is immediate, so without this it
        // would reconnect before a retry could be armed and switched away from.
        await failWebSocketAttempts(page);

        await page.evaluate(() => {
            const socket = (window as any).__getWs?.();
            if (socket) socket.close(3000, 'test drop');
        });
        await expect(page.getByTestId('connection-banner')).toBeVisible({ timeout: 10000 });
        // Capture the deadline the armed attempt is holding, before the switch
        // clears it. The test then waits for THAT moment to pass rather than for
        // an arbitrary duration: the stale attempt must have had its chance. The
        // first retry is immediate, so the armed wait is the second ladder step;
        // poll for it rather than racing the timer that fires it.
        let armedUntil: number | undefined;
        await expect.poll(async () => {
            armedUntil = await page.evaluate(() => (window as any).__connectionState.nextReconnectAt);
            return armedUntil;
        }, { timeout: 10000 }).toBeTruthy();
        expect(armedUntil, 'the legacy retry should be scheduled before the switch').toBeTruthy();

        await restoreWebSocket(page);
        await page.getByTestId('connection-banner-edit').click();
        await setSettings(page, { protocol: 'api' });
        await fillInput(page, 'host-input', '127.0.0.1');
        await fillInput(page, 'port-input', '9010');
        await fillInput(page, 'password-input', 'testpassword123');
        await page.getByTestId('connect-button').click();
        await expect(page.getByTestId('chat-view')).toBeVisible({ timeout: 45000 });
        await waitForTransport(page, 'api', 30000);

        await expect.poll(async () => page.evaluate(() => !!(window as any).__getSession?.())).toBe(true);

        await page.waitForFunction(
            (until) => Date.now() > until + 3000,
            armedUntil as number,
            { timeout: 90000 },
        );

        // The armed attempt is now well past its deadline. A legacy socket must
        // not exist: the API session is live, and the legacy relay is still up on
        // 9001, so an un-quiesced timer would have reconnected to it successfully.
        await expect.poll(async () => {
            const state = await page.evaluate(() => ({
                ws: !!(window as any).__getWs?.(),
                session: !!(window as any).__getSession?.(),
            }));
            return state.session && !state.ws ? 'api-only' : state.ws && state.session ? 'both-live' : 'neither';
        }, { timeout: 5000, intervals: [500] }).toBe('api-only');
        await page.close();
    });

    test('explicit Leave on the legacy transport leaves WeeChat running', async ({ browser }) => {
        // The legacy transport used to send a quit frame on disconnect, mirroring
        // upstream Angular Glowing Bear. Leave must close the socket and nothing
        // more — /quit stays a composer action. On gbtest's WeeChat 4.10.1 the
        // frame was inert (the relay logged a plain client disconnect and stayed
        // up), so this spec passes either way against that fixture; it is the
        // guard for the principle, not proof of a past outage.
        const page = await freshPage(browser);
        await connectLegacyToWeechat(page);
        await waitForTransport(page, 'legacy', 30000);
        await disconnect(page);

        // Same relay, immediately afterwards: if Leave had quit WeeChat, nothing
        // would answer and this would time out.
        await connectLegacyToWeechat(page);
        await waitForTransport(page, 'legacy', 30000);
        await page.close();
    });

});
