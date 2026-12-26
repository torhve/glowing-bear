import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { syncNativeTheme } from '#lib/nativeTheme.ts';

const setTheme = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ setTheme }) }));

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)';

function runIn(agent: string, tauri = true) {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
    if (tauri) vi.stubGlobal('__TAURI_INTERNALS__', {});
}

describe('syncNativeTheme', () => {
    beforeEach(() => setTheme.mockClear());
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('gives the macOS app the look of the chosen mode', async () => {
        runIn(MAC);
        await syncNativeTheme('light');
        expect(setTheme).toHaveBeenLastCalledWith('light');
        await syncNativeTheme('dark');
        expect(setTheme).toHaveBeenLastCalledWith('dark');
    });

    it('leaves the look to macOS in the system mode', async () => {
        runIn(MAC);
        await syncNativeTheme('system');
        expect(setTheme).toHaveBeenLastCalledWith(null);
    });

    it.each([['a browser', MAC, false], ['Linux', LINUX, true], ['Windows', WINDOWS, true]])('does nothing in %s', async (_name, agent, tauri) => {
        runIn(agent, tauri);
        await syncNativeTheme('light');
        expect(setTheme).not.toHaveBeenCalled();
    });

    // Without the permission the call only fails quietly in the console.
    it('is allowed by the capabilities of the app', () => {
        const { permissions } = JSON.parse(readFileSync('src-tauri/capabilities/main.json', 'utf8'));
        expect(permissions).toContain('core:window:allow-set-theme');
    });
});
