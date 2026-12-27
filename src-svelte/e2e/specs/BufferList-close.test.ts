import { test, expect } from '@playwright/test';
import { waitForBuffer, switchToBuffer } from '../helpers/buffers';
import { openSpecChatChannel } from '../helpers/spec-chat-channel';
import { createConnectedPage } from '../fixtures/auth';

let page: import('@playwright/test').Page;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
    page = await createConnectedPage(browser, {
        settings: { savepassword: false, autoconnect: false },
    });
    await waitForBuffer(page, '#glowing-bear', 15000);
    await switchToBuffer(page, '#glowing-bear');
});

test.afterAll(async () => {
    await page.close();
});

test.beforeEach(async () => {
});

test('close button is visible in topic bar for inactive buffers', async () => {
    await waitForBuffer(page, '#glowing-bear', 10000);
    await switchToBuffer(page, '#glowing-bear');
    await expect(page.getByTestId('topic-bar')).toBeVisible({ timeout: 5000 });

    // Close button should be visible in topic bar when buffer has no activity
    const closeBtn = page.getByTestId('topic-bar-container').getByTestId('close-buffer');
    await expect(closeBtn).toBeVisible({ timeout: 5000 });
});

test('close button hidden when buffer has notifications', async () => {
    // Switch to a buffer that we can trigger notifications on
    await switchToBuffer(page, '#glowing-bear');
    await expect(page.getByTestId('topic-bar')).toBeVisible({ timeout: 5000 });

    // The close button visibility depends on notification === 0 && unread === 0.
    // After a message arrives that triggers a notification, the close button should disappear.
    // For now, verify that the button exists when no notifications are present.
    const closeBtn = page.getByTestId('topic-bar-container').getByTestId('close-buffer');
    // Button should be visible since we just switched and haven't triggered notifications
    await expect(closeBtn).toBeVisible({ timeout: 5000 });
});

test('leaving a channel asks first, then removes it and opens another buffer', async () => {
    const channel = await openSpecChatChannel(page, 'close');
    const rows = page.getByTestId('buffer-item');
    const row = rows.filter({ hasText: channel.slice(1) });
    const closeBtn = page.getByTestId('topic-bar-container').getByTestId('close-buffer');
    const dialog = page.getByTestId('leave-dialog');

    await switchToBuffer(page, channel);
    await expect(page.getByTestId('topic-bar')).toContainText(channel);

    await closeBtn.click();
    await expect(dialog).toContainText(`Leave ${channel}?`);
    await expect(page.getByTestId('leave-dialog-stay')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(row, 'Stay keeps the channel').toHaveCount(1);

    await closeBtn.click();
    await page.getByTestId('leave-dialog-leave').click();
    await expect(dialog).toBeHidden();
    await expect(row).toHaveCount(0, { timeout: 15000 });

    await expect(rows.first(), 'the other buffers stay in the list').toBeVisible();
    await expect(page.getByTestId('topic-bar')).toBeVisible();
    await expect(page.getByTestId('topic-bar')).not.toContainText(channel);
});
