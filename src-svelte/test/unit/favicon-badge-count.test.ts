import { describe, it, expect, beforeEach, vi } from 'vitest';
import { writable } from 'svelte/store';

/**
 * `updateFavico()` decides WHICH number the icon shows, and that decision is
 * what makes the badge's redraw cache sound: the cache keys on the count it was
 * last given, so if the app handed it the wrong count the cache would faithfully
 * reproduce the wrong picture.
 *
 * Notifications outrank unread here, which is also why an E2E test that produces
 * only unread can end up asserting nothing about the icon at all.
 */

const drawBadge = vi.fn();
const resetBadge = vi.fn();
const setBadgeCount = vi.fn().mockResolvedValue(undefined);

vi.mock('#lib/faviconBadge.ts', () => ({
    initFavicon: vi.fn(),
    drawBadge: (...args: unknown[]) => drawBadge(...args),
    resetBadge: (...args: unknown[]) => resetBadge(...args),
}));

vi.mock('#lib/tauriWindow.ts', () => ({
    isTauri: () => false,
    setBadgeCount: (...args: unknown[]) => setBadgeCount(...args),
}));

vi.mock('#lib/stores/settings.ts', async () => (await import('./helpers/mockSettings.ts')).mockSettings({}));

// Hoisted because indicatorState.ts subscribes to these stores while the module
// graph is still loading — a plain `const` below would not exist yet.
const bufferStore = vi.hoisted(() => {
    let value: Record<string, unknown> = {};
    const subs = new Set<(v: Record<string, unknown>) => void>();
    return {
        subscribe: (fn: (v: Record<string, unknown>) => void) => {
            subs.add(fn);
            fn(value);
            return () => { subs.delete(fn); };
        },
        set: (next: Record<string, unknown>) => {
            value = next;
            for (const fn of [...subs]) fn(value);
        },
    };
});

vi.mock('#lib/stores/models.ts', () => ({
    buffers: { subscribe: (fn: (v: any) => void) => bufferStore.subscribe(fn) },
    currentBuffer: { subscribe: (fn: (v: any) => void) => { fn(null); return () => {}; } },
    setActiveBuffer: vi.fn(),
}));

import { applyBadge, updateFavico } from '#lib/notifications.ts';

function setBuffers(entries: Array<{ unread: number; notification: number }>) {
    bufferStore.set(Object.fromEntries(
        entries.map((e, i) => [`buf${i}`, { pointer: i, unread: e.unread, notification: e.notification }]),
    ));
}

describe('updateFavico chooses the count the icon shows', () => {
    beforeEach(() => {
        drawBadge.mockClear();
        resetBadge.mockClear();
    });

    it('shows the notification total when any buffer has a notification', () => {
        setBuffers([{ unread: 5, notification: 2 }, { unread: 1, notification: 0 }]);
        updateFavico();
        expect(drawBadge).toHaveBeenCalledTimes(1);
        expect(drawBadge).toHaveBeenCalledWith(2, 'notification');
        expect(resetBadge).not.toHaveBeenCalled();
    });

    it('falls back to the unread total when there are no notifications', () => {
        setBuffers([{ unread: 5, notification: 0 }, { unread: 1, notification: 0 }]);
        updateFavico();
        expect(drawBadge).toHaveBeenCalledTimes(1);
        expect(drawBadge).toHaveBeenCalledWith(6, 'unread');
    });

    it('resets the icon instead of drawing when nothing is unread', () => {
        setBuffers([{ unread: 0, notification: 0 }]);
        updateFavico();
        expect(drawBadge).not.toHaveBeenCalled();
        expect(resetBadge).toHaveBeenCalledTimes(1);
    });

    it('hands the badge a different count when the count it displays changes', () => {
        setBuffers([{ unread: 0, notification: 1 }]);
        updateFavico();
        setBuffers([{ unread: 9, notification: 2 }]);
        updateFavico();
        expect(drawBadge.mock.calls.map((c) => c[0])).toEqual([1, 2]);
        expect(drawBadge.mock.calls.map((c) => c[1])).toEqual(['notification', 'notification']);
    });
});

/**
 * The badge of the installed web app has one look for every count, unlike the
 * tab icon, which draws unread lines and notifications in two colors. A number
 * there reads as someone asking for attention, so it is kept for highlights and
 * private messages. The desktop app still gets every count with its kind, since
 * its Windows overlay draws the two kinds in two colors.
 */
describe('the web app badge counts only what asks for attention', () => {
    const setAppBadge = vi.fn().mockResolvedValue(undefined);
    const clearAppBadge = vi.fn().mockResolvedValue(undefined);

    beforeEach(() => {
        Object.defineProperty(navigator, 'setAppBadge', { value: setAppBadge, configurable: true });
        Object.defineProperty(navigator, 'clearAppBadge', { value: clearAppBadge, configurable: true });
        // Every case starts from a cleared badge, whatever the case before it left.
        applyBadge(null);
        drawBadge.mockClear();
        setBadgeCount.mockClear();
        setAppBadge.mockClear();
        clearAppBadge.mockClear();
    });

    it('shows the number of highlights and private messages', () => {
        setBuffers([{ unread: 5, notification: 2 }]);
        updateFavico();
        expect(setAppBadge).toHaveBeenCalledWith(2);
        expect(clearAppBadge).not.toHaveBeenCalled();
        expect(setBadgeCount).toHaveBeenCalledWith({ count: 2, type: 'notification' });
    });

    it('clears the number when only unread lines are left', () => {
        setBuffers([{ unread: 5, notification: 2 }]);
        updateFavico();
        setBuffers([{ unread: 6, notification: 0 }]);
        updateFavico();
        expect(setAppBadge).toHaveBeenCalledTimes(1);
        expect(clearAppBadge).toHaveBeenCalledTimes(1);
        // The desktop app and the tab icon still show them, in the unread color.
        expect(setBadgeCount).toHaveBeenLastCalledWith({ count: 6, type: 'unread' });
        expect(drawBadge).toHaveBeenLastCalledWith(6, 'unread');
    });

    it('does not clear the cleared badge again for each further unread line', () => {
        setBuffers([{ unread: 7, notification: 0 }]);
        updateFavico();
        setBuffers([{ unread: 8, notification: 0 }]);
        updateFavico();
        expect(setAppBadge).not.toHaveBeenCalled();
        expect(clearAppBadge).not.toHaveBeenCalled();
        expect(drawBadge).toHaveBeenLastCalledWith(8, 'unread');
    });

    it('catches a browser that refuses the badge', () => {
        // The badge calls return a promise, and a refusal rejects it. The unit
        // test pool does not report an unhandled rejection, so the test watches
        // for the handler instead.
        const refused = Promise.reject(new DOMException('refused', 'NotAllowedError'));
        const handled = vi.spyOn(refused, 'catch');
        setAppBadge.mockReturnValueOnce(refused);
        setBuffers([{ unread: 1, notification: 3 }]);
        updateFavico();
        expect(setAppBadge).toHaveBeenCalledWith(3);
        expect(handled).toHaveBeenCalledTimes(1);
    });
});
