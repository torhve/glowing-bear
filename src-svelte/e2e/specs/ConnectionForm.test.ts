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
