import { test, expect } from '@playwright/test';
import { openSettings } from '../helpers/settings';
import { createConnectedPage } from '../fixtures/auth';

// A finger and a mouse get a different select, and a narrow desktop window has the mouse.
for (const [pointer, hasTouch] of [['a finger', true], ['a mouse', false]] as const) {
    test(`Settings fit the narrowest phone, with ${pointer}`, async ({ browser }) => {
        const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, hasTouch, isMobile: hasTouch });
        const page = await createConnectedPage(ctx);
        await openSettings(page);
        const hidden = await page.locator('.settings-body').evaluate((el) => el.scrollWidth - el.clientWidth);
        expect(hidden).toBe(0);
        const protocol = await page.getByTestId('protocol-selector').boundingBox();
        expect(protocol!.height, 'the long protocol name stays on one line').toBeLessThan(40);
        await ctx.close();
    });
}
