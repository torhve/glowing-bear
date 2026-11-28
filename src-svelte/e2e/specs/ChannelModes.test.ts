// Channel modes: badge in the topic bar, line in the topic modal.
//
// The modes are arranged by this spec on a channel it owns (the fixture sends
// no modes by default, so a spec asserting "no badge" before setting them is
// proving the arrangement, not the app). Setting and clearing go through the
// fixture's control port, which stores the modes and broadcasts a MODE line —
// exactly what a real server does — so the app's view changes by receiving
// relay traffic, not by any test-only path.
import { test, expect } from '@playwright/test';
import { createConnectedPage } from '../fixtures/auth';
import { clearSettingsBeforeLoad, connectLegacyToWeechat, reconnect, waitForAppReady } from '../helpers/connection';
import { switchToBuffer, waitForBuffer } from '../helpers/buffers';
import { irc } from '../helpers/irc-control';
import { relayInputOnBuffer } from '../helpers/relay-admin';
import { closeSpecChatChannel, openSpecChatChannel } from '../helpers/spec-chat-channel';

import { setupEffectOrphanFilter } from '../helpers/pageerror';

let page: import('@playwright/test').Page;
let channelName = '';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
    page = await createConnectedPage(browser);
    setupEffectOrphanFilter(page);
    channelName = await openSpecChatChannel(page, 'modes');
    await switchToBuffer(page, channelName);
});

test.afterAll(async () => {
    closeSpecChatChannel(channelName);
    await page.close();
});

test('no badge and no modal line before the server announces modes', async () => {
    // The channel was created by this spec and the fixture never sends modes
    // on join unless the channel has them, so the clean baseline is: nothing.
    await expect(page.getByTestId('topic-bar-modes')).toHaveCount(0);
    await page.getByTestId('topic-bar').first().click();
    await expect(page.getByTestId('topic-modal')).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('topic-modal-modes')).toHaveCount(0);
    await page.getByTestId('topic-modal-close').click();
    await expect(page.getByTestId('topic-modal')).not.toBeVisible({ timeout: 5000 });
});

test('badge appears and the modal shows the raw string after MODE', async () => {
    // A single mode letter: WeeChat stores modes in its own canonical order —
    // a live probe sent `MODE #glowing-bear +nt` and the API reported the
    // buffer's modes as `+tn`. The app shows the string as reported, so the
    // spec arranges a letter that survives the ordering unchanged.
    await irc.setChannelModes(channelName, '+m');
    await expect(page.getByTestId('topic-bar-modes')).toHaveText('+m', { timeout: 10000 });

    await page.getByTestId('topic-bar').first().click();
    await expect(page.getByTestId('topic-modal')).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('topic-modal-modes')).toContainText('+m');
    await page.getByTestId('topic-modal-close').click();
    await expect(page.getByTestId('topic-modal')).not.toBeVisible({ timeout: 5000 });
});

test('badge and modal line disappear when the modes are cleared', async () => {
    await irc.setChannelModes(channelName, '-m');
    await expect(page.getByTestId('topic-bar-modes')).toHaveCount(0, { timeout: 10000 });

    await page.getByTestId('topic-bar').first().click();
    await expect(page.getByTestId('topic-modal')).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('topic-modal-modes')).toHaveCount(0);
    await page.getByTestId('topic-modal-close').click();
    await expect(page.getByTestId('topic-modal')).not.toBeVisible({ timeout: 5000 });
});

test('a channel that already has modes delivers them on a later join', async () => {
    // Arrange modes while the spec's user is out of the channel, then rejoin:
    // the fixture answers the join with 324 after NAMES, which is how a real
    // server reports a channel's modes, and it is the only path that seeds a
    // fresh buffer — the previous tests only proved the live MODE update.
    await relayInputOnBuffer(`irc.gbtest.${channelName}`, '/part');
    await expect(page.getByTestId('topic-bar-modes')).toHaveCount(0, { timeout: 10000 });

    await irc.setChannelModes(channelName, '+t');
    await relayInputOnBuffer('irc.gbtest.#glowing-bear', `/join ${channelName}`);
    await waitForBuffer(page, channelName, 20000);
    await switchToBuffer(page, channelName);

    await expect(page.getByTestId('topic-bar-modes')).toHaveText('+t', { timeout: 10000 });
});

