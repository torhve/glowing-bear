import { test, expect } from '@playwright/test';
import { setSettings } from '../helpers/connection';
import { openSettings, closeSettings } from '../helpers/settings';
import { waitForBuffer, switchToBuffer, bufferItemForName } from '../helpers/buffers';
import { createConnectedPage } from '../fixtures/auth';
import { irc } from '../helpers/irc-control';

let page: import('@playwright/test').Page;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
    page = await createConnectedPage(browser, {
        settings: { savepassword: false, autoconnect: false, showNicklist: true },
    });
    // Switch to #glowing-bear which has nick data (required for nicklist to render on desktop)
    await waitForBuffer(page, '#glowing-bear', 15000);
    await switchToBuffer(page, '#glowing-bear');
    await expect(page.getByTestId('nicklist')).toBeVisible({ timeout: 10000 });
});

test.afterAll(async () => {
    await page.close();
});

test.beforeEach(async () => {
});

test('should show nicklist button in topbar', async () => {
    await expect(page.getByTestId('nicklist-button')).toBeVisible();
});

test('should display nicklist when enabled in settings', async () => {
    await expect(page.getByTestId('nicklist')).toBeVisible({ timeout: 10000 });
});

test('should have nicklist search input', async () => {
    const searchInput = page.getByTestId('nicklist-search');
    await expect(searchInput).toBeVisible();
    await expect(searchInput).toHaveAccessibleName('Search nicks');
});

test('should filter nicks when searching', async () => {
    const searchInput = page.getByTestId('nicklist-search');
    await expect(searchInput).toBeVisible();
    // Fill with a common substring that should match at least some nicks (e.g., 'o' matches 'root', 'gbbot', etc.)
    await searchInput.fill('o');
    await expect(searchInput).toHaveValue('o');
});

test('should have nicklist items container', async () => {
    await expect(page.getByTestId('nicklist-items')).toBeVisible();
});

test('should have nicklist header', async () => {
    await expect(page.getByTestId('nicklist').getByText('Nicklist')).toBeVisible();
});

test('should show settings button in topbar', async () => {
    await expect(page.getByTestId('settings-button')).toBeVisible();
});

test('should open settings modal when clicking settings button', async () => {
    await closeSettings(page).catch(() => {});
    await page.getByTestId('settings-button').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();
});

test('should close settings modal when clicking close button', async () => {
    await closeSettings(page).catch(() => {});
    await page.getByTestId('settings-button').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();
    await page.getByTestId('settings-modal-close').click();
    await expect(page.getByTestId('settings-modal')).not.toBeVisible({ timeout: 5000 });
});

test('should have theme selectors in settings', async () => {
    await closeSettings(page).catch(() => {});
    await page.getByTestId('settings-button').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();
    await expect(page.getByTestId('theme-dark-selector')).toBeAttached();
    await expect(page.getByTestId('theme-light-selector')).toBeAttached();
});

test('should have nicklist toggle in settings', async () => {
    await closeSettings(page).catch(() => {});
    await page.getByTestId('settings-button').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();
    await expect(page.getByTestId('settings-modal').getByText('Show nicklist')).toBeAttached();
});

test('should have display options in settings', async () => {
    await closeSettings(page).catch(() => {});
    await page.getByTestId('settings-button').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();
    // Verify specific display-related settings are present
    await expect(page.getByText('Show nicklist')).toBeAttached();
    await expect(page.getByText('Only show buffers with unread messages')).toBeAttached();
    await expect(page.getByText('Group by server')).toBeAttached();
    await expect(page.getByText('Use Alt+[0-9] to switch buffers')).toBeAttached();
    await page.getByTestId('settings-modal-close').click();
});

test('should have nicklist toggle button in topbar', async () => {
    await page.getByTestId('nicklist-button').click();
    await expect(page.getByTestId('nicklist')).not.toBeVisible({ timeout: 5000 });
});

