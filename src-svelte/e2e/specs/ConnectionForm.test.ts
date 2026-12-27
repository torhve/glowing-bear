import { test, expect } from '@playwright/test';
import { waitForAppReady } from '../helpers/connection';

import { setupEffectOrphanFilter } from '../helpers/pageerror';

test.describe('Features', () => {
    test.beforeEach(async ({ page }) => {
        setupEffectOrphanFilter(page)
        // Clear saved settings and unregister service workers to avoid stale state bleed between test files
        await page.goto('http://localhost:8001/');
        await page.evaluate(() => localStorage.removeItem('gb-settings'));
        await page.evaluate(async () => {
            const registrations = await navigator.serviceWorker.getRegistrations();
            for (const reg of registrations) {
                await reg.unregister();
            }
        });
        await page.reload();
        await waitForAppReady(page);
    });

    test('should display all help panels on connection form', async ({ page }) => {
        const details = page.locator('details');
        // 5 panels: About (open by default), Getting started, Keyboard shortcuts, Install app, Get involved
        await expect(details).toHaveCount(5);
        await expect(details.nth(0).locator('summary')).toContainText('About');
        await expect(details.nth(1).locator('summary')).toContainText('Getting started');
        await expect(details.nth(2).locator('summary')).toContainText('Keyboard shortcuts');
        await expect(details.nth(3).locator('summary')).toContainText('Install app');
        await expect(details.nth(4).locator('summary')).toContainText('Get involved');
    });

    test('should show the app version in About', async ({ page }) => {
        const line = page.getByTestId('app-version');
        // The exact version is checked against package.json in the unit test.
        // Here it only has to be one word and match the link, a prerelease too.
        await expect(line).toHaveText(/^Version \S+ · What's new$/);
        const version = (await line.textContent())?.match(/^Version (\S+) /)?.[1];
        await expect(line.getByRole('link', { name: "What's new" })).toHaveAttribute('href', `https://github.com/torhve/glowing-bear/releases/tag/v${version}`);
    });

    test('should hide Install app in an installed web app', async ({ page }) => {
        // An installed web app matches (display-mode: standalone). The page is
        // prerendered with the panel, so this checks that the client drops it.
        await page.addInitScript(() => {
            const original = window.matchMedia.bind(window);
            window.matchMedia = (query: string) => {
                const list = original(query);
                if (query.includes('display-mode: standalone')) Object.defineProperty(list, 'matches', { value: true });
                return list;
            };
        });
        await page.reload();
        await waitForAppReady(page);
        await expect(page.locator('details')).toHaveCount(4);
        await expect(page.locator('summary', { hasText: 'Install app' })).toHaveCount(0);
    });

    test('should toggle help panel content', async ({ page }) => {
        // Use the second details panel (Getting started) which starts closed
        const details = page.locator('details').nth(1);
        await details.locator('summary').click();
        await expect(details.locator('div')).toBeVisible();
        await details.locator('summary').click();
    });

    test('should keep the form in place when another help panel opens', async ({ page }) => {
        await page.setViewportSize({ width: 1366, height: 850 });
        const button = page.getByTestId('connect-button');
        const before = await button.boundingBox();
        await page.locator('[data-info-section="getting-started"] summary').click();
        await expect(page.locator('[data-info-section="getting-started"]')).toHaveAttribute('open', '');
        await expect(page.locator('details[open]')).toHaveCount(1);
        expect(await button.boundingBox()).toEqual(before);
    });

    test('should let the links in every help panel be clicked', async ({ page }) => {
        // On a wide window all the panels lie in one place, the closed ones too.
        await page.setViewportSize({ width: 1366, height: 850 });
        const panels = page.locator('details');
        for (const panel of await panels.all()) {
            if (await panel.getAttribute('open') === null) await panel.locator('summary').click();
            for (const link of await panel.getByRole('link').all()) await link.click({ trial: true });
        }
        await expect(panels.last()).toHaveAttribute('open');
    });

    test('should line up the port field with the other fields on a small phone', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 640 });
        const edge = (id: string, side: 'right' | 'top') => page.getByTestId(id).evaluate((field, side) => field.getBoundingClientRect()[side], side);
        expect(await edge('port-input', 'right')).toBeCloseTo(await edge('password-input', 'right'), 0);
        expect(await edge('port-input', 'top')).toBeCloseTo(await edge('host-input', 'top'), 0);
    });

    test('should let custom CSS restyle the page through its class names', async ({ page }) => {
        const customCSS = '.connection-form { background-color: rgb(1, 2, 3); }';
        await page.evaluate((css) => localStorage.setItem('gb-settings', JSON.stringify({ customCSS: css })), customCSS);
        await page.reload();
        await waitForAppReady(page);
        await expect(page.locator('.connection-form')).toHaveCSS('background-color', 'rgb(1, 2, 3)');
    });

    test('should validate host input on blur', async ({ page }) => {
        const input = page.getByTestId('host-input');
        await input.clear();
        await input.pressSequentially('invalid host!@#', { delay: 10 });
        await input.blur();
        await expect(input).toHaveClass(/border-danger/);
    });

    test('should accept valid IPv4 address', async ({ page }) => {
        const input = page.getByTestId('host-input');
        await input.clear();
        await input.fill('192.168.1.1');
        await input.blur();
        await expect(input).not.toHaveClass(/border-danger/);
    });

    test('should accept valid hostname', async ({ page }) => {
        const input = page.getByTestId('host-input');
        await input.clear();
        await input.fill('irc.example.com');
        await input.blur();
        await expect(input).not.toHaveClass(/border-danger/);
    });

    test('should accept IPv6 address', async ({ page }) => {
        const input = page.getByTestId('host-input');
        await input.clear();
        await input.fill('[::1]');
        await input.blur();
        await expect(input).not.toHaveClass(/border-danger/);
    });

    test('should accept host with port', async ({ page }) => {
        const input = page.getByTestId('host-input');
        await input.clear();
        await input.fill('localhost:9010');
        await input.blur();
        await expect(input).not.toHaveClass(/border-danger/);
    });

    test('should accept host with path', async ({ page }) => {
        const input = page.getByTestId('host-input');
        await input.clear();
        await input.fill('localhost/weechat');
        await input.blur();
        await expect(input).not.toHaveClass(/border-danger/);
    });

    test('should accept host with port and path', async ({ page }) => {
        const input = page.getByTestId('host-input');
        await input.clear();
        await input.fill('localhost:9010/weechat');
        await input.blur();
        await expect(input).not.toHaveClass(/border-danger/);
    });

    test('should show app title and subtitle', async ({ page }) => {
        await expect(page.locator('h1')).toContainText('Glowing Bear');
        await expect(page.locator('p.text-sm')).toContainText('WeeChat web frontend');
        await expect(page).toHaveTitle('Glowing Bear - WeeChat web frontend');
    });

    test('should have proper page structure', async ({ page }) => {
        await expect(page.getByRole('main')).toBeVisible();
        await expect(page.locator('div.connection-card')).toBeVisible();
        await expect(page.locator('form.connection-form')).toBeVisible();
    });

    test('should persist inputs after reload', async ({ page }) => {
        const hostInput = page.getByTestId('host-input');
        const portInput = page.getByTestId('port-input');
        const savePasswordCheck = page.getByTestId('savepassword-checkbox');
        
        await hostInput.clear();
        await hostInput.pressSequentially('localhost', { delay: 50 });
        await portInput.clear();
        await portInput.pressSequentially('9010', { delay: 50 });
        await savePasswordCheck.check();
        await page.reload();
        await waitForAppReady(page);
        await expect(hostInput).toHaveValue('localhost');
        await expect(portInput).toHaveValue('9010');
        await expect(savePasswordCheck).toBeChecked();
    });
});

test.describe('In the macOS app', () => {
    test.use({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)',
        viewport: { width: 800, height: 580 },
    });

    test('should not leave a field under the window buttons when the keyboard goes back to it', async ({ page }) => {
        setupEffectOrphanFilter(page);
        await page.addInitScript(() => {
            Object.assign(window, {
                __TAURI_INTERNALS__: {
                    invoke: (command: string) => Promise.resolve(command === 'plugin:window|is_fullscreen' ? false : 1),
                    transformCallback: () => 1,
                    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                },
            });
        });
        await page.goto('http://localhost:8001/');
        await waitForAppReady(page);

        await page.getByTestId('password-input').focus();
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await page.keyboard.press('Shift+Tab');
        await expect(page.getByTestId('port-input')).toBeFocused();

        const edge = (selector: string, side: 'top' | 'bottom') => page.locator(selector).evaluate((el, side) => el.getBoundingClientRect()[side], side);
        expect(await edge('#port', 'top')).toBeGreaterThanOrEqual(await edge('.tauri-titlebar [data-tauri-drag-region]', 'bottom'));
    });
});
