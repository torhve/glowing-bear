/**
 * The macOS app has the window buttons of the system. They lie over the page, so both bars
 * keep a place free for them, except in full screen, where macOS hides the buttons.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import TauriTitlebar from '#components/TauriTitlebar.svelte';

const app = vi.hoisted(() => ({
    fullscreen: false,
    lateAnswer: null as Promise<boolean> | null,
    resized: [] as (() => Promise<void>)[],
}));

vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => ({
        isFullscreen: () => {
            const answer = app.lateAnswer ?? Promise.resolve(app.fullscreen);
            app.lateAnswer = null;
            return answer;
        },
        onResized: async (handler: () => Promise<void>) => {
            app.resized.push(handler);
            return () => { app.resized = app.resized.filter((other) => other !== handler); };
        },
    }),
}));

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const BARS = [['inline', '.window-buttons-place'], ['standalone', '.tauri-titlebar']] as const;

const components: Record<string, unknown>[] = [];

function render(variant: string, agent: string, tauri = true): HTMLElement {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
    if (tauri) vi.stubGlobal('__TAURI_INTERNALS__', {});
    const target = document.createElement('div');
    components.push(mount(TauriTitlebar, { target, props: { variant } }));
    return target;
}

async function setFullscreen(on: boolean): Promise<void> {
    app.fullscreen = on;
    for (const handler of app.resized) await handler();
    await tick();
}

afterEach(async () => {
    for (const component of components.splice(0)) await unmount(component);
    app.fullscreen = false;
    app.lateAnswer = null;
    app.resized = [];
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('the place for the macOS window buttons', () => {
    it.each(BARS)('is free in the %s bar and goes away in full screen', async (variant, place) => {
        const root = render(variant, MAC);
        await vi.waitFor(() => expect(app.resized).toHaveLength(1));
        expect(root.querySelector(place)).not.toBeNull();

        await setFullscreen(true);
        expect(root.querySelector(place)).toBeNull();

        await setFullscreen(false);
        expect(root.querySelector(place)).not.toBeNull();
    });

    it('is not there when the app starts in full screen', async () => {
        app.fullscreen = true;
        const root = render('inline', MAC);
        await vi.waitFor(() => expect(root.querySelector('.window-buttons-place')).toBeNull());
    });

    it('comes back when full screen ends before the first answer', async () => {
        let answer = (_fullscreen: boolean): void => {};
        app.lateAnswer = new Promise((resolve) => { answer = resolve; });
        const root = render('inline', MAC);
        await vi.waitFor(() => expect(app.lateAnswer).toBeNull());

        await setFullscreen(false);
        answer(true);
        await new Promise((resolve) => setTimeout(resolve));
        await tick();
        expect(root.querySelector('.window-buttons-place')).not.toBeNull();
    });

    it('stops listening when the bar goes away', async () => {
        render('inline', MAC);
        await vi.waitFor(() => expect(app.resized).toHaveLength(1));
        await unmount(components.pop()!);
        await vi.waitFor(() => expect(app.resized).toHaveLength(0));
    });

    it.each([['a browser on macOS', MAC, false], ['the Linux app', LINUX, true]])('is not there in %s', (_name, agent, tauri) => {
        for (const [variant, place] of BARS) expect(render(variant, agent, tauri).querySelector(place)).toBeNull();
    });
});