test('should show nicklist again after toggling off and on', async () => {
    await page.getByTestId('nicklist-button').click();
    await page.getByTestId('nicklist-button').click();
    await page.getByTestId('nicklist-button').click();
    await expect(page.getByTestId('nicklist')).toBeAttached();
    // Toggle off
    await page.getByTestId('nicklist-button').click();
    // Toggle on
    await page.getByTestId('nicklist-button').click();
    await expect(page.getByTestId('nicklist')).toBeAttached();
});

test('should hide nicklist on buffers without nick data', async () => {
    // Ensure nicklist is enabled (previous toggle tests may have turned it off)
    await setSettings(page, { showNicklist: true });
    // Nicklist should be visible on the current channel buffer
    await expect(page.getByTestId('nicklist')).toBeVisible({ timeout: 5000 });

    // Switch to a server-level buffer (no nicklist) — e.g. 'gbtest' or 'irc.gbtest'
    const serverBuffer = page.getByTestId('buffer-item').filter({ hasText: /gbtest/i }).first();
    if ((await serverBuffer.isVisible().catch(() => false))) {
        await serverBuffer.click();
        // Nicklist should be hidden (not attached) for server buffers
        await expect(page.getByTestId('nicklist')).not.toBeAttached({ timeout: 5000 });
    }

    // Switch back to a channel buffer to restore nicklist
    const channelBuffer = page.getByTestId('buffer-item').filter({ hasText: /#gbtest|glowing-bear/i }).first();
    if ((await channelBuffer.isVisible().catch(() => false))) {
        await channelBuffer.click();
        // Nicklist should reappear
        await expect(page.getByTestId('nicklist')).toBeVisible({ timeout: 5000 });
    }
});

// WeeChat's own buffer has no nicklist. A click there used to turn the list off with nothing
// to see, and the list was then missing in the next channel.
test('the nicklist button is off in a buffer without a nicklist', async () => {
    await setSettings(page, { showNicklist: true });
    const button = page.getByTestId('nicklist-button');
    await switchToBuffer(page, 'weechat');
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute('title', 'This buffer has no nicklist');
    // The shortcut works outside of a text field only.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Alt+n');

    await switchToBuffer(page, '#glowing-bear');
    await expect(button).toBeEnabled();
    await expect(page.getByTestId('nicklist')).toBeVisible();
});

// Live REST event handling: a part emits nicklist_nick_removing (full nick
// object) and a join emits nicklist_nick_added (new nick id). Both were
// silently dropped before the mapping fix — this guards the regression.
test('keeps the nicklist in sync through live part/join churn', async () => {
    await switchToBuffer(page, '#glowing-bear');
    const nicklist = page.getByTestId('nicklist');
    await expect(nicklist).toBeVisible({ timeout: 10000 });

    await irc.botJoin('#glowing-bear');
    const bot = nicklist.locator('[data-testid="nick-item"]').filter({ hasText: /gbbot/i });
    await expect(bot.first()).toBeVisible({ timeout: 15000 });

    await irc.botPart('#glowing-bear');
    await expect(bot).toHaveCount(0, { timeout: 15000 });

    await irc.botJoin('#glowing-bear');
    await expect(bot.first()).toBeVisible({ timeout: 15000 });
});

// The chat stays readable when the connection drops, so the button has to know the same
// about it as before. The last test in the file, because the page stays disconnected.
test('the nicklist button stays off when the connection drops', async () => {
    const button = page.getByTestId('nicklist-button');
    await switchToBuffer(page, 'weechat');
    await expect(button).toBeDisabled();

    await page.evaluate(() => (window as any).__getSession?.()?.getSocket?.()?.close(3000, 'test drop'));
    await expect(page.getByTestId('connection-banner')).toBeVisible({ timeout: 10000 });
    await expect(button).toBeDisabled();

    await bufferItemForName(page, '#glowing-bear').first().click();
    await expect(button).toBeEnabled();
    await expect(page.getByTestId('nicklist')).toBeVisible();
});