test('modes keep their full text when the topic fills the bar', async () => {
    // The topic text is the only control in the bar that gives up room. A
    // shrinkable modes control shares the squeeze and gets ellipsized instead.
    await irc.setChannelModes(channelName, '+CRcnt');
    await irc.setTopic(channelName, 'A topic long enough to press every control in the topic bar for the width it has and force one of them to truncate, which must be the topic itself.');
    await expect(page.locator('.topic-text').first()).toContainText('press every control', { timeout: 10000 });

    const measured = await page.getByTestId('topic-bar-modes').evaluate((el) => {
        const topic = document.querySelector('.topic-text');
        return {
            text: el.textContent,
            modesClipped: el.scrollWidth - el.clientWidth,
            topicClipped: topic ? (topic as HTMLElement).scrollWidth - (topic as HTMLElement).clientWidth : -1,
        };
    });
    // A positive number means the element is narrower than its own text.
    expect(measured, `modes "${measured.text}" clipped by ${measured.modesClipped}px while the topic clipped ${measured.topicClipped}px`)
        .toMatchObject({ modesClipped: 0 });
    expect(measured.topicClipped, 'the topic must be the control that truncates')
        .toBeGreaterThan(0);
});

// The same feature over the legacy transport. The modes are still arranged
// with the fixture's control command — modes live on the mock IRC server, and
// WeeChat publishes them to whichever relay the app connected to. What this
// The same feature over the legacy transport, where the protocol's limits are
// the contract (measured live and from the v4.10.4 relay source): the
// connection-time `buffer_info` hdata is the ONLY path that carries modes —
// the `_buffer_opened` blob does not include a `modes` key and the relay never
// forwards `buffer_modes_changed`. So the badge must appear for modes known at
// connect, must stay hidden for a channel joined mid-session even though
// WeeChat knows its modes, and must appear for that channel after a
// reconnect, when `buffer_info` runs again.
test.describe('modes over the legacy transport', () => {
    let legacyPage: import('@playwright/test').Page;
    let legacyChannel = '';

    test.beforeAll(async ({ browser }) => {
        // Arrange modes on the autojoined channel BEFORE connecting, so the
        // modes are already on the WeeChat buffer when buffer_info runs.
        await irc.setChannelModes('#glowing-bear', '+t');
        legacyPage = await browser.newPage();
        setupEffectOrphanFilter(legacyPage);
        await clearSettingsBeforeLoad(legacyPage);
        await legacyPage.goto('http://localhost:8001/');
        await waitForAppReady(legacyPage);
        await connectLegacyToWeechat(legacyPage);
    });

    test.afterAll(async () => {
        // Leave the shared channel's modes as the fixture left them.
        await irc.setChannelModes('#glowing-bear', '-t');
        closeSpecChatChannel(legacyChannel);
        await legacyPage.close();
    });

    test('modes known at connect render, a join mid-session shows none', async () => {
        await switchToBuffer(legacyPage, '#glowing-bear');
        await expect(legacyPage.getByTestId('topic-bar-modes')).toHaveText('+t');

        await legacyPage.getByTestId('topic-bar').first().click();
        await expect(legacyPage.getByTestId('topic-modal')).toBeVisible({ timeout: 5000 });
        await expect(legacyPage.getByTestId('topic-modal-modes')).toContainText('+t');
        await legacyPage.getByTestId('topic-modal-close').click();
        await expect(legacyPage.getByTestId('topic-modal')).not.toBeVisible({ timeout: 5000 });

        // A channel that already has modes, joined after connect: WeeChat
        // stores them (324), but no legacy message carries them, so the app
        // must render nothing rather than guess.
        legacyChannel = await openSpecChatChannel(legacyPage, 'modeslg');
        await irc.setChannelModes(legacyChannel, '+m');
        await switchToBuffer(legacyPage, legacyChannel);
        await expect(legacyPage.getByTestId('topic-bar-modes')).toHaveCount(0);
    });

    test('reconnect re-reads modes through buffer_info', async () => {
        await reconnect(legacyPage, { port: '9001', extraSettings: { protocol: 'legacy' } });
        await waitForBuffer(legacyPage, legacyChannel, 20000);
        await switchToBuffer(legacyPage, legacyChannel);
        await expect(legacyPage.getByTestId('topic-bar-modes')).toHaveText('+m', { timeout: 10000 });
    });

    test('clearing modes then reconnecting clears a stale badge', async () => {
        // The previous test left "+m" on screen and WeeChat holding it. The
        // relay never delivers a legacy modes update, so the badge IS stale
        // until the next buffer_info read: clearing on the server then
        // reconnecting must replace "+m" with the reported empty string.
        await irc.setChannelModes(legacyChannel, '-m');
        await expect(legacyPage.getByTestId('topic-bar-modes')).toHaveText('+m');
        await reconnect(legacyPage, { port: '9001', extraSettings: { protocol: 'legacy' } });
        await waitForBuffer(legacyPage, legacyChannel, 20000);
        await switchToBuffer(legacyPage, legacyChannel);
        await expect(legacyPage.getByTestId('topic-bar-modes')).toHaveCount(0);
    });
});
