import { test, expect } from '@playwright/test';
import { createConnectedPage } from '../fixtures/auth';
import { switchToBuffer } from '../helpers/buffers';
import { irc } from '../helpers/irc-control';
import { setupEffectOrphanFilter } from '../helpers/pageerror';
import { closeSettings, openSettings } from '../helpers/settings';
import { closeSpecChatChannel, openSpecChatChannel } from '../helpers/spec-chat-channel';
import { absorbAllUnread, readUnreadBadge, waitForUnreadAtLeast } from '../helpers/waits';

/**
 * What the number in front of the page title counts.
 *
 * By default it is every unread line plus the notifications. With "Count unread
 * messages in the page title" off it is the highlights and private messages
 * alone, which is what the AngularJS client showed: a tab that says `(2)` then
 * means two lines ask for attention, not two lines of channel talk.
 *
 * The spec owns its channel and reads every buffer before it starts, so each
 * number below is caused by a line the spec sent.
 */

/** Kept on screen so the lines sent to the spec's channel stay unread. */
const VIEW = 'gbtest';

let page: import('@playwright/test').Page;
let channel: string;

test.describe.configure({ mode: 'serial' });

/** Flip the title setting through its checkbox in Settings. */
async function setTitleCountsUnread(on: boolean) {
    await openSettings(page);
    const checkbox = page.getByTestId('title-counts-unread-checkbox');
    if (on) await checkbox.check();
    else await checkbox.uncheck();
    await closeSettings(page);
}

test.beforeAll(async ({ browser }) => {
    page = await createConnectedPage(browser);
    setupEffectOrphanFilter(page);
    channel = await openSpecChatChannel(page, 'title');
    // The join delivers lines of its own. Read them, then read whatever else the
    // shared session holds, and leave the channel off screen.
    await switchToBuffer(page, channel);
    await absorbAllUnread(page);
    await switchToBuffer(page, VIEW);
    await expect.poll(() => page.title()).not.toMatch(/^\(\d+\)/);
});

test.afterAll(async () => {
    closeSpecChatChannel(channel);
    await page.close();
});

test('by default a plain unread line is counted in the title', async () => {
    await irc.sendMessage(channel, 'a plain line');
    await waitForUnreadAtLeast(page, channel, 1);
    await expect.poll(() => page.title()).toMatch(/^\(1\) /);
});

test('with the setting off a plain unread line leaves the title alone', async () => {
    await setTitleCountsUnread(false);
    await expect.poll(() => page.title()).not.toMatch(/^\(\d+\)/);
    // The line is still unread, and the sidebar still says so.
    expect(await readUnreadBadge(page, channel)).toBe(1);
});

test('with the setting off a highlight is counted', async () => {
    await irc.sendMessage(channel, 'testuser: this one asks for attention');
    await expect.poll(() => page.title(), { timeout: 15000 }).toMatch(/^\(1\) /);
});

test('turning the setting back on counts both lines', async () => {
    await setTitleCountsUnread(true);
    await expect.poll(() => page.title()).toMatch(/^\(2\) /);
});
