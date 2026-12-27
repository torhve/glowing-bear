import { test, expect } from '@playwright/test';
import { connectToWeechat, waitForAppReady } from '../helpers/connection';
import { openSettings, closeSettings } from '../helpers/settings';
import { switchToBuffer, waitForBuffer } from '../helpers/buffers';

import { createConnectedPage } from '../fixtures/auth';

let page: import('@playwright/test').Page;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
    page = await createConnectedPage(browser);
});

test.afterAll(async () => {
    await page.close();
});

test.beforeEach(async () => {
    // Close settings if still open from a previous test
    const modalVisible = await page.getByTestId('settings-modal').isVisible().catch(() => false);
    if (modalVisible) {
        await closeSettings(page);
    }
});

test('should have custom CSS textarea in settings modal', async () => {
    await openSettings(page);
    const textarea = page.getByTestId('custom-css-textarea');
    await expect(textarea).toBeVisible();
    await expect(textarea).toHaveAttribute('placeholder', '/* Your custom CSS here */');
});

test('should type into custom CSS textarea and see value persist', async () => {
    await openSettings(page);
    const textarea = page.getByTestId('custom-css-textarea');

    const testCss = 'body { background-color: red; }';
    await textarea.fill(testCss);

    // The value should reflect what was typed
    await expect(textarea).toHaveValue(testCss);
});

test('should persist custom CSS to localStorage', async () => {
    await openSettings(page);
    const textarea = page.getByTestId('custom-css-textarea');

    const testCss = '.nick { font-weight: bold; }';
    await textarea.fill(testCss);
    await expect(textarea).toHaveValue(testCss);

    await closeSettings(page);

    // Read back from localStorage via the dev helper
    const stored = await page.evaluate(() => {
        const saved = localStorage.getItem('gb-settings');
        if (!saved) return '';
        try {
            return JSON.parse(saved).customCSS || '';
        } catch {
            return '';
        }
    });
    expect(stored).toBe(testCss);
});

test('should load custom CSS from localStorage on reload', async () => {
    await openSettings(page);
    const textarea = page.getByTestId('custom-css-textarea');

    const testCss = 'body { color: blue; }';
    await textarea.fill(testCss);
    await closeSettings(page);

    // Reload and reconnect
    await page.reload();
    await waitForAppReady(page);
    await connectToWeechat(page);
    await openSettings(page);

    await expect(textarea).toHaveValue(testCss);
});

test('should inject custom CSS into document head', async () => {
    await openSettings(page);
    const textarea = page.getByTestId('custom-css-textarea');

    const testCss = '.test-custom-css { display: none; }';
    await textarea.fill(testCss);
    await expect(textarea).toHaveValue(testCss);

    // Check that the style tag was injected into <head>
    const injectedCss = await page.evaluate(() => {
        const tag = document.getElementById('custom-css-tag');
        return tag ? tag.textContent : '';
    });
    expect(injectedCss).toBe(testCss);
});

test('should update injected CSS when custom CSS changes', async () => {
    await openSettings(page);
    const textarea = page.getByTestId('custom-css-textarea');

    const css1 = '.first { color: red; }';
    await textarea.fill(css1);
    await expect(textarea).toHaveValue(css1);

    let injectedCss = await page.evaluate(() => {
        const tag = document.getElementById('custom-css-tag');
        return tag ? tag.textContent : '';
    });
    expect(injectedCss).toBe(css1);

    const css2 = '.second { color: blue; }';
    await textarea.fill(css2);
    await expect(textarea).toHaveValue(css2);

    injectedCss = await page.evaluate(() => {
        const tag = document.getElementById('custom-css-tag');
        return tag ? tag.textContent : '';
    });
    expect(injectedCss).toBe(css2);
});

test('should remove injected CSS when custom CSS is cleared', async () => {
    await openSettings(page);
    const textarea = page.getByTestId('custom-css-textarea');

    await textarea.fill('.temp { margin: 0; }');
    await expect(textarea).toHaveValue('.temp { margin: 0; }');

    // Verify it was injected
    const injectedCss = await page.evaluate(() => {
        const tag = document.getElementById('custom-css-tag');
        return tag ? tag.textContent : '';
    });
    expect(injectedCss).toBe('.temp { margin: 0; }');

    // Clear the field
    await textarea.clear();
    await expect(textarea).toHaveValue('');

    // Verify the style tag was removed
    const tagExists = await page.evaluate(() => {
        return document.getElementById('custom-css-tag') !== null;
    });
    expect(tagExists).toBe(false);
});

test('custom CSS reaches the app\'s own dialog class names', async () => {
    // These header class names appear in no stylesheet in this repository, which makes
    // them look private. They are not: this setting is injected into the page, so a user
    // stylesheet can target them and renaming one is a breaking change. Pinned here
    // because this is the only place that can show the reachability, not just assert it.
    await openSettings(page);
    const textarea = page.getByTestId('custom-css-textarea');

    await textarea.fill('.settings-header { border-top: 4px solid rgb(255, 0, 0); }');
    await expect(textarea).toHaveValue('.settings-header { border-top: 4px solid rgb(255, 0, 0); }');

    const header = page.locator('.settings-header');
    await expect(header).toHaveCount(1);
    await expect(header).toHaveCSS('border-top-width', '4px');
    await expect(header).toHaveCSS('border-top-color', 'rgb(255, 0, 0)');

    // Clear it again: this page is shared with the rest of the project, and a leftover
    // red border is not something the next spec should inherit.
    await textarea.clear();
    await expect(header).toHaveCSS('border-top-width', '0px');
    await closeSettings(page);
});

test('custom CSS wins over the spacing of both lists', async () => {
    // These rules used to stand in the page next to the rows, after the custom CSS, so a
    // plain class could not change them.
    await waitForBuffer(page, '#glowing-bear', 15000);
    await switchToBuffer(page, '#glowing-bear');
    const channel = page.getByTestId('buffer-item').first();
    const nick = page.getByTestId('nick-item').first();
    await expect(nick).toHaveCSS('padding-top', '2px');

    await openSettings(page);
    const textarea = page.getByTestId('custom-css-textarea');
    await textarea.fill('.buffer-item { padding-top: 21px; } .nick-item { padding-top: 23px; }');
    await expect(channel).toHaveCSS('padding-top', '21px');
    await expect(nick).toHaveCSS('padding-top', '23px');

    await textarea.clear();
    await expect(nick).toHaveCSS('padding-top', '2px');
    await closeSettings(page);
});
