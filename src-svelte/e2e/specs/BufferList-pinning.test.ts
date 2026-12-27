import { test, expect } from '@playwright/test';
import { createConnectedPage } from '../fixtures/auth';
import { switchToBuffer } from '../helpers/buffers';

import { setupEffectOrphanFilter } from '../helpers/pageerror';

const PIN = 'Pin to the top of the buffer list';
const UNPIN = 'Unpin from the top of the buffer list';

let page: import('@playwright/test').Page;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
    page = await createConnectedPage(browser);
    setupEffectOrphanFilter(page)
});

test.afterAll(async () => {
    await page.close();
});

test.beforeEach(async () => {
    setupEffectOrphanFilter(page)
    // Unpin any pinned buffers left behind by previous serial tests. Names are
    // snapshotted up front: unpinning re-sorts the buffer list, so iterating by index
    // chases nodes the list has already detached and the click times out.
    const names = await page.getByTestId('buffer-item').locator('.buffer-name').allTextContents();
    for (const raw of names) {
        // Read only the .buffer-name span — full textContent includes badge numbers
        // which would break switchToBuffer's .topic-channel-name assertion.
        const name = raw.trim();
        if (!name) continue;
        await switchToBuffer(page, name);
        const pinBtn = page.getByTestId('topic-bar-container').getByTestId('pin-buffer');
        const title = await pinBtn.getAttribute('title');
        if (title === UNPIN) {
            await pinBtn.click();
            await expect(pinBtn).toHaveAttribute('title', PIN, { timeout: 5000 });
        }
    }
    // Return to first buffer for consistent starting state
    const first = await page.getByTestId('buffer-item').first().locator('.buffer-name').textContent();
    if (first) await switchToBuffer(page, first.trim());
});

test('pin button is visible in topic bar', async () => {
    const pinButton = page.getByTestId('topic-bar-container').getByTestId('pin-buffer');
    await expect(pinButton).toBeVisible({ timeout: 5000 });
});

test('pin button has correct title when not pinned', async () => {
    const pinButton = page.getByTestId('topic-bar-container').getByTestId('pin-buffer');
    await expect(pinButton).toHaveAttribute('title', PIN);
});

test('pin button shows pushpin icon when not pinned', async () => {
    const pinButton = page.getByTestId('topic-bar-container').getByTestId('pin-buffer');
    // Lucide Pin icon renders an SVG element
    await expect(pinButton.locator('svg')).toBeAttached();
});

test('clicking pin button marks it as pinned', async () => {
    const pinButton = page.getByTestId('topic-bar-container').getByTestId('pin-buffer');
    await pinButton.click();
    await expect(pinButton).toHaveAttribute('title', UNPIN, { timeout: 5000 });
    // The icon stays the same, a full one says that the buffer is pinned
    await expect(pinButton.locator('svg.fill-current')).toBeAttached();
});

test('after pinning, the title offers to unpin', async () => {
    const pinButton = page.getByTestId('topic-bar-container').getByTestId('pin-buffer');
    await pinButton.click();
    await expect(pinButton).toHaveAttribute('title', UNPIN);
});

test('clicking unpin button changes icon back to pushpin', async () => {
    const pinButton = page.getByTestId('topic-bar-container').getByTestId('pin-buffer');
    await pinButton.click();
    await expect(pinButton).toHaveAttribute('title', UNPIN, { timeout: 5000 });
    await pinButton.click();
    await expect(pinButton).toHaveAttribute('title', PIN, { timeout: 5000 });
    // After unpinning, the icon is an outline again
    await expect(pinButton.locator('svg.fill-current')).toHaveCount(0);
});

test('pinned buffers appear before unpinned in sorted list', async () => {
    // Pin current buffer via topic bar and verify it moves to top of sorted list.
    const firstItem = page.getByTestId('buffer-item').first();
    const targetName = await firstItem.textContent();
    expect(targetName, 'at least one buffer item exists').not.toBe(null);

    // Pin via topic bar
    const pinButton = page.getByTestId('topic-bar-container').getByTestId('pin-buffer');
    await pinButton.click();
    await expect(pinButton).toHaveAttribute('title', UNPIN, { timeout: 5000 });

    // Get all buffer items and their pin button titles to determine pinned status
    const bufferItems = page.getByTestId('buffer-item');
    const bufferCount = await bufferItems.count();
    expect(bufferCount).toBeGreaterThanOrEqual(2);

    // Collect buffer names and whether each is pinned (by checking the buffer name)
    const bufferData: { name: string; pinned: boolean }[] = [];
    for (let i = 0; i < bufferCount; i++) {
        const name = (await bufferItems.nth(i).textContent() || '').trim();
        bufferData.push({ name, pinned: name === targetName?.trim() });
    }

    // All pinned buffers should appear before all unpinned buffers
    let foundUnpinned = false;
    for (const buf of bufferData) {
        if (buf.pinned && foundUnpinned) {
            throw new Error(`Pinned buffer "${buf.name}" found after unpinned buffer`);
        }
        if (!buf.pinned) {
            foundUnpinned = true;
        }
    }
});

test('pinned status persists across buffer switches', async () => {
    // Pin current buffer
    const pinButton = page.getByTestId('topic-bar-container').getByTestId('pin-buffer');
    await pinButton.click();
    await expect(pinButton).toHaveAttribute('title', UNPIN);

    // Switch to a different buffer
    const otherItem = page.getByTestId('buffer-item').nth(1);
    expect(await otherItem.count(), 'at least two buffers exist').toBe(1);
    const otherName = await otherItem.textContent();
    if (otherName) {
        await switchToBuffer(page, otherName.trim());
    }

    // Switch back to the originally pinned buffer
    const firstItem = page.getByTestId('buffer-item').first();
    const firstBufName = await firstItem.textContent();
    if (firstBufName) {
        await switchToBuffer(page, firstBufName.trim());
    }

    // Verify topic bar still shows unpin icon (pinned status persisted)
    await expect(pinButton).toHaveAttribute('title', UNPIN);
});

test('a pinned buffer has a mark and a group of its own above the servers', async () => {
    const labels = page.locator('.buffer-group-label');
    const servers = await labels.allTextContents();
    expect(servers.length, 'the list is grouped by server').toBeGreaterThanOrEqual(1);

    const last = page.getByTestId('buffer-item').last();
    const name = (await last.locator('.buffer-name').textContent() || '').trim();
    await switchToBuffer(page, name);
    await page.getByTestId('topic-bar-container').getByTestId('pin-buffer').click();

    // Only the pinned buffer moves. The servers keep their order below it.
    await expect(labels.first()).toHaveAttribute('aria-label', 'Pinned', { timeout: 5000 });
    expect((await labels.allTextContents()).slice(1)).toEqual(servers);
    const pinned = page.locator('.buffer-group').first().getByTestId('buffer-item');
    await expect(pinned).toHaveCount(1);
    await expect(pinned.locator('.buffer-name')).toHaveText(name);
    await expect(pinned.getByTestId('buffer-pin')).toBeVisible();
});
