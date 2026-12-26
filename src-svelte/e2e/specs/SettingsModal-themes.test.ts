import { test, expect } from '@playwright/test';
import { connectToWeechat, waitForAppReady } from '../helpers/connection';
import { openSettings, closeSettings } from '../helpers/settings';

import { createConnectedPage } from '../fixtures/auth';

let page: import('@playwright/test').Page;

test.describe.configure({ mode: 'serial' });

// The app follows the system light/dark scheme (issue #13), so a test must say
// which one it is in. Light is the default the app's own defaults were written for.
test.beforeEach(async () => {
    await page.emulateMedia({ colorScheme: 'light' });
    const modalVisible = await page.getByTestId('settings-modal').isVisible().catch(() => false);
    if (modalVisible) {
        await closeSettings(page);
    }
});

/**
 * Choose both slots the way the modal does, each in its own mode, go back to the system
 * mode and close it. The page then re-resolves on its own: no theme is applied by this
 * spec, only by the app.
 */
async function setSlots(dark: string, light: string) {
    await openSettings(page);
    await page.getByTestId('theme-mode-dark').check();
    await page.getByTestId('theme-selector').selectOption({ value: dark });
    await page.getByTestId('theme-mode-light').check();
    await page.getByTestId('theme-selector').selectOption({ value: light });
    await page.getByTestId('theme-mode-system').check();
    await closeSettings(page);
}

const appliedTheme = () =>
    page.evaluate(() => document.documentElement.getAttribute('data-theme'));

/** The applied theme once a scheme change had the time to repaint, to prove that it did not. */
const settledTheme = () =>
    page.evaluate(() => new Promise<string | null>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => {
            resolve(document.documentElement.getAttribute('data-theme'));
        }));
    }));

test.beforeAll(async ({ browser }) => {
    page = await createConnectedPage(browser);
});

test.afterAll(async () => {
    await page.close();
});

// Each mode lists the palettes of its kind, together they are the full set.
test('the light and dark modes share out every shipped palette', async () => {
    // Initial load under the emulated light scheme: default slots resolve to the
    // light palette and the browser chrome follows. The suite pins colorScheme 'dark'
    // globally, so this is the light-side initial-load coverage.
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#eff1f5');
    await openSettings(page);
    await expect(page.getByTestId('theme-selector')).toHaveCount(0);
    const values = () =>
        page.getByTestId('theme-selector').locator('option').evaluateAll((opts) =>
            opts.map((o) => {
                // evaluateAll hands over generic elements; `value` is the option element's own,
                // and these are the theme names the assertions below read.
                if (!(o instanceof HTMLOptionElement)) {
                    throw new Error(`the theme selector holds a <${o.tagName}> that is not an <option>`);
                }
                return o.value;
            }),
        );
    await page.getByTestId('theme-mode-light').check();
    expect(await values()).toEqual(['light', 'base16-light', 'base16-solarized-light']);
    await page.getByTestId('theme-mode-dark').check();
    const dark = await values();
    expect(dark).toHaveLength(13);
    expect(dark).toEqual(expect.arrayContaining(['dark', 'blue-modern', 'catppuccin-mocha']));
});

// The emulated scheme selects its slot; the acceptance criterion for issue #13 is
// the second step — a live flip, no reload.
test('the emulated scheme selects its slot', async () => {
    await setSlots('catppuccin-mocha', 'base16-solarized-light');
    expect(await appliedTheme()).toBe('base16-solarized-light');

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(appliedTheme).toBe('catppuccin-mocha');
});

test('a system flip re-applies the matching slot in both directions', async () => {
    await setSlots('black', 'light');
    expect(await appliedTheme()).toBe('light');

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(appliedTheme).toBe('black');

    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(appliedTheme).toBe('light');
});

test('slot choices persist across a reload', async () => {
    await setSlots('catppuccin-mocha', 'base16-solarized-light');

    await page.reload();
    await waitForAppReady(page);
    await connectToWeechat(page);

    expect(await appliedTheme()).toBe('base16-solarized-light');

    const saved = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('gb-settings') ?? '{}'),
    );
    expect(saved.themeDark).toBe('catppuccin-mocha');
    expect(saved.themeLight).toBe('base16-solarized-light');
});

test('the light and dark modes stay whatever the system says', async () => {
    await setSlots('black', 'base16-light');
    await openSettings(page);

    await page.getByTestId('theme-mode-dark').check();
    await expect.poll(appliedTheme).toBe('black');
    await expect(page.getByTestId('theme-selector')).toHaveValue('black');

    await page.getByTestId('theme-mode-light').check();
    await expect.poll(appliedTheme).toBe('base16-light');
    await expect(page.getByTestId('theme-selector')).toHaveValue('base16-light');
    await closeSettings(page);

    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await settledTheme()).toBe('base16-light');

    await page.reload();
    await waitForAppReady(page);
    await connectToWeechat(page);
    expect(await settledTheme()).toBe('base16-light');
});

// A profile from before issue #13 stored a single palette. Upgrading must not
// repaint it, so it opens in the mode of that palette.
test('a pre-slot theme stays on screen in both system schemes', async () => {
    async function expectPinned(palette: string) {
        await page.reload();
        await waitForAppReady(page);
        await connectToWeechat(page);
        for (const colorScheme of ['dark', 'light'] as const) {
            await page.emulateMedia({ colorScheme });
            expect(await settledTheme(), `the system is ${colorScheme}`).toBe(palette);
        }
        await openSettings(page);
        await expect(page.getByTestId('theme-mode-dark')).toBeChecked();
        await expect(page.getByTestId('theme-selector')).toHaveValue(palette);
        await closeSettings(page);
    }

    await page.evaluate(() => {
        localStorage.setItem('gb-settings', JSON.stringify({ theme: 'catppuccin-frappe' }));
    });
    await expectPinned('catppuccin-frappe');

    // The same holds for the old standalone key the theme store used to write.
    await page.evaluate(() => {
        localStorage.setItem('gb-settings', JSON.stringify({}));
        localStorage.setItem('gb_theme', 'blue-modern');
    });
    await expectPinned('blue-modern');

    // The key is a one-way move: it is read, then removed.
    expect(await page.evaluate(() => localStorage.getItem('gb_theme'))).toBeNull();
});

// <meta name="theme-color"> tints the PWA/mobile browser chrome. It must follow
// the palette that is actually on screen — a hex palette passes through and the
// oklch one (blue-modern) arrives serialised to sRGB.
test('the browser chrome colour follows the active palette', async () => {
    const metaColor = () =>
        page.evaluate(
            () => document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null,
        );

    await setSlots('blue-modern', 'light');
    await expect.poll(metaColor).toBe('#eff1f5');

    // The oklch palette is the one on screen now.
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(metaColor).toMatch(/^rgb\(\d+,\s*\d+,\s*\d+\)$/);
});
